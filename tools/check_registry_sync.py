#!/usr/bin/env python3
"""Verify that the committed registry.json matches a freshly built one.

`build_registry.py --check` validates the asset tree (sanitization scan, base_sha256,
SOP/blueprint references, tree_sha256) but never compares the committed index, so a
hand-edited registry.json would pass. This closes that gap.

Volatile fields are ignored: `generated_at` is a timestamp and `git_commit` depends on
the checkout, so neither can be reproduced by a rebuild.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_registry as br  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parent.parent
# Must stay in sync with the `--repo-url` default in build_registry.py.
REPO_URL = "https://github.com/astmora/astmora-plugins"
VOLATILE_FIELDS = ("generated_at", "git_commit")


def main() -> int:
    fresh = br.build_registry(REPO_ROOT, "official", REPO_URL, False)
    committed = json.loads((REPO_ROOT / "registry.json").read_text(encoding="utf-8"))
    for doc in (fresh, committed):
        for field in VOLATILE_FIELDS:
            doc.pop(field, None)

    if fresh != committed:
        print(
            "registry.json is out of date with the asset tree.\n"
            "Regenerate it with: python3 tools/build_registry.py",
            file=sys.stderr,
        )
        return 1

    print("registry.json is in sync with the asset tree")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
