#!/usr/bin/env python3
"""Deterministic local capability inventory, canonical category & specialist-gap scanner.

Inspects local `capabilities/packs/`, `capabilities/installed/`, `capabilities/blueprints/`,
cached tap indices, and optional live agent configs (`--data-dir`) so the scout agent
never duplicates an already-covered pack, classifies every pack into the 8 canonical
categories, and identifies both under-served capability categories and categories
missing a hatched specialist (or missing newly trained packs on an existing specialist).
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

try:
    import yaml
except ImportError:
    yaml = None  # type: ignore[assignment]


CANONICAL_CATEGORIES: dict[str, str] = {
    "office": "办公与文档",
    "media": "视频与音画",
    "creative": "视觉与写作",
    "data": "数据与科研",
    "engineering": "研发与工程",
    "operations": "运维与自动化",
    "life": "生活与跨端",
    "meta": "内核与自进化",
}

UNIVERSAL_DOMAINS: dict[str, list[str]] = {
    "office-documents": [
        "office", "docx", "xlsx", "pptx", "pdf", "spreadsheet", "excel", "word", "办公", "文档", "表格",
    ],
    "video-media": [
        "video", "ffmpeg", "subtitle", "srt", "audio", "media", "视频", "剪辑", "音视频", "字幕",
    ],
    "data-analytics": [
        "duckdb", "sqlite", "csv", "parquet", "chart", "plot", "pandas", "数据", "分析", "可视化",
    ],
    "browser-web-automation": [
        "playwright", "browser", "scrape", "crawl", "automation", "浏览器", "抓取",
    ],
    "design-diagram": [
        "mermaid", "svg", "diagram", "image", "pillow", "imagemagick", "绘图", "视觉", "设计",
    ],
    "knowledge-research": [
        "markdown", "wikilink", "pandoc", "ocr", "paper", "research", "调研", "知识", "采风",
    ],
    "devops-infra": [
        "ops", "docker", "systemd", "triage", "monitor", "log", "运维", "告警",
    ],
    "software-engineering": [
        "code", "review", "debug", "git", "refactor", "test", "开发", "排错", "审查",
    ],
}

META_PACK_IDS = {
    "capability-scout",
    "self-upgrade",
    "session-compact",
}


def load_yaml_minimal(path: Path) -> dict:
    text = path.read_text(encoding="utf-8", errors="replace")
    if yaml is not None:
        data = yaml.safe_load(text) or {}
        return data if isinstance(data, dict) else {}
    out: dict[str, str] = {}
    for line in text.splitlines():
        if ":" in line and not line.startswith(" ") and not line.lstrip().startswith("#"):
            k, v = line.split(":", 1)
            out[k.strip()] = v.strip().strip("'\"")
    return out


def infer_category(item_id: str, name: str = "", description: str = "", packs: list[str] | None = None) -> str:
    if item_id in META_PACK_IDS:
        return "meta"
    def classify(text: str) -> str | None:
        s = text.lower()
        if any(k in s for k in ("session-compact", "self-upgrade", "capability-scout", "intelligence-hub")):
            return "meta"
        if any(k in s for k in ("ops", "triage", "sre", "incident", "responder", "devops", "运维", "告警")):
            return "operations"
        if any(k in s for k in ("office", "docx", "xlsx", "pptx", "pdf", "spreadsheet", "办公", "文档")):
            return "office"
        if any(k in s for k in ("media", "video", "ffmpeg", "audio", "subtitle", "tts", "bgm", "视频", "音画", "配音")):
            return "media"
        if any(k in s for k in ("frontend", "software", "coding", "game", "debug", "code-review", "编程", "排错", "软件", "工程")):
            return "engineering"
        if any(k in s for k in ("visual", "writing", "writer", "design", "image", "copy", "story", "视觉", "写作", "绘画", "编剧")):
            return "creative"
        if any(k in s for k in ("research", "data", "analytics", "duckdb", "sqlite", "csv", "parquet", "chart", "调研", "数据", "科研")):
            return "data"
        if any(k in s for k in ("life", "device", "companion", "phone", "android", "schedule", "personal", "assistant", "生活", "跨端")):
            return "life"
        return None

    for candidate in [item_id, name] + [p.split("[", 1)[0] for p in (packs or [])] + [description]:
        hit = classify(candidate)
        if hit:
            return hit
    return "engineering"


def base_pack_id(spec: str) -> str:
    return spec.split("[", 1)[0].strip()


def scan_agents(data_dir: Path | None) -> list[dict]:
    if data_dir is None:
        return []
    agents_dir = data_dir / "agents"
    if not agents_dir.is_dir():
        return []
    agents: list[dict] = []
    for adir in sorted(p for p in agents_dir.iterdir() if p.is_dir()):
        cfg_path = adir / "agent.json"
        if not cfg_path.is_file():
            continue
        try:
            cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        aid = str(cfg.get("id") or adir.name)
        is_hub = bool(cfg.get("is_hub", False))
        packs = [str(p) for p in (cfg.get("capability_packs") or []) if isinstance(p, str)]
        cat = str(cfg.get("category") or "").strip()
        if not cat:
            cat = "meta" if is_hub else infer_category(aid, str(cfg.get("name") or ""), str(cfg.get("description") or ""), packs)
        agents.append(
            {
                "id": aid,
                "name": str(cfg.get("name") or aid),
                "category": cat,
                "is_hub": is_hub,
                "capability_packs": packs,
            }
        )
    return agents


def scan_workspace(caps_root: Path, data_dir: Path | None = None) -> dict:
    installed: dict[str, dict] = {}
    for sub, src in (("packs", "workspace"), ("installed", "tap_installed")):
        packs_dir = caps_root / sub
        if not packs_dir.is_dir():
            continue
        for pack_dir in sorted(p for p in packs_dir.iterdir() if p.is_dir()):
            manifest = pack_dir / "PACK.yaml"
            if not manifest.is_file():
                continue
            data = load_yaml_minimal(manifest)
            pid = str(data.get("id") or pack_dir.name)
            name = str(data.get("name") or pid)
            desc = str(data.get("description") or "").strip()
            cat = str(data.get("category") or "").strip() or infer_category(pid, name, desc)
            tags = [str(t).strip() for t in (data.get("tags") or []) if str(t).strip()] if isinstance(data.get("tags"), list) else []
            installed[pid] = {
                "id": pid,
                "name": name,
                "version": str(data.get("version") or "0.0.0"),
                "category": cat,
                "tags": tags,
                "description": desc,
                "source": src,
            }

    blueprints: dict[str, dict] = {}
    bp_dir = caps_root / "blueprints"
    if bp_dir.is_dir():
        for bp_file in sorted(bp_dir.glob("*.yaml")):
            data = load_yaml_minimal(bp_file)
            bpid = str(data.get("id") or bp_file.stem)
            packs = [str(p) for p in (data.get("capability_packs") or []) if isinstance(p, str)]
            cat = str(data.get("category") or "").strip() or infer_category(
                bpid, str(data.get("name") or ""), str(data.get("description") or ""), packs
            )
            blueprints[bpid] = {
                "id": bpid,
                "name": str(data.get("name") or bpid),
                "category": cat,
                "capability_packs": packs,
            }

    tap_packs: dict[str, dict] = {}
    tap_cache = caps_root / ".tap-cache"
    if tap_cache.is_dir():
        for reg_path in sorted(tap_cache.glob("*/registry.json")):
            try:
                reg = json.loads(reg_path.read_text(encoding="utf-8"))
            except Exception:
                continue
            tap_name = str(reg.get("tap_name") or reg_path.parent.name)
            for pid, meta in (reg.get("packs") or {}).items():
                name = str(meta.get("name") or pid)
                desc = str(meta.get("description") or "").strip()
                cat = str(meta.get("category") or "").strip() or infer_category(pid, name, desc)
                tap_packs[pid] = {
                    "id": pid,
                    "name": name,
                    "latest": str(meta.get("latest") or ""),
                    "category": cat,
                    "description": desc,
                    "tap": tap_name,
                }

    agents = scan_agents(data_dir)

    corpus_items = list(installed.values()) + [
        v for k, v in tap_packs.items() if k not in installed
    ]
    domain_coverage: dict[str, list[str]] = {d: [] for d in UNIVERSAL_DOMAINS}
    for item in corpus_items:
        if item["id"] in META_PACK_IDS:
            continue
        blob = f"{item['id']} {item['name']} {item['description']}".lower()
        for domain, kws in UNIVERSAL_DOMAINS.items():
            if any(kw in blob for kw in kws):
                domain_coverage[domain].append(item["id"])
    under_served = [d for d, hits in domain_coverage.items() if not hits]

    category_inventory: dict[str, dict] = {
        cat: {
            "label": label,
            "packs": [],
            "blueprints": [],
            "specialists": [],
        }
        for cat, label in CANONICAL_CATEGORIES.items()
    }
    for item in corpus_items:
        cat = item.get("category") or "engineering"
        category_inventory.setdefault(cat, {"label": cat, "packs": [], "blueprints": [], "specialists": []})
        if item["id"] not in category_inventory[cat]["packs"]:
            category_inventory[cat]["packs"].append(item["id"])
    for bp in blueprints.values():
        cat = bp["category"]
        category_inventory.setdefault(cat, {"label": cat, "packs": [], "blueprints": [], "specialists": []})
        if bp["id"] not in category_inventory[cat]["blueprints"]:
            category_inventory[cat]["blueprints"].append(bp["id"])
    for ag in agents:
        cat = ag["category"]
        category_inventory.setdefault(cat, {"label": cat, "packs": [], "blueprints": [], "specialists": []})
        category_inventory[cat]["specialists"].append(
            {"id": ag["id"], "name": ag["name"], "is_hub": ag["is_hub"], "packs": ag["capability_packs"]}
        )

    under_served_categories = [
        cat for cat, info in category_inventory.items() if cat != "meta" and not info["packs"]
    ]
    categories_missing_specialist = [
        cat
        for cat, info in category_inventory.items()
        if cat != "meta" and info["packs"] and not any(not s["is_hub"] for s in info["specialists"])
    ]
    unmounted_pack_gaps: list[dict] = []
    for cat, info in category_inventory.items():
        if cat == "meta":
            continue
        specialists = [s for s in info["specialists"] if not s["is_hub"]]
        if not specialists:
            continue
        mounted_union = {base_pack_id(p) for s in specialists for p in s["packs"]}
        missing = [pid for pid in info["packs"] if pid in installed and pid not in mounted_union]
        if missing:
            unmounted_pack_gaps.append(
                {
                    "category": cat,
                    "label": info["label"],
                    "specialists": [s["id"] for s in specialists],
                    "unmounted_packs": missing,
                }
            )

    return {
        "capabilities_root": str(caps_root),
        "installed_count": len(installed),
        "installed_packs": list(installed.values()),
        "tap_available_not_installed": [
            v for k, v in tap_packs.items() if k not in installed
        ],
        "domain_coverage": domain_coverage,
        "under_served_domains": under_served,
        "category_inventory": category_inventory,
        "under_served_categories": under_served_categories,
        "categories_missing_specialist": categories_missing_specialist,
        "unmounted_pack_gaps": unmounted_pack_gaps,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="Scan installed packs, canonical categories, and specialist gaps")
    ap.add_argument(
        "--caps-root",
        default="capabilities",
        help="Path to Astmora capabilities directory (default: ./capabilities)",
    )
    ap.add_argument(
        "--data-dir",
        default="",
        help="Optional Astmora runtime data directory containing agents/*/agent.json",
    )
    args = ap.parse_args()
    caps_root = Path(args.caps_root).resolve()
    data_dir: Path | None = None
    if args.data_dir:
        candidate = Path(args.data_dir).resolve()
        if candidate.is_dir():
            data_dir = candidate
    else:
        sibling = caps_root.parent / ".data"
        if sibling.is_dir():
            data_dir = sibling
    result = scan_workspace(caps_root, data_dir)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
