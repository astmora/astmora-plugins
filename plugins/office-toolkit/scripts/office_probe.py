#!/usr/bin/env python3
"""office_probe.py - zero-dependency structural probe for PDF/Word/Excel/PPT files.

Read-only fact collection: sniffs the real container format, counts structural
units, and emits a JSON contract so an agent can pick the right extraction
tool instead of guessing. Never modifies the inspected file.

Usage:
  python3 office_probe.py <file> [...]   # probe one or more files (JSON out)
  python3 office_probe.py --selftest      # synthesize samples and self-assert
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

MAX_READ = 64 * 1024 * 1024

SOFT_LIB_HINTS = {
    "markitdown": "one-shot multi-format -> Markdown (pip install 'markitdown[all]')",
    "pdfplumber": "PDF text + table extraction (pip install pdfplumber)",
    "pypdf": "fast pure-python PDF page/text read (pip install pypdf)",
    "openpyxl": "xlsx read/write (pip install openpyxl)",
    "docx": "python-docx .docx read/write (pip install python-docx)",
    "pptx": "python-pptx .pptx read/write (pip install python-pptx)",
    "xlrd": "legacy .xls read (pip install xlrd)",
}


def _localname(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _read_head_tail(path: Path) -> bytes:
    size = path.stat().st_size
    if size <= MAX_READ:
        return path.read_bytes()
    with path.open("rb") as fh:
        head = fh.read(MAX_READ // 2)
        fh.seek(-(MAX_READ // 2), 2)
        return head + b"\n<<astmora:truncated>>\n" + fh.read(MAX_READ // 2)


def sniff_type(head: bytes) -> str:
    if head.startswith(b"%PDF-"):
        return "pdf"
    if head.startswith(b"PK\x03\x04"):
        return "zip"
    if head.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        return "ole2"
    if head.startswith(b"\x89PNG"):
        return "image"
    if head.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if head.startswith(b"GIF8"):
        return "gif"
    if head.startswith(b"RIFF") and head[8:12] == b"WEBP":
        return "webp"
    return "text"


def zip_kind(names: list[str]) -> str:
    if "word/document.xml" in names:
        return "docx"
    if "xl/workbook.xml" in names:
        return "xlsx"
    if "ppt/presentation.xml" in names:
        return "pptx"
    if "mimetype" in names and "content.xml" in names:
        return "odt"
    return "zip"


def _xml_text(root: ET.Element, wanted: str) -> list[str]:
    out = []
    for el in root.iter():
        if _localname(el.tag) == wanted and el.text:
            out.append(el.text)
    return out


def _has_module(name: str) -> bool:
    try:
        import importlib.util

        return importlib.util.find_spec(name) is not None
    except Exception:  # noqa: BLE001
        return False


def probe_pdf(data: bytes) -> dict:
    warnings: list[str] = []
    header = data[:8].decode("latin-1", "replace").strip()
    page_hits = re.findall(rb"/Type\s*/Page(?![s])", data)
    count_hits = [int(m) for m in re.findall(rb"/Type\s*/Pages\b[^>]*?/Count\s+(\d+)", data)]
    if page_hits:
        pages = len(page_hits)
        page_confidence = "counted" if not count_hits else "counted+crosschecked"
    elif count_hits:
        pages = max(count_hits)
        page_confidence = "from_pages_count"
    else:
        pages = 0
        page_confidence = "unknown"
        warnings.append("PDF 结构无法判定：可能使用了压缩对象流(xref stream)，请用 pdfplumber/pypdf 复核页数")
    encrypted = b"/Encrypt" in data
    has_font = b"/Font" in data
    has_image = b"/Image" in data or b"/DCTDecode" in data
    if encrypted:
        warnings.append("PDF 已加密：pdfplumber.open(path, password=...) 或先 qpdf 解密")
    if not has_font:
        warnings.append("PDF 无字体对象：疑似扫描件/图片型 PDF，纯文本抽取会得到空，需先 OCR")
    elif has_image:
        warnings.append("PDF 含图片与文字：可能是图文混排，文本抽取会丢失图内信息，必要时 OCR 补齐")
    if page_confidence == "unknown":
        warnings.append("页数未知：验收时不要假设页数，请先用 pdfplumber 读取")
    producer = ""
    m = re.search(rb"/Producer\s*\(([^)]{0,120})\)", data)
    if m:
        producer = m.group(1).decode("latin-1", "replace")
    return {
        "container": "pdf",
        "pdf_version": header,
        "pages": pages,
        "page_confidence": page_confidence,
        "encrypted": encrypted,
        "has_font_object": has_font,
        "has_images": has_image,
        "producer": producer,
        "warnings": warnings,
        "recommended_tool": "pdfplumber (tables/text) | pypdf (fast page walk) | markitdown (to Markdown)",
    }


def _probe_docx(zf: zipfile.ZipFile) -> tuple[dict, list[str]]:
    warnings: list[str] = []
    root = ET.fromstring(zf.read("word/document.xml"))
    body = None
    for el in root.iter():
        if _localname(el.tag) == "body":
            body = el
            break
    all_paras = [e for e in root.iter() if _localname(e.tag) == "p"]
    body_paras = [e for e in (body if body is not None else []) if _localname(e.tag) == "p"]
    tables = [e for e in root.iter() if _localname(e.tag) == "tbl"]
    cells = [e for e in root.iter() if _localname(e.tag) == "tc"]
    texts = _xml_text(root, "t")
    drawings = sum(1 for e in root.iter() if _localname(e.tag) in ("drawing", "pict"))
    media = [n for n in zf.namelist() if n.startswith("word/media/")]
    full = "".join(texts)
    info = {
        "container": "docx",
        "paragraphs": len(body_paras),
        "paragraphs_total": len(all_paras),
        "tables": len(tables),
        "table_cells": len(cells),
        "images": len(media),
        "drawing_nodes": drawings,
        "text_chars": len(full),
        "text_preview": full[:400],
    }
    if not all_paras:
        warnings.append("docx 无段落节点：空文档或内容仅在页眉页脚/文本框中")
    if tables:
        warnings.append(f"docx 含 {len(tables)} 个表格：纯文本抽取会丢表格结构，需 python-docx 按表遍历或 markitdown 转 Markdown")
    if media:
        warnings.append(f"docx 内嵌 {len(media)} 张图片：文本抽取不含图内文字，必要时 OCR")
    if drawings and not media:
        warnings.append("docx 含 drawing 节点但无 word/media：可能是外链图片或 SmartArt")
    info["recommended_tool"] = "markitdown (快速转 Markdown) | python-docx (结构化遍历段落/表格) | pdfplumber (若需统一 PDF 路径)"
    return info, warnings


def _probe_xlsx(zf: zipfile.ZipFile) -> tuple[dict, list[str]]:
    warnings: list[str] = []
    wb = ET.fromstring(zf.read("xl/workbook.xml"))
    sheets = []
    for el in wb.iter():
        if _localname(el.tag) == "sheet":
            sheets.append(el.get("name") or "")
    sheet_files = sorted(n for n in zf.namelist() if re.match(r"xl/worksheets/sheet\d+\.xml$", n))
    dims, rows, formulas, cells = [], 0, 0, 0
    for sf in sheet_files:
        try:
            sr = ET.fromstring(zf.read(sf))
        except Exception as exc:  # noqa: BLE001
            warnings.append(f"工作表 {sf} 解析失败: {exc}")
            continue
        rows += sum(1 for e in sr.iter() if _localname(e.tag) == "row")
        cells += sum(1 for e in sr.iter() if _localname(e.tag) == "c")
        formulas += sum(1 for e in sr.iter() if _localname(e.tag) == "f")
        for e in sr.iter():
            if _localname(e.tag) == "dimension" and e.get("ref"):
                dims.append(e.get("ref"))
    shared = 0
    if "xl/sharedStrings.xml" in zf.namelist():
        sroot = ET.fromstring(zf.read("xl/sharedStrings.xml"))
        shared = sum(1 for e in sroot.iter() if _localname(e.tag) == "si")
    info = {
        "container": "xlsx",
        "sheets": sheets,
        "sheet_count": len(sheets),
        "total_rows": rows,
        "total_cells": cells,
        "formula_cells": formulas,
        "shared_strings": shared,
        "dimensions": dims[:20],
    }
    if formulas:
        warnings.append(f"xlsx 含 {formulas} 个公式单元格：openpyxl 默认读到公式串而非计算值，需 data_only=True 读缓存值(须由 Excel/LibreOffice 计算写入)")
    if len(sheets) > 1:
        warnings.append(f"多工作表({len(sheets)})：必须显式指定 sheet 名，勿默认取第一张")
    info["recommended_tool"] = "openpyxl (read_only + data_only) | markitdown (快速转 Markdown)"
    return info, warnings


def _probe_pptx(zf: zipfile.ZipFile) -> tuple[dict, list[str]]:
    warnings: list[str] = []
    slides = sorted(n for n in zf.namelist() if re.match(r"ppt/slides/slide\d+\.xml$", n))
    titles, all_text, parse_fail = [], [], 0
    for sp in slides:
        try:
            sroot = ET.fromstring(zf.read(sp))
        except Exception as exc:  # noqa: BLE001
            parse_fail += 1
            warnings.append(f"幻灯片 {sp} 解析失败: {exc}")
            continue
        t = _xml_text(sroot, "t")
        all_text.extend(t)
        if t:
            titles.append(t[0][:80])
    media = [n for n in zf.namelist() if n.startswith("ppt/media/")]
    notes = [n for n in zf.namelist() if re.match(r"ppt/notesSlides/notesSlide\d+\.xml$", n)]
    info = {
        "container": "pptx",
        "slides": len(slides),
        "slide_titles": titles[:30],
        "notes_slides": len(notes),
        "images": len(media),
        "text_chars": len("".join(all_text)),
        "slide_parse_failures": parse_fail,
    }
    if notes:
        warnings.append(f"pptx 含 {len(notes)} 页备注：常规转换会丢弃备注，抽取讲稿需单独读 ppt/notesSlides/")
    if media:
        warnings.append(f"pptx 内嵌 {len(media)} 张图片：版面信息不在文本流中，需要渲染出图才能做视觉质检")
    info["recommended_tool"] = "python-pptx (逐页遍历形状/备注) | markitdown (快速转 Markdown) | LibreOffice 转 PDF 后走 pdfplumber"
    return info, warnings


def probe_ooxml(path: Path, kind: str) -> dict:
    warnings: list[str] = []
    try:
        zf = zipfile.ZipFile(path)
    except Exception as exc:  # noqa: BLE001
        return {
            "container": kind,
            "error": f"无法打开 OOXML 容器: {exc}",
            "warnings": ["文件损坏或不是有效 OOXML 包"],
            "recommended_tool": "先尝试 `soffice --headless --convert-to` 修复",
        }
    with zf:
        info: dict = {"container": kind, "zip_entries": len(zf.namelist())}
        try:
            if kind == "docx":
                info, w = _probe_docx(zf)
            elif kind == "xlsx":
                info, w = _probe_xlsx(zf)
            elif kind == "pptx":
                info, w = _probe_pptx(zf)
            else:
                w = []
        except KeyError as exc:
            return {
                "container": kind,
                "error": f"缺少 OOXML 关键部件: {exc}",
                "warnings": ["非标准文档结构"],
                "recommended_tool": "LibreOffice headless 转换后重试",
            }
        except ET.ParseError as exc:
            return {
                "container": kind,
                "error": f"XML 解析失败: {exc}",
                "warnings": ["文档 XML 可能损坏"],
                "recommended_tool": "LibreOffice headless 转换后重试",
            }
        warnings.extend(w)
        if info.get("text_chars", 0) == 0 and kind in ("docx", "pptx"):
            warnings.append("未抽取到任何文本：可能是纯图片文档或加密，需 OCR")
        info["warnings"] = warnings
        return info


def probe_legacy() -> dict:
    return {
        "container": "ole2",
        "legacy_office": True,
        "warnings": [
            "旧版 OLE2 复合文档(.doc/.xls/.ppt 97-2003)：openpyxl/python-docx/python-pptx 均不直接支持",
            "优先 `soffice --headless --convert-to docx|xlsx|pptx` 或 `markitdown[xls]` 转换后再处理",
        ],
        "recommended_tool": "LibreOffice headless 转换 | markitdown[xls] (仅 xls)",
    }


def probe_text(path: Path) -> dict:
    raw = path.read_bytes()[:200000]
    enc = "utf-8"
    for cand in ("utf-8-sig", "utf-8", "gb18030", "latin-1"):
        try:
            raw.decode(cand)
            enc = cand
            break
        except UnicodeDecodeError:
            continue
    text = raw.decode(enc, "replace")
    lines = text.splitlines()
    return {
        "container": "text",
        "encoding": enc,
        "lines": len(lines),
        "text_chars": len(text),
        "text_preview": text[:400],
        "warnings": ["纯文本文件：若用户期望的是办公格式，需先确认源文件类型是否正确"],
        "recommended_tool": "直接读取；表格类 CSV 建议 csv.Sniffer 或 pandas",
    }


def probe_image() -> dict:
    return {
        "container": "image",
        "warnings": ["图片文件：如需文字请走 OCR；如需版面请用图像理解"],
        "recommended_tool": "OCR (tesseract) | 多模态视觉理解",
    }


def probe(path: Path) -> dict:
    if not path.exists():
        return {"ok": False, "error": f"文件不存在: {path}"}
    if path.is_dir():
        return {"ok": False, "error": f"期望文件而非目录: {path}"}
    data = _read_head_tail(path)
    kind = sniff_type(data[:4096])
    result: dict = {"ok": True, "path": str(path), "size_bytes": path.stat().st_size}
    if kind == "pdf":
        result.update(probe_pdf(data))
    elif kind == "zip":
        names: list[str] = []
        try:
            with zipfile.ZipFile(path) as zf:
                names = zf.namelist()
        except zipfile.BadZipFile as exc:
            result.update({"container": "zip", "error": f"损坏的 zip 容器: {exc}",
                           "warnings": ["请用 LibreOffice 尝试修复"]})
        if names:
            result.update(probe_ooxml(path, zip_kind(names)))
    elif kind == "ole2":
        result.update(probe_legacy())
    elif kind in ("image", "jpeg", "gif", "webp"):
        result.update(probe_image())
    else:
        result.update(probe_text(path))
    chars = result.get("text_chars") or 0
    result["est_tokens"] = int(chars / 3.2) + 1
    result["available_libs"] = {name: _has_module(name) for name in SOFT_LIB_HINTS}
    result.setdefault("warnings", [])
    result["warning_count"] = len(result["warnings"])
    return result


def _selftest() -> int:
    import tempfile

    failures = []

    def check(label: str, cond: bool, detail: str = "") -> None:
        if not cond:
            failures.append(f"{label}: {detail}")

    with tempfile.TemporaryDirectory() as td:
        base = Path(td)
        docx = base / "t.docx"
        with zipfile.ZipFile(docx, "w") as zf:
            zf.writestr("word/document.xml",
                       '<w:document xmlns:w="x"><w:body>'
                       '<w:p><w:r><w:t>Hello Astmora</w:t></w:r></w:p>'
                       '<w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p>'
                       '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
                       '</w:body></w:document>')
        r = probe(docx)
        check("docx body paragraphs", r.get("paragraphs") == 2, str(r.get("paragraphs")))
        check("docx total paragraphs", r.get("paragraphs_total") == 3, str(r.get("paragraphs_total")))
        check("docx tables", r.get("tables") == 1, str(r.get("tables")))
        check("docx text", "Astmora" in r.get("text_preview", ""), r.get("text_preview", "")[:80])
        check("docx table warning", any("表格" in w for w in r.get("warnings", [])), str(r.get("warnings")))

        xlsx = base / "t.xlsx"
        with zipfile.ZipFile(xlsx, "w") as zf:
            zf.writestr("xl/workbook.xml",
                       '<workbook xmlns:r="r"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/>'
                       '<sheet name="Data" sheetId="2" r:id="rId2"/></sheets></workbook>')
            zf.writestr("xl/worksheets/sheet1.xml",
                        '<worksheet xmlns="x"><dimension ref="A1:B3"/><sheetData>'
                        '<row r="1"><c r="A1"><v>1</v></c></row>'
                        '<row r="2"><c r="A2"><f>SUM(B1:B2)</f></c></row>'
                        '</sheetData></worksheet>')
            zf.writestr("xl/sharedStrings.xml", '<sst xmlns="x"><si><t>name</t></si></sst>')
        r = probe(xlsx)
        check("xlsx sheets", r.get("sheet_count") == 2, str(r.get("sheets")))
        check("xlsx formulas", r.get("formula_cells") == 1, str(r.get("formula_cells")))
        check("xlsx formula warning", any("公式" in w for w in r.get("warnings", [])), str(r.get("warnings")))
        check("xlsx multi-sheet warning", any("工作表" in w for w in r.get("warnings", [])), str(r.get("warnings")))

        pptx = base / "t.pptx"
        with zipfile.ZipFile(pptx, "w") as zf:
            zf.writestr("ppt/presentation.xml", '<p:presentation xmlns:a="a"/>')
            zf.writestr("ppt/slides/slide1.xml",
                        '<p:sld xmlns:a="a" xmlns:p="p"><p:cSld><p:spTree><p:sp><p:txBody>'
                        '<a:p><a:r><a:t>Title One</a:t></a:r></a:p></p:txBody></p:sp>'
                        '</p:spTree></p:cSld></p:sld>')
            zf.writestr("ppt/slides/slide2.xml",
                        '<p:sld xmlns:a="a" xmlns:p="p"><p:cSld><p:spTree><p:sp><p:txBody>'
                        '<a:p><a:r><a:t>Title Two</a:t></a:r></a:p></p:txBody></p:sp>'
                        '</p:spTree></p:cSld></p:sld>')
        r = probe(pptx)
        check("pptx slides", r.get("slides") == 2, str(r.get("slides")))
        check("pptx title", (r.get("slide_titles") or [""])[0].startswith("Title"), str(r.get("slide_titles")))

        pdf = base / "t.pdf"
        pdf.write_bytes(b"%PDF-1.7\n1 0 obj<</Type /Catalog>>endobj\n"
                        b"2 0 obj<</Type /Pages /Count 2>>endobj\n"
                        b"3 0 obj<</Type /Page /Font<</F1 5 0 R>>>>endobj\n"
                        b"4 0 obj<</Type /Page /Font<</F1 5 0 R>>>>endobj\n"
                        b"trailer<</Root 1 0 R>>\n%%EOF\n")
        r = probe(pdf)
        check("pdf pages", r.get("pages") == 2, str(r.get("pages")))
        check("pdf not encrypted", r.get("encrypted") is False, str(r.get("encrypted")))
        check("pdf font detected", r.get("has_font_object") is True, str(r.get("has_font_object")))

        scanned = base / "scan.pdf"
        scanned.write_bytes(b"%PDF-1.4\n1 0 obj<</Type /Catalog>>endobj\n"
                            b"2 0 obj<</Type /Page /XObject<</Im 5 0 R>>>>endobj\n%%EOF\n")
        r = probe(scanned)
        check("scanned pdf warned", any("OCR" in w for w in r.get("warnings", [])), str(r.get("warnings")))

        enc_pdf = base / "enc.pdf"
        enc_pdf.write_bytes(b"%PDF-1.4\n1 0 obj<</Type /Catalog>>endobj\n/Encrypt 9 0 R\n%%EOF\n")
        r = probe(enc_pdf)
        check("encrypted pdf warned", any("加密" in w for w in r.get("warnings", [])), str(r.get("warnings")))

        txt = base / "a.txt"
        txt.write_bytes("标题\n值1,值2\n".encode("gb18030"))
        r = probe(txt)
        check("gb18030 encoding", r.get("encoding") == "gb18030", str(r.get("encoding")))

        missing = probe(base / "nope.pdf")
        check("missing file ok=False", missing.get("ok") is False, str(missing))

        legacy = base / "old.xls"
        legacy.write_bytes(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 64)
        r = probe(legacy)
        check("ole2 detected", r.get("container") == "ole2", str(r.get("container")))
        check("ole2 warning", any("OLE2" in w for w in r.get("warnings", [])), str(r.get("warnings")))

    summary = {
        "selftest": "office_probe",
        "checks_run": 21,
        "checks_failed": len(failures),
        "failures": failures,
        "ok": not failures,
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0 if not failures else 1


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description="PDF/Word/Excel/PPT 结构探针（只读）")
    ap.add_argument("paths", nargs="*", help="待探针文件路径")
    ap.add_argument("--selftest", action="store_true", help="运行内置自检（合成样本并断言）")
    args = ap.parse_args(argv)

    if args.selftest:
        return _selftest()
    if not args.paths:
        ap.print_help()
        return 2
    results = [probe(Path(p)) for p in args.paths]
    payload = results[0] if len(results) == 1 else {"ok": True, "count": len(results), "results": results}
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0 if all(r.get("ok") for r in results) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
