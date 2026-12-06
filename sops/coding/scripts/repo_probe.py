#!/usr/bin/env python3
"""Deterministic repository probe: inspect git status, stack, and suggested build/test commands."""

import json
import os
import subprocess
import sys
from pathlib import Path


def run_git(repo: Path, args: list[str]) -> str | None:
    try:
        res = subprocess.run(
            ["git", *args],
            cwd=str(repo),
            capture_output=True,
            text=True,
            timeout=5,
        )
        if res.returncode == 0:
            return res.stdout.strip()
    except Exception:
        pass
    return None


def detect_stacks(root: Path) -> list[dict]:
    stacks = []
    markers = [
        ("Cargo.toml", "rust", ["cargo test", "cargo check --all-targets"]),
        ("package.json", "node", ["npm test", "npm run build"]),
        ("pyproject.toml", "python", ["pytest"]),
        ("go.mod", "go", ["go test ./..."]),
    ]
    candidates = [root] + [p for p in sorted(root.iterdir()) if p.is_dir() and not p.name.startswith(".")]
    seen = set()
    for base in candidates:
        for filename, lang, cmds in markers:
            mf = base / filename
            if mf.is_file():
                rel = "." if base == root else base.name
                key = (rel, lang)
                if key not in seen:
                    seen.add(key)
                    stacks.append({"dir": rel, "language": lang, "manifest": filename, "suggested_commands": cmds})
    return stacks


def main() -> int:
    target = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path.cwd()
    if not target.is_dir():
        print(json.dumps({"ok": False, "error": f"not a directory: {target}"}, ensure_ascii=False))
        return 1

    branch = run_git(target, ["rev-parse", "--abbrev-ref", "HEAD"])
    status_raw = run_git(target, ["status", "--short"])
    recent_raw = run_git(target, ["log", "-n", "5", "--oneline"])

    report = {
        "ok": True,
        "path": str(target),
        "is_git_repo": branch is not None,
        "branch": branch,
        "dirty_files": [line for line in (status_raw or "").splitlines() if line.strip()][:50],
        "recent_commits": [line for line in (recent_raw or "").splitlines() if line.strip()],
        "top_entries": sorted(p.name for p in target.iterdir() if not p.name.startswith("."))[:40],
        "stacks": detect_stacks(target),
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
