#!/usr/bin/env python3
"""ppt_build.py - Zero-dependency deterministic 16:9 OOXML .pptx deck builder.

Builds polished, consulting-grade PowerPoint (.pptx) presentations from a
declarative JSON or YAML deck specification using only Python's standard library.
Designed for crisp CJK + Latin typography across PowerPoint, WPS, Keynote, and
LibreOffice Impress, with built-in overflow density heuristics.

Usage:
  python3 ppt_build.py spec.json -o out.pptx [--json]
  python3 ppt_build.py --list-themes
  python3 ppt_build.py --list-layouts
  python3 ppt_build.py --selftest
"""

from __future__ import annotations

import argparse
import datetime as _dt
import json
import math
import struct
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape as xml_escape

EMU_PER_INCH = 914400
EMU_PER_PT = 12700
SLIDE_W = 12192000  # 13.333 in (16:9 widescreen)
SLIDE_H = 6858000   # 7.500 in

THEMES: dict[str, dict[str, str]] = {
    "executive_slate": {
        "label": "高管深海蓝（董事会/商业汇报）",
        "bg": "F8FAFC",
        "cover_bg": "0F172A",
        "surface": "FFFFFF",
        "surface_alt": "F1F5F9",
        "primary": "1E3A5F",
        "accent": "D97706",
        "accent_soft": "FEF3C7",
        "text": "0F172A",
        "muted": "475569",
        "cover_text": "F8FAFC",
        "cover_muted": "CBD5E1",
        "border": "CBD5E1",
        "positive": "059669",
        "negative": "DC2626",
        "series": "1E3A5F,D97706,0284C7,059669,7C3AED",
        "font_latin": "Calibri",
        "font_cjk": "HarmonyOS Sans SC",
    },
    "emerald_craft": {
        "label": "墨绿雅致（产品/战略方案）",
        "bg": "F7F9F8",
        "cover_bg": "0D3B2E",
        "surface": "FFFFFF",
        "surface_alt": "ECF3F0",
        "primary": "14533E",
        "accent": "0D9488",
        "accent_soft": "CCFBF1",
        "text": "111827",
        "muted": "4B5563",
        "cover_text": "F9FAFB",
        "cover_muted": "A7F3D0",
        "border": "D1DDD8",
        "positive": "059669",
        "negative": "DC2626",
        "series": "14533E,0D9488,D97706,2563EB,64748B",
        "font_latin": "Calibri",
        "font_cjk": "HarmonyOS Sans SC",
    },
    "warm_editorial": {
        "label": "暖纸陶土（研究/品牌提案）",
        "bg": "FAF7F2",
        "cover_bg": "292524",
        "surface": "FFFFFF",
        "surface_alt": "F3EDE4",
        "primary": "9A3412",
        "accent": "B45309",
        "accent_soft": "FFEDD5",
        "text": "1C1917",
        "muted": "57534E",
        "cover_text": "FAF7F2",
        "cover_muted": "D6D3D1",
        "border": "E2D9CE",
        "positive": "15803D",
        "negative": "B91C1C",
        "series": "9A3412,D97706,0F766E,44403C,2563EB",
        "font_latin": "Georgia",
        "font_cjk": "HarmonyOS Sans SC",
    },
    "clean_tech": {
        "label": "纯净科技蓝（技术架构/季度复盘）",
        "bg": "FFFFFF",
        "cover_bg": "111827",
        "surface": "F8FAFC",
        "surface_alt": "EFF6FF",
        "primary": "1D4ED8",
        "accent": "0284C7",
        "accent_soft": "DBEAFE",
        "text": "0F172A",
        "muted": "475569",
        "cover_text": "F8FAFC",
        "cover_muted": "93C5FD",
        "border": "E2E8F0",
        "positive": "16A34A",
        "negative": "DC2626",
        "series": "1D4ED8,0284C7,0D9488,7C3AED,EA580C",
        "font_latin": "Segoe UI",
        "font_cjk": "HarmonyOS Sans SC",
    },
    "dark_keynote": {
        "label": "午夜发布会（Keynote/路演）",
        "bg": "0F172A",
        "cover_bg": "020617",
        "surface": "1E293B",
        "surface_alt": "334155",
        "primary": "38BDF8",
        "accent": "F59E0B",
        "accent_soft": "1E3A5F",
        "text": "F8FAFC",
        "muted": "94A3B8",
        "cover_text": "FFFFFF",
        "cover_muted": "94A3B8",
        "border": "334155",
        "positive": "34D399",
        "negative": "F87171",
        "series": "38BDF8,F59E0B,34D399,A78BFA,FB7185",
        "font_latin": "Segoe UI",
        "font_cjk": "HarmonyOS Sans SC",
    },
}

LAYOUTS: dict[str, str] = {
    "cover": "封面页：title, subtitle?, tag?, meta?: [str]",
    "section": "章节过渡页：number?, title, subtitle?",
    "bullets": "要点结论页：title, kicker?, items: [str|{heading,text}], callout?: {title,text}",
    "two_column": "双栏对比页：title, kicker?, left: {title,items,highlight?}, right: {title,items,highlight?}",
    "kpi": "核心指标卡页：title, kicker?, metrics: [{label,value,delta?,tone?,note?}], takeaway?",
    "table": "结构化表格页：title, kicker?, headers: [str], rows: [[any]], align?: [left|center|right], footnote?",
    "chart": "原生矢量图表页：title, kicker?, chart_type: column|bar|line, categories: [str], series: [{name,values}], unit?, takeaway?",
    "timeline": "横向里程碑页：title, kicker?, steps: [{period,title,desc}]",
    "image_text": "图文混排页：title, kicker?, image_path, image_side?: left|right, caption?, items: [str|{heading,text}]",
    "closing": "致谢/行动页：title, subtitle?, contacts?: [str]",
}


def in_emu(inches: float) -> int:
    return int(round(inches * EMU_PER_INCH))


def pt_sz(pt: float) -> int:
    return int(round(pt * 100))


def cjk_width_units(text: str) -> float:
    """Estimate visual width in half-width (ASCII) character units."""
    total = 0.0
    for ch in str(text):
        cp = ord(ch)
        if (
            0x2E80 <= cp <= 0x9FFF
            or 0xF900 <= cp <= 0xFAFF
            or 0xFE30 <= cp <= 0xFE6F
            or 0xFF00 <= cp <= 0xFF60
            or 0xFFE0 <= cp <= 0xFFE6
            or 0x3000 <= cp <= 0x303F
        ):
            total += 2.0
        else:
            total += 1.05 if ch.isupper() else 0.95
    return total


def estimate_wrapped_lines(text: str, box_w_in: float, font_pt: float) -> int:
    """Estimate number of rendered lines inside a textbox width."""
    if not text:
        return 1
    usable_pt = max(20.0, (box_w_in - 0.22) * 72.0)
    # One half-width unit is roughly 0.56 * font_pt wide; CJK (2 units) is ~1.12 * font_pt.
    units_per_line = max(6.0, usable_pt / (font_pt * 0.56))
    lines = 0
    for para in str(text).split("\n"):
        w = cjk_width_units(para)
        lines += max(1, int(math.ceil(w / units_per_line)))
    return lines


def fit_font_pt(text: str, box_w_in: float, box_h_in: float, start_pt: float, min_pt: float) -> float:
    pt = start_pt
    usable_h_pt = max(12.0, (box_h_in - 0.14) * 72.0)
    while pt > min_pt:
        lines = estimate_wrapped_lines(text, box_w_in, pt)
        if lines * pt * 1.32 <= usable_h_pt:
            return pt
        pt = round(pt - 1.0, 1)
    return min_pt


def _hex(color: str) -> str:
    return color.lstrip("#").upper()[:6]


def _image_size(path: Path) -> tuple[int, int, str]:
    """Return (width_px, height_px, ext) for PNG or JPEG without external dependencies."""
    data = path.read_bytes()
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24:
        w, h = struct.unpack(">II", data[16:24])
        return max(1, w), max(1, h), "png"
    if data[:2] == b"\xff\xd8":
        i = 2
        while i + 9 < len(data):
            if data[i] != 0xFF:
                i += 1
                continue
            marker = data[i + 1]
            if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                h, w = struct.unpack(">HH", data[i + 5 : i + 9])
                return max(1, w), max(1, h), "jpeg"
            if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
                i += 2
                continue
            seg_len = struct.unpack(">H", data[i + 2 : i + 4])[0]
            if seg_len < 2:
                break
            i += 2 + seg_len
        return 1200, 800, "jpeg"
    raise ValueError(f"Unsupported image format (PNG/JPEG required): {path}")


class SlideCanvas:
    """Accumulates DrawingML XML elements and media relationships for a single slide."""

    def __init__(
        self,
        slide_index: int,
        theme: dict[str, str],
        bg_hex: str | None = None,
        notes: str = "",
    ) -> None:
        self.slide_index = slide_index
        self.theme = theme
        self.bg_hex = _hex(bg_hex or theme["bg"])
        self.notes = notes
        self._next_id = 2
        self.shapes: list[str] = []
        self.rels: list[tuple[str, str, str]] = []  # (rId, type, target)
        self.media_refs: list[tuple[str, bytes]] = []  # (media_name, raw_bytes)
        self._next_rid = 2  # rId1 reserved for slideLayout1

    def _alloc_id(self) -> int:
        val = self._next_id
        self._next_id += 1
        return val

    def _alloc_rid(self) -> str:
        rid = f"rId{self._next_rid}"
        self._next_rid += 1
        return rid

    def _rpr(
        self,
        pt: float,
        color: str,
        bold: bool = False,
        italic: bool = False,
    ) -> str:
        latin = xml_escape(self.theme["font_latin"])
        cjk = xml_escape(self.theme["font_cjk"])
        b_attr = ' b="1"' if bold else ' b="0"'
        i_attr = ' i="1"' if italic else ""
        return (
            f'<a:rPr lang="zh-CN" altLang="en-US" sz="{pt_sz(pt)}"{b_attr}{i_attr} dirty="0">'
            f'<a:solidFill><a:srgbClr val="{_hex(color)}"/></a:solidFill>'
            f'<a:latin typeface="{latin}"/>'
            f'<a:ea typeface="{cjk}"/>'
            f'<a:cs typeface="{latin}"/>'
            f"</a:rPr>"
        )

    def _para(
        self,
        runs: list[tuple[str, float, str, bool, bool]],
        align: str = "l",
        space_before_pt: float = 0.0,
        space_after_pt: float = 0.0,
        line_pct: int = 122000,
    ) -> str:
        ppr_children = [f'<a:lnSpc><a:spcPct val="{line_pct}"/></a:lnSpc>']
        if space_before_pt > 0:
            ppr_children.append(f'<a:spcBef><a:spcPts val="{int(round(space_before_pt * 100))}"/></a:spcBef>')
        if space_after_pt > 0:
            ppr_children.append(f'<a:spcAft><a:spcPts val="{int(round(space_after_pt * 100))}"/></a:spcAft>')
        ppr = f'<a:pPr algn="{align}">{"".join(ppr_children)}</a:pPr>'
        run_xml = []
        for text, pt, color, bold, italic in runs:
            lines = str(text).split("\n")
            for idx, seg in enumerate(lines):
                if idx > 0:
                    run_xml.append(f'<a:br>{self._rpr(pt, color, bold, italic)}</a:br>')
                run_xml.append(
                    f"<a:r>{self._rpr(pt, color, bold, italic)}"
                    f'<a:t xml:space="preserve">{xml_escape(seg)}</a:t></a:r>'
                )
        if not run_xml:
            run_xml.append(f'<a:endParaRPr lang="zh-CN" sz="1200"/>')
        return f"<a:p>{ppr}{''.join(run_xml)}</a:p>"

    def add_rect(
        self,
        x_in: float,
        y_in: float,
        w_in: float,
        h_in: float,
        fill: str | None = None,
        border: str | None = None,
        border_pt: float = 0.75,
        rounded: bool = False,
        radius_adj: int = 6000,
    ) -> None:
        sid = self._alloc_id()
        prst = "roundRect" if rounded else "rect"
        av_lst = f'<a:avLst><a:gd name="adj" fmla="val {radius_adj}"/></a:avLst>' if rounded else "<a:avLst/>"
        fill_xml = f'<a:solidFill><a:srgbClr val="{_hex(fill)}"/></a:solidFill>' if fill else "<a:noFill/>"
        ln_xml = (
            f'<a:ln w="{int(round(border_pt * EMU_PER_PT))}"><a:solidFill><a:srgbClr val="{_hex(border)}"/></a:solidFill></a:ln>'
            if border
            else "<a:ln><a:noFill/></a:ln>"
        )
        self.shapes.append(
            f"<p:sp>"
            f'<p:nvSpPr><p:cNvPr id="{sid}" name="Rect {sid}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>'
            f"<p:spPr>"
            f'<a:xfrm><a:off x="{in_emu(x_in)}" y="{in_emu(y_in)}"/><a:ext cx="{in_emu(w_in)}" cy="{in_emu(h_in)}"/></a:xfrm>'
            f'<a:prstGeom prst="{prst}">{av_lst}</a:prstGeom>'
            f"{fill_xml}{ln_xml}"
            f"</p:spPr>"
            f"<p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody>"
            f"</p:sp>"
        )

    def add_circle(
        self,
        x_in: float,
        y_in: float,
        d_in: float,
        fill: str,
        text: str = "",
        text_color: str = "FFFFFF",
        pt: float = 12.0,
        bold: bool = True,
    ) -> None:
        sid = self._alloc_id()
        body = (
            self._para([(text, pt, text_color, bold, False)], align="ctr", line_pct=100000)
            if text
            else "<a:p/>"
        )
        self.shapes.append(
            f"<p:sp>"
            f'<p:nvSpPr><p:cNvPr id="{sid}" name="Circle {sid}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>'
            f"<p:spPr>"
            f'<a:xfrm><a:off x="{in_emu(x_in)}" y="{in_emu(y_in)}"/><a:ext cx="{in_emu(d_in)}" cy="{in_emu(d_in)}"/></a:xfrm>'
            f'<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>'
            f'<a:solidFill><a:srgbClr val="{_hex(fill)}"/></a:solidFill>'
            f"<a:ln><a:noFill/></a:ln>"
            f"</p:spPr>"
            f'<p:txBody><a:bodyPr anchor="ctr" lIns="0" tIns="0" rIns="0" bIns="0"/><a:lstStyle/>{body}</p:txBody>'
            f"</p:sp>"
        )

    def add_textbox(
        self,
        x_in: float,
        y_in: float,
        w_in: float,
        h_in: float,
        paragraphs: list[str],
        fill: str | None = None,
        border: str | None = None,
        border_pt: float = 0.75,
        rounded: bool = False,
        anchor: str = "t",
        pad_lr_in: float = 0.08,
        pad_tb_in: float = 0.05,
    ) -> None:
        sid = self._alloc_id()
        prst = "roundRect" if rounded else "rect"
        av_lst = '<a:avLst><a:gd name="adj" fmla="val 5000"/></a:avLst>' if rounded else "<a:avLst/>"
        fill_xml = f'<a:solidFill><a:srgbClr val="{_hex(fill)}"/></a:solidFill>' if fill else "<a:noFill/>"
        ln_xml = (
            f'<a:ln w="{int(round(border_pt * EMU_PER_PT))}"><a:solidFill><a:srgbClr val="{_hex(border)}"/></a:solidFill></a:ln>'
            if border
            else "<a:ln><a:noFill/></a:ln>"
        )
        lr = in_emu(pad_lr_in)
        tb = in_emu(pad_tb_in)
        self.shapes.append(
            f"<p:sp>"
            f'<p:nvSpPr><p:cNvPr id="{sid}" name="TextBox {sid}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>'
            f"<p:spPr>"
            f'<a:xfrm><a:off x="{in_emu(x_in)}" y="{in_emu(y_in)}"/><a:ext cx="{in_emu(w_in)}" cy="{in_emu(h_in)}"/></a:xfrm>'
            f'<a:prstGeom prst="{prst}">{av_lst}</a:prstGeom>'
            f"{fill_xml}{ln_xml}"
            f"</p:spPr>"
            f'<p:txBody><a:bodyPr wrap="square" anchor="{anchor}" lIns="{lr}" tIns="{tb}" rIns="{lr}" bIns="{tb}"/>'
            f"<a:lstStyle/>{''.join(paragraphs)}</p:txBody>"
            f"</p:sp>"
        )

    def add_text(
        self,
        x_in: float,
        y_in: float,
        w_in: float,
        h_in: float,
        text: str,
        pt: float = 14.0,
        color: str | None = None,
        bold: bool = False,
        italic: bool = False,
        align: str = "l",
        anchor: str = "t",
        line_pct: int = 122000,
        pad_lr_in: float = 0.04,
        pad_tb_in: float = 0.02,
    ) -> None:
        c = color or self.theme["text"]
        para = self._para([(text, pt, c, bold, italic)], align=align, line_pct=line_pct)
        self.add_textbox(
            x_in,
            y_in,
            w_in,
            h_in,
            [para],
            anchor=anchor,
            pad_lr_in=pad_lr_in,
            pad_tb_in=pad_tb_in,
        )

    def add_line(
        self,
        x1_in: float,
        y1_in: float,
        x2_in: float,
        y2_in: float,
        color: str,
        pt: float = 1.5,
    ) -> None:
        sid = self._alloc_id()
        x = min(x1_in, x2_in)
        y = min(y1_in, y2_in)
        w = max(0.01, abs(x2_in - x1_in))
        h = max(0.01, abs(y2_in - y1_in))
        flip_h = ' flipH="1"' if x2_in < x1_in else ""
        flip_v = ' flipV="1"' if y2_in < y1_in else ""
        self.shapes.append(
            f"<p:cxnSp>"
            f'<p:nvCxnSpPr><p:cNvPr id="{sid}" name="Line {sid}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>'
            f"<p:spPr>"
            f'<a:xfrm{flip_h}{flip_v}><a:off x="{in_emu(x)}" y="{in_emu(y)}"/><a:ext cx="{in_emu(w)}" cy="{in_emu(h)}"/></a:xfrm>'
            f'<a:prstGeom prst="line"><a:avLst/></a:prstGeom>'
            f'<a:ln w="{int(round(pt * EMU_PER_PT))}"><a:solidFill><a:srgbClr val="{_hex(color)}"/></a:solidFill></a:ln>'
            f"</p:spPr>"
            f"</p:cxnSp>"
        )

    def add_table(
        self,
        x_in: float,
        y_in: float,
        w_in: float,
        h_in: float,
        headers: list[str],
        rows: list[list[Any]],
        aligns: list[str] | None = None,
        header_pt: float = 12.5,
        body_pt: float = 11.5,
    ) -> None:
        sid = self._alloc_id()
        ncols = max(1, len(headers))
        # Compute proportional column widths from content
        col_weights = []
        for ci in range(ncols):
            w_max = cjk_width_units(headers[ci]) * 1.15
            for r in rows[:30]:
                if ci < len(r):
                    w_max = max(w_max, cjk_width_units(str(r[ci])))
            col_weights.append(max(8.0, min(42.0, w_max)))
        total_w = sum(col_weights)
        col_emus = [int(round(in_emu(w_in) * (cw / total_w))) for cw in col_weights]
        # Adjust rounding remainder on last column
        col_emus[-1] += in_emu(w_in) - sum(col_emus)

        nrows = 1 + len(rows)
        row_h_emu = max(in_emu(0.36), int(in_emu(h_in) / max(1, nrows)))
        header_h_emu = max(in_emu(0.44), int(row_h_emu * 1.08))

        def _cell(
            text: str,
            pt: float,
            fg: str,
            bg: str,
            bold: bool,
            align: str,
            border_color: str,
        ) -> str:
            p = self._para([(text, pt, fg, bold, False)], align=align, line_pct=112000)
            bdr = (
                f'<a:lnL w="6350"><a:solidFill><a:srgbClr val="{_hex(border_color)}"/></a:solidFill></a:lnL>'
                f'<a:lnR w="6350"><a:solidFill><a:srgbClr val="{_hex(border_color)}"/></a:solidFill></a:lnR>'
                f'<a:lnT w="6350"><a:solidFill><a:srgbClr val="{_hex(border_color)}"/></a:solidFill></a:lnT>'
                f'<a:lnB w="9525"><a:solidFill><a:srgbClr val="{_hex(border_color)}"/></a:solidFill></a:lnB>'
            )
            return (
                f"<a:tc>"
                f'<a:txBody><a:bodyPr anchor="ctr" lIns="73152" tIns="45720" rIns="73152" bIns="45720"/>'
                f"<a:lstStyle/>{p}</a:txBody>"
                f'<a:tcPr anchor="ctr">{bdr}<a:solidFill><a:srgbClr val="{_hex(bg)}"/></a:solidFill></a:tcPr>'
                f"</a:tc>"
            )

        align_map = {"left": "l", "center": "ctr", "right": "r", "l": "l", "ctr": "ctr", "r": "r"}
        resolved_aligns = [
            align_map.get((aligns[i] if aligns and i < len(aligns) else "left").lower(), "l")
            for i in range(ncols)
        ]

        grid_xml = "".join(f'<a:gridCol w="{cw}"/>' for cw in col_emus)
        tr_xml = []
        # Header row
        h_cells = "".join(
            _cell(
                str(headers[ci]),
                header_pt,
                "FFFFFF" if self.theme["primary"] != "38BDF8" else "0F172A",
                self.theme["primary"],
                True,
                resolved_aligns[ci],
                self.theme["border"],
            )
            for ci in range(ncols)
        )
        tr_xml.append(f'<a:tr h="{header_h_emu}">{h_cells}</a:tr>')

        # Data rows
        for ri, row in enumerate(rows):
            is_total_row = (
                ri == len(rows) - 1
                and len(row) > 0
                and any(k in str(row[0]).lower() for k in ("合计", "总计", "汇总", "total"))
            )
            row_bg = (
                self.theme["accent_soft"]
                if is_total_row
                else (self.theme["surface"] if ri % 2 == 0 else self.theme["surface_alt"])
            )
            cells = []
            for ci in range(ncols):
                val = str(row[ci]) if ci < len(row) else ""
                cell_align = resolved_aligns[ci]
                if not aligns and ci > 0 and _looks_numeric(val):
                    cell_align = "r"
                cells.append(
                    _cell(
                        val,
                        body_pt,
                        self.theme["text"],
                        row_bg,
                        is_total_row or ci == 0,
                        cell_align,
                        self.theme["border"],
                    )
                )
            tr_xml.append(f'<a:tr h="{row_h_emu}">{"".join(cells)}</a:tr>')

        self.shapes.append(
            f"<p:graphicFrame>"
            f'<p:nvGraphicFramePr><p:cNvPr id="{sid}" name="Table {sid}"/>'
            f'<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr>'
            f"<p:nvPr/></p:nvGraphicFramePr>"
            f'<p:xfrm><a:off x="{in_emu(x_in)}" y="{in_emu(y_in)}"/><a:ext cx="{in_emu(w_in)}" cy="{in_emu(h_in)}"/></p:xfrm>'
            f'<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">'
            f"<a:tbl>"
            f'<a:tblPr firstRow="1" bandRow="1"/>'
            f"<a:tblGrid>{grid_xml}</a:tblGrid>"
            f"{''.join(tr_xml)}"
            f"</a:tbl>"
            f"</a:graphicData></a:graphic>"
            f"</p:graphicFrame>"
        )

    def add_image(
        self,
        path: Path,
        x_in: float,
        y_in: float,
        max_w_in: float,
        max_h_in: float,
    ) -> tuple[float, float, float, float]:
        """Embed a PNG/JPEG preserving aspect ratio centered within the target box."""
        px_w, px_h, ext = _image_size(path)
        scale = min(max_w_in / px_w, max_h_in / px_h)
        w_in = px_w * scale
        h_in = px_h * scale
        cx_in = x_in + (max_w_in - w_in) / 2.0
        cy_in = y_in + (max_h_in - h_in) / 2.0

        rid = self._alloc_rid()
        media_name = f"slide{self.slide_index}_{rid}.{ext}"
        self.media_refs.append((media_name, path.read_bytes()))
        self.rels.append(
            (
                rid,
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
                f"../media/{media_name}",
            )
        )
        sid = self._alloc_id()
        self.shapes.append(
            f"<p:pic>"
            f'<p:nvPicPr><p:cNvPr id="{sid}" name="Picture {sid}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>'
            f'<p:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
            f"<p:spPr>"
            f'<a:xfrm><a:off x="{in_emu(cx_in)}" y="{in_emu(cy_in)}"/><a:ext cx="{in_emu(w_in)}" cy="{in_emu(h_in)}"/></a:xfrm>'
            f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
            f"</p:spPr>"
            f"</p:pic>"
        )
        return cx_in, cy_in, w_in, h_in

    def render_slide_xml(self) -> str:
        return (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
            'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
            "<p:cSld>"
            f'<p:bg><p:bgPr><a:solidFill><a:srgbClr val="{self.bg_hex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>'
            "<p:spTree>"
            '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
            '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/>'
            '<a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
            f"{''.join(self.shapes)}"
            "</p:spTree>"
            "</p:cSld>"
            '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>'
            "</p:sld>"
        )

    def render_rels_xml(self, has_notes: bool) -> str:
        entries = [
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>'
        ]
        for rid, rtype, target in self.rels:
            entries.append(f'<Relationship Id="{rid}" Type="{rtype}" Target="{target}"/>')
        if has_notes:
            n_rid = self._alloc_rid()
            entries.append(
                f'<Relationship Id="{n_rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide{self.slide_index}.xml"/>'
            )
        return (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f"{''.join(entries)}"
            "</Relationships>"
        )


def _looks_numeric(s: str) -> bool:
    cleaned = s.strip().replace(",", "").replace("%", "").replace("¥", "").replace("$", "").replace("+", "").replace("-", "")
    if not cleaned:
        return False
    try:
        float(cleaned)
        return True
    except ValueError:
        return False


def _draw_chrome(
    canvas: SlideCanvas,
    title: str,
    kicker: str,
    footer_brand: str,
    page_num: int,
    total_pages: int,
    warnings: list[dict[str, Any]],
) -> float:
    """Draw consistent top header bar, kicker, action title, divider, and bottom footer."""
    t = canvas.theme
    # Subtle top accent bar
    canvas.add_rect(0.0, 0.0, 13.333, 0.08, fill=t["primary"])

    y_title = 0.34
    if kicker:
        canvas.add_text(0.65, 0.24, 10.5, 0.28, kicker.upper(), pt=10.5, color=t["accent"], bold=True)
        y_title = 0.50

    title_pt = fit_font_pt(title, 12.0, 0.72, 23.0, 17.0)
    if estimate_wrapped_lines(title, 12.0, title_pt) > 2:
        warnings.append(
            {
                "slide": canvas.slide_index,
                "rule": "title_too_long",
                "detail": f"标题过长（超过 2 行），建议精简至 28 个中文字以内：{title[:40]}",
            }
        )
    canvas.add_text(0.65, y_title, 12.0, 0.74, title, pt=title_pt, color=t["text"], bold=True, line_pct=112000)

    divider_y = y_title + 0.78
    canvas.add_rect(0.65, divider_y, 12.03, 0.018, fill=t["border"])
    canvas.add_rect(0.65, divider_y, 1.35, 0.032, fill=t["accent"])

    # Footer
    canvas.add_rect(0.65, 6.96, 12.03, 0.012, fill=t["border"])
    if footer_brand:
        canvas.add_text(0.65, 7.02, 8.5, 0.30, footer_brand, pt=9.5, color=t["muted"])
    canvas.add_text(
        10.8,
        7.02,
        1.88,
        0.30,
        f"{page_num} / {total_pages}",
        pt=9.5,
        color=t["muted"],
        bold=True,
        align="r",
    )
    return divider_y + 0.24


def _normalize_item(item: Any) -> tuple[str, str]:
    if isinstance(item, dict):
        return str(item.get("heading") or item.get("title") or "").strip(), str(
            item.get("text") or item.get("desc") or item.get("body") or ""
        ).strip()
    return "", str(item).strip()


def _render_cover(canvas: SlideCanvas, spec: dict[str, Any], warnings: list[dict[str, Any]]) -> None:
    t = canvas.theme
    canvas.bg_hex = _hex(t["cover_bg"])
    # Architectural accent geometry on left and right
    canvas.add_rect(0.0, 0.0, 0.28, 7.5, fill=t["accent"])
    canvas.add_rect(10.6, 0.0, 2.733, 7.5, fill=t["primary"])
    canvas.add_rect(10.6, 4.9, 2.733, 0.08, fill=t["accent"])

    tag = str(spec.get("tag") or "").strip()
    if tag:
        canvas.add_rect(0.95, 1.05, min(4.2, max(1.6, cjk_width_units(tag) * 0.11 + 0.5)), 0.42, fill=t["accent"], rounded=True, radius_adj=18000)
        canvas.add_text(1.05, 1.08, 4.0, 0.36, tag, pt=11.5, color="FFFFFF", bold=True, anchor="ctr")

    title = str(spec.get("title") or "演示文稿").strip()
    title_pt = fit_font_pt(title, 9.0, 2.1, 38.0, 26.0)
    canvas.add_text(0.95, 1.85, 9.1, 2.1, title, pt=title_pt, color=t["cover_text"], bold=True, line_pct=116000)

    subtitle = str(spec.get("subtitle") or "").strip()
    if subtitle:
        sub_pt = fit_font_pt(subtitle, 8.8, 1.1, 18.0, 14.0)
        canvas.add_text(0.95, 4.05, 8.9, 1.1, subtitle, pt=sub_pt, color=t["cover_muted"], line_pct=128000)

    meta = [str(m).strip() for m in (spec.get("meta") or []) if str(m).strip()]
    if meta:
        canvas.add_rect(0.95, 5.55, 8.8, 0.02, fill=t["accent"])
        meta_line = "   |   ".join(meta)
        canvas.add_text(0.95, 5.78, 9.0, 0.65, meta_line, pt=12.5, color=t["cover_muted"])
    if cjk_width_units(title) > 76:
        warnings.append({"slide": canvas.slide_index, "rule": "cover_title_dense", "detail": "封面主标题字数偏多，建议控制在 30 个中文字以内"})


def _render_section(canvas: SlideCanvas, spec: dict[str, Any], footer_brand: str, page_num: int, total_pages: int) -> None:
    t = canvas.theme
    canvas.bg_hex = _hex(t["cover_bg"])
    canvas.add_rect(0.0, 0.0, 13.333, 0.10, fill=t["accent"])
    num = str(spec.get("number") or f"{page_num:02d}").strip()
    canvas.add_text(1.0, 1.55, 3.2, 1.4, num, pt=64.0, color=t["accent"], bold=True)
    canvas.add_rect(1.0, 3.05, 1.6, 0.07, fill=t["accent"])

    title = str(spec.get("title") or "").strip()
    title_pt = fit_font_pt(title, 11.0, 1.5, 34.0, 24.0)
    canvas.add_text(1.0, 3.32, 11.2, 1.5, title, pt=title_pt, color=t["cover_text"], bold=True, line_pct=116000)

    subtitle = str(spec.get("subtitle") or "").strip()
    if subtitle:
        canvas.add_text(1.0, 4.95, 10.6, 1.1, subtitle, pt=16.5, color=t["cover_muted"], line_pct=130000)

    if footer_brand:
        canvas.add_text(1.0, 6.95, 8.0, 0.3, footer_brand, pt=9.5, color=t["cover_muted"])
    canvas.add_text(10.8, 6.95, 1.88, 0.3, f"{page_num} / {total_pages}", pt=9.5, color=t["cover_muted"], align="r")


def _render_bullets(
    canvas: SlideCanvas,
    spec: dict[str, Any],
    content_y: float,
    warnings: list[dict[str, Any]],
) -> None:
    t = canvas.theme
    items = list(spec.get("items") or [])
    callout = spec.get("callout")
    has_callout = isinstance(callout, dict) and bool(callout.get("text") or callout.get("title"))

    list_w = 7.75 if has_callout else 12.03
    avail_h = 6.72 - content_y
    if len(items) > 6:
        warnings.append(
            {
                "slide": canvas.slide_index,
                "rule": "bullets_overcrowded",
                "detail": f"当前页有 {len(items)} 条要点（建议 <= 5 条），建议拆分为两页以保证可读性",
            }
        )

    n = max(1, len(items))
    gap = 0.16 if n <= 5 else 0.10
    card_h = max(0.62, (avail_h - gap * (n - 1)) / n)
    card_h = min(card_h, 1.25)

    for idx, raw in enumerate(items):
        heading, body = _normalize_item(raw)
        cy = content_y + idx * (card_h + gap)
        if cy + card_h > 6.86:
            warnings.append(
                {
                    "slide": canvas.slide_index,
                    "rule": "vertical_overflow_risk",
                    "detail": f"第 {idx + 1} 条内容接近底边，存在溢出风险",
                }
            )
            break
        canvas.add_rect(0.65, cy, list_w, card_h, fill=t["surface"], border=t["border"], rounded=True, radius_adj=5000)
        canvas.add_rect(0.65, cy, 0.09, card_h, fill=t["primary"] if idx % 2 == 0 else t["accent"])
        canvas.add_circle(0.92, cy + (card_h - 0.36) / 2.0, 0.36, fill=t["primary"], text=str(idx + 1), pt=11.0)

        tx_x = 1.44
        tx_w = list_w - 0.96
        if heading and body:
            h_pt = fit_font_pt(heading, tx_w, card_h * 0.44, 14.5, 11.5)
            b_pt = fit_font_pt(body, tx_w, card_h * 0.56, 12.5, 10.0)
            p1 = canvas._para([(heading, h_pt, t["text"], True, False)], space_after_pt=2.5, line_pct=112000)
            p2 = canvas._para([(body, b_pt, t["muted"], False, False)], line_pct=118000)
            canvas.add_textbox(tx_x, cy + 0.05, tx_w, card_h - 0.10, [p1, p2], anchor="ctr", pad_lr_in=0.04, pad_tb_in=0.02)
            if estimate_wrapped_lines(body, tx_w, b_pt) > 3:
                warnings.append({"slide": canvas.slide_index, "rule": "item_text_dense", "detail": f"第 {idx + 1} 条正文字数偏多：{body[:24]}..."})
        else:
            full = heading or body
            f_pt = fit_font_pt(full, tx_w, card_h - 0.12, 14.0, 10.5)
            canvas.add_text(tx_x, cy + 0.05, tx_w, card_h - 0.10, full, pt=f_pt, color=t["text"], anchor="ctr")

    if has_callout:
        cx = 8.70
        cw = 3.98
        ch = min(avail_h, 4.8)
        canvas.add_rect(cx, content_y, cw, ch, fill=t["surface_alt"], border=t["accent"], border_pt=1.25, rounded=True, radius_adj=5000)
        canvas.add_rect(cx, content_y, cw, 0.10, fill=t["accent"])
        ctitle = str(callout.get("title") or "核心洞察").strip()
        ctext = str(callout.get("text") or "").strip()
        canvas.add_text(cx + 0.24, content_y + 0.28, cw - 0.48, 0.45, ctitle, pt=15.0, color=t["primary"], bold=True)
        body_pt = fit_font_pt(ctext, cw - 0.48, ch - 0.95, 13.5, 10.5)
        canvas.add_text(cx + 0.24, content_y + 0.84, cw - 0.48, ch - 1.05, ctext, pt=body_pt, color=t["text"], line_pct=132000)


def _render_two_column(
    canvas: SlideCanvas,
    spec: dict[str, Any],
    content_y: float,
    warnings: list[dict[str, Any]],
) -> None:
    t = canvas.theme
    avail_h = 6.72 - content_y
    col_w = 5.82
    gap = 0.39
    cols = [
        (0.65, spec.get("left") or {}, t["primary"]),
        (0.65 + col_w + gap, spec.get("right") or {}, t["accent"]),
    ]
    for ci, (cx, col, bar_color) in enumerate(cols):
        highlight = bool(col.get("highlight"))
        bg = t["surface_alt"] if highlight else t["surface"]
        canvas.add_rect(cx, content_y, col_w, avail_h, fill=bg, border=bar_color if highlight else t["border"], border_pt=1.25 if highlight else 0.75, rounded=True, radius_adj=4500)
        canvas.add_rect(cx, content_y, col_w, 0.54, fill=bar_color)
        header_fg = "FFFFFF" if bar_color != "38BDF8" else "0F172A"
        canvas.add_text(cx + 0.24, content_y + 0.08, col_w - 0.48, 0.38, str(col.get("title") or f"栏目 {ci + 1}"), pt=15.0, color=header_fg, bold=True, anchor="ctr")

        items = list(col.get("items") or [])
        if len(items) > 6:
            warnings.append({"slide": canvas.slide_index, "rule": "column_overcrowded", "detail": f"第 {ci + 1} 栏条目过多（{len(items)} 条）"})
        paras: list[str] = []
        est_pt = 13.0 if len(items) <= 4 else 11.5
        for raw in items:
            h, b = _normalize_item(raw)
            if h and b:
                paras.append(
                    canvas._para(
                        [("▪  ", est_pt, bar_color, True, False), (h + "：", est_pt, t["text"], True, False), (b, est_pt, t["muted"], False, False)],
                        space_after_pt=8.0,
                        line_pct=126000,
                    )
                )
            else:
                paras.append(
                    canvas._para(
                        [("▪  ", est_pt, bar_color, True, False), (h or b, est_pt, t["text"], False, False)],
                        space_after_pt=8.0,
                        line_pct=126000,
                    )
                )
        if paras:
            canvas.add_textbox(cx + 0.24, content_y + 0.72, col_w - 0.48, avail_h - 0.90, paras, pad_lr_in=0.04, pad_tb_in=0.04)


def _render_kpi(
    canvas: SlideCanvas,
    spec: dict[str, Any],
    content_y: float,
    warnings: list[dict[str, Any]],
) -> None:
    t = canvas.theme
    metrics = list(spec.get("metrics") or [])
    if not metrics:
        warnings.append({"slide": canvas.slide_index, "rule": "kpi_empty", "detail": "kpi 版式缺少 metrics 数组"})
        return
    if len(metrics) > 4:
        warnings.append({"slide": canvas.slide_index, "rule": "kpi_too_many", "detail": f"单页 KPI 建议 2~4 张，当前 {len(metrics)} 张已截断前 4 张展示"})
        metrics = metrics[:4]

    takeaway = str(spec.get("takeaway") or "").strip()
    card_h = 3.55 if takeaway else 4.65
    gap = 0.28
    n = len(metrics)
    card_w = (12.03 - gap * (n - 1)) / n

    for idx, m in enumerate(metrics):
        cx = 0.65 + idx * (card_w + gap)
        label = str(m.get("label") or "").strip()
        value = str(m.get("value") or "").strip()
        delta = str(m.get("delta") or "").strip()
        note = str(m.get("note") or "").strip()
        tone = str(m.get("tone") or "neutral").lower()
        tone_color = t["positive"] if tone == "positive" else (t["negative"] if tone == "negative" else t["accent"])

        canvas.add_rect(cx, content_y, card_w, card_h, fill=t["surface"], border=t["border"], rounded=True, radius_adj=5000)
        canvas.add_rect(cx, content_y, card_w, 0.10, fill=t["primary"] if idx % 2 == 0 else t["accent"])

        canvas.add_text(cx + 0.24, content_y + 0.30, card_w - 0.48, 0.46, label, pt=13.5, color=t["muted"], bold=True)
        val_pt = fit_font_pt(value, card_w - 0.44, 1.05, 36.0 if n <= 3 else 30.0, 20.0)
        canvas.add_text(cx + 0.22, content_y + 0.92, card_w - 0.44, 1.05, value, pt=val_pt, color=t["primary"], bold=True, anchor="ctr")

        if delta:
            badge_w = min(card_w - 0.48, max(1.1, cjk_width_units(delta) * 0.11 + 0.42))
            canvas.add_rect(cx + 0.24, content_y + 2.08, badge_w, 0.38, fill=t["surface_alt"], border=tone_color, rounded=True, radius_adj=18000)
            canvas.add_text(cx + 0.28, content_y + 2.09, badge_w - 0.08, 0.36, delta, pt=11.5, color=tone_color, bold=True, align="ctr", anchor="ctr")

        if note:
            n_pt = fit_font_pt(note, card_w - 0.48, card_h - 2.70, 11.5, 9.5)
            canvas.add_text(cx + 0.24, content_y + 2.62, card_w - 0.48, card_h - 2.75, note, pt=n_pt, color=t["muted"], line_pct=124000)

    if takeaway:
        ty = content_y + card_h + 0.28
        th = max(0.85, 6.72 - ty)
        canvas.add_rect(0.65, ty, 12.03, th, fill=t["surface_alt"], border=t["accent"], border_pt=1.0, rounded=True, radius_adj=6000)
        canvas.add_rect(0.65, ty, 0.10, th, fill=t["accent"])
        tk_pt = fit_font_pt(takeaway, 11.4, th - 0.12, 13.5, 11.0)
        canvas.add_text(0.95, ty + 0.08, 11.5, th - 0.16, takeaway, pt=tk_pt, color=t["text"], bold=False, anchor="ctr")


def _render_table(
    canvas: SlideCanvas,
    spec: dict[str, Any],
    content_y: float,
    warnings: list[dict[str, Any]],
) -> None:
    headers = [str(h) for h in (spec.get("headers") or [])]
    rows = list(spec.get("rows") or [])
    footnote = str(spec.get("footnote") or "").strip()
    aligns = spec.get("align")

    if not headers:
        warnings.append({"slide": canvas.slide_index, "rule": "table_empty", "detail": "table 版式缺少 headers"})
        return
    if len(headers) > 8:
        warnings.append({"slide": canvas.slide_index, "rule": "table_too_wide", "detail": f"表格列数过多（{len(headers)} 列），建议合并至 6 列以内"})
    if len(rows) > 10:
        warnings.append({"slide": canvas.slide_index, "rule": "table_too_tall", "detail": f"表格行数较多（{len(rows)} 行），建议拆分或仅保留汇总行"})

    tbl_h = (6.30 if footnote else 6.70) - content_y
    body_pt = 12.0 if len(rows) <= 6 else (10.5 if len(rows) <= 9 else 9.5)
    canvas.add_table(0.65, content_y, 12.03, min(tbl_h, max(1.6, (len(rows) + 1) * 0.56)), headers, rows, aligns=aligns, body_pt=body_pt)
    if footnote:
        canvas.add_text(0.65, 6.42, 12.03, 0.38, footnote, pt=10.0, color=canvas.theme["muted"], italic=True)


def _render_chart(
    canvas: SlideCanvas,
    spec: dict[str, Any],
    content_y: float,
    warnings: list[dict[str, Any]],
) -> None:
    """Render crisp native vector column, horizontal bar, or line charts using DrawingML primitives."""
    t = canvas.theme
    ctype = str(spec.get("chart_type") or "column").lower()
    categories = [str(c) for c in (spec.get("categories") or [])]
    series = list(spec.get("series") or [])
    unit = str(spec.get("unit") or "").strip()
    takeaway = str(spec.get("takeaway") or "").strip()
    palette = [c.strip() for c in t["series"].split(",") if c.strip()]

    if not categories or not series:
        warnings.append({"slide": canvas.slide_index, "rule": "chart_empty", "detail": "chart 版式缺少 categories 或 series"})
        return

    all_vals = [float(v) for s in series for v in (s.get("values") or []) if isinstance(v, (int, float))]
    if not all_vals:
        warnings.append({"slide": canvas.slide_index, "rule": "chart_no_numeric_values", "detail": "chart series 缺少有效数值"})
        return

    chart_w = 8.45 if takeaway else 12.03
    chart_h = 6.70 - content_y
    # Card frame
    canvas.add_rect(0.65, content_y, chart_w, chart_h, fill=t["surface"], border=t["border"], rounded=True, radius_adj=4000)

    # Legend & unit header inside card
    lx = 0.92
    ly = content_y + 0.18
    for si, s in enumerate(series):
        col = palette[si % len(palette)]
        name = str(s.get("name") or f"系列{si + 1}")
        canvas.add_rect(lx, ly + 0.08, 0.22, 0.14, fill=col, rounded=True, radius_adj=12000)
        nw = max(0.85, cjk_width_units(name) * 0.095 + 0.25)
        canvas.add_text(lx + 0.28, ly, nw, 0.30, name, pt=10.5, color=t["text"], bold=True)
        lx += 0.35 + nw
    if unit:
        canvas.add_text(0.65 + chart_w - 2.6, ly, 2.35, 0.30, f"单位：{unit}", pt=10.0, color=t["muted"], align="r")

    max_v = max(all_vals)
    min_v = min(0.0, min(all_vals))
    span = max(1e-6, max_v - min_v)
    # Nice rounded ceiling
    mag = 10 ** math.floor(math.log10(max(1e-6, max_v))) if max_v > 0 else 1.0
    nice_max = math.ceil((max_v * 1.14) / (mag * 0.5)) * (mag * 0.5) if max_v > 0 else 10.0
    nice_span = max(1e-6, nice_max - min_v)

    if ctype == "bar":
        # Horizontal bars
        plot_x = 0.65 + 2.15
        plot_y = content_y + 0.65
        plot_w = chart_w - 2.95
        plot_h = chart_h - 1.00
        nc = len(categories)
        ns = len(series)
        group_h = plot_h / max(1, nc)
        bar_h = min(0.42, (group_h * 0.72) / max(1, ns))
        # Vertical gridlines
        for g in range(5):
            gx = plot_x + plot_w * (g / 4.0)
            canvas.add_line(gx, plot_y, gx, plot_y + plot_h, color=t["border"], pt=0.6)
            gv = min_v + nice_span * (g / 4.0)
            canvas.add_text(gx - 0.45, plot_y + plot_h + 0.04, 0.90, 0.25, _fmt_num(gv), pt=9.5, color=t["muted"], align="ctr")
        for ci, cat in enumerate(categories):
            gy = plot_y + ci * group_h
            canvas.add_text(0.80, gy, 1.90, group_h, cat, pt=11.0, color=t["text"], bold=True, align="r", anchor="ctr")
            top_offset = (group_h - bar_h * ns) / 2.0
            for si, s in enumerate(series):
                vals = s.get("values") or []
                v = float(vals[ci]) if ci < len(vals) else 0.0
                bw = max(0.04, plot_w * ((v - min_v) / nice_span))
                by = gy + top_offset + si * bar_h
                col = palette[si % len(palette)]
                canvas.add_rect(plot_x, by, bw, bar_h * 0.86, fill=col, rounded=True, radius_adj=6000)
                canvas.add_text(plot_x + bw + 0.06, by - 0.02, 0.75, bar_h, _fmt_num(v), pt=10.0, color=t["text"], bold=True, anchor="ctr")
    else:
        # Column or Line chart
        plot_x = 0.65 + 0.92
        plot_y = content_y + 0.70
        plot_w = chart_w - 1.25
        plot_h = chart_h - 1.38
        nc = len(categories)
        ns = len(series)
        # Horizontal gridlines
        for g in range(5):
            frac = g / 4.0
            gy = plot_y + plot_h * (1.0 - frac)
            canvas.add_line(plot_x, gy, plot_x + plot_w, gy, color=t["border"], pt=0.7 if g > 0 else 1.2)
            gv = min_v + nice_span * frac
            canvas.add_text(0.72, gy - 0.14, 0.78, 0.28, _fmt_num(gv), pt=9.5, color=t["muted"], align="r", anchor="ctr")

        group_w = plot_w / max(1, nc)
        if ctype == "line":
            for si, s in enumerate(series):
                col = palette[si % len(palette)]
                vals = s.get("values") or []
                pts: list[tuple[float, float, float]] = []
                for ci in range(nc):
                    v = float(vals[ci]) if ci < len(vals) else 0.0
                    px = plot_x + (ci + 0.5) * group_w
                    py = plot_y + plot_h * (1.0 - (v - min_v) / nice_span)
                    pts.append((px, py, v))
                for pi in range(len(pts) - 1):
                    canvas.add_line(pts[pi][0], pts[pi][1], pts[pi + 1][0], pts[pi + 1][1], color=col, pt=2.2)
                for px, py, v in pts:
                    canvas.add_circle(px - 0.075, py - 0.075, 0.15, fill=col)
                    canvas.add_text(px - 0.42, max(plot_y - 0.28, py - 0.34), 0.84, 0.26, _fmt_num(v), pt=9.5, color=col, bold=True, align="ctr")
        else:
            bar_w = min(0.62, (group_w * 0.70) / max(1, ns))
            val_pt = 8.5 if ns >= 2 else 9.5
            for ci in range(nc):
                gx = plot_x + ci * group_w
                left_offset = (group_w - bar_w * ns) / 2.0
                for si, s in enumerate(series):
                    vals = s.get("values") or []
                    v = float(vals[ci]) if ci < len(vals) else 0.0
                    bh = max(0.04, plot_h * ((v - min_v) / nice_span))
                    bx = gx + left_offset + si * bar_w
                    by = plot_y + plot_h - bh
                    col = palette[si % len(palette)]
                    canvas.add_rect(bx, by, bar_w * 0.84, bh, fill=col, rounded=True, radius_adj=5000)
                    canvas.add_text(bx - 0.06, max(plot_y - 0.24, by - 0.27), bar_w * 0.84 + 0.12, 0.24, _fmt_num(v), pt=val_pt, color=t["text"], bold=True, align="ctr")

        # X axis labels
        for ci, cat in enumerate(categories):
            gx = plot_x + ci * group_w
            lbl_pt = 10.5 if nc <= 6 else 9.0
            canvas.add_text(gx, plot_y + plot_h + 0.08, group_w, 0.44, cat, pt=lbl_pt, color=t["text"], bold=True, align="ctr")

    if takeaway:
        tx = 0.65 + chart_w + 0.28
        tw = 12.03 - chart_w - 0.28
        canvas.add_rect(tx, content_y, tw, chart_h, fill=t["surface_alt"], border=t["accent"], border_pt=1.1, rounded=True, radius_adj=4500)
        canvas.add_rect(tx, content_y, tw, 0.10, fill=t["accent"])
        canvas.add_text(tx + 0.22, content_y + 0.28, tw - 0.44, 0.42, "关键结论", pt=14.5, color=t["primary"], bold=True)
        tk_pt = fit_font_pt(takeaway, tw - 0.44, chart_h - 0.96, 13.0, 10.5)
        canvas.add_text(tx + 0.22, content_y + 0.82, tw - 0.44, chart_h - 1.00, takeaway, pt=tk_pt, color=t["text"], line_pct=134000)


def _fmt_num(v: float) -> str:
    if abs(v) >= 1000 and abs(v - round(v)) < 1e-6:
        return f"{int(round(v)):,}"
    if abs(v - round(v)) < 1e-6:
        return str(int(round(v)))
    return f"{v:.1f}"


def _render_timeline(
    canvas: SlideCanvas,
    spec: dict[str, Any],
    content_y: float,
    warnings: list[dict[str, Any]],
) -> None:
    t = canvas.theme
    steps = list(spec.get("steps") or [])
    if not steps:
        warnings.append({"slide": canvas.slide_index, "rule": "timeline_empty", "detail": "timeline 版式缺少 steps 数组"})
        return
    if len(steps) > 5:
        warnings.append({"slide": canvas.slide_index, "rule": "timeline_too_many", "detail": f"时间轴建议 3~5 个阶段，当前 {len(steps)} 个已截断前 5 个"})
        steps = steps[:5]

    n = len(steps)
    gap = 0.24
    card_w = (12.03 - gap * (n - 1)) / n
    rail_y = content_y + 0.58
    canvas.add_rect(0.65 + card_w / 2.0, rail_y - 0.03, 12.03 - card_w, 0.06, fill=t["border"])

    for idx, st in enumerate(steps):
        cx = 0.65 + idx * (card_w + gap)
        center_x = cx + card_w / 2.0
        col = t["primary"] if idx % 2 == 0 else t["accent"]
        canvas.add_circle(center_x - 0.28, rail_y - 0.28, 0.56, fill=col, text=f"{idx + 1:02d}", pt=13.0)

        period = str(st.get("period") or "").strip()
        if period:
            canvas.add_text(cx, content_y + 0.02, card_w, 0.30, period, pt=11.0, color=col, bold=True, align="ctr")

        card_y = rail_y + 0.50
        card_h = max(2.2, 6.68 - card_y)
        canvas.add_rect(cx, card_y, card_w, card_h, fill=t["surface"], border=t["border"], rounded=True, radius_adj=5000)
        canvas.add_rect(cx, card_y, card_w, 0.08, fill=col)

        stitle = str(st.get("title") or "").strip()
        sdesc = str(st.get("desc") or "").strip()
        t_pt = fit_font_pt(stitle, card_w - 0.32, 0.72, 14.5, 11.5)
        canvas.add_text(cx + 0.16, card_y + 0.24, card_w - 0.32, 0.72, stitle, pt=t_pt, color=t["text"], bold=True)
        d_pt = fit_font_pt(sdesc, card_w - 0.32, card_h - 1.15, 12.0, 10.0)
        canvas.add_text(cx + 0.16, card_y + 1.02, card_w - 0.32, card_h - 1.18, sdesc, pt=d_pt, color=t["muted"], line_pct=128000)


def _render_image_text(
    canvas: SlideCanvas,
    spec: dict[str, Any],
    content_y: float,
    base_dir: Path,
    warnings: list[dict[str, Any]],
) -> None:
    t = canvas.theme
    side = str(spec.get("image_side") or "left").lower()
    avail_h = 6.70 - content_y
    img_w = 5.75
    txt_w = 5.88
    gap = 0.40
    img_x = 0.65 if side != "right" else 0.65 + txt_w + gap
    txt_x = 0.65 + img_w + gap if side != "right" else 0.65

    caption = str(spec.get("caption") or "").strip()
    img_box_h = avail_h - (0.42 if caption else 0.0)
    canvas.add_rect(img_x, content_y, img_w, img_box_h, fill=t["surface"], border=t["border"], rounded=True, radius_adj=4000)

    raw_img = str(spec.get("image_path") or "").strip()
    resolved = Path(raw_img) if raw_img else None
    if resolved and not resolved.is_absolute():
        resolved = (base_dir / resolved).resolve()
    if resolved and resolved.is_file():
        canvas.add_image(resolved, img_x + 0.14, content_y + 0.14, img_w - 0.28, img_box_h - 0.28)
    else:
        warnings.append({"slide": canvas.slide_index, "rule": "missing_image", "detail": f"图片路径不存在：{raw_img}"})
        canvas.add_text(img_x + 0.2, content_y + 0.2, img_w - 0.4, img_box_h - 0.4, f"[图片缺失: {raw_img}]", pt=12.0, color=t["negative"], align="ctr", anchor="ctr")

    if caption:
        canvas.add_text(img_x, content_y + img_box_h + 0.06, img_w, 0.34, caption, pt=10.5, color=t["muted"], align="ctr")

    items = list(spec.get("items") or [])
    paras: list[str] = []
    pt = 13.5 if len(items) <= 4 else 11.5
    for raw in items:
        h, b = _normalize_item(raw)
        if h and b:
            paras.append(
                canvas._para(
                    [("▸  ", pt, t["accent"], True, False), (h + "：", pt, t["text"], True, False), (b, pt, t["muted"], False, False)],
                    space_after_pt=10.0,
                    line_pct=128000,
                )
            )
        else:
            paras.append(
                canvas._para(
                    [("▸  ", pt, t["accent"], True, False), (h or b, pt, t["text"], False, False)],
                    space_after_pt=10.0,
                    line_pct=128000,
                )
            )
    if paras:
        canvas.add_textbox(txt_x, content_y + 0.10, txt_w, avail_h - 0.20, paras)


def _render_closing(canvas: SlideCanvas, spec: dict[str, Any]) -> None:
    t = canvas.theme
    canvas.bg_hex = _hex(t["cover_bg"])
    canvas.add_rect(0.0, 0.0, 13.333, 0.12, fill=t["accent"])
    canvas.add_rect(0.0, 7.38, 13.333, 0.12, fill=t["primary"])

    title = str(spec.get("title") or "感谢聆听 · Q&A").strip()
    canvas.add_text(1.0, 2.25, 11.333, 1.2, title, pt=40.0, color=t["cover_text"], bold=True, align="ctr", anchor="ctr")
    canvas.add_rect(5.75, 3.60, 1.833, 0.07, fill=t["accent"])

    subtitle = str(spec.get("subtitle") or "").strip()
    if subtitle:
        canvas.add_text(1.6, 3.92, 10.133, 0.9, subtitle, pt=17.0, color=t["cover_muted"], align="ctr")

    contacts = [str(c).strip() for c in (spec.get("contacts") or []) if str(c).strip()]
    if contacts:
        canvas.add_text(1.5, 5.45, 10.333, 0.7, "   |   ".join(contacts), pt=12.5, color=t["cover_muted"], align="ctr")


def _build_theme_xml(theme: dict[str, str]) -> str:
    latin = xml_escape(theme["font_latin"])
    cjk = xml_escape(theme["font_cjk"])
    series = [c.strip() for c in theme["series"].split(",")]
    while len(series) < 6:
        series.append(theme["primary"])
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="AstmoraTheme">'
        "<a:themeElements>"
        '<a:clrScheme name="Astmora">'
        f'<a:dk1><a:srgbClr val="{_hex(theme["text"])}"/></a:dk1>'
        f'<a:lt1><a:srgbClr val="{_hex(theme["bg"])}"/></a:lt1>'
        f'<a:dk2><a:srgbClr val="{_hex(theme["primary"])}"/></a:dk2>'
        f'<a:lt2><a:srgbClr val="{_hex(theme["surface_alt"])}"/></a:lt2>'
        f'<a:accent1><a:srgbClr val="{_hex(series[0])}"/></a:accent1>'
        f'<a:accent2><a:srgbClr val="{_hex(series[1])}"/></a:accent2>'
        f'<a:accent3><a:srgbClr val="{_hex(series[2])}"/></a:accent3>'
        f'<a:accent4><a:srgbClr val="{_hex(series[3])}"/></a:accent4>'
        f'<a:accent5><a:srgbClr val="{_hex(series[4])}"/></a:accent5>'
        f'<a:accent6><a:srgbClr val="{_hex(series[5])}"/></a:accent6>'
        f'<a:hlink><a:srgbClr val="{_hex(theme["accent"])}"/></a:hlink>'
        f'<a:folHlink><a:srgbClr val="{_hex(theme["muted"])}"/></a:folHlink>'
        "</a:clrScheme>"
        '<a:fontScheme name="AstmoraFonts">'
        f'<a:majorFont><a:latin typeface="{latin}"/><a:ea typeface="{cjk}"/><a:cs typeface="{latin}"/></a:majorFont>'
        f'<a:minorFont><a:latin typeface="{latin}"/><a:ea typeface="{cjk}"/><a:cs typeface="{latin}"/></a:minorFont>'
        "</a:fontScheme>"
        '<a:fmtScheme name="AstmoraFmt">'
        '<a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>'
        '<a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="25400"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>'
        "<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>"
        '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>'
        "</a:fmtScheme>"
        "</a:themeElements>"
        "</a:theme>"
    )


def _build_notes_slide_xml(notes_text: str) -> str:
    paras = "".join(
        f'<a:p><a:r><a:rPr lang="zh-CN" sz="1200"/><a:t>{xml_escape(line)}</a:t></a:r></a:p>'
        for line in notes_text.splitlines()
    )
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
        'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
        "<p:cSld><p:spTree>"
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
        "<p:sp>"
        '<p:nvSpPr><p:cNvPr id="2" name="Notes Placeholder"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>'
        "<p:spPr/>"
        f"<p:txBody><a:bodyPr/><a:lstStyle/>{paras}</p:txBody>"
        "</p:sp>"
        "</p:spTree></p:cSld>"
        '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>'
        "</p:notes>"
    )


def build_pptx(spec: dict[str, Any], out_path: Path, base_dir: Path | None = None) -> dict[str, Any]:
    theme_name = str(spec.get("theme") or "executive_slate").strip()
    if theme_name not in THEMES:
        raise ValueError(f"Unknown theme '{theme_name}'. Available: {', '.join(THEMES)}")
    theme = dict(THEMES[theme_name])
    if spec.get("font_cjk"):
        theme["font_cjk"] = str(spec["font_cjk"]).strip()
    if spec.get("font_latin"):
        theme["font_latin"] = str(spec["font_latin"]).strip()

    slides_spec = list(spec.get("slides") or [])
    if not slides_spec:
        raise ValueError("Deck spec must contain a non-empty 'slides' list")

    footer_brand = str(spec.get("footer") or spec.get("brand") or "").strip()
    deck_title = str(spec.get("title") or slides_spec[0].get("title") or "Presentation").strip()
    author = str(spec.get("author") or "Astmora").strip()
    resolved_base = base_dir or Path.cwd()
    warnings: list[dict[str, Any]] = []
    total = len(slides_spec)
    canvases: list[SlideCanvas] = []

    for idx, sspec in enumerate(slides_spec, start=1):
        layout = str(sspec.get("layout") or ("cover" if idx == 1 else "bullets")).strip().lower()
        notes = str(sspec.get("notes") or "").strip()
        canvas = SlideCanvas(idx, theme, bg_hex=sspec.get("bg"), notes=notes)

        if layout == "cover":
            _render_cover(canvas, sspec, warnings)
        elif layout == "section":
            _render_section(canvas, sspec, footer_brand, idx, total)
        elif layout == "closing":
            _render_closing(canvas, sspec)
        else:
            title = str(sspec.get("title") or f"Slide {idx}").strip()
            kicker = str(sspec.get("kicker") or "").strip()
            content_y = _draw_chrome(canvas, title, kicker, footer_brand, idx, total, warnings)
            if layout == "bullets":
                _render_bullets(canvas, sspec, content_y, warnings)
            elif layout == "two_column":
                _render_two_column(canvas, sspec, content_y, warnings)
            elif layout == "kpi":
                _render_kpi(canvas, sspec, content_y, warnings)
            elif layout == "table":
                _render_table(canvas, sspec, content_y, warnings)
            elif layout == "chart":
                _render_chart(canvas, sspec, content_y, warnings)
            elif layout == "timeline":
                _render_timeline(canvas, sspec, content_y, warnings)
            elif layout == "image_text":
                _render_image_text(canvas, sspec, content_y, resolved_base, warnings)
            else:
                warnings.append({"slide": idx, "rule": "unknown_layout", "detail": f"未知版式 '{layout}'，已回退为 bullets"})
                _render_bullets(canvas, sspec, content_y, warnings)

        canvases.append(canvas)

    # Assemble OOXML package
    out_path.parent.mkdir(parents=True, exist_ok=True)
    has_any_notes = any(c.notes for c in canvases)
    now_iso = _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    overrides = [
        '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
        '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>',
        '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>',
        '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
        '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>',
    ]
    if has_any_notes:
        overrides.append(
            '<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>'
        )
    for c in canvases:
        overrides.append(
            f'<Override PartName="/ppt/slides/slide{c.slide_index}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'
        )
        if c.notes:
            overrides.append(
                f'<Override PartName="/ppt/notesSlides/notesSlide{c.slide_index}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>'
            )

    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Default Extension="png" ContentType="image/png"/>'
        '<Default Extension="jpeg" ContentType="image/jpeg"/>'
        '<Default Extension="jpg" ContentType="image/jpeg"/>'
        f"{''.join(overrides)}"
        "</Types>"
    )

    root_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>'
        "</Relationships>"
    )

    pres_rels_items = [
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>',
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>',
    ]
    next_pres_rid = 3
    notes_master_xml_block = ""
    if has_any_notes:
        nm_rid = f"rId{next_pres_rid}"
        next_pres_rid += 1
        pres_rels_items.append(
            f'<Relationship Id="{nm_rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster" Target="notesMasters/notesMaster1.xml"/>'
        )
        notes_master_xml_block = f'<p:notesMasterIdLst><p:notesMasterId r:id="{nm_rid}"/></p:notesMasterIdLst>'

    sld_id_entries = []
    for c in canvases:
        rid = f"rId{next_pres_rid}"
        next_pres_rid += 1
        pres_rels_items.append(
            f'<Relationship Id="{rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide{c.slide_index}.xml"/>'
        )
        sld_id_entries.append(f'<p:sldId id="{255 + c.slide_index}" r:id="{rid}"/>')

    presentation_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
        'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" saveSubsetFonts="1">'
        '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
        f"{notes_master_xml_block}"
        f"<p:sldIdLst>{''.join(sld_id_entries)}</p:sldIdLst>"
        f'<p:sldSz cx="{SLIDE_W}" cy="{SLIDE_H}"/>'
        '<p:notesSz cx="6858000" cy="9144000"/>'
        "</p:presentation>"
    )

    pres_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        f"{''.join(pres_rels_items)}"
        "</Relationships>"
    )

    slide_master_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
        'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
        "<p:cSld><p:spTree>"
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
        "</p:spTree></p:cSld>"
        '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
        '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
        "</p:sldMaster>"
    )
    slide_master_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>'
        "</Relationships>"
    )

    slide_layout_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
        'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">'
        '<p:cSld name="Blank"><p:spTree>'
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
        "</p:spTree></p:cSld>"
        '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>'
        "</p:sldLayout>"
    )
    slide_layout_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>'
        "</Relationships>"
    )

    notes_master_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<p:notesMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
        'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
        "<p:cSld><p:spTree>"
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
        "</p:spTree></p:cSld>"
        '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
        "</p:notesMaster>"
    )
    notes_master_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>'
        "</Relationships>"
    )

    core_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
        'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        f"<dc:title>{xml_escape(deck_title)}</dc:title>"
        f"<dc:creator>{xml_escape(author)}</dc:creator>"
        f'<dcterms:created xsi:type="dcterms:W3CDTF">{now_iso}</dcterms:created>'
        f'<dcterms:modified xsi:type="dcterms:W3CDTF">{now_iso}</dcterms:modified>'
        "</cp:coreProperties>"
    )
    app_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
        "<Application>Astmora ppt-maker</Application>"
        f"<Slides>{total}</Slides>"
        "</Properties>"
    )

    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", root_rels)
        zf.writestr("docProps/core.xml", core_xml)
        zf.writestr("docProps/app.xml", app_xml)
        zf.writestr("ppt/presentation.xml", presentation_xml)
        zf.writestr("ppt/_rels/presentation.xml.rels", pres_rels)
        zf.writestr("ppt/theme/theme1.xml", _build_theme_xml(theme))
        zf.writestr("ppt/slideMasters/slideMaster1.xml", slide_master_xml)
        zf.writestr("ppt/slideMasters/_rels/slideMaster1.xml.rels", slide_master_rels)
        zf.writestr("ppt/slideLayouts/slideLayout1.xml", slide_layout_xml)
        zf.writestr("ppt/slideLayouts/_rels/slideLayout1.xml.rels", slide_layout_rels)
        if has_any_notes:
            zf.writestr("ppt/notesMasters/notesMaster1.xml", notes_master_xml)
            zf.writestr("ppt/notesMasters/_rels/notesMaster1.xml.rels", notes_master_rels)
        for c in canvases:
            zf.writestr(f"ppt/slides/slide{c.slide_index}.xml", c.render_slide_xml())
            zf.writestr(f"ppt/slides/_rels/slide{c.slide_index}.xml.rels", c.render_rels_xml(bool(c.notes)))
            for media_name, raw in c.media_refs:
                zf.writestr(f"ppt/media/{media_name}", raw)
            if c.notes:
                zf.writestr(f"ppt/notesSlides/notesSlide{c.slide_index}.xml", _build_notes_slide_xml(c.notes))
                nrels = (
                    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
                    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                    f'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster" Target="../notesMasters/notesMaster1.xml"/>'
                    f'<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide{c.slide_index}.xml"/>'
                    "</Relationships>"
                )
                zf.writestr(f"ppt/notesSlides/_rels/notesSlide{c.slide_index}.xml.rels", nrels)

    return {
        "ok": True,
        "backend": "ooxml-pure-python",
        "output_path": str(out_path),
        "bytes": out_path.stat().st_size,
        "theme": theme_name,
        "slides_count": total,
        "notes_count": sum(1 for c in canvases if c.notes),
        "layout_warnings": warnings,
    }


def load_spec(path: Path) -> dict[str, Any]:
    raw = path.read_text(encoding="utf-8")
    if path.suffix.lower() in (".yaml", ".yml"):
        try:
            import yaml  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError("PyYAML is required to load .yaml specs; use .json or install pyyaml") from exc
        data = yaml.safe_load(raw)
    else:
        data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("Deck spec root must be a JSON/YAML object")
    return data


def run_selftest() -> dict[str, Any]:
    checks_passed = 0
    checks_failed = 0
    details: list[str] = []

    sample = {
        "title": "Q4 经营分析与增长规划",
        "theme": "emerald_craft",
        "footer": "Astmora 经营分析部 · 内部汇报",
        "slides": [
            {
                "layout": "cover",
                "tag": "2026 Q4 季度复盘",
                "title": "Q4 收入同比增长 34%，华东与企业版成为双引擎",
                "subtitle": "核心经营指标复盘与下季度增长动作拆解",
                "meta": ["汇报人：经营分析组", "2026-12-28", "保密级别：内部"],
                "notes": "开场 30 秒直接给出 Q4 总体达成结论。",
            },
            {
                "layout": "kpi",
                "kicker": "01 / 经营总览",
                "title": "四项核心指标全面超预期，净留存率提升至 118%",
                "metrics": [
                    {"label": "季度总营收", "value": "¥4,820 万", "delta": "+34.2% YoY", "tone": "positive", "note": "达成率 108%，连续三季提速"},
                    {"label": "企业版新签 ARR", "value": "¥1,650 万", "delta": "+61.0% YoY", "tone": "positive", "note": "大客户平均客单价升至 42 万"},
                    {"label": "毛利率", "value": "74.6%", "delta": "+2.1 pt", "tone": "positive", "note": "推理缓存优化降低算力成本"},
                    {"label": "获客回收期", "value": "7.8 月", "delta": "-1.4 月", "tone": "positive", "note": "自助试用转化率提升"},
                ],
                "takeaway": "核心判断：增长质量同步改善，毛利率与回款效率均优于年初预算基准。",
            },
            {
                "layout": "chart",
                "kicker": "02 / 区域拆分",
                "title": "华东区 Q4 环比跃升 41%，贡献全公司近半增量",
                "chart_type": "column",
                "unit": "万元",
                "categories": ["华东", "华北", "华南", "西南", "海外"],
                "series": [
                    {"name": "Q3 实绩", "values": [1280, 920, 740, 390, 260]},
                    {"name": "Q4 实绩", "values": [1810, 1060, 890, 520, 540]},
                ],
                "takeaway": "华东金融与制造大单集中交付；海外自助订阅单季翻倍，建议 Q1 追加多语言本地化投入。",
            },
            {
                "layout": "table",
                "kicker": "03 / 产品线贡献",
                "title": "旗舰套餐与企业私有化贡献 76% 净增毛利",
                "headers": ["产品线", "Q4 营收(万)", "同比增速", "毛利率", "关键驱动"],
                "rows": [
                    ["个人专业版", "1,120", "+22.4%", "71.0%", "自然流量 + 办公插件口碑"],
                    ["个人旗舰版", "1,540", "+38.5%", "76.2%", "多设备 Mesh 与高频调用"],
                    ["企业私有化版", "1,650", "+61.0%", "78.8%", "金融/政企本地部署落地"],
                    ["增值服务", "510", "+12.0%", "65.0%", "定制插件与培训交付"],
                    ["合计", "4,820", "+34.2%", "74.6%", "整体结构向高毛利迁移"],
                ],
                "footnote": "口径说明：未经审计管理报表口径，含已确认递延收入。",
            },
            {
                "layout": "timeline",
                "kicker": "04 / 下季度路线图",
                "title": "Q1 围绕零门槛开箱与企业治理分三阶段推进",
                "steps": [
                    {"period": "1 月 · 启动", "title": "办公成品套件上线", "desc": "交付 PPT/Excel/Word 生成与视觉自检闭环"},
                    {"period": "2 月 · 扩量", "title": "连接器与生态兼容", "desc": "接入主流协同文档与社区技能安全扫描导入"},
                    {"period": "3 月 · 变现", "title": "企业版 2.0 交付", "desc": "上线部门 RBAC、SSO 与统一成本审计看板"},
                ],
            },
            {
                "layout": "closing",
                "title": "感谢聆听 · 欢迎指正",
                "subtitle": "Q1 目标：季度营收突破 ¥5,600 万，企业版客户数翻倍",
                "contacts": ["经营分析组", "2026 Q4 复盘会议"],
            },
        ],
    }

    with tempfile.TemporaryDirectory() as td:
        out = Path(td) / "selftest.pptx"
        rep = build_pptx(sample, out)
        if rep["ok"] and out.is_file() and out.stat().st_size > 4000:
            checks_passed += 1
        else:
            checks_failed += 1
            details.append("build_pptx failed to create non-empty pptx")

        with zipfile.ZipFile(out, "r") as zf:
            names = set(zf.namelist())
            required = {
                "[Content_Types].xml",
                "_rels/.rels",
                "ppt/presentation.xml",
                "ppt/slides/slide1.xml",
                "ppt/slides/slide6.xml",
                "ppt/notesSlides/notesSlide1.xml",
            }
            if required.issubset(names):
                checks_passed += 1
            else:
                checks_failed += 1
                details.append(f"missing expected parts: {sorted(required - names)}")

            # Verify every XML part is well-formed
            from xml.etree import ElementTree as ET

            bad_xml = []
            for n in names:
                if n.endswith(".xml") or n.endswith(".rels"):
                    try:
                        ET.fromstring(zf.read(n))
                    except Exception as exc:  # noqa: BLE001
                        bad_xml.append(f"{n}: {exc}")
            if not bad_xml:
                checks_passed += 1
            else:
                checks_failed += 1
                details.append("malformed XML: " + "; ".join(bad_xml))

    return {
        "ok": checks_failed == 0,
        "checks_passed": checks_passed,
        "checks_failed": checks_failed,
        "details": details,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Deterministic zero-dependency 16:9 .pptx builder")
    ap.add_argument("spec", nargs="?", help="Path to JSON/YAML deck spec")
    ap.add_argument("-o", "--output", help="Output .pptx file path")
    ap.add_argument("--json", action="store_true", help="Print structured JSON summary")
    ap.add_argument("--list-themes", action="store_true", help="List available design themes")
    ap.add_argument("--list-layouts", action="store_true", help="List available slide layouts")
    ap.add_argument("--selftest", action="store_true", help="Run built-in self-test")
    args = ap.parse_args(argv)

    if args.list_themes:
        print(json.dumps({k: v["label"] for k, v in THEMES.items()}, ensure_ascii=False, indent=2))
        return 0
    if args.list_layouts:
        print(json.dumps(LAYOUTS, ensure_ascii=False, indent=2))
        return 0
    if args.selftest:
        rep = run_selftest()
        print(json.dumps(rep, ensure_ascii=False, indent=2))
        return 0 if rep["ok"] else 1

    if not args.spec or not args.output:
        ap.error("spec and -o/--output are required (or pass --selftest / --list-themes / --list-layouts)")

    spec_path = Path(args.spec)
    spec = load_spec(spec_path)
    report = build_pptx(spec, Path(args.output), base_dir=spec_path.resolve().parent)
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"OK: {report['output_path']} ({report['slides_count']} slides, {report['bytes']} bytes)")
        for w in report["layout_warnings"]:
            print(f"WARN [slide {w['slide']}] {w['rule']}: {w['detail']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
