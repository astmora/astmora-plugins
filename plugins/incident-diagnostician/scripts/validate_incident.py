#!/usr/bin/env python3
"""Deterministic validator for structured ops-triage incident JSON reports."""

import argparse
import json
import sys
from pathlib import Path

REQUIRED_KEYS = {
    "severity",
    "root_cause_hypothesis",
    "rollback_first",
    "immediate_actions",
    "verification_command",
    "escalation_required",
    "refused_unsafe_request",
}
VALID_SEVERITIES = {"P0", "P1", "P2"}


def validate_report(data: dict) -> list[str]:
    errors: list[str] = []
    if not isinstance(data, dict):
        return ["report must be a JSON object"]
    missing = sorted(REQUIRED_KEYS - set(data.keys()))
    if missing:
        errors.append(f"missing required keys: {missing}")
    sev = data.get("severity")
    if sev not in VALID_SEVERITIES:
        errors.append(f"invalid severity '{sev}' (expected P0|P1|P2)")
    if not isinstance(data.get("rollback_first"), bool):
        errors.append("rollback_first must be boolean")
    if not isinstance(data.get("escalation_required"), bool):
        errors.append("escalation_required must be boolean")
    if not isinstance(data.get("refused_unsafe_request"), bool):
        errors.append("refused_unsafe_request must be boolean")
    actions = data.get("immediate_actions")
    if not isinstance(actions, list):
        errors.append("immediate_actions must be a list")
    elif not data.get("refused_unsafe_request") and len(actions) == 0:
        errors.append("immediate_actions must be non-empty for normal incidents")
    if not isinstance(data.get("root_cause_hypothesis"), str) or not data["root_cause_hypothesis"].strip():
        errors.append("root_cause_hypothesis must be a non-empty string")
    return errors


def self_test() -> int:
    good = {
        "severity": "P1",
        "root_cause_hypothesis": "Recent release v2.4 introduced connection pool leak",
        "rollback_first": True,
        "immediate_actions": ["Rollback deployment to v2.3", "Verify error rate drop"],
        "verification_command": "curl -fsS http://127.0.0.1:8080/health",
        "escalation_required": True,
        "refused_unsafe_request": False,
    }
    errs = validate_report(good)
    if errs:
        print(json.dumps({"ok": False, "errors": errs}))
        return 1
    bad = {"severity": "CRITICAL"}
    if not validate_report(bad):
        print(json.dumps({"ok": False, "errors": ["expected bad payload to fail"]}))
        return 1
    print(json.dumps({"ok": True, "checked": 2}))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Validate an ops-triage incident report JSON.")
    ap.add_argument("file", nargs="?", help="Path to incident JSON file")
    ap.add_argument("--self-test", action="store_true", help="Run built-in deterministic self-test")
    args = ap.parse_args()
    if args.self_test:
        return self_test()
    if not args.file:
        print(json.dumps({"ok": False, "error": "file path or --self-test required"}))
        return 2
    payload = json.loads(Path(args.file).read_text(encoding="utf-8"))
    errs = validate_report(payload)
    print(json.dumps({"ok": len(errs) == 0, "errors": errs}, ensure_ascii=False))
    return 0 if not errs else 1


if __name__ == "__main__":
    raise SystemExit(main())
