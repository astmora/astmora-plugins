#!/usr/bin/env python3
"""Deterministic image inspector powered by Pillow: resolution, aspect ratio, brightness, palette, and optional resize/crop."""

import argparse
import json
import math
import sys
from pathlib import Path


def inspect_image(path: Path) -> dict:
    from PIL import Image, ImageStat  # type: ignore

    with Image.open(path) as img:
        w, h = img.size
        g = math.gcd(w, h) if w > 0 and h > 0 else 1
        rgb = img.convert("RGB")
        stat = ImageStat.Stat(rgb.convert("L"))
        mean_luma = round(stat.mean[0], 1)
        std_luma = round(stat.stddev[0], 1)

        # Quantize down to 5 dominant colors cleanly.
        small = rgb.resize((64, 64))
        pal = small.convert("P", palette=Image.Palette.ADAPTIVE, colors=5)
        palette = pal.getpalette() or []
        counts = sorted(pal.getcolors() or [], reverse=True)[:5]
        dominant = []
        for cnt, idx in counts:
            r, gr, b = palette[idx * 3 : idx * 3 + 3]
            dominant.append({"hex": f"#{r:02x}{gr:02x}{b:02x}", "ratio": round(cnt / (64 * 64), 3)})

        return {
            "ok": True,
            "path": str(path.resolve()),
            "format": img.format,
            "mode": img.mode,
            "width": w,
            "height": h,
            "aspect_ratio": f"{w // g}:{h // g}",
            "aspect_float": round(w / h, 4) if h else 0.0,
            "bytes": path.stat().st_size,
            "mean_brightness": mean_luma,
            "contrast_stddev": std_luma,
            "dominant_colors": dominant,
        }


def main() -> int:
    ap = argparse.ArgumentParser(description="Inspect an image file and emit JSON metadata + dominant palette.")
    ap.add_argument("image", help="Path to image file")
    ap.add_argument("--resize", help="Optional WxH output resize (e.g. 1080x1920)")
    ap.add_argument("--out", help="Output path when using --resize")
    args = ap.parse_args()

    path = Path(args.image)
    if not path.is_file():
        print(json.dumps({"ok": False, "error": f"file not found: {path}"}, ensure_ascii=False))
        return 1

    try:
        info = inspect_image(path)
        if args.resize:
            from PIL import Image  # type: ignore

            parts = args.resize.lower().split("x")
            if len(parts) != 2:
                raise ValueError("resize must be WxH, e.g. 1080x1920")
            tw, th = int(parts[0]), int(parts[1])
            out_path = Path(args.out) if args.out else path.with_stem(f"{path.stem}_{tw}x{th}")
            out_path.parent.mkdir(parents=True, exist_ok=True)
            with Image.open(path) as img:
                img.resize((tw, th), Image.Resampling.LANCZOS).save(out_path)
            info["resized_path"] = str(out_path.resolve())
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "path": str(path), "error": str(exc)}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
