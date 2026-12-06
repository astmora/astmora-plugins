#!/usr/bin/env python3
"""Deterministic draft auditor: CJK/word counts, spoken duration, paragraph rhythm, and AI-cliche hits."""

import json
import re
import sys
from pathlib import Path

AI_CLICHES = [
    "值得注意的是",
    "不可否认",
    "综上所述",
    "总而言之",
    "毋庸置疑",
    "显而易见",
    "至关重要",
    "深刻影响",
    "全面赋能",
    "核心抓手",
    "不仅如此",
    "与此同时",
    "归根结底",
    "换句话说",
    "不难发现",
    "画上了圆满的句号",
    "delve into",
    "in conclusion",
    "it is worth noting",
    "game-changer",
]


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "usage: text_audit.py <markdown_file>"}, ensure_ascii=False))
        return 1

    path = Path(sys.argv[1])
    if not path.is_file():
        print(json.dumps({"ok": False, "error": f"file not found: {path}"}, ensure_ascii=False))
        return 1

    text = path.read_text(encoding="utf-8", errors="replace")
    cjk_chars = len(re.findall(r"[\u4e00-\u9fff]", text))
    en_words = len(re.findall(r"[A-Za-z0-9_'-]+", text))
    headings = [ln.strip() for ln in text.splitlines() if ln.lstrip().startswith("#")]
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip() and not p.strip().startswith("#")]
    long_paragraphs = [
        {"index": i + 1, "chars": len(p), "preview": p[:48]}
        for i, p in enumerate(paragraphs)
        if len(p) > 260
    ]

    lowered = text.lower()
    cliche_hits = {}
    for phrase in AI_CLICHES:
        cnt = lowered.count(phrase.lower())
        if cnt > 0:
            cliche_hits[phrase] = cnt

    # Approximate spoken seconds: Chinese ~220 chars/min (3.67/s), English ~150 words/min (2.5/s).
    spoken_seconds = round(cjk_chars / 3.67 + en_words / 2.5, 1)

    print(
        json.dumps(
            {
                "ok": True,
                "path": str(path.resolve()),
                "total_chars": len(text),
                "cjk_chars": cjk_chars,
                "en_words": en_words,
                "heading_count": len(headings),
                "paragraph_count": len(paragraphs),
                "long_paragraphs": long_paragraphs,
                "estimated_spoken_seconds": spoken_seconds,
                "ai_cliche_hits": cliche_hits,
                "ai_cliche_total": sum(cliche_hits.values()),
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
