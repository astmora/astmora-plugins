#!/usr/bin/env python3
"""Headless browser visual QA & screenshot helper for Astmora coding/webapp-qa skills.

Starts an ephemeral in-process HTTP server (when --dir is provided) so zero orphan server
processes can ever leak, captures desktop & mobile screenshots via Python Playwright +
system Chromium/Chrome (falling back to Chromium --headless --screenshot if Playwright is
absent), and prints a clean JSON report to stdout.
"""

import argparse
import http.server
import json
import os
import shutil
import subprocess
import sys
import threading
from pathlib import Path


def find_browser_binary() -> str | None:
    candidates = [
        shutil.which("chromium"),
        shutil.which("chromium-browser"),
        shutil.which("google-chrome"),
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/opt/google/chrome/chrome",
    ]
    for path in candidates:
        if path and os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    return None


def parse_size(raw: str) -> tuple[int, int]:
    parts = raw.lower().split("x", 1)
    if len(parts) != 2:
        raise ValueError(f"invalid viewport size '{raw}', expected WxH")
    return max(320, int(parts[0])), max(320, int(parts[1]))


def start_static_server(directory: str):
    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=directory, **kwargs)

        def log_message(self, *args):
            pass

    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, port


def capture_with_playwright(
    url: str,
    out_dir: Path,
    desktop: tuple[int, int],
    mobile: tuple[int, int],
    browser_bin: str | None,
    full_page: bool,
    wait_ms: int,
) -> dict:
    from playwright.sync_api import sync_playwright

    console_errors: list[str] = []
    page_errors: list[str] = []
    failed_requests: list[dict] = []
    favicon_404 = False

    launch_kwargs = {"headless": True}
    if browser_bin:
        launch_kwargs["executable_path"] = browser_bin

    desktop_path = out_dir / "desktop.png"
    mobile_path = out_dir / "mobile.png"

    with sync_playwright() as p:
        browser = p.chromium.launch(**launch_kwargs)
        try:
            ctx = browser.new_context(
                viewport={"width": desktop[0], "height": desktop[1]},
                device_scale_factor=2,
            )
            page = ctx.new_page()

            def on_console(msg):
                if msg.type == "error":
                    console_errors.append(msg.text)

            def on_response(resp):
                nonlocal favicon_404
                if resp.status >= 400:
                    if resp.url.endswith("/favicon.ico") and resp.status == 404:
                        favicon_404 = True
                    else:
                        failed_requests.append({"url": resp.url, "status": resp.status})

            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on("console", on_console)
            page.on("response", on_response)

            page.goto(url, wait_until="networkidle", timeout=30000)
            if wait_ms > 0:
                page.wait_for_timeout(wait_ms)
            title = page.title()
            page.screenshot(path=str(desktop_path), full_page=full_page)

            mctx = browser.new_context(
                viewport={"width": mobile[0], "height": mobile[1]},
                device_scale_factor=2,
            )
            mpage = mctx.new_page()
            mpage.on("pageerror", lambda err: page_errors.append(f"[mobile] {err}"))
            mpage.goto(url, wait_until="networkidle", timeout=30000)
            if wait_ms > 0:
                mpage.wait_for_timeout(wait_ms)
            mpage.screenshot(path=str(mobile_path), full_page=full_page)
        finally:
            browser.close()

    return {
        "ok": len(page_errors) == 0 and len(failed_requests) == 0,
        "engine": "playwright",
        "browser": browser_bin or "playwright-bundled",
        "url": url,
        "title": title,
        "screenshots": {
            "desktop": str(desktop_path),
            "mobile": str(mobile_path),
        },
        "page_errors": page_errors,
        "console_errors": console_errors,
        "failed_requests": failed_requests,
        "favicon_404": favicon_404,
    }


def capture_with_chromium_cli(
    url: str,
    out_dir: Path,
    desktop: tuple[int, int],
    mobile: tuple[int, int],
    browser_bin: str,
) -> dict:
    desktop_path = out_dir / "desktop.png"
    mobile_path = out_dir / "mobile.png"
    for target_path, (w, h) in [(desktop_path, desktop), (mobile_path, mobile)]:
        cmd = [
            browser_bin,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--hide-scrollbars",
            f"--window-size={w},{h}",
            f"--screenshot={target_path}",
            url,
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
        if res.returncode != 0 or not target_path.is_file():
            return {
                "ok": False,
                "engine": "chromium-cli",
                "browser": browser_bin,
                "url": url,
                "error": (res.stderr or res.stdout or f"exit {res.returncode}").strip()[:600],
            }
    return {
        "ok": True,
        "engine": "chromium-cli",
        "browser": browser_bin,
        "url": url,
        "screenshots": {
            "desktop": str(desktop_path),
            "mobile": str(mobile_path),
        },
        "page_errors": [],
        "console_errors": [],
        "failed_requests": [],
        "note": "Captured via Chromium headless CLI (Python playwright not installed; JS console inspection unavailable).",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Capture desktop & mobile web QA screenshots.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--dir", help="Local static directory to serve over an ephemeral localhost port")
    group.add_argument("--url", help="Existing HTTP/HTTPS URL to capture")
    parser.add_argument("--entry", default="index.html", help="Entry file relative to --dir (default: index.html)")
    parser.add_argument("--out", required=True, help="Output directory for desktop.png and mobile.png")
    parser.add_argument("--desktop", default="1280x860", help="Desktop viewport WxH (default: 1280x860)")
    parser.add_argument("--mobile", default="390x844", help="Mobile viewport WxH (default: 390x844)")
    parser.add_argument("--full-page", action="store_true", help="Capture full scrollable page")
    parser.add_argument("--wait-ms", type=int, default=200, help="Extra settle delay in ms (default: 200)")
    args = parser.parse_args()

    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    desktop = parse_size(args.desktop)
    mobile = parse_size(args.mobile)

    httpd = None
    try:
        if args.dir:
            static_dir = str(Path(args.dir).resolve())
            if not os.path.isdir(static_dir):
                print(json.dumps({"ok": False, "error": f"directory not found: {static_dir}"}, ensure_ascii=False))
                return 2
            httpd, port = start_static_server(static_dir)
            entry = args.entry.lstrip("/")
            url = f"http://127.0.0.1:{port}/{entry}"
        else:
            url = args.url

        browser_bin = find_browser_binary()
        has_playwright = False
        try:
            import playwright.sync_api  # noqa: F401
            has_playwright = True
        except Exception:
            has_playwright = False

        if has_playwright:
            report = capture_with_playwright(
                url, out_dir, desktop, mobile, browser_bin, args.full_page, args.wait_ms
            )
        elif browser_bin:
            report = capture_with_chromium_cli(url, out_dir, desktop, mobile, browser_bin)
        else:
            report = {
                "ok": False,
                "error": "Neither Python playwright nor chromium/google-chrome binary was found in environment.",
            }

        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0 if report.get("ok") else 1
    finally:
        if httpd is not None:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    sys.exit(main())
