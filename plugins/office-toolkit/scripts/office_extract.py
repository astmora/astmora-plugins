#!/usr/bin/env python3
"""office_extract.py - deterministic multi-format office document -> Markdown/text extractor.

Design goal: always produce something. Every backend is optional and probed at
runtime; when the preferred library is missing the script falls back to a
built-in raw-OOXML / pdftotext path instead of failing.

Backends (auto-selected, first available wins):
  PDF   : pdftotext (CLI) -> pypdf -> pdfplumber -> raw (empty + warning)
  DOCX  : python-docx  -> raw OOXML
  XLSX  : openpyxl     -> raw OOXML
  PPTX  : python-pptx  -> raw OOXML
  TXT   : charset detection (utf-8-sig / utf-8 / gb18030 / latin-1)

Usage:
  python3 office_extract.py <file>                 # text to stdout
  python3 office_extract.py <file> -o out.md        # write to file
  python3 office_extract.py <file> --json           # JSON metadata + text
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET


def _ln(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _has(mod: str) -> bool:
    try:
        import importlib.util

        return importlib.util.find_spec(mod) is not None
    except Exception:  # noqa: BLE001
        return False


# ---------------------------------------------------------------- PDF -----
def extract_pdf(path: Path) -> tuple[str, str]:
    if shutil.which("pdftotext"):
        try:
            res = subprocess.run(
                ["pdftotext", "-layout", "-enc", "UTF-8", str(path), "-"],
                capture_output=True, text=True, timeout=120,
            )
            if res.returncode == 0:
                return res.stdout, "pdftotext"
        except Exception:  # noqa: BLE001
            pass
    if _has("pypdf"):
        try:
            from pypdf import PdfReader

            reader = PdfReader(str(path))
            return "\n\n".join((p.extract_text() or "") for p in reader.pages), "pypdf"
        except Exception:  # noqa: BLE001
            pass
    if _has("pdfplumber"):
        try:
            import pdfplumber

            with pdfplumber.open(str(path)) as pdf:
                return "\n\n".join((p.extract_text() or "") for p in pdf.pages), "pdfplumber"
        except Exception:  # noqa: BLE001
            pass
    return "", "none"


# --------------------------------------------------------------- DOCX -----
def extract_docx(path: Path) -> tuple[str, str]:
    if _has("docx"):
        try:
            import docx

            d = docx.Document(str(path))
            out = []
            for p in d.paragraphs:
                style = (p.style.name if p.style is not None else "") or ""
                style_id = (p.style.style_id if p.style is not None else "") or ""
                text = p.text.strip()
                if not text:
                    continue
                sl = style.lower()
                if sl.startswith("heading"):
                    lvl = "".join(ch for ch in style if ch.isdigit()) or "1"
                    out.append("#" * min(int(lvl), 6) + " " + text)
                elif sl == "title" or style_id == "Title":
                    out.append("# " + text)
                elif sl == "subtitle" or style_id == "Subtitle":
                    out.append("## " + text)
                elif sl.startswith("list") or style_id.startswith("List"):
                    out.append("- " + text)
                else:
                    out.append(text)
            for t in d.tables:
                out.append(_md_table([[c.text.strip() for c in r.cells] for r in t.rows]))
            return "\n\n".join(out), "python-docx"
        except Exception:  # noqa: BLE001
            pass
    with zipfile.ZipFile(path) as zf:
        root = ET.fromstring(zf.read("word/document.xml"))
    body = next((e for e in root.iter() if _ln(e.tag) == "body"), root)
    out = []
    for el in body:
        if _ln(el.tag) == "p":
            text = "".join(t.text or "" for t in el.iter() if _ln(t.tag) == "t").strip()
            if text:
                out.append(text)
        elif _ln(el.tag) == "tbl":
            rows = []
            for tr in el.iter():
                if _ln(tr.tag) != "tr":
                    continue
                cells = []
                for tc in tr:
                    if _ln(tc.tag) != "tc":
                        continue
                    cells.append("".join(t.text or "" for t in tc.iter() if _ln(t.tag) == "t").strip())
                if cells:
                    rows.append(cells)
            out.append(_md_table(rows))
    return "\n\n".join(out), "raw-ooxml"


# --------------------------------------------------------------- XLSX -----
def extract_xlsx(path: Path) -> tuple[str, str]:
    if _has("openpyxl"):
        try:
            import openpyxl

            wb = openpyxl.load_workbook(str(path), read_only=True, data_only=True)
            out = []
            for ws in wb.worksheets:
                rows = []
                for row in ws.iter_rows(values_only=True):
                    rows.append(["" if v is None else str(v) for v in row])
                out.append(f"## Sheet: {ws.title}\n")
                out.append(_md_table(rows))
            wb.close()
            return "\n\n".join(out), "openpyxl"
        except Exception:  # noqa: BLE001
            pass
    with zipfile.ZipFile(path) as zf:
        shared = []
        if "xl/sharedStrings.xml" in zf.namelist():
            sroot = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in sroot.iter():
                if _ln(si.tag) == "si":
                    shared.append("".join(t.text or "" for t in si.iter() if _ln(t.tag) == "t"))
        wb = ET.fromstring(zf.read("xl/workbook.xml"))
        names = [e.get("name") or "" for e in wb.iter() if _ln(e.tag) == "sheet"]
        out = []
        for idx, sf in enumerate(sorted(n for n in zf.namelist() if re.match(r"xl/worksheets/sheet\d+\.xml$", n))):
            sr = ET.fromstring(zf.read(sf))
            grid: dict[str, str] = {}
            for c in sr.iter():
                if _ln(c.tag) != "c":
                    continue
                ref = c.get("r") or ""
                col = re.match(r"([A-Z]+)", ref)
                if not col:
                    continue
                ctype = c.get("t")
                val = ""
                if ctype == "s":
                    v = next((x.text for x in c if _ln(x.tag) == "v"), None)
                    val = shared[int(v)] if v and v.isdigit() and int(v) < len(shared) else ""
                elif ctype == "inlineStr":
                    val = "".join(t.text or "" for t in c.iter() if _ln(t.tag) == "t")
                else:
                    v = next((x.text for x in c if _ln(x.tag) == "v"), None)
                    val = v or ""
                grid[col.group(1)] = val
            if grid:
                maxcol = max((_col_idx(k) for k in grid), default=0)
                maxrow = max((int(re.sub(r"[A-Z]", "", k) or 0) for k in grid), default=0)
                rows = []
                for rn in range(1, maxrow + 1):
                    rows.append([grid.get(_col_name(ci), "") for ci in range(1, maxcol + 1)])
                out.append(f"## Sheet: {names[idx] if idx < len(names) else sf}\n")
                out.append(_md_table(rows))
    return "\n\n".join(out), "raw-ooxml"


def _col_idx(letters: str) -> int:
    n = 0
    for ch in letters:
        n = n * 26 + (ord(ch) - 64)
    return n


def _col_name(idx: int) -> str:
    s = ""
    while idx > 0:
        idx, rem = divmod(idx - 1, 26)
        s = chr(65 + rem) + s
    return s


# --------------------------------------------------------------- PPTX -----
def extract_pptx(path: Path) -> tuple[str, str]:
    if _has("pptx"):
        try:
            from pptx import Presentation

            prs = Presentation(str(path))
            out = []
            for i, slide in enumerate(prs.slides, 1):
                out.append(f"## Slide {i}")
                title = None
                title_shape = None
                try:
                    title_shape = slide.shapes.title
                except Exception:  # noqa: BLE001
                    title_shape = None
                for shape in slide.shapes:
                    if not shape.has_text_frame:
                        continue
                    txt = shape.text_frame.text.strip()
                    if not txt:
                        continue
                    if title is None and title_shape is not None and shape == title_shape:
                        title = txt
                        continue
                    for line in txt.splitlines():
                        if line.strip():
                            out.append(f"- {line.strip()}")
                if title:
                    out.insert(len(out) - 1, f"# {title}") if len(out) > 1 else out.append(f"# {title}")
            return "\n".join(out), "python-pptx"
        except Exception:  # noqa: BLE001
            pass
    with zipfile.ZipFile(path) as zf:
        slides = sorted(n for n in zf.namelist() if re.match(r"ppt/slides/slide\d+\.xml$", n))
        out = []
        for i, sp in enumerate(slides, 1):
            out.append(f"## Slide {i}")
            sroot = ET.fromstring(zf.read(sp))
            for p_el in sroot.iter():
                if _ln(p_el.tag) != "p":
                    continue
                line = "".join(t.text or "" for t in p_el.iter() if _ln(t.tag) == "t").strip()
                if line:
                    out.append(f"- {line}")
    return "\n".join(out), "raw-ooxml"


# ---------------------------------------------------------------- TXT -----
def extract_text(path: Path) -> tuple[str, str]:
    raw = path.read_bytes()
    for enc in ("utf-8-sig", "utf-8", "gb18030", "latin-1"):
        try:
            return raw.decode(enc), f"decode:{enc}"
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace"), "decode:replace"


def _md_table(rows: list[list[str]]) -> str:
    rows = [r for r in rows if any(str(c).strip() for c in r)]
    if not rows:
        return ""
    width = max(len(r) for r in rows)
    norm = [[str(c).replace("|", "\\|").replace("\n", " ") for c in r] + [""] * (width - len(r)) for r in rows]
    head, body = norm[0], norm[1:]
    out = ["| " + " | ".join(head) + " |", "| " + " | ".join(["---"] * width) + " |"]
    for r in body:
        out.append("| " + " | ".join(r) + " |")
    return "\n".join(out)


def extract(path: Path) -> dict:
    if not path.exists():
        return {"ok": False, "error": f"file not found: {path}"}
    data = path.read_bytes()[:4096]
    ext = path.suffix.lower()
    if data.startswith(b"%PDF-"):
        text, backend = extract_pdf(path)
        kind = "pdf"
    elif data.startswith(b"PK\x03\x04"):
        try:
            with zipfile.ZipFile(path) as zf:
                names = zf.namelist()
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": f"bad zip: {exc}"}
        if "word/document.xml" in names:
            kind, (text, backend) = "docx", extract_docx(path)
        elif "xl/workbook.xml" in names:
            kind, (text, backend) = "xlsx", extract_xlsx(path)
        elif "ppt/presentation.xml" in names:
            kind, (text, backend) = "pptx", extract_pptx(path)
        else:
            kind, text, backend = "zip", "", "none"
    else:
        kind = ext.lstrip(".") or "text"
        text, backend = extract_text(path)
    return {
        "ok": True,
        "path": str(path),
        "kind": kind,
        "backend": backend,
        "chars": len(text),
        "lines": text.count("\n") + 1 if text else 0,
        "est_tokens": int(len(text) / 3.2) + 1,
        "text": text,
    }


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description="office document -> text/markdown extractor")
    ap.add_argument("path")
    ap.add_argument("-o", "--output", help="write to file instead of stdout")
    ap.add_argument("--json", action="store_true", help="emit JSON metadata + text")
    args = ap.parse_args(argv)
    res = extract(Path(args.path))
    if not res.get("ok"):
        print(json.dumps(res, ensure_ascii=False))
        return 1
    text = res.pop("text")
    if args.output:
        Path(args.output).write_text(text, encoding="utf-8")
        meta = {k: v for k, v in res.items()}
        meta["output"] = args.output
        print(json.dumps(meta, ensure_ascii=False, indent=2))
    elif args.json:
        res["text"] = text
        print(json.dumps(res, ensure_ascii=False, indent=2))
    else:
        sys.stdout.write(text)
        if text and not text.endswith("\n"):
            sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
