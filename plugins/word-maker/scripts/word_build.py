#!/usr/bin/env python3
"""word_build.py - Styled business Word (.docx) & optional PDF builder.

Uses python-docx when available for rich WordprocessingML layout (cover page,
EastAsia CJK font binding, keep_with_next headings, shaded callouts, KPI cards,
repeating table headers with cantSplit rows, and native PAGE/NUMPAGES footer
fields) and falls back cleanly to a pure-Python OOXML .docx writer when
python-docx is not installed.

Usage:
  python3 word_build.py spec.json -o report.docx [--pdf report.pdf] [--json]
  python3 word_build.py --list-themes
  python3 word_build.py --selftest
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape as xml_escape

THEMES: dict[str, dict[str, str]] = {
    "executive_report": {
        "label": "高管深蓝（经营分析/战略报告）",
        "primary": "1E3A5F",
        "accent": "D97706",
        "text": "111827",
        "muted": "4B5563",
        "border": "CBD5E1",
        "table_hdr_bg": "1E3A5F",
        "table_hdr_fg": "FFFFFF",
        "zebra_bg": "F8FAFC",
        "total_bg": "E2E8F0",
        "callout_info_bg": "EFF6FF",
        "callout_info_bdr": "2563EB",
        "callout_highlight_bg": "ECFDF5",
        "callout_highlight_bdr": "059669",
        "callout_warning_bg": "FFFBEB",
        "callout_warning_bdr": "D97706",
        "callout_risk_bg": "FEF2F2",
        "callout_risk_bdr": "DC2626",
        "font_latin": "Calibri",
        "font_cjk": "HarmonyOS Sans SC",
    },
    "emerald_proposal": {
        "label": "墨绿雅致（产品企划/项目方案）",
        "primary": "14533E",
        "accent": "0D9488",
        "text": "111827",
        "muted": "4B5563",
        "border": "CBD9D3",
        "table_hdr_bg": "14533E",
        "table_hdr_fg": "FFFFFF",
        "zebra_bg": "F4F8F6",
        "total_bg": "D9EAE3",
        "callout_info_bg": "F0FDFA",
        "callout_info_bdr": "0D9488",
        "callout_highlight_bg": "ECFDF5",
        "callout_highlight_bdr": "14533E",
        "callout_warning_bg": "FFFBEB",
        "callout_warning_bdr": "D97706",
        "callout_risk_bg": "FEF2F2",
        "callout_risk_bdr": "DC2626",
        "font_latin": "Calibri",
        "font_cjk": "HarmonyOS Sans SC",
    },
    "legal_memo": {
        "label": "炭黑琥珀（合同审查/合规意见书）",
        "primary": "1F2937",
        "accent": "B45309",
        "text": "111827",
        "muted": "4B5563",
        "border": "D1D5DB",
        "table_hdr_bg": "1F2937",
        "table_hdr_fg": "FFFFFF",
        "zebra_bg": "F9FAFB",
        "total_bg": "E5E7EB",
        "callout_info_bg": "F3F4F6",
        "callout_info_bdr": "374151",
        "callout_highlight_bg": "ECFDF5",
        "callout_highlight_bdr": "047857",
        "callout_warning_bg": "FFFBEB",
        "callout_warning_bdr": "B45309",
        "callout_risk_bg": "FEF2F2",
        "callout_risk_bdr": "B91C1C",
        "font_latin": "Georgia",
        "font_cjk": "HarmonyOS Sans SC",
    },
    "clean_brief": {
        "label": "石板简约（周报/复盘/纪要）",
        "primary": "334155",
        "accent": "0284C7",
        "text": "0F172A",
        "muted": "64748B",
        "border": "E2E8F0",
        "table_hdr_bg": "334155",
        "table_hdr_fg": "FFFFFF",
        "zebra_bg": "F8FAFC",
        "total_bg": "E2E8F0",
        "callout_info_bg": "F0F9FF",
        "callout_info_bdr": "0284C7",
        "callout_highlight_bg": "ECFDF5",
        "callout_highlight_bdr": "059669",
        "callout_warning_bg": "FFFBEB",
        "callout_warning_bdr": "D97706",
        "callout_risk_bg": "FEF2F2",
        "callout_risk_bdr": "DC2626",
        "font_latin": "Segoe UI",
        "font_cjk": "HarmonyOS Sans SC",
    },
}

INLINE_TOKEN_RE = re.compile(r"(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)")


def _looks_numeric(s: str) -> bool:
    cleaned = s.strip().replace(",", "").replace("%", "").replace("¥", "").replace("$", "").replace("+", "").replace("-", "")
    if not cleaned:
        return False
    try:
        float(cleaned)
        return True
    except ValueError:
        return False


def _parse_inline_runs(text: str) -> list[tuple[str, bool, bool, bool]]:
    """Parse **bold**, *italic*, `code` spans -> list of (text, bold, italic, code)."""
    out: list[tuple[str, bool, bool, bool]] = []
    pos = 0
    for m in INLINE_TOKEN_RE.finditer(text):
        if m.start() > pos:
            out.append((text[pos : m.start()], False, False, False))
        tok = m.group(0)
        if tok.startswith("**") and tok.endswith("**"):
            out.append((tok[2:-2], True, False, False))
        elif tok.startswith("`") and tok.endswith("`"):
            out.append((tok[1:-1], False, False, True))
        elif tok.startswith("*") and tok.endswith("*"):
            out.append((tok[1:-1], False, True, False))
        pos = m.end()
    if pos < len(text):
        out.append((text[pos:], False, False, False))
    return out or [("", False, False, False)]


def _build_with_python_docx(
    spec: dict[str, Any],
    out_path: Path,
    theme: dict[str, str],
    base_dir: Path,
) -> dict[str, Any]:
    from docx import Document  # type: ignore[import-not-found]
    from docx.enum.table import WD_ALIGN_VERTICAL, WD_TABLE_ALIGNMENT  # type: ignore[import-not-found]
    from docx.enum.text import WD_ALIGN_PARAGRAPH  # type: ignore[import-not-found]
    from docx.oxml import OxmlElement, parse_xml  # type: ignore[import-not-found]
    from docx.oxml.ns import nsdecls, qn  # type: ignore[import-not-found]
    from docx.shared import Inches, Pt, RGBColor  # type: ignore[import-not-found]

    doc = Document()
    font_latin = str(spec.get("font_latin") or theme["font_latin"])
    font_cjk = str(spec.get("font_cjk") or theme["font_cjk"])

    def rgb(hex_str: str) -> RGBColor:
        h = hex_str.lstrip("#")
        return RGBColor(int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))

    def bind_run_font(run: Any, pt_size: float, color_hex: str, bold: bool = False, italic: bool = False, code: bool = False) -> None:
        run.bold = bold
        run.italic = italic
        run.font.size = Pt(pt_size)
        run.font.color.rgb = rgb(color_hex)
        fname = "Consolas" if code else font_latin
        run.font.name = fname
        rpr = run._r.get_or_add_rPr()
        rfonts = rpr.find(qn("w:rFonts"))
        if rfonts is None:
            rfonts = OxmlElement("w:rFonts")
            rpr.insert(0, rfonts)
        rfonts.set(qn("w:ascii"), fname)
        rfonts.set(qn("w:hAnsi"), fname)
        rfonts.set(qn("w:eastAsia"), "Consolas" if code else font_cjk)
        if code:
            shd = parse_xml(f'<w:shd {nsdecls("w")} w:fill="F1F5F9"/>')
            rpr.append(shd)

    def add_rich_runs(p: Any, text: str, pt_size: float = 10.5, color_hex: str | None = None) -> None:
        fg = color_hex or theme["text"]
        for seg, b, it, code in _parse_inline_runs(str(text)):
            r = p.add_run(seg)
            bind_run_font(r, pt_size - (0.5 if code else 0.0), theme["primary"] if code else fg, bold=b, italic=it, code=code)

    def set_cell_shading(cell: Any, fill_hex: str) -> None:
        tcpr = cell._tc.get_or_add_tcPr()
        tcpr.append(parse_xml(f'<w:shd {nsdecls("w")} w:val="clear" w:color="auto" w:fill="{fill_hex.lstrip("#")}"/>'))

    def set_cell_margins(cell: Any, top: int = 110, bottom: int = 110, left: int = 150, right: int = 150) -> None:
        tcpr = cell._tc.get_or_add_tcPr()
        tcpr.append(
            parse_xml(
                f'<w:tcMar {nsdecls("w")}>'
                f'<w:top w:w="{top}" w:type="dxa"/>'
                f'<w:bottom w:w="{bottom}" w:type="dxa"/>'
                f'<w:left w:w="{left}" w:type="dxa"/>'
                f'<w:right w:w="{right}" w:type="dxa"/>'
                f"</w:tcMar>"
            )
        )

    def set_cell_borders(cell: Any, top: str = "", bottom: str = "", left: str = "", right: str = "") -> None:
        parts = []
        for side, spec_str in (("top", top), ("bottom", bottom), ("left", left), ("right", right)):
            if spec_str:
                parts.append(f"<w:{side} {spec_str}/>")
        if parts:
            tcpr = cell._tc.get_or_add_tcPr()
            tcpr.append(parse_xml(f'<w:tcBorders {nsdecls("w")}>{"".join(parts)}</w:tcBorders>'))

    def add_field(p: Any, field_name: str, pt_size: float = 9.0, color_hex: str | None = None) -> None:
        fg = color_hex or theme["muted"]
        r1 = p.add_run()
        bind_run_font(r1, pt_size, fg)
        r1._r.append(parse_xml(f'<w:fldChar {nsdecls("w")} w:fldCharType="begin"/>'))
        r2 = p.add_run()
        bind_run_font(r2, pt_size, fg)
        r2._r.append(parse_xml(f'<w:instrText {nsdecls("w")} xml:space="preserve"> {field_name} </w:instrText>'))
        r3 = p.add_run()
        bind_run_font(r3, pt_size, fg)
        r3._r.append(parse_xml(f'<w:fldChar {nsdecls("w")} w:fldCharType="separate"/>'))
        r4 = p.add_run("1")
        bind_run_font(r4, pt_size, fg)
        r5 = p.add_run()
        bind_run_font(r5, pt_size, fg)
        r5._r.append(parse_xml(f'<w:fldChar {nsdecls("w")} w:fldCharType="end"/>'))

    # Page geometry: A4 with balanced executive margins
    section = doc.sections[0]
    section.page_width = Inches(8.27)
    section.page_height = Inches(11.69)
    section.top_margin = Inches(0.85)
    section.bottom_margin = Inches(0.85)
    section.left_margin = Inches(0.85)
    section.right_margin = Inches(0.85)

    # Base Normal style
    normal = doc.styles["Normal"]
    normal.font.name = font_latin
    normal.font.size = Pt(10.5)
    normal.font.color.rgb = rgb(theme["text"])
    nrpr = normal.element.get_or_add_rPr()
    nrfonts = nrpr.find(qn("w:rFonts"))
    if nrfonts is None:
        nrfonts = OxmlElement("w:rFonts")
        nrpr.insert(0, nrfonts)
    nrfonts.set(qn("w:eastAsia"), font_cjk)

    doc_title = str(spec.get("title") or "商务报告").strip()
    doc_header_text = str(spec.get("header") or doc_title).strip()
    doc_footer_left = str(spec.get("footer") or "Astmora 商务文档").strip()
    cover = spec.get("cover")
    has_cover = isinstance(cover, dict) and bool(cover.get("title") or doc_title)

    # Header & Footer
    section.different_first_page_header_footer = has_cover
    hdr_p = section.header.paragraphs[0]
    hdr_p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    hr = hdr_p.add_run(doc_header_text)
    bind_run_font(hr, 8.8, theme["muted"])
    hdr_pPr = hdr_p._p.get_or_add_pPr()
    hdr_pPr.append(parse_xml(f'<w:pBdr {nsdecls("w")}><w:bottom w:val="single" w:sz="4" w:space="4" w:color="{theme["border"]}"/></w:pBdr>'))

    ftr_p = section.footer.paragraphs[0]
    ftr_p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    fr1 = ftr_p.add_run(f"{doc_footer_left}   |   第 ")
    bind_run_font(fr1, 8.8, theme["muted"])
    add_field(ftr_p, "PAGE", 8.8, theme["muted"])
    fr2 = ftr_p.add_run(" / ")
    bind_run_font(fr2, 8.8, theme["muted"])
    add_field(ftr_p, "NUMPAGES", 8.8, theme["muted"])
    fr3 = ftr_p.add_run(" 页")
    bind_run_font(fr3, 8.8, theme["muted"])

    # Cover Page
    if has_cover:
        # Top accent bar table
        bar = doc.add_table(rows=1, cols=1)
        bar.alignment = WD_TABLE_ALIGNMENT.CENTER
        bar.autofit = False
        bar.columns[0].width = Inches(6.57)
        bc = bar.cell(0, 0)
        set_cell_shading(bc, theme["primary"])
        set_cell_margins(bc, top=55, bottom=55, left=140, right=140)
        bp = bc.paragraphs[0]
        tag = str(cover.get("tag") or "正式报告").strip()
        br = bp.add_run(tag)
        bind_run_font(br, 10.0, "FFFFFF", bold=True)

        sp = doc.add_paragraph()
        sp.paragraph_format.space_before = Pt(58)
        sp.paragraph_format.space_after = Pt(12)
        tr = sp.add_run(str(cover.get("title") or doc_title).strip())
        bind_run_font(tr, 26.0, theme["primary"], bold=True)

        sub = str(cover.get("subtitle") or "").strip()
        if sub:
            subp = doc.add_paragraph()
            subp.paragraph_format.space_after = Pt(22)
            subp.paragraph_format.line_spacing = 1.35
            sr = subp.add_run(sub)
            bind_run_font(sr, 13.5, theme["muted"])

        # Accent rule paragraph
        rule_p = doc.add_paragraph()
        rule_p.paragraph_format.space_after = Pt(42)
        rule_p._p.get_or_add_pPr().append(
            parse_xml(f'<w:pBdr {nsdecls("w")}><w:bottom w:val="single" w:sz="18" w:space="1" w:color="{theme["accent"]}"/></w:pBdr>')
        )

        # Metadata card
        meta_items = cover.get("meta") or {}
        if isinstance(meta_items, dict) and meta_items:
            mt = doc.add_table(rows=len(meta_items), cols=2)
            mt.alignment = WD_TABLE_ALIGNMENT.CENTER
            mt.autofit = False
            for idx, (k, v) in enumerate(meta_items.items()):
                c0, c1 = mt.cell(idx, 0), mt.cell(idx, 1)
                c0.width = Inches(1.85)
                c1.width = Inches(4.72)
                set_cell_shading(c0, theme["zebra_bg"])
                set_cell_shading(c1, "FFFFFF")
                set_cell_margins(c0, top=100, bottom=100, left=140, right=140)
                set_cell_margins(c1, top=100, bottom=100, left=140, right=140)
                bdr = f'w:val="single" w:sz="4" w:color="{theme["border"]}"'
                set_cell_borders(c0, top=bdr, bottom=bdr, left=bdr, right=bdr)
                set_cell_borders(c1, top=bdr, bottom=bdr, left=bdr, right=bdr)
                r0 = c0.paragraphs[0].add_run(str(k))
                bind_run_font(r0, 10.0, theme["primary"], bold=True)
                r1 = c1.paragraphs[0].add_run(str(v))
                bind_run_font(r1, 10.0, theme["text"])
        doc.add_page_break()

    warnings: list[str] = []
    block_counts: dict[str, int] = {}
    blocks = list(spec.get("blocks") or [])
    if not blocks:
        raise ValueError("Document spec must contain a non-empty 'blocks' list")

    for blk in blocks:
        btype = str(blk.get("type") or "paragraph").strip().lower()
        block_counts[btype] = block_counts.get(btype, 0) + 1

        if btype == "heading":
            lvl = int(blk.get("level") or 1)
            text = str(blk.get("text") or "").strip()
            p = doc.add_paragraph()
            p.paragraph_format.keep_with_next = True
            if lvl <= 1:
                p.paragraph_format.space_before = Pt(16)
                p.paragraph_format.space_after = Pt(8)
                p._p.get_or_add_pPr().append(
                    parse_xml(f'<w:pBdr {nsdecls("w")}><w:bottom w:val="single" w:sz="8" w:space="4" w:color="{theme["accent"]}"/></w:pBdr>')
                )
                r = p.add_run(text)
                bind_run_font(r, 15.5, theme["primary"], bold=True)
            elif lvl == 2:
                p.paragraph_format.space_before = Pt(13)
                p.paragraph_format.space_after = Pt(5)
                r = p.add_run(text)
                bind_run_font(r, 12.5, theme["primary"], bold=True)
            else:
                p.paragraph_format.space_before = Pt(9)
                p.paragraph_format.space_after = Pt(4)
                r = p.add_run(text)
                bind_run_font(r, 11.0, theme["text"], bold=True)

        elif btype == "paragraph":
            p = doc.add_paragraph()
            p.paragraph_format.space_after = Pt(6.5)
            p.paragraph_format.line_spacing = 1.42
            add_rich_runs(p, str(blk.get("text") or ""), 10.5, theme["text"])

        elif btype in ("bullets", "numbered"):
            items = list(blk.get("items") or [])
            for idx, raw in enumerate(items, start=1):
                p = doc.add_paragraph()
                p.paragraph_format.left_indent = Inches(0.26)
                p.paragraph_format.first_line_indent = Inches(-0.18)
                p.paragraph_format.space_after = Pt(4.5)
                p.paragraph_format.line_spacing = 1.38
                marker = f"{idx}. " if btype == "numbered" else "▪  "
                mr = p.add_run(marker)
                bind_run_font(mr, 10.0, theme["accent"], bold=True)
                if isinstance(raw, dict):
                    h = str(raw.get("heading") or raw.get("title") or "").strip()
                    body = str(raw.get("text") or raw.get("desc") or "").strip()
                    if h:
                        hr = p.add_run(h + ("：" if body else ""))
                        bind_run_font(hr, 10.5, theme["text"], bold=True)
                    if body:
                        add_rich_runs(p, body, 10.5, theme["text"])
                else:
                    add_rich_runs(p, str(raw), 10.5, theme["text"])

        elif btype == "callout":
            tone = str(blk.get("tone") or "info").lower()
            if tone not in ("info", "highlight", "warning", "risk"):
                tone = "info"
            bg = theme[f"callout_{tone}_bg"]
            bdr = theme[f"callout_{tone}_bdr"]
            tbl = doc.add_table(rows=1, cols=1)
            tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
            tbl.autofit = False
            tbl.columns[0].width = Inches(6.57)
            cell = tbl.cell(0, 0)
            set_cell_shading(cell, bg)
            set_cell_margins(cell, top=130, bottom=130, left=190, right=160)
            set_cell_borders(
                cell,
                left=f'w:val="single" w:sz="24" w:color="{bdr}"',
                top=f'w:val="single" w:sz="4" w:color="{theme["border"]}"',
                bottom=f'w:val="single" w:sz="4" w:color="{theme["border"]}"',
                right=f'w:val="single" w:sz="4" w:color="{theme["border"]}"',
            )
            trpr = tbl.rows[0]._tr.get_or_add_trPr()
            trpr.append(parse_xml(f'<w:cantSplit {nsdecls("w")}/>'))
            ctitle = str(blk.get("title") or "").strip()
            ctext = str(blk.get("text") or "").strip()
            p0 = cell.paragraphs[0]
            p0.paragraph_format.space_after = Pt(4 if ctext else 0)
            p0.paragraph_format.line_spacing = 1.35
            if ctitle:
                tr = p0.add_run(ctitle)
                bind_run_font(tr, 10.8, bdr, bold=True)
                if ctext:
                    p1 = cell.add_paragraph()
                    p1.paragraph_format.space_after = Pt(0)
                    p1.paragraph_format.line_spacing = 1.40
                    add_rich_runs(p1, ctext, 10.2, theme["text"])
            else:
                add_rich_runs(p0, ctext, 10.2, theme["text"])
            sp = doc.add_paragraph()
            sp.paragraph_format.space_after = Pt(4)

        elif btype == "kpi_strip":
            metrics = list(blk.get("metrics") or [])[:4]
            if metrics:
                n = len(metrics)
                tbl = doc.add_table(rows=1, cols=n)
                tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
                tbl.autofit = False
                col_w = 6.57 / n
                trpr = tbl.rows[0]._tr.get_or_add_trPr()
                trpr.append(parse_xml(f'<w:cantSplit {nsdecls("w")}/>'))
                for i, m in enumerate(metrics):
                    cell = tbl.cell(0, i)
                    cell.width = Inches(col_w)
                    set_cell_shading(cell, theme["zebra_bg"])
                    set_cell_margins(cell, top=120, bottom=120, left=130, right=130)
                    set_cell_borders(
                        cell,
                        top=f'w:val="single" w:sz="16" w:color="{theme["primary"] if i % 2 == 0 else theme["accent"]}"',
                        bottom=f'w:val="single" w:sz="4" w:color="{theme["border"]}"',
                        left=f'w:val="single" w:sz="4" w:color="{theme["border"]}"',
                        right=f'w:val="single" w:sz="4" w:color="{theme["border"]}"',
                    )
                    p_lbl = cell.paragraphs[0]
                    p_lbl.paragraph_format.space_after = Pt(3)
                    r_lbl = p_lbl.add_run(str(m.get("label") or ""))
                    bind_run_font(r_lbl, 9.0, theme["muted"], bold=True)

                    p_val = cell.add_paragraph()
                    p_val.paragraph_format.space_after = Pt(2)
                    r_val = p_val.add_run(str(m.get("value") or ""))
                    bind_run_font(r_val, 16.0, theme["primary"], bold=True)

                    note = str(m.get("note") or m.get("delta") or "").strip()
                    if note:
                        p_note = cell.add_paragraph()
                        p_note.paragraph_format.space_after = Pt(0)
                        r_note = p_note.add_run(note)
                        bind_run_font(r_note, 8.5, theme["accent"], bold=True)
                sp = doc.add_paragraph()
                sp.paragraph_format.space_after = Pt(5)

        elif btype == "table":
            headers = [str(h) for h in (blk.get("headers") or [])]
            rows = list(blk.get("rows") or [])
            aligns = blk.get("align")
            caption = str(blk.get("caption") or "").strip()
            if caption:
                cp = doc.add_paragraph()
                cp.paragraph_format.keep_with_next = True
                cp.paragraph_format.space_before = Pt(6)
                cp.paragraph_format.space_after = Pt(4)
                cr = cp.add_run(caption)
                bind_run_font(cr, 9.8, theme["muted"], bold=True)
            if headers:
                ncols = len(headers)
                tbl = doc.add_table(rows=1 + len(rows), cols=ncols)
                tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
                tbl.autofit = False

                # Estimate proportional column widths within 6.57 in printable width
                weights = []
                for ci in range(ncols):
                    w = max(6.0, len(headers[ci]) * 1.8)
                    for r in rows[:25]:
                        if ci < len(r):
                            w = max(w, min(36.0, len(str(r[ci])) * 1.4))
                    weights.append(w)
                tot_w = sum(weights)
                col_widths_in = [6.57 * (w / tot_w) for w in weights]

                align_map = {
                    "left": WD_ALIGN_PARAGRAPH.LEFT,
                    "center": WD_ALIGN_PARAGRAPH.CENTER,
                    "right": WD_ALIGN_PARAGRAPH.RIGHT,
                }
                bdr_thin = f'w:val="single" w:sz="4" w:color="{theme["border"]}"'

                # Header row with repeating tblHeader + cantSplit
                hdr_row = tbl.rows[0]
                hdr_trpr = hdr_row._tr.get_or_add_trPr()
                hdr_trpr.append(parse_xml(f'<w:tblHeader {nsdecls("w")}/>'))
                hdr_trpr.append(parse_xml(f'<w:cantSplit {nsdecls("w")}/>'))
                for ci, htext in enumerate(headers):
                    cell = hdr_row.cells[ci]
                    cell.width = Inches(col_widths_in[ci])
                    cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
                    set_cell_shading(cell, theme["table_hdr_bg"])
                    set_cell_margins(cell, top=100, bottom=100, left=100, right=100)
                    set_cell_borders(cell, top=bdr_thin, bottom=bdr_thin, left=bdr_thin, right=bdr_thin)
                    p = cell.paragraphs[0]
                    p.paragraph_format.space_after = Pt(0)
                    p.alignment = align_map.get(
                        str(aligns[ci]).lower() if aligns and ci < len(aligns) else ("left" if ci == 0 else "center"),
                        WD_ALIGN_PARAGRAPH.LEFT,
                    )
                    r = p.add_run(htext)
                    bind_run_font(r, 9.8, theme["table_hdr_fg"], bold=True)

                for ri, row_vals in enumerate(rows):
                    row = tbl.rows[ri + 1]
                    r_trpr = row._tr.get_or_add_trPr()
                    r_trpr.append(parse_xml(f'<w:cantSplit {nsdecls("w")}/>'))
                    is_total = (
                        ri == len(rows) - 1
                        and len(row_vals) > 0
                        and any(k in str(row_vals[0]).lower() for k in ("合计", "总计", "汇总", "total"))
                    )
                    bg = theme["total_bg"] if is_total else (theme["zebra_bg"] if ri % 2 == 1 else "FFFFFF")
                    for ci in range(ncols):
                        val = str(row_vals[ci]) if ci < len(row_vals) else ""
                        cell = row.cells[ci]
                        cell.width = Inches(col_widths_in[ci])
                        cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
                        set_cell_shading(cell, bg)
                        set_cell_margins(cell, top=85, bottom=85, left=100, right=100)
                        set_cell_borders(cell, top=bdr_thin, bottom=bdr_thin, left=bdr_thin, right=bdr_thin)
                        p = cell.paragraphs[0]
                        p.paragraph_format.space_after = Pt(0)
                        p.paragraph_format.line_spacing = 1.25
                        if aligns and ci < len(aligns):
                            p.alignment = align_map.get(str(aligns[ci]).lower(), WD_ALIGN_PARAGRAPH.LEFT)
                        elif ci > 0 and _looks_numeric(val):
                            p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
                        else:
                            p.alignment = WD_ALIGN_PARAGRAPH.LEFT
                        r = p.add_run(val)
                        bind_run_font(r, 9.5, theme["text"], bold=is_total or ci == 0)

                sp = doc.add_paragraph()
                sp.paragraph_format.space_after = Pt(5)

        elif btype == "image":
            raw_p = str(blk.get("path") or "").strip()
            resolved = Path(raw_p) if raw_p else None
            if resolved and not resolved.is_absolute():
                resolved = (base_dir / resolved).resolve()
            if resolved and resolved.is_file():
                ip = doc.add_paragraph()
                ip.alignment = WD_ALIGN_PARAGRAPH.CENTER
                ip.paragraph_format.space_before = Pt(6)
                ip.paragraph_format.space_after = Pt(4)
                ip.add_run().add_picture(str(resolved), width=Inches(min(6.4, float(blk.get("width_in") or 5.6))))
                cap = str(blk.get("caption") or "").strip()
                if cap:
                    cp = doc.add_paragraph()
                    cp.alignment = WD_ALIGN_PARAGRAPH.CENTER
                    cp.paragraph_format.space_after = Pt(8)
                    cr = cp.add_run(cap)
                    bind_run_font(cr, 9.2, theme["muted"], italic=True)
            else:
                warnings.append(f"图片文件不存在：{raw_p}")

        elif btype == "page_break":
            doc.add_page_break()

    out_path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(out_path))
    return {
        "ok": True,
        "backend": "python-docx",
        "output_path": str(out_path),
        "bytes": out_path.stat().st_size,
        "theme": spec.get("theme") or "executive_report",
        "has_cover": has_cover,
        "block_counts": block_counts,
        "warnings": warnings,
    }


def _build_pure_ooxml_docx(spec: dict[str, Any], out_path: Path, theme: dict[str, str]) -> dict[str, Any]:
    """Zero-dependency pure-Python OOXML .docx fallback."""
    body_xml: list[str] = []
    block_counts: dict[str, int] = {}
    cover = spec.get("cover")
    if isinstance(cover, dict) and cover.get("title"):
        body_xml.append(
            f'<w:p><w:r><w:rPr><w:b/><w:sz w:val="48"/><w:color w:val="{theme["primary"]}"/></w:rPr>'
            f'<w:t>{xml_escape(str(cover["title"]))}</w:t></w:r></w:p>'
        )
    for blk in (spec.get("blocks") or []):
        btype = str(blk.get("type") or "paragraph").lower()
        block_counts[btype] = block_counts.get(btype, 0) + 1
        if btype == "heading":
            sz = 32 if int(blk.get("level") or 1) == 1 else 26
            body_xml.append(
                f'<w:p><w:r><w:rPr><w:b/><w:sz w:val="{sz}"/><w:color w:val="{theme["primary"]}"/></w:rPr>'
                f'<w:t>{xml_escape(str(blk.get("text") or ""))}</w:t></w:r></w:p>'
            )
        elif btype == "paragraph":
            body_xml.append(f'<w:p><w:r><w:t>{xml_escape(str(blk.get("text") or ""))}</w:t></w:r></w:p>')
        elif btype in ("bullets", "numbered"):
            for i, it in enumerate(blk.get("items") or [], start=1):
                prefix = f"{i}. " if btype == "numbered" else "• "
                txt = f"{it.get('heading', '')}: {it.get('text', '')}" if isinstance(it, dict) else str(it)
                body_xml.append(f'<w:p><w:r><w:t>{xml_escape(prefix + txt)}</w:t></w:r></w:p>')
        elif btype == "callout":
            txt = f"[{blk.get('title', '')}] {blk.get('text', '')}".strip()
            body_xml.append(f'<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>{xml_escape(txt)}</w:t></w:r></w:p>')
        elif btype == "table":
            headers = [str(h) for h in (blk.get("headers") or [])]
            rows = [headers] + [[str(c) for c in r] for r in (blk.get("rows") or [])]
            tr_xml = []
            for row in rows:
                tcs = "".join(f'<w:tc><w:p><w:r><w:t>{xml_escape(c)}</w:t></w:r></w:p></w:tc>' for c in row)
                tr_xml.append(f"<w:tr>{tcs}</w:tr>")
            body_xml.append(f"<w:tbl>{''.join(tr_xml)}</w:tbl>")

    doc_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{''.join(body_xml)}<w:sectPr/></w:body>"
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
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", ct)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("word/document.xml", doc_xml)
    return {
        "ok": True,
        "backend": "ooxml-pure-python",
        "output_path": str(out_path),
        "bytes": out_path.stat().st_size,
        "theme": spec.get("theme") or "executive_report",
        "has_cover": isinstance(cover, dict) and bool(cover.get("title")),
        "block_counts": block_counts,
        "warnings": [],
    }


def export_pdf(docx_path: Path, pdf_path: Path) -> dict[str, Any]:
    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if not soffice:
        return {"ok": False, "error": "LibreOffice (soffice) not found in PATH"}
    with tempfile.TemporaryDirectory(prefix="astmora_docx_pdf_") as td:
        td_path = Path(td)
        profile_dir = td_path / "lo_profile"
        out_dir = td_path / "out"
        out_dir.mkdir(parents=True, exist_ok=True)
        cmd = [
            soffice,
            "--headless",
            "--norestore",
            f"-env:UserInstallation={profile_dir.as_uri()}",
            "--convert-to",
            "pdf",
            "--outdir",
            str(out_dir),
            str(docx_path.resolve()),
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
        generated = out_dir / (docx_path.stem + ".pdf")
        if res.returncode != 0 or not generated.is_file():
            return {"ok": False, "error": f"soffice failed ({res.returncode}): {res.stderr.strip()}"}
        pdf_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(generated, pdf_path)
        return {"ok": True, "pdf_path": str(pdf_path), "bytes": pdf_path.stat().st_size}


def build_docx(spec: dict[str, Any], out_path: Path, base_dir: Path | None = None) -> dict[str, Any]:
    theme_name = str(spec.get("theme") or "executive_report").strip()
    if theme_name not in THEMES:
        raise ValueError(f"Unknown theme '{theme_name}'. Available: {', '.join(THEMES)}")
    theme = THEMES[theme_name]
    try:
        import docx  # noqa: F401
        return _build_with_python_docx(spec, out_path, theme, base_dir or Path.cwd())
    except ImportError:
        return _build_pure_ooxml_docx(spec, out_path, theme)


def load_spec(path: Path) -> dict[str, Any]:
    raw = path.read_text(encoding="utf-8")
    if path.suffix.lower() in (".yaml", ".yml"):
        import yaml  # type: ignore[import-not-found]
        data = yaml.safe_load(raw)
    else:
        data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("Document spec root must be a JSON/YAML object")
    return data


def run_selftest() -> dict[str, Any]:
    checks_passed = 0
    checks_failed = 0
    details: list[str] = []

    sample = {
        "title": "2026 Q4 经营分析与风控审查报告",
        "theme": "executive_report",
        "header": "2026 Q4 经营分析报告 · 内部资料",
        "footer": "经营分析部",
        "cover": {
            "tag": "季度经营报告",
            "title": "2026 年第四季度经营分析报告",
            "subtitle": "收入结构复盘、毛利变动归因与 2027 Q1 行动建议",
            "meta": {
                "编制部门": "财务与经营分析部",
                "报告日期": "2026-12-28",
                "文档版本": "v1.0 正式版",
                "保密级别": "内部机密",
            },
        },
        "blocks": [
            {
                "type": "callout",
                "tone": "highlight",
                "title": "管理层摘要（Executive Summary）",
                "text": "Q4 实现总营收 **¥4,820 万**（同比 `+34.2%`），综合毛利率提升至 **74.6%**，经营现金流连续四个季度为正。",
            },
            {
                "type": "kpi_strip",
                "metrics": [
                    {"label": "季度总营收", "value": "¥4,820 万", "delta": "+34.2% YoY"},
                    {"label": "综合毛利率", "value": "74.6%", "delta": "+2.1 pt"},
                    {"label": "企业版新签", "value": "¥1,650 万", "delta": "+61.0% YoY"},
                ],
            },
            {"type": "heading", "level": 1, "text": "一、分区域业绩表现"},
            {
                "type": "paragraph",
                "text": "本季度各核心大区均实现双位数增长，其中**华东区**受金融与制造业企业版集中验收驱动，环比跃升 **41.4%**，成为主要增长引擎。",
            },
            {
                "type": "table",
                "caption": "表 1：2026 Q4 各区域营收与毛利汇总（万元）",
                "headers": ["大区", "Q3 收入", "Q4 收入", "环比增速", "毛利率"],
                "rows": [
                    ["华东区", "1,280", "1,810", "+41.4%", "76.8%"],
                    ["华北区", "920", "1,060", "+15.2%", "72.6%"],
                    ["华南区", "740", "890", "+20.3%", "73.6%"],
                    ["合计", "2,940", "3,760", "+27.9%", "74.9%"],
                ],
            },
            {"type": "heading", "level": 1, "text": "二、主要风险与下季度动作"},
            {
                "type": "callout",
                "tone": "risk",
                "title": "重点风险提示",
                "text": "部分政企项目回款周期拉长至 90 天以上，需在 Q1 将验收里程碑与预付款条款纳入标准合同模板。",
            },
            {
                "type": "numbered",
                "items": [
                    {"heading": "收紧回款节点", "text": "企业私有化合同首付款比例统一不低于 40%。"},
                    {"heading": "提速自助转化", "text": "上线官方模型额度包，将个人 SaaS 试用转付费率提升 3 个百分点。"},
                ],
            },
        ],
    }

    with tempfile.TemporaryDirectory() as td:
        out = Path(td) / "selftest.docx"
        rep = build_docx(sample, out)
        if rep["ok"] and out.is_file() and out.stat().st_size > 2000:
            checks_passed += 1
        else:
            checks_failed += 1
            details.append("build_docx failed")

        with zipfile.ZipFile(out, "r") as zf:
            if "word/document.xml" in zf.namelist():
                checks_passed += 1
            else:
                checks_failed += 1
                details.append("word/document.xml missing")

        if shutil.which("soffice") or shutil.which("libreoffice"):
            pdf_out = Path(td) / "selftest.pdf"
            pdf_rep = export_pdf(out, pdf_out)
            if pdf_rep["ok"] and pdf_out.is_file() and pdf_out.read_bytes().startswith(b"%PDF-"):
                checks_passed += 1
            else:
                checks_failed += 1
                details.append(f"pdf export failed: {pdf_rep}")

    return {
        "ok": checks_failed == 0,
        "checks_passed": checks_passed,
        "checks_failed": checks_failed,
        "details": details,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Styled Word (.docx) & PDF business document builder")
    ap.add_argument("spec", nargs="?", help="Path to JSON/YAML document spec")
    ap.add_argument("-o", "--output", help="Output .docx file path")
    ap.add_argument("--pdf", help="Optional path to also export rendered PDF via LibreOffice")
    ap.add_argument("--json", action="store_true", help="Emit JSON summary")
    ap.add_argument("--list-themes", action="store_true", help="List available document themes")
    ap.add_argument("--selftest", action="store_true", help="Run built-in self-test")
    args = ap.parse_args(argv)

    if args.list_themes:
        print(json.dumps({k: v["label"] for k, v in THEMES.items()}, ensure_ascii=False, indent=2))
        return 0
    if args.selftest:
        rep = run_selftest()
        print(json.dumps(rep, ensure_ascii=False, indent=2))
        return 0 if rep["ok"] else 1

    if not args.spec or not args.output:
        ap.error("spec and -o/--output are required (or pass --selftest / --list-themes)")

    spec_path = Path(args.spec)
    spec = load_spec(spec_path)
    out_docx = Path(args.output)
    report = build_docx(spec, out_docx, base_dir=spec_path.resolve().parent)
    if args.pdf:
        pdf_rep = export_pdf(out_docx, Path(args.pdf))
        report["pdf"] = pdf_rep
        if not pdf_rep.get("ok"):
            report["ok"] = False

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"OK: {report['output_path']} ({report['bytes']} bytes, backend={report['backend']})")
        if "pdf" in report and report["pdf"].get("ok"):
            print(f"PDF: {report['pdf']['pdf_path']} ({report['pdf']['bytes']} bytes)")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
