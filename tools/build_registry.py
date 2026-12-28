#!/usr/bin/env python3
"""Astmora Plugins Official Marketplace Builder & Sanitization Gate.

Validates every atomic plugin under plugins/, SOP pack under sops/, and blueprint under blueprints/:
1. Strict sanitization scan (no user home paths, RFC1918/Tailscale IPs, secrets, .data memory).
2. Canonical SHA-256 verification (base_sha256 in meta.yaml and trained/*.md).
3. Canonical tree_sha256 computation matching astmora-core/src/capability/trust.rs bit-for-bit.
4. Emits schema_version=2 registry.json at repository root.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

try:
    import yaml
except ImportError:
    print("error: PyYAML is required (pip install pyyaml)", file=sys.stderr)
    sys.exit(2)


SANITIZE_PATTERNS = [
    ("unix_home_path", re.compile(r"/(?:home|Users)/[A-Za-z0-9._-]+/")),
    ("windows_home_path", re.compile(r"[A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\")),
    ("rfc1918_10_ip", re.compile(r"\b10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b")),
    ("rfc1918_192_ip", re.compile(r"\b192\.168\.\d{1,3}\.\d{1,3}\b")),
    ("tailscale_cgnat_ip", re.compile(r"\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b")),
    ("openai_like_secret", re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b")),
    ("github_token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}\b")),
    ("private_key_block", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
]

IGNORED_NAMES = {".git", "__pycache__", ".DS_Store"}

CATEGORY_LABELS: dict[str, str] = {
    "office": "办公与文档",
    "media": "视频与音画",
    "creative": "视觉与写作",
    "data": "数据与科研",
    "engineering": "研发与工程",
    "operations": "运维与自动化",
    "life": "生活与跨端",
    "meta": "内核与自进化",
}


ALLOWED_KINDS = {"app", "skill", "extension"}


def infer_kind(manifest: dict, capabilities: list[str], has_skill_md: bool) -> str:
    explicit = str(manifest.get("kind") or "").strip().lower()
    if explicit in ALLOWED_KINDS:
        return explicit
    cap_set = set(capabilities)
    runtime = manifest.get("runtime") if isinstance(manifest.get("runtime"), dict) else {}
    has_ui = (
        "ui" in cap_set
        or bool(manifest.get("nav_entry"))
        or bool(runtime.get("ui_path"))
    )
    if has_ui:
        return "app"
    if "guard" in cap_set or "channel" in cap_set or (not has_skill_md and bool(manifest.get("adapter"))):
        return "extension"
    return "skill"


def infer_category(item_id: str, name: str = "", description: str = "", refs: list[str] | None = None) -> str:
    def classify(text: str) -> str | None:
        s = text.lower()
        if any(k in s for k in ("session-compact", "self-upgrade", "capability-scout", "github-capability-absorber", "intelligence-hub")):
            return "meta"
        if any(k in s for k in ("ops", "triage", "sre", "incident", "postmortem", "responder", "devops", "运维", "告警")):
            return "operations"
        if any(k in s for k in ("office", "docx", "xlsx", "pptx", "pdf", "spreadsheet", "办公", "文档")):
            return "office"
        if any(k in s for k in ("media", "video", "ffmpeg", "audio", "subtitle", "tts", "bgm", "视频", "音画", "配音")):
            return "media"
        if any(k in s for k in ("frontend", "software", "coding", "game", "debug", "bugfix", "code-review", "diff-auditor", "编程", "排错", "软件", "工程")):
            return "engineering"
        if any(k in s for k in ("visual", "writing", "writer", "design", "image", "copy", "story", "视觉", "写作", "绘画", "编剧")):
            return "creative"
        if any(k in s for k in ("research", "data", "analytics", "duckdb", "sqlite", "csv", "parquet", "chart", "调研", "数据", "科研")):
            return "data"
        if any(k in s for k in ("life", "device", "companion", "phone", "android", "schedule", "personal", "assistant", "生活", "跨端")):
            return "life"
        return None

    for candidate in [item_id, name] + [p.split("[", 1)[0] for p in (refs or [])] + [description]:
        hit = classify(candidate)
        if hit:
            return hit
    return "engineering"


def sha256_text_normalized(text: str) -> str:
    norm = text.replace("\r\n", "\n").encode("utf-8")
    return "sha256:" + hashlib.sha256(norm).hexdigest()


def compute_tree_sha256(root: Path) -> str:
    files: list[tuple[str, Path]] = []
    for p in root.rglob("*"):
        if any(part in IGNORED_NAMES for part in p.relative_to(root).parts):
            continue
        if p.is_symlink():
            raise ValueError(f"symlink forbidden in publishable asset: {p}")
        if p.is_file():
            rel = p.relative_to(root).as_posix()
            files.append((rel, p))
    files.sort(key=lambda item: item[0].encode("utf-8"))
    outer = hashlib.sha256()
    for rel, path in files:
        file_hex = hashlib.sha256(path.read_bytes()).hexdigest()
        outer.update(f"{rel}\0{file_hex}\n".encode("utf-8"))
    return "sha256:" + outer.hexdigest()


def split_frontmatter(raw: str) -> tuple[dict, str]:
    text = raw.lstrip("\ufeff")
    if not (text.startswith("---\n") or text.startswith("---\r\n")):
        return {}, raw
    rest = text[4:] if text.startswith("---\n") else text[5:]
    idx = rest.find("\n---")
    if idx < 0:
        return {}, raw
    fm_raw = rest[:idx]
    body = rest[idx + 4 :]
    if body.startswith("\r\n"):
        body = body[2:]
    elif body.startswith("\n"):
        body = body[1:]
    parsed = yaml.safe_load(fm_raw) or {}
    return parsed if isinstance(parsed, dict) else {}, body


def sanitize_directory(asset_dir: Path) -> list[str]:
    issues: list[str] = []
    for p in asset_dir.rglob("*"):
        rel = p.relative_to(asset_dir).as_posix()
        if any(part in IGNORED_NAMES for part in p.relative_to(asset_dir).parts):
            continue
        if ".data/" in rel or rel.endswith("memory.md") or rel.endswith("agent.json"):
            issues.append(f"{rel}: forbidden private runtime artifact")
            continue
        if not p.is_file():
            continue
        if rel.startswith("evals/security/"):
            continue
        try:
            content = p.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        for rule_name, pattern in SANITIZE_PATTERNS:
            for match in pattern.finditer(content):
                snippet = match.group(0)
                if "example" in snippet.lower() or "placeholder" in snippet.lower():
                    continue
                issues.append(f"{rel}: sanitize rule '{rule_name}' matched '{snippet[:32]}'")
    return issues


def current_git_commit(repo_root: Path) -> str:
    res = subprocess.run(
        ["git", "-C", str(repo_root), "rev-parse", "HEAD"],
        capture_output=True,
        text=True,
    )
    return res.stdout.strip() if res.returncode == 0 else ""


def load_existing_versions(repo_root: Path, section: str) -> dict[str, dict[str, dict]]:
    reg_path = repo_root / "registry.json"
    if not reg_path.is_file():
        return {}
    try:
        data = json.loads(reg_path.read_text(encoding="utf-8"))
    except Exception:
        return {}
    items = data.get(section)
    if not isinstance(items, dict):
        return {}
    out: dict[str, dict[str, dict]] = {}
    for item_id, entry in items.items():
        if isinstance(entry, dict) and isinstance(entry.get("versions"), dict):
            out[str(item_id)] = {
                str(ver): dict(meta)
                for ver, meta in entry["versions"].items()
                if isinstance(meta, dict)
            }
    return out


def build_registry(repo_root: Path, tap_name: str, repo_url: str, fix_hashes: bool) -> dict:
    plugins_root = repo_root / "plugins"
    sops_root = repo_root / "sops"
    blueprints_root = repo_root / "blueprints"
    all_issues: list[str] = []
    plugins_entry: dict[str, dict] = {}
    sops_entry: dict[str, dict] = {}
    blueprints_entry: dict[str, dict] = {}
    prev_plugin_versions = load_existing_versions(repo_root, "plugins")
    prev_sop_versions = load_existing_versions(repo_root, "sops")

    if plugins_root.is_dir():
        for plugin_dir in sorted(p for p in plugins_root.iterdir() if p.is_dir()):
            manifest_path = plugin_dir / "PLUGIN.yaml"
            if not manifest_path.is_file():
                continue
            manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8")) or {}
            plugin_id = str(manifest.get("id") or plugin_dir.name).strip()
            version = str(manifest.get("version") or "1.0.0").strip()

            issues = sanitize_directory(plugin_dir)
            if issues:
                all_issues.extend(f"[plugin:{plugin_id}] {i}" for i in issues)

            trained_targets: list[dict] = []
            skill_md = plugin_dir / "SKILL.md"
            if skill_md.is_file():
                actual_base_sha = sha256_text_normalized(skill_md.read_text(encoding="utf-8"))
                meta_path = plugin_dir / "meta.yaml"
                if meta_path.is_file():
                    meta = yaml.safe_load(meta_path.read_text(encoding="utf-8")) or {}
                    recorded = meta.get("base_sha256")
                    if recorded != actual_base_sha:
                        if fix_hashes:
                            meta["base_sha256"] = actual_base_sha
                            meta_path.write_text(
                                yaml.safe_dump(meta, sort_keys=False, allow_unicode=True),
                                encoding="utf-8",
                            )
                        else:
                            all_issues.append(
                                f"[plugin:{plugin_id}] meta.yaml base_sha256 mismatch: {recorded} != {actual_base_sha}"
                            )

                trained_dir = plugin_dir / "trained"
                if trained_dir.is_dir():
                    for tf in sorted(trained_dir.glob("*.md")):
                        fm, _ = split_frontmatter(tf.read_text(encoding="utf-8"))
                        target = fm.get("target") or {}
                        engine = str(target.get("engine") or "api")
                        vendor = str(target.get("vendor") or "unknown")
                        model = str(target.get("model") or tf.stem)
                        eval_rep = fm.get("eval_report") or {}
                        stale = fm.get("base_sha256") != actual_base_sha
                        trained_targets.append(
                            {
                                "skill_id": plugin_id,
                                "file": tf.name,
                                "target": f"{engine}/{vendor}/{model}",
                                "variant_rev": int(fm.get("variant_rev") or 1),
                                "stale": stale,
                                "holdout_pass_rate": eval_rep.get("holdout_pass_rate"),
                                "trained_pass_rate": eval_rep.get("trained_pass_rate"),
                                "generic_pass_rate": eval_rep.get("generic_pass_rate"),
                                "security_pass_rate": eval_rep.get("security_pass_rate"),
                            }
                        )
            elif not manifest.get("adapter") and not manifest.get("nav_entry") and "ui" not in (manifest.get("capabilities") or []):
                all_issues.append(f"[plugin:{plugin_id}] missing SKILL.md (or adapter/ui)")

            tree_sha = compute_tree_sha256(plugin_dir)
            category = str(manifest.get("category") or "").strip() or infer_category(
                plugin_id,
                str(manifest.get("name") or ""),
                str(manifest.get("description") or ""),
            )
            tags = [str(t).strip() for t in (manifest.get("tags") or []) if str(t).strip()]
            capabilities = [str(c).strip() for c in (manifest.get("capabilities") or []) if str(c).strip()]
            if not capabilities and skill_md.is_file():
                capabilities = ["prompt"]
            kind = infer_kind(manifest, capabilities, skill_md.is_file())
            icon = str(manifest.get("icon") or "").strip()
            config_schema = list(manifest.get("config_schema") or [])
            versions_map = dict(prev_plugin_versions.get(plugin_id) or {})
            versions_map[version] = {
                "git_tag": f"plugins/{plugin_id}/v{version}",
                "path": f"plugins/{plugin_id}",
                "tree_sha256": tree_sha,
                "min_core_version": str(
                    (manifest.get("compatibility") or {}).get("min_core_version") or "0.1.0"
                ),
                "trained_targets": trained_targets,
            }
            entry_dict = {
                "name": str(manifest.get("name") or plugin_id),
                "latest": version,
                "kind": kind,
                "category": category,
                "tags": tags,
                "description": str(manifest.get("description") or "").strip(),
                "license": str(manifest.get("license") or "MIT"),
                "capabilities": capabilities,
                "required_tools": list(manifest.get("required_tools") or []),
                "config_schema": config_schema,
                "has_adapter": bool(manifest.get("adapter")),
                "versions": versions_map,
            }
            if icon:
                entry_dict["icon"] = icon
            plugins_entry[plugin_id] = entry_dict

    if sops_root.is_dir():
        for sop_dir in sorted(p for p in sops_root.iterdir() if p.is_dir()):
            manifest_path = sop_dir / "SOP.yaml"
            if not manifest_path.is_file():
                continue
            if (sop_dir / "skills").exists():
                all_issues.append(f"[sop:{sop_dir.name}] SOP pack must not duplicate skills/; reference plugins instead")
            if not (sop_dir / "SOP.md").is_file() and not (sop_dir / "PROMPT.md").is_file():
                all_issues.append(f"[sop:{sop_dir.name}] missing SOP.md (or PROMPT.md)")

            manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8")) or {}
            sop_id = str(manifest.get("id") or sop_dir.name).strip()
            version = str(manifest.get("version") or "1.0.0").strip()

            issues = sanitize_directory(sop_dir)
            if issues:
                all_issues.extend(f"[sop:{sop_id}] {i}" for i in issues)

            main_plugins = [str(x).strip() for x in (manifest.get("main_plugins") or manifest.get("main_skills") or []) if str(x).strip()]
            fork_plugins = [str(x).strip() for x in (manifest.get("fork_plugins") or manifest.get("fork_skills") or []) if str(x).strip()]
            raw_reqs = [str(x).strip() for x in (manifest.get("requires_plugins") or []) if str(x).strip()]
            req_plugins: list[str] = []
            for pid in raw_reqs + main_plugins + fork_plugins:
                if pid not in req_plugins:
                    req_plugins.append(pid)

            for pid in req_plugins:
                if pid not in plugins_entry:
                    all_issues.append(f"[sop:{sop_id}] references unknown plugin '{pid}'")

            tree_sha = compute_tree_sha256(sop_dir)
            category = str(manifest.get("category") or "").strip() or infer_category(
                sop_id,
                str(manifest.get("name") or ""),
                str(manifest.get("description") or ""),
                req_plugins,
            )
            tags = [str(t).strip() for t in (manifest.get("tags") or []) if str(t).strip()]
            sop_versions_map = dict(prev_sop_versions.get(sop_id) or {})
            sop_versions_map[version] = {
                "git_tag": f"sops/{sop_id}/v{version}",
                "path": f"sops/{sop_id}",
                "tree_sha256": tree_sha,
            }
            sops_entry[sop_id] = {
                "name": str(manifest.get("name") or sop_id),
                "latest": version,
                "category": category,
                "tags": tags,
                "description": str(manifest.get("description") or "").strip(),
                "license": str(manifest.get("license") or "MIT"),
                "main_plugins": main_plugins,
                "fork_plugins": fork_plugins,
                "requires_plugins": req_plugins,
                "versions": sop_versions_map,
            }

    if blueprints_root.is_dir():
        for bp_file in sorted(blueprints_root.glob("*.yaml")):
            bp = yaml.safe_load(bp_file.read_text(encoding="utf-8")) or {}
            bp_id = str(bp.get("id") or bp_file.stem)
            bp_version = str(bp.get("version") or "1.0.0").strip() or "1.0.0"
            perm_mode = str(bp.get("permission_mode") or "").strip().lower()
            if perm_mode and perm_mode not in ("read_only", "workspace_write"):
                all_issues.append(
                    f"[blueprint:{bp_id}] invalid permission_mode '{perm_mode}' (allowed: read_only | workspace_write)"
                )
            req_sops = [str(x).split("[", 1)[0].split("@", 1)[0].strip() for x in (bp.get("requires_sops") or bp.get("capability_packs") or []) if str(x).strip()]
            req_plugins: list[str] = []
            for p in (bp.get("requires_plugins") or bp.get("extra_skills") or []):
                ps = str(p).strip()
                if ps and ps not in req_plugins:
                    req_plugins.append(ps)
            for sid in req_sops:
                if sid in sops_entry:
                    for pid in sops_entry[sid].get("requires_plugins", []):
                        if pid not in req_plugins:
                            req_plugins.append(pid)

            bp_cat = str(bp.get("category") or "").strip() or infer_category(
                bp_id,
                str(bp.get("name") or ""),
                str(bp.get("description") or ""),
                req_sops + req_plugins,
            )
            entry_obj = {
                "name": str(bp.get("name") or bp_id),
                "version": bp_version,
                "category": bp_cat,
                "description": str(bp.get("description") or ""),
                "path": f"blueprints/{bp_file.name}",
                "requires_sops": req_sops,
                "requires_plugins": req_plugins,
            }
            if perm_mode:
                entry_obj["permission_mode"] = perm_mode
            blueprints_entry[bp_id] = entry_obj

    categories_summary: dict[str, dict] = {
        cat: {"label": label, "plugins": [], "sops": [], "blueprints": []}
        for cat, label in CATEGORY_LABELS.items()
    }
    for pid, pinfo in plugins_entry.items():
        cat = pinfo["category"]
        categories_summary.setdefault(cat, {"label": cat, "plugins": [], "sops": [], "blueprints": []})["plugins"].append(pid)
    for sid, sinfo in sops_entry.items():
        cat = sinfo["category"]
        categories_summary.setdefault(cat, {"label": cat, "plugins": [], "sops": [], "blueprints": []})["sops"].append(sid)
    for bpid, binfo in blueprints_entry.items():
        cat = binfo["category"]
        categories_summary.setdefault(cat, {"label": cat, "plugins": [], "sops": [], "blueprints": []})["blueprints"].append(bpid)

    if all_issues:
        print("SANITIZE / VALIDATION FAILED:", file=sys.stderr)
        for item in all_issues:
            print(f"  - {item}", file=sys.stderr)
        sys.exit(1)

    return {
        "schema_version": 2,
        "repo_name": "astmora-plugins",
        "tap_name": tap_name,
        "repo_url": repo_url,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "git_commit": current_git_commit(repo_root),
        "publisher_pubkey": None,
        "signature": None,
        "categories": categories_summary,
        "plugins": plugins_entry,
        "sops": sops_entry,
        "blueprints": blueprints_entry,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="Validate astmora-plugins and build registry.json")
    ap.add_argument("--repo-root", default=str(Path(__file__).resolve().parent.parent))
    ap.add_argument("--tap-name", default="official")
    ap.add_argument("--repo-url", default="https://github.com/astmora/astmora-plugins")
    ap.add_argument("--fix-hashes", action="store_true", help="Update meta.yaml base_sha256 from SKILL.md")
    ap.add_argument("--check", action="store_true", help="Verify only, do not write registry.json")
    args = ap.parse_args()

    repo_root = Path(args.repo_root).resolve()
    registry = build_registry(repo_root, args.tap_name, args.repo_url, args.fix_hashes)
    if not args.check:
        out_path = repo_root / "registry.json"
        out_path.write_text(json.dumps(registry, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(
            f"OK: wrote {out_path} ({len(registry['plugins'])} plugins, "
            f"{len(registry['sops'])} sops, {len(registry['blueprints'])} blueprints)"
        )
    else:
        print(
            f"OK: verified {len(registry['plugins'])} plugins, "
            f"{len(registry['sops'])} sops, {len(registry['blueprints'])} blueprints"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
