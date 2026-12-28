#!/usr/bin/env python3
"""excel_build.py - Styled multi-sheet Excel (.xlsx) builder with formula audit.

Uses openpyxl when installed (for full native charts, autofilter, freeze panes,
and rich cell styling) and transparently falls back to a pure-Python zero-dep
OOXML .xlsx writer when openpyxl is unavailable. Supports LibreOffice headless
recalculation & formula error auditing (#REF!, #DIV/0!, #VALUE!, #NAME?, #N/A).

Usage:
  python3 excel_build.py spec.json -o report.xlsx [--verify] [--json]
  python3 excel_build.py --audit report.xlsx [--json]
  python3 excel_build.py --selftest
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape as xml_escape

FORMULA_ERROR_TOKENS = ("#REF!", "#DIV/0!", "#VALUE!", "#NAME?", "#N/A", "#NUM!", "#NULL!", "Err:")

THEMES: dict[str, dict[str, str]] = {
    "executive_navy": {
        "label": "商务深蓝（经营/管理层报表）",
        "banner_bg": "0F172A",
        "banner_fg": "FFFFFF",
        "header_bg": "1E3A5F",
        "header_fg": "FFFFFF",
        "zebra_bg": "F8FAFC",
        "total_bg": "E2E8F0",
        "accent_bg": "FEF3C7",
        "border": "CBD5E1",
        "text": "0F172A",
        "input_fg": "1D4ED8",
        "link_fg": "047857",
        "muted": "475569",
        "font": "HarmonyOS Sans SC",
    },
    "emerald_finance": {
        "label": "墨绿财务（财务模型/预算分析）",
        "banner_bg": "0D3B2E",
        "banner_fg": "FFFFFF",
        "header_bg": "14533E",
        "header_fg": "FFFFFF",
        "zebra_bg": "F4F8F6",
        "total_bg": "D9EAE3",
        "accent_bg": "CCFBF1",
        "border": "C6D6CF",
        "text": "111827",
        "input_fg": "1D4ED8",
        "link_fg": "0F766E",
        "muted": "4B5563",
        "font": "HarmonyOS Sans SC",
    },
    "clean_slate": {
        "label": "极简石板灰（运营/数据清单）",
        "banner_bg": "1E293B",
        "banner_fg": "FFFFFF",
        "header_bg": "334155",
        "header_fg": "FFFFFF",
        "zebra_bg": "F8FAFC",
        "total_bg": "E2E8F0",
        "accent_bg": "DBEAFE",
        "border": "CBD5E1",
        "text": "0F172A",
        "input_fg": "2563EB",
        "link_fg": "059669",
        "muted": "64748B",
        "font": "HarmonyOS Sans SC",
    },
}

NUMBER_FORMATS: dict[str, str] = {
    "general": "General",
    "int": "#,##0",
    "number": "#,##0.00",
    "decimal1": "#,##0.0",
    "currency_cny": "¥#,##0.00",
    "currency_cny_int": "¥#,##0",
    "currency_usd": "$#,##0.00",
    "currency_usd_int": "$#,##0",
    "percent": "0.0%",
    "percent2": "0.00%",
    "date": "yyyy-mm-dd",
    "text": "@",
}


def cjk_display_len(text: str) -> float:
    total = 0.0
    for ch in str(text):
        cp = ord(ch)
        if 0x2E80 <= cp <= 0x9FFF or 0xF900 <= cp <= 0xFAFF or 0xFF00 <= cp <= 0xFFEF:
            total += 2.1
        else:
            total += 1.05
    return total


def col_letter(idx_1based: int) -> str:
    n = idx_1based
    chars: list[str] = []
    while n > 0:
        n, rem = divmod(n - 1, 26)
        chars.append(chr(65 + rem))
    return "".join(reversed(chars))


def _resolve_num_fmt(fmt: str | None) -> str:
    if not fmt:
        return "General"
    key = fmt.strip().lower()
    return NUMBER_FORMATS.get(key, fmt)


def _normalize_cell(raw: Any, col_spec: dict[str, Any]) -> dict[str, Any]:
    if isinstance(raw, dict) and ("v" in raw or "value" in raw or "formula" in raw):
        val = raw.get("formula") if "formula" in raw else raw.get("v", raw.get("value"))
        return {
            "v": val,
            "fmt": raw.get("fmt") or col_spec.get("fmt"),
            "align": raw.get("align") or col_spec.get("align"),
            "role": str(raw.get("role") or col_spec.get("role") or "").lower(),
            "bold": bool(raw.get("bold", False)),
            "bg": raw.get("bg"),
        }
    return {
        "v": raw,
        "fmt": col_spec.get("fmt"),
        "align": col_spec.get("align"),
        "role": str(col_spec.get("role") or "").lower(),
        "bold": False,
        "bg": None,
    }


def _is_formula(val: Any) -> bool:
    return isinstance(val, str) and val.startswith("=")


def _is_cross_sheet_formula(val: Any) -> bool:
    return _is_formula(val) and "!" in str(val)


def _safe_sheet_name(name: str, existing: set[str]) -> str:
    cleaned = re.sub(r"[:\\/?*\[\]]", "_", str(name).strip()) or "Sheet"
    cleaned = cleaned[:31]
    base = cleaned
    n = 2
    while cleaned in existing:
        suffix = f"_{n}"
        cleaned = base[: 31 - len(suffix)] + suffix
        n += 1
    existing.add(cleaned)
    return cleaned


def _build_with_openpyxl(spec: dict[str, Any], out_path: Path, theme: dict[str, str]) -> dict[str, Any]:
    import openpyxl  # type: ignore[import-not-found]
    from openpyxl.chart import BarChart, LineChart, PieChart, Reference  # type: ignore[import-not-found]
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side  # type: ignore[import-not-found]
    from openpyxl.utils import get_column_letter  # type: ignore[import-not-found]

    wb = openpyxl.Workbook()
    default_ws = wb.active
    wb.remove(default_ws)

    font_name = str(spec.get("font") or theme["font"])
    thin = Side(style="thin", color=theme["border"])
    med_hdr = Side(style="medium", color=theme["header_bg"])
    double_bot = Side(style="double", color=theme["header_bg"])
    cell_border = Border(left=thin, right=thin, top=thin, bottom=thin)
    total_border = Border(left=thin, right=thin, top=med_hdr, bottom=double_bot)

    used_names: set[str] = set()
    sheet_stats: list[dict[str, Any]] = []
    total_formulas = 0

    for sh in spec["sheets"]:
        sname = _safe_sheet_name(sh.get("name") or "Sheet", used_names)
        ws = wb.create_sheet(title=sname)
        ws.views.sheetView[0].showGridLines = True

        cols = [
            c if isinstance(c, dict) else {"header": str(c)}
            for c in (sh.get("columns") or [])
        ]
        rows = list(sh.get("rows") or [])
        if sh.get("summary_row"):
            rows.append({"__summary__": True, "cells": sh["summary_row"]})

        ncols = max(len(cols), max((len(r["cells"]) if isinstance(r, dict) and "__summary__" in r else len(r) for r in rows), default=1))
        while len(cols) < ncols:
            cols.append({"header": f"Col {len(cols) + 1}"})

        cur_row = 1
        title = str(sh.get("title") or "").strip()
        subtitle = str(sh.get("subtitle") or "").strip()
        if title:
            ws.merge_cells(start_row=cur_row, start_column=1, end_row=cur_row, end_column=ncols)
            tc = ws.cell(row=cur_row, column=1, value=title)
            tc.font = Font(name=font_name, size=14, bold=True, color=theme["banner_fg"])
            tc.fill = PatternFill("solid", fgColor=theme["banner_bg"])
            tc.alignment = Alignment(horizontal="left", vertical="center", indent=1)
            ws.row_dimensions[cur_row].height = 30
            cur_row += 1
        if subtitle:
            ws.merge_cells(start_row=cur_row, start_column=1, end_row=cur_row, end_column=ncols)
            sc = ws.cell(row=cur_row, column=1, value=subtitle)
            sc.font = Font(name=font_name, size=10, italic=True, color=theme["muted"])
            sc.fill = PatternFill("solid", fgColor=theme["zebra_bg"])
            sc.alignment = Alignment(horizontal="left", vertical="center", indent=1)
            ws.row_dimensions[cur_row].height = 20
            cur_row += 1
        if title or subtitle:
            cur_row += 1  # breathing row

        header_row_idx = cur_row
        col_widths = [0.0] * ncols

        for ci, cspec in enumerate(cols, start=1):
            hdr_text = str(cspec.get("header") or f"Col {ci}")
            cell = ws.cell(row=header_row_idx, column=ci, value=hdr_text)
            cell.font = Font(name=font_name, size=11, bold=True, color=theme["header_fg"])
            cell.fill = PatternFill("solid", fgColor=theme["header_bg"])
            h_align = str(cspec.get("align") or ("left" if ci == 1 else "center")).lower()
            cell.alignment = Alignment(horizontal=h_align, vertical="center", wrap_text=True)
            cell.border = cell_border
            col_widths[ci - 1] = max(col_widths[ci - 1], cjk_display_len(hdr_text) + 4.0)
        ws.row_dimensions[header_row_idx].height = 26
        cur_row += 1

        data_start_row = cur_row
        sheet_formulas = 0

        for ri, raw_row in enumerate(rows):
            is_summary = False
            if isinstance(raw_row, dict) and raw_row.get("__summary__"):
                is_summary = True
                row_vals = list(raw_row.get("cells") or [])
            else:
                row_vals = list(raw_row)
                if (
                    ri == len(rows) - 1
                    and row_vals
                    and isinstance(row_vals[0], str)
                    and any(k in row_vals[0].lower() for k in ("合计", "总计", "汇总", "total"))
                ):
                    is_summary = True

            for ci in range(1, ncols + 1):
                raw_val = row_vals[ci - 1] if ci - 1 < len(row_vals) else None
                cspec = cols[ci - 1]
                norm = _normalize_cell(raw_val, cspec)
                val = norm["v"]
                role = "total" if is_summary else norm["role"]
                if not role:
                    if _is_cross_sheet_formula(val):
                        role = "link"
                    elif _is_formula(val):
                        role = "formula"
                    elif isinstance(val, (int, float)):
                        role = "input"

                if _is_formula(val):
                    sheet_formulas += 1
                    total_formulas += 1

                cell = ws.cell(row=cur_row, column=ci, value=val)
                fg = theme["text"]
                if role == "input":
                    fg = theme["input_fg"]
                elif role == "link":
                    fg = theme["link_fg"]
                is_bold = norm["bold"] or is_summary or (ci == 1 and role == "total")
                cell.font = Font(name=font_name, size=10.5, bold=is_bold, color=fg)

                bg = norm["bg"]
                if not bg:
                    if is_summary:
                        bg = theme["total_bg"]
                    elif ri % 2 == 1:
                        bg = theme["zebra_bg"]
                if bg:
                    cell.fill = PatternFill("solid", fgColor=bg.lstrip("#"))

                num_fmt = _resolve_num_fmt(norm["fmt"])
                if num_fmt != "General":
                    cell.number_format = num_fmt

                align = norm["align"]
                if not align:
                    if isinstance(val, (int, float)) or _is_formula(val):
                        align = "right"
                    else:
                        align = "left"
                cell.alignment = Alignment(horizontal=align.lower(), vertical="center", wrap_text=True)
                cell.border = total_border if is_summary else cell_border

                # Estimate width cleanly (formulas expand visually to formatted numeric width)
                if _is_formula(val):
                    est = 14.0
                elif isinstance(val, (int, float)):
                    est = max(12.0, len(f"{val:,.2f}") + 3.0)
                else:
                    est = cjk_display_len(str(val or "")) + 3.0
                col_widths[ci - 1] = max(col_widths[ci - 1], est)

            ws.row_dimensions[cur_row].height = 24 if is_summary else 21
            cur_row += 1

        data_end_row = cur_row - 1
        # Column widths with explicit override support & generous padding against ###
        for ci, cspec in enumerate(cols, start=1):
            explicit_w = cspec.get("width")
            final_w = float(explicit_w) if explicit_w else min(48.0, max(11.0, col_widths[ci - 1] + 2.5))
            ws.column_dimensions[get_column_letter(ci)].width = round(final_w, 1)

        # Freeze panes & AutoFilter
        freeze = sh.get("freeze_panes")
        if freeze is None:
            ws.freeze_panes = f"A{header_row_idx + 1}"
        elif isinstance(freeze, str) and freeze:
            ws.freeze_panes = freeze

        if sh.get("auto_filter", True) and data_end_row >= header_row_idx:
            last_filter_row = data_end_row - 1 if (rows and isinstance(rows[-1], dict) and rows[-1].get("__summary__")) else data_end_row
            if last_filter_row >= header_row_idx:
                ws.auto_filter.ref = f"A{header_row_idx}:{get_column_letter(ncols)}{last_filter_row}"

        # Optional footnotes below table
        footnote = str(sh.get("footnote") or "").strip()
        if footnote:
            fn_row = cur_row + 1
            ws.merge_cells(start_row=fn_row, start_column=1, end_row=fn_row, end_column=ncols)
            fc = ws.cell(row=fn_row, column=1, value=footnote)
            fc.font = Font(name=font_name, size=9.5, italic=True, color=theme["muted"])
            fc.alignment = Alignment(horizontal="left", vertical="center")
            cur_row = fn_row + 1

        # Native Excel charts
        chart_y_cursor = cur_row + 1
        for ch_spec in (sh.get("charts") or []):
            ch_type = str(ch_spec.get("type") or "column").lower()
            if ch_type == "line":
                chart = LineChart()
                chart.style = 10
            elif ch_type == "pie":
                chart = PieChart()
            else:
                chart = BarChart()
                chart.type = "bar" if ch_type == "bar" else "col"
                chart.grouping = "clustered"
                chart.style = 10
            chart.title = str(ch_spec.get("title") or "")
            chart.width = float(ch_spec.get("width_cm") or 17.5)
            chart.height = float(ch_spec.get("height_cm") or 8.2)

            cat_col = int(ch_spec.get("category_col") or 1)
            val_cols = [int(c) for c in (ch_spec.get("value_cols") or [2])]
            include_summary = bool(ch_spec.get("include_summary", False))
            chart_max_row = data_end_row
            if not include_summary and rows:
                last_r = rows[-1]
                last_is_sum = (isinstance(last_r, dict) and last_r.get("__summary__")) or (
                    isinstance(last_r, list) and last_r and any(k in str(last_r[0]).lower() for k in ("合计", "总计", "汇总", "total"))
                )
                if last_is_sum and chart_max_row > data_start_row:
                    chart_max_row -= 1

            cats = Reference(ws, min_col=cat_col, min_row=data_start_row, max_row=chart_max_row)
            for vc in val_cols:
                data_ref = Reference(ws, min_col=vc, min_row=header_row_idx, max_row=chart_max_row)
                chart.add_data(data_ref, titles_from_data=True)
            chart.set_categories(cats)

            anchor = str(ch_spec.get("anchor") or f"A{chart_y_cursor}")
            ws.add_chart(chart, anchor)
            chart_y_cursor += 18

        # Landscape print setup: fit compact summary/chart sheets to 1x1 page to prevent chart slicing
        ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
        ws.page_setup.paperSize = ws.PAPERSIZE_A4
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.page_setup.fitToWidth = int(sh.get("fit_to_width") or 1)
        default_fit_h = 1 if (len(rows) <= 30 and (sh.get("charts") or len(rows) <= 22)) else 0
        ws.page_setup.fitToHeight = int(sh.get("fit_to_height", default_fit_h))

        sheet_stats.append(
            {
                "name": sname,
                "rows": len(rows),
                "columns": ncols,
                "formulas": sheet_formulas,
                "charts": len(sh.get("charts") or []),
            }
        )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(out_path)
    return {
        "ok": True,
        "backend": "openpyxl",
        "output_path": str(out_path),
        "bytes": out_path.stat().st_size,
        "theme": spec.get("theme") or "executive_navy",
        "sheet_count": len(sheet_stats),
        "total_formulas": total_formulas,
        "sheets": sheet_stats,
    }


def _build_pure_ooxml(spec: dict[str, Any], out_path: Path, theme: dict[str, str]) -> dict[str, Any]:
    """Zero-dependency pure-Python OOXML .xlsx writer fallback with styles & formulas."""
    used_names: set[str] = set()
    sheet_entries: list[tuple[str, str]] = []
    sheet_stats: list[dict[str, Any]] = []
    total_formulas = 0

    for sh in spec["sheets"]:
        sname = _safe_sheet_name(sh.get("name") or "Sheet", used_names)
        cols = [c if isinstance(c, dict) else {"header": str(c)} for c in (sh.get("columns") or [])]
        rows = list(sh.get("rows") or [])
        if sh.get("summary_row"):
            rows.append({"__summary__": True, "cells": sh["summary_row"]})
        ncols = max(len(cols), 1)

        xml_rows: list[str] = []
        r_idx = 1
        # Header row (style s="1")
        h_cells = []
        for ci, cspec in enumerate(cols, start=1):
            ref = f"{col_letter(ci)}{r_idx}"
            h_cells.append(f'<c r="{ref}" t="inlineStr" s="1"><is><t>{xml_escape(str(cspec.get("header") or ""))}</t></is></c>')
        xml_rows.append(f'<row r="{r_idx}" ht="24" customHeight="1">{"".join(h_cells)}</row>')
        r_idx += 1

        sheet_formulas = 0
        for raw_row in rows:
            is_sum = isinstance(raw_row, dict) and bool(raw_row.get("__summary__"))
            row_vals = list(raw_row.get("cells") or []) if is_sum else list(raw_row)
            style_idx = 2 if is_sum else 0
            c_xml = []
            for ci in range(1, ncols + 1):
                raw_val = row_vals[ci - 1] if ci - 1 < len(row_vals) else None
                cspec = cols[ci - 1] if ci - 1 < len(cols) else {}
                norm = _normalize_cell(raw_val, cspec)
                val = norm["v"]
                ref = f"{col_letter(ci)}{r_idx}"
                if val is None:
                    continue
                if _is_formula(val):
                    sheet_formulas += 1
                    total_formulas += 1
                    c_xml.append(f'<c r="{ref}" s="{style_idx}"><f>{xml_escape(str(val)[1:])}</f></c>')
                elif isinstance(val, bool):
                    c_xml.append(f'<c r="{ref}" t="b" s="{style_idx}"><v>{1 if val else 0}</v></c>')
                elif isinstance(val, (int, float)):
                    c_xml.append(f'<c r="{ref}" s="{style_idx}"><v>{val}</v></c>')
                else:
                    c_xml.append(f'<c r="{ref}" t="inlineStr" s="{style_idx}"><is><t>{xml_escape(str(val))}</t></is></c>')
            xml_rows.append(f'<row r="{r_idx}">{"".join(c_xml)}</row>')
            r_idx += 1

        cols_xml = "".join(f'<col min="{i}" max="{i}" width="18" customWidth="1"/>' for i in range(1, ncols + 1))
        ws_xml = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            f"<cols>{cols_xml}</cols>"
            f"<sheetData>{''.join(xml_rows)}</sheetData>"
            "</worksheet>"
        )
        sheet_entries.append((sname, ws_xml))
        sheet_stats.append({"name": sname, "rows": len(rows), "columns": ncols, "formulas": sheet_formulas, "charts": 0})

    styles_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<fonts count="3">'
        f'<font><sz val="10.5"/><color rgb="FF{theme["text"]}"/><name val="{xml_escape(theme["font"])}"/></font>'
        f'<font><b/><sz val="11"/><color rgb="FF{theme["header_fg"]}"/><name val="{xml_escape(theme["font"])}"/></font>'
        f'<font><b/><sz val="10.5"/><color rgb="FF{theme["text"]}"/><name val="{xml_escape(theme["font"])}"/></font>'
        "</fonts>"
        '<fills count="4">'
        '<fill><patternFill patternType="none"/></fill>'
        '<fill><patternFill patternType="gray125"/></fill>'
        f'<fill><patternFill patternType="solid"><fgColor rgb="FF{theme["header_bg"]}"/></patternFill></fill>'
        f'<fill><patternFill patternType="solid"><fgColor rgb="FF{theme["total_bg"]}"/></patternFill></fill>'
        "</fills>"
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        '<cellXfs count="3">'
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
        '<xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
        "</cellXfs>"
        "</styleSheet>"
    )

    wb_sheets = "".join(
        f'<sheet name="{xml_escape(name)}" sheetId="{idx}" r:id="rId{idx}"/>'
        for idx, (name, _) in enumerate(sheet_entries, start=1)
    )
    wb_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        f"<sheets>{wb_sheets}</sheets>"
        "</workbook>"
    )
    wb_rels_items = [
        f'<Relationship Id="rId{idx}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{idx}.xml"/>'
        for idx in range(1, len(sheet_entries) + 1)
    ]
    wb_rels_items.append(
        f'<Relationship Id="rId{len(sheet_entries) + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    )
    wb_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        f"{''.join(wb_rels_items)}"
        "</Relationships>"
    )
    overrides = [
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    ] + [
        f'<Override PartName="/xl/worksheets/sheet{idx}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        for idx in range(1, len(sheet_entries) + 1)
    ]
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        f"{''.join(overrides)}"
        "</Types>"
    )
    root_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        "</Relationships>"
    )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", root_rels)
        zf.writestr("xl/workbook.xml", wb_xml)
        zf.writestr("xl/_rels/workbook.xml.rels", wb_rels)
        zf.writestr("xl/styles.xml", styles_xml)
        for idx, (_, ws_xml) in enumerate(sheet_entries, start=1):
            zf.writestr(f"xl/worksheets/sheet{idx}.xml", ws_xml)

    return {
        "ok": True,
        "backend": "ooxml-pure-python",
        "output_path": str(out_path),
        "bytes": out_path.stat().st_size,
        "theme": spec.get("theme") or "executive_navy",
        "sheet_count": len(sheet_stats),
        "total_formulas": total_formulas,
        "sheets": sheet_stats,
    }


def build_xlsx(spec: dict[str, Any], out_path: Path) -> dict[str, Any]:
    theme_name = str(spec.get("theme") or "executive_navy").strip()
    if theme_name not in THEMES:
        raise ValueError(f"Unknown theme '{theme_name}'. Available: {', '.join(THEMES)}")
    if not spec.get("sheets"):
        raise ValueError("Workbook spec must contain a non-empty 'sheets' list")
    theme = THEMES[theme_name]
    try:
        import openpyxl  # noqa: F401
        return _build_with_openpyxl(spec, out_path, theme)
    except ImportError:
        return _build_pure_ooxml(spec, out_path, theme)


def _find_soffice() -> str | None:
    return shutil.which("soffice") or shutil.which("libreoffice")


def audit_xlsx(xlsx_path: Path, recalc: bool = True) -> dict[str, Any]:
    """Recalculate via LibreOffice (if available) and audit every cell for formula errors."""
    target = xlsx_path.resolve()
    if not target.is_file():
        raise FileNotFoundError(f"Workbook not found: {target}")

    recalc_backend = "none (cached values only)"
    inspect_path = target
    tmp_dir_obj: tempfile.TemporaryDirectory[str] | None = None

    try:
        soffice = _find_soffice() if recalc else None
        if soffice:
            tmp_dir_obj = tempfile.TemporaryDirectory(prefix="astmora_xlsx_audit_")
            tmp_dir = Path(tmp_dir_obj.name)
            profile_dir = tmp_dir / "lo_profile"
            out_dir = tmp_dir / "out"
            out_dir.mkdir(parents=True, exist_ok=True)
            cmd = [
                soffice,
                "--headless",
                "--norestore",
                f"-env:UserInstallation={profile_dir.as_uri()}",
                "--convert-to",
                "xlsx",
                "--outdir",
                str(out_dir),
                str(target),
            ]
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
            recalc_candidate = out_dir / target.name
            if res.returncode == 0 and recalc_candidate.is_file():
                inspect_path = recalc_candidate
                recalc_backend = "libreoffice-calc"
            else:
                recalc_backend = f"libreoffice-failed ({res.returncode})"

        errors: list[dict[str, Any]] = []
        formula_samples: list[dict[str, Any]] = []
        formula_count = 0
        evaluated_count = 0
        sheet_names: list[str] = []

        try:
            import openpyxl  # type: ignore[import-not-found]

            wb_f = openpyxl.load_workbook(inspect_path, data_only=False)
            wb_v = openpyxl.load_workbook(inspect_path, data_only=True)
            sheet_names = list(wb_f.sheetnames)
            for sname in sheet_names:
                ws_f = wb_f[sname]
                ws_v = wb_v[sname]
                for row_f, row_v in zip(ws_f.iter_rows(), ws_v.iter_rows()):
                    for cf, cv in zip(row_f, row_v):
                        raw_f = cf.value
                        raw_v = cv.value
                        is_f = isinstance(raw_f, str) and raw_f.startswith("=")
                        if is_f:
                            formula_count += 1
                            if raw_v is not None:
                                evaluated_count += 1
                            if len(formula_samples) < 12:
                                formula_samples.append(
                                    {"sheet": sname, "cell": cf.coordinate, "formula": raw_f, "value": raw_v}
                                )
                        val_str = str(raw_v) if raw_v is not None else ""
                        if any(tok in val_str for tok in FORMULA_ERROR_TOKENS):
                            errors.append(
                                {
                                    "sheet": sname,
                                    "cell": cf.coordinate,
                                    "formula": raw_f if is_f else None,
                                    "value": val_str,
                                }
                            )
        except ImportError:
            # Pure XML audit fallback
            with zipfile.ZipFile(inspect_path, "r") as zf:
                for name in sorted(zf.namelist()):
                    if name.startswith("xl/worksheets/sheet") and name.endswith(".xml"):
                        sheet_names.append(name)
                        root = ET.fromstring(zf.read(name))
                        for c in root.iter():
                            if c.tag.endswith("}c") or c.tag == "c":
                                coord = c.attrib.get("r", "?")
                                ctype = c.attrib.get("t", "")
                                f_el = next((ch for ch in c if ch.tag.endswith("}f") or ch.tag == "f"), None)
                                v_el = next((ch for ch in c if ch.tag.endswith("}v") or ch.tag == "v"), None)
                                if f_el is not None:
                                    formula_count += 1
                                    if v_el is not None and v_el.text is not None:
                                        evaluated_count += 1
                                if v_el is not None and v_el.text and (
                                    ctype == "e" or any(tok in v_el.text for tok in FORMULA_ERROR_TOKENS)
                                ):
                                    errors.append(
                                        {
                                            "sheet": name,
                                            "cell": coord,
                                            "formula": f"={f_el.text}" if f_el is not None and f_el.text else None,
                                            "value": v_el.text,
                                        }
                                    )

        return {
            "ok": len(errors) == 0,
            "recalc_backend": recalc_backend,
            "sheet_count": len(sheet_names),
            "formula_count": formula_count,
            "evaluated_count": evaluated_count,
            "error_count": len(errors),
            "errors": errors,
            "formula_samples": formula_samples,
        }
    finally:
        if tmp_dir_obj is not None:
            tmp_dir_obj.cleanup()


def load_spec(path: Path) -> dict[str, Any]:
    raw = path.read_text(encoding="utf-8")
    if path.suffix.lower() in (".yaml", ".yml"):
        import yaml  # type: ignore[import-not-found]
        data = yaml.safe_load(raw)
    else:
        data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("Workbook spec root must be a JSON/YAML object")
    return data


def run_selftest() -> dict[str, Any]:
    checks_passed = 0
    checks_failed = 0
    details: list[str] = []

    sample = {
        "theme": "emerald_finance",
        "sheets": [
            {
                "name": "Q4_Regional_Sales",
                "title": "2026 Q4 区域经营与毛利分析表",
                "subtitle": "金额单位：万元人民币 | 蓝色为输入参数，黑色为自动公式",
                "columns": [
                    {"header": "大区", "align": "left", "width": 14},
                    {"header": "Q3 收入", "fmt": "currency_cny_int", "role": "input"},
                    {"header": "Q4 收入", "fmt": "currency_cny_int", "role": "input"},
                    {"header": "环比增速", "fmt": "percent"},
                    {"header": "Q4 成本", "fmt": "currency_cny_int", "role": "input"},
                    {"header": "Q4 毛利", "fmt": "currency_cny_int"},
                    {"header": "毛利率", "fmt": "percent"},
                ],
                "rows": [
                    ["华东区", 1280, 1810, "=IF(B5=0,0,(C5-B5)/B5)", 420, "=C5-E5", "=IF(C5=0,0,F5/C5)"],
                    ["华北区", 920, 1060, "=IF(B6=0,0,(C6-B6)/B6)", 290, "=C6-E6", "=IF(C6=0,0,F6/C6)"],
                    ["华南区", 740, 890, "=IF(B7=0,0,(C7-B7)/B7)", 235, "=C7-E7", "=IF(C7=0,0,F7/C7)"],
                    ["西南区", 390, 520, "=IF(B8=0,0,(C8-B8)/B8)", 145, "=C8-E8", "=IF(C8=0,0,F8/C8)"],
                    ["海外区", 260, 540, "=IF(B9=0,0,(C9-B9)/B9)", 132, "=C9-E9", "=IF(C9=0,0,F9/C9)"],
                ],
                "summary_row": [
                    "合计",
                    "=SUM(B5:B9)",
                    "=SUM(C5:C9)",
                    "=IF(B10=0,0,(C10-B10)/B10)",
                    "=SUM(E5:E9)",
                    "=SUM(F5:F9)",
                    "=IF(C10=0,0,F10/C10)",
                ],
                "charts": [
                    {"type": "column", "title": "各区域 Q3 vs Q4 收入对比（万元）", "category_col": 1, "value_cols": [2, 3]}
                ],
                "footnote": "注：全表汇总及比率均为动态 Excel 公式，修改蓝字输入项自动重算。",
            }
        ],
    }

    with tempfile.TemporaryDirectory() as td:
        out = Path(td) / "selftest.xlsx"
        rep = build_xlsx(sample, out)
        if rep["ok"] and out.is_file() and rep["total_formulas"] >= 20:
            checks_passed += 1
        else:
            checks_failed += 1
            details.append("build_xlsx failed or insufficient formulas")

        audit = audit_xlsx(out, recalc=True)
        if audit["ok"] and audit["error_count"] == 0 and audit["formula_count"] >= 20:
            checks_passed += 1
        else:
            checks_failed += 1
            details.append(f"valid workbook audit failed: {audit}")

        # Negative test: intentionally create a #DIV/0! error and confirm audit catches it
        bad_spec = {
            "theme": "clean_slate",
            "sheets": [
                {
                    "name": "Bad",
                    "columns": [{"header": "A"}, {"header": "B"}],
                    "rows": [[10, "=A2/0"]],
                }
            ],
        }
        bad_out = Path(td) / "bad.xlsx"
        build_xlsx(bad_spec, bad_out)
        if _find_soffice():
            bad_audit = audit_xlsx(bad_out, recalc=True)
            if not bad_audit["ok"] and bad_audit["error_count"] >= 1:
                checks_passed += 1
            else:
                checks_failed += 1
                details.append(f"expected #DIV/0! detection but got: {bad_audit}")

    return {
        "ok": checks_failed == 0,
        "checks_passed": checks_passed,
        "checks_failed": checks_failed,
        "details": details,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Styled Excel (.xlsx) builder with formula recalculation audit")
    ap.add_argument("spec", nargs="?", help="Path to JSON/YAML workbook spec")
    ap.add_argument("-o", "--output", help="Output .xlsx file path")
    ap.add_argument("--verify", action="store_true", help="Recalculate with LibreOffice and audit for formula errors")
    ap.add_argument("--audit", help="Audit an existing .xlsx file for formula errors")
    ap.add_argument("--json", action="store_true", help="Emit JSON output")
    ap.add_argument("--list-themes", action="store_true", help="List available workbook themes")
    ap.add_argument("--selftest", action="store_true", help="Run built-in self-test")
    args = ap.parse_args(argv)

    if args.list_themes:
        print(json.dumps({k: v["label"] for k, v in THEMES.items()}, ensure_ascii=False, indent=2))
        return 0
    if args.selftest:
        rep = run_selftest()
        print(json.dumps(rep, ensure_ascii=False, indent=2))
        return 0 if rep["ok"] else 1
    if args.audit:
        rep = audit_xlsx(Path(args.audit), recalc=True)
        print(json.dumps(rep, ensure_ascii=False, indent=2))
        return 0 if rep["ok"] else 1

    if not args.spec or not args.output:
        ap.error("spec and -o/--output are required (or pass --audit / --selftest / --list-themes)")

    spec = load_spec(Path(args.spec))
    report = build_xlsx(spec, Path(args.output))
    if args.verify:
        report["audit"] = audit_xlsx(Path(args.output), recalc=True)
        if not report["audit"]["ok"]:
            report["ok"] = False

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"OK: {report['output_path']} ({report['sheet_count']} sheets, {report['total_formulas']} formulas, {report['bytes']} bytes)")
        if "audit" in report:
            au = report["audit"]
            print(f"AUDIT: errors={au['error_count']} formulas={au['formula_count']} recalc={au['recalc_backend']}")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
