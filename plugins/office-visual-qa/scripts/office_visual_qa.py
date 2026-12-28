#!/usr/bin/env python3
"""office_visual_qa.py - Render .pptx/.docx/.xlsx/.pdf to PNGs & run layout QA.

Converts Office documents via headless LibreOffice (with isolated user profile),
rasterizes pages via pdftoppm, builds a contact sheet (when Pillow is available),
and runs deterministic structural + visual checks (blank pages, Excel ### column
overflow, formula error strings, unfinished placeholders, replacement glyphs,
and edge-clipping ink transitions).

Usage:
  python3 office_visual_qa.py <file> [--out-dir _qa] [--dpi 150] [--expected-pages N] [--json]
  python3 office_visual_qa.py --selftest
"""

from __future__ import annotations

import argparse
import json
import math
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Any

FORMULA_ERROR_RE = re.compile(r"(#REF!|#DIV/0!|#VALUE!|#NAME\?|#N/A|#NUM!|#NULL!|\bErr:\d{3}\b)")
HASH_OVERFLOW_RE = re.compile(r"(?:^|\s)#{3,}(?:\s|$)")
PLACEHOLDER_RE = re.compile(r"(\{\{[^}]{1,60}\}\}|\bTODO\b|\bTBD\b|Lorem ipsum|\[图片缺失:)", re.IGNORECASE)


def _find_tool(names: tuple[str, ...]) -> str | None:
    for n in names:
        hit = shutil.which(n)
        if hit:
            return hit
    return None


def _convert_to_pdf(src: Path, out_dir: Path) -> Path:
    if src.suffix.lower() == ".pdf":
        dest = out_dir / src.name
        if src.resolve() != dest.resolve():
            shutil.copy2(src, dest)
        return dest

    soffice = _find_tool(("soffice", "libreoffice"))
    if not soffice:
        raise RuntimeError("LibreOffice (soffice) is required to render Office files to PDF")

    with tempfile.TemporaryDirectory(prefix="astmora_lo_prof_") as prof:
        cmd = [
            soffice,
            "--headless",
            "--norestore",
            f"-env:UserInstallation={Path(prof).as_uri()}",
            "--convert-to",
            "pdf",
            "--outdir",
            str(out_dir),
            str(src.resolve()),
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        pdf_path = out_dir / (src.stem + ".pdf")
        if res.returncode != 0 or not pdf_path.is_file():
            raise RuntimeError(f"soffice PDF conversion failed ({res.returncode}): {res.stderr.strip()}")
        return pdf_path


def _render_pdf_pages(pdf_path: Path, out_dir: Path, dpi: int, max_pages: int) -> list[Path]:
    pdftoppm = _find_tool(("pdftoppm",))
    if not pdftoppm:
        return []
    prefix = out_dir / "page"
    cmd = [pdftoppm, "-png", "-r", str(dpi), "-f", "1", "-l", str(max_pages), str(pdf_path), str(prefix)]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    if res.returncode != 0:
        raise RuntimeError(f"pdftoppm failed ({res.returncode}): {res.stderr.strip()}")
    pages = sorted(out_dir.glob("page-*.png"))
    return pages


def _extract_pdf_page_texts(pdf_path: Path) -> list[str]:
    pdftotext = _find_tool(("pdftotext",))
    if not pdftotext:
        return []
    res = subprocess.run([pdftotext, "-layout", str(pdf_path), "-"], capture_output=True, text=True, timeout=60)
    if res.returncode != 0:
        return []
    # pdftotext separates pages with form feed (\x0c)
    raw = res.stdout
    chunks = raw.split("\x0c")
    if chunks and chunks[-1].strip() == "":
        chunks.pop()
    return chunks


def _analyze_page_image(img_path: Path, page_num: int, src_ext: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    findings: list[dict[str, Any]] = []
    try:
        from PIL import Image  # type: ignore[import-not-found]
    except ImportError:
        return {"page": page_num, "path": str(img_path), "pillow_available": False}, findings

    with Image.open(img_path) as im_raw:
        im = im_raw.convert("RGB")
        w, h = im.size
        # Downsample for fast deterministic pixel statistics
        thumb = im.resize((min(w, 480), max(1, int(h * min(w, 480) / max(1, w)))))
        tw, th = thumb.size
        pixels = list(thumb.get_flattened_data()) if hasattr(thumb, "get_flattened_data") else list(thumb.getdata())

        # Estimate dominant page background color from inner-margin samples (avoiding full-bleed top/left accent bars)
        samples = [
            thumb.getpixel((max(0, int(tw * 0.04)), max(0, int(th * 0.94)))),
            thumb.getpixel((max(0, int(tw * 0.96)), max(0, int(th * 0.94)))),
            thumb.getpixel((max(0, int(tw * 0.50)), max(0, int(th * 0.96)))),
            thumb.getpixel((max(0, int(tw * 0.96)), max(0, int(th * 0.50)))),
            thumb.getpixel((max(0, int(tw * 0.04)), max(0, int(th * 0.50)))),
        ]
        bg = max(set(samples), key=samples.count)

        def color_dist(a: tuple[int, int, int], b: tuple[int, int, int]) -> int:
            return abs(a[0] - b[0]) + abs(a[1] - b[1]) + abs(a[2] - b[2])

        non_bg = sum(1 for px in pixels if color_dist(px, bg) > 28)
        ink_ratio = non_bg / max(1, len(pixels))
        is_blank = ink_ratio < 0.004

        if is_blank:
            findings.append(
                {
                    "page": page_num,
                    "severity": "FAIL",
                    "rule": "blank_page",
                    "detail": f"第 {page_num} 页几乎为空白（有效像素占比 {ink_ratio:.4f}），疑似多余分页或空白尾页",
                }
            )

        # Edge text clipping heuristic:
        # Look for high-frequency ink transitions (characteristic of clipped glyph strokes, NOT solid decorative bars)
        # along a very thin outer edge strip (within 4px of border on the thumbnail).
        margin_px = 4
        if tw > 40 and th > 40 and not is_blank:
            # Skip solid decorative accent bars by counting sharp color transitions along each edge line
            def edge_transitions(coords: list[tuple[int, int]]) -> int:
                transitions = 0
                prev_px = thumb.getpixel(coords[0])
                for pt in coords[1:]:
                    cur_px = thumb.getpixel(pt)
                    if color_dist(cur_px, prev_px) > 90:
                        transitions += 1
                    prev_px = cur_px
                return transitions

            right_t = edge_transitions([(tw - 2, y) for y in range(margin_px, th - margin_px)])
            bottom_t = edge_transitions([(x, th - 2) for x in range(margin_px, tw - margin_px)])
            # For Word/Excel (white page margins), any busy stroke cluster on the absolute right/bottom edge signals clipping
            threshold = 12 if src_ext in (".docx", ".xlsx", ".pdf") else 18
            if right_t >= threshold:
                findings.append(
                    {
                        "page": page_num,
                        "severity": "WARN",
                        "rule": "edge_text_clipping",
                        "detail": f"第 {page_num} 页右边缘检测到高频像素跳变（{right_t} 次），疑似表格或文字贴边截断，请用 read 核查该页图片",
                    }
                )
            if bottom_t >= threshold:
                findings.append(
                    {
                        "page": page_num,
                        "severity": "WARN",
                        "rule": "edge_text_clipping",
                        "detail": f"第 {page_num} 页底边缘检测到高频像素跳变（{bottom_t} 次），疑似内容贴底溢出，请用 read 核查该页图片",
                    }
                )

        metrics = {
            "page": page_num,
            "path": str(img_path),
            "width": w,
            "height": h,
            "ink_ratio": round(ink_ratio, 4),
            "is_blank": is_blank,
        }
        return metrics, findings


def _build_contact_sheet(page_paths: list[Path], out_path: Path) -> Path | None:
    if not page_paths:
        return None
    try:
        from PIL import Image, ImageDraw  # type: ignore[import-not-found]
    except ImportError:
        return None

    thumbs: list[Any] = []
    target_w = 560
    for p in page_paths:
        with Image.open(p) as raw:
            im = raw.convert("RGB")
            ratio = target_w / max(1, im.width)
            th = max(120, int(round(im.height * ratio)))
            thumbs.append(im.resize((target_w, th)))

    cols = 2 if len(thumbs) <= 4 else 3
    rows = int(math.ceil(len(thumbs) / cols))
    cell_h = max(im.height for im in thumbs)
    pad = 24
    label_h = 26
    sheet_w = pad + cols * (target_w + pad)
    sheet_h = pad + rows * (cell_h + label_h + pad)

    canvas = Image.new("RGB", (sheet_w, sheet_h), (241, 245, 249))
    draw = ImageDraw.Draw(canvas)
    for idx, im in enumerate(thumbs):
        r, c = divmod(idx, cols)
        x = pad + c * (target_w + pad)
        y = pad + r * (cell_h + label_h + pad)
        draw.rectangle([x - 2, y + label_h - 2, x + im.width + 1, y + label_h + im.height + 1], outline=(148, 163, 184), width=2)
        draw.text((x + 4, y + 4), f"Page {idx + 1}", fill=(30, 41, 59))
        canvas.paste(im, (x, y + label_h))

    canvas.save(out_path, format="PNG", optimize=True)
    return out_path


def run_qa(
    src_path: Path,
    out_dir: Path,
    dpi: int = 150,
    max_pages: int = 30,
    expected_pages: int | None = None,
) -> dict[str, Any]:
    src = src_path.resolve()
    if not src.is_file():
        raise FileNotFoundError(f"Input file not found: {src}")

    out_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = _convert_to_pdf(src, out_dir)
    page_pngs = _render_pdf_pages(pdf_path, out_dir, dpi=dpi, max_pages=max_pages)
    page_texts = _extract_pdf_page_texts(pdf_path)

    findings: list[dict[str, Any]] = []
    page_metrics: list[dict[str, Any]] = []
    page_count = max(len(page_pngs), len(page_texts))

    if page_count == 0:
        findings.append(
            {
                "page": 0,
                "severity": "FAIL",
                "rule": "zero_pages",
                "detail": "未能渲染出任何页面，请检查文档是否损坏或依赖工具（soffice/pdftoppm）是否可用",
            }
        )

    if expected_pages is not None and page_count != expected_pages:
        findings.append(
            {
                "page": 0,
                "severity": "WARN",
                "rule": "page_count_mismatch",
                "detail": f"实际渲染页数 {page_count} 与预期 {expected_pages} 不一致（可能出现内容溢页或空白尾页）",
            }
        )

    # Text-level checks across every page
    for idx, txt in enumerate(page_texts, start=1):
        for m in FORMULA_ERROR_RE.finditer(txt):
            findings.append(
                {
                    "page": idx,
                    "severity": "FAIL",
                    "rule": "formula_error_text",
                    "detail": f"第 {idx} 页出现公式错误字样：{m.group(0)}",
                }
            )
            break
        if HASH_OVERFLOW_RE.search(txt):
            findings.append(
                {
                    "page": idx,
                    "severity": "FAIL",
                    "rule": "column_overflow_hashes",
                    "detail": f"第 {idx} 页出现 '###'，疑似 Excel 列宽不足导致数值无法显示",
                }
            )
        pm = PLACEHOLDER_RE.search(txt)
        if pm:
            findings.append(
                {
                    "page": idx,
                    "severity": "FAIL",
                    "rule": "unfinished_placeholder",
                    "detail": f"第 {idx} 页残留未替换占位符：{pm.group(0)}",
                }
            )
        if "\ufffd" in txt:
            findings.append(
                {
                    "page": idx,
                    "severity": "FAIL",
                    "rule": "garbled_replacement_char",
                    "detail": f"第 {idx} 页包含 Unicode 替换字符 (\\ufffd)，疑似乱码或编码错误",
                }
            )

    # Visual image checks
    for idx, png in enumerate(page_pngs, start=1):
        metrics, img_findings = _analyze_page_image(png, idx, src.suffix.lower())
        page_metrics.append(metrics)
        findings.extend(img_findings)

    contact_sheet = _build_contact_sheet(page_pngs, out_dir / "contact_sheet.png")

    has_fail = any(f["severity"] == "FAIL" for f in findings)
    has_warn = any(f["severity"] == "WARN" for f in findings)
    verdict = "FAIL" if has_fail else ("WARN" if has_warn else "PASS")

    return {
        "ok": not has_fail,
        "verdict": verdict,
        "source_file": str(src),
        "pdf_path": str(pdf_path),
        "page_count": page_count,
        "rendered_pages": [str(p) for p in page_pngs],
        "contact_sheet": str(contact_sheet) if contact_sheet else None,
        "findings": findings,
        "page_metrics": page_metrics,
    }


def _make_minimal_docx(path: Path, body_text: str) -> None:
    from xml.sax.saxutils import escape as xe

    doc_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body><w:p><w:r><w:t>{xe(body_text)}</w:t></w:r></w:p><w:sectPr/></w:body>"
        "</w:document>"
    )
    ct = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        "</Types>"
    )
    rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        "</Relationships>"
    )
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", ct)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("word/document.xml", doc_xml)


def run_selftest() -> dict[str, Any]:
    checks_passed = 0
    checks_failed = 0
    details: list[str] = []

    if not _find_tool(("soffice", "libreoffice")):
        return {
            "ok": True,
            "checks_passed": 0,
            "checks_failed": 0,
            "details": ["soffice not installed in this environment; skipped live render check"],
        }

    with tempfile.TemporaryDirectory(prefix="astmora_qa_self_") as td:
        tdir = Path(td)
        clean_docx = tdir / "clean.docx"
        _make_minimal_docx(clean_docx, "2026 Q4 Executive Summary: Revenue grew 34.2% YoY with zero defects.")
        clean_rep = run_qa(clean_docx, tdir / "out_clean", dpi=110)
        if clean_rep["ok"] and clean_rep["verdict"] == "PASS" and clean_rep["page_count"] == 1:
            checks_passed += 1
        else:
            checks_failed += 1
            details.append(f"clean doc did not PASS: {clean_rep}")

        flawed_docx = tdir / "flawed.docx"
        _make_minimal_docx(flawed_docx, "Draft Revenue: {{REVENUE_PLACEHOLDER}} | Error: #DIV/0! | Overflow: ####")
        flawed_rep = run_qa(flawed_docx, tdir / "out_flawed", dpi=110)
        rules = {f["rule"] for f in flawed_rep["findings"]}
        expected_rules = {"formula_error_text", "column_overflow_hashes", "unfinished_placeholder"}
        if not flawed_rep["ok"] and expected_rules.issubset(rules):
            checks_passed += 1
        else:
            checks_failed += 1
            details.append(f"flawed doc missing expected rules {expected_rules}: got {rules}")

    return {
        "ok": checks_failed == 0,
        "checks_passed": checks_passed,
        "checks_failed": checks_failed,
        "details": details,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Render Office/PDF deliverables to PNG and run automated layout QA")
    ap.add_argument("file", nargs="?", help="Path to .pptx, .docx, .xlsx, or .pdf file")
    ap.add_argument("--out-dir", default="_office_qa", help="Directory to store rendered PDF, PNGs, and contact sheet")
    ap.add_argument("--dpi", type=int, default=150, help="Rasterization DPI (default: 150)")
    ap.add_argument("--max-pages", type=int, default=30, help="Maximum pages to render (default: 30)")
    ap.add_argument("--expected-pages", type=int, default=None, help="Optional expected page/slide count")
    ap.add_argument("--json", action="store_true", help="Emit JSON verdict")
    ap.add_argument("--selftest", action="store_true", help="Run built-in self-test")
    args = ap.parse_args(argv)

    if args.selftest:
        rep = run_selftest()
        print(json.dumps(rep, ensure_ascii=False, indent=2))
        return 0 if rep["ok"] else 1

    if not args.file:
        ap.error("file path is required (or pass --selftest)")

    report = run_qa(
        Path(args.file),
        Path(args.out_dir),
        dpi=args.dpi,
        max_pages=args.max_pages,
        expected_pages=args.expected_pages,
    )
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"VERDICT: {report['verdict']} ({report['page_count']} pages) | contact_sheet={report['contact_sheet']}")
        for f in report["findings"]:
            print(f"  [{f['severity']}] p.{f['page']} {f['rule']}: {f['detail']}")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
