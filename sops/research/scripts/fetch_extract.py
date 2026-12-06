#!/usr/bin/env python3
"""Deterministic web page extractor: fetch a URL and emit clean title, headings, text, and links as JSON."""

import argparse
import json
import re
import sys
import urllib.request
from html.parser import HTMLParser


class FallbackTextParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._skip = False
        self._in_title = False
        self.title = ""
        self.chunks: list[str] = []
        self.links: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in ("script", "style", "noscript", "svg"):
            self._skip = True
        elif t == "title":
            self._in_title = True
        elif t == "a":
            for k, v in attrs:
                if k == "href" and v and v.startswith(("http://", "https://")):
                    self.links.append(v)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in ("script", "style", "noscript", "svg"):
            self._skip = False
        elif t == "title":
            self._in_title = False

    def handle_data(self, data: str) -> None:
        if self._skip:
            return
        text = data.strip()
        if not text:
            return
        if self._in_title:
            self.title += text
        else:
            self.chunks.append(text)


def extract_html(html: str, max_chars: int) -> dict:
    try:
        from bs4 import BeautifulSoup  # type: ignore

        soup = BeautifulSoup(html, "html.parser")
        for bad in soup(["script", "style", "noscript", "svg", "footer", "nav"]):
            bad.decompose()
        title = soup.title.get_text(" ", strip=True) if soup.title else ""
        headings = [
            h.get_text(" ", strip=True)
            for h in soup.find_all(["h1", "h2", "h3"])
            if h.get_text(strip=True)
        ][:30]
        body = soup.find("main") or soup.find("article") or soup.body or soup
        raw_text = body.get_text("\n", strip=True)
        lines = [re.sub(r"\s+", " ", ln).strip() for ln in raw_text.splitlines() if ln.strip()]
        text = "\n".join(lines)
        links = []
        seen = set()
        for a in body.find_all("a", href=True):
            href = a["href"].strip()
            if href.startswith(("http://", "https://")) and href not in seen:
                seen.add(href)
                links.append(href)
                if len(links) >= 30:
                    break
        return {
            "title": title,
            "headings": headings,
            "text": text[:max_chars],
            "truncated": len(text) > max_chars,
            "total_chars": len(text),
            "links": links,
        }
    except Exception:
        parser = FallbackTextParser()
        parser.feed(html)
        text = "\n".join(parser.chunks)
        return {
            "title": parser.title.strip(),
            "headings": [],
            "text": text[:max_chars],
            "truncated": len(text) > max_chars,
            "total_chars": len(text),
            "links": list(dict.fromkeys(parser.links))[:30],
        }


def main() -> int:
    ap = argparse.ArgumentParser(description="Fetch a URL and extract clean structured text JSON.")
    ap.add_argument("url", help="Target HTTP/HTTPS URL")
    ap.add_argument("--max-chars", type=int, default=12000, help="Maximum extracted text chars")
    ap.add_argument("--timeout", type=int, default=20, help="HTTP timeout in seconds")
    args = ap.parse_args()

    if not args.url.startswith(("http://", "https://")):
        print(json.dumps({"ok": False, "error": "URL must start with http:// or https://"}, ensure_ascii=False))
        return 1

    try:
        req = urllib.request.Request(
            args.url,
            headers={"User-Agent": "AstmoraResearch/0.1 (+https://local)"},
        )
        with urllib.request.urlopen(req, timeout=args.timeout) as resp:
            status = getattr(resp, "status", 200)
            final_url = resp.geturl()
            content_type = resp.headers.get("Content-Type", "")
            raw = resp.read(2 * 1024 * 1024).decode("utf-8", errors="replace")
    except Exception as exc:
        print(json.dumps({"ok": False, "url": args.url, "error": str(exc)}, ensure_ascii=False))
        return 1

    if "html" in content_type.lower() or "<html" in raw[:512].lower():
        extracted = extract_html(raw, max(500, args.max_chars))
    else:
        extracted = {
            "title": "",
            "headings": [],
            "text": raw[: max(500, args.max_chars)],
            "truncated": len(raw) > max(500, args.max_chars),
            "total_chars": len(raw),
            "links": [],
        }

    print(
        json.dumps(
            {
                "ok": True,
                "status": status,
                "url": final_url,
                "content_type": content_type,
                **extracted,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
