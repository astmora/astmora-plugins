#!/usr/bin/env python3
"""Deterministic diff line counter & risky pattern pre-scanner."""

import argparse
import json
import sys


def analyze_diff(text: str) -> dict:
    added = 0
    removed = 0
    risky_hits = []
    for idx, line in enumerate(text.splitlines(), 1):
        if line.startswith("+") and not line.startswith("+++"):
            added += 1
            low = line.lower()
            if "exec(" in low or "eval(" in low or "shell=true" in low:
                risky_hits.append({"line": idx, "rule": "dynamic_exec"})
            if "select " in low and ("+" in line or "f\"" in line or "format(" in low):
                risky_hits.append({"line": idx, "rule": "possible_sqli"})
        elif line.startswith("-") and not line.startswith("---"):
            removed += 1
    return {"ok": True, "added_lines": added, "removed_lines": removed, "risky_hits": risky_hits}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--self-test", action="store_true")
    args = ap.parse_args()
    if args.self_test:
        sample = '+query = f"SELECT * FROM users WHERE id = {uid}"\n-old = 1\n'
        res = analyze_diff(sample)
        assert res["added_lines"] == 1 and res["removed_lines"] == 1 and len(res["risky_hits"]) == 1
        print(json.dumps(res))
        return 0
    data = sys.stdin.read()
    print(json.dumps(analyze_diff(data)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
