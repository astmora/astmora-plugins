#!/usr/bin/env python3
"""Deterministic media probe & keyframe extractor wrapping ffprobe and ffmpeg."""

import argparse
import json
import subprocess
import sys
from pathlib import Path


def probe_media(path: Path) -> dict:
    cmd = [
        "ffprobe",
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
    if res.returncode != 0:
        raise RuntimeError(res.stderr.strip() or f"ffprobe failed with exit {res.returncode}")
    raw = json.loads(res.stdout)
    fmt = raw.get("format", {})
    streams = raw.get("streams", [])

    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)

    duration = float(fmt.get("duration") or 0.0)
    return {
        "ok": True,
        "path": str(path.resolve()),
        "format_name": fmt.get("format_name"),
        "duration_sec": round(duration, 3),
        "size_bytes": int(fmt.get("size") or path.stat().st_size),
        "bit_rate": int(fmt["bit_rate"]) if fmt.get("bit_rate") else None,
        "video": (
            {
                "codec": video.get("codec_name"),
                "width": video.get("width"),
                "height": video.get("height"),
                "fps": video.get("r_frame_rate"),
                "pix_fmt": video.get("pix_fmt"),
            }
            if video
            else None
        ),
        "audio": (
            {
                "codec": audio.get("codec_name"),
                "sample_rate": audio.get("sample_rate"),
                "channels": audio.get("channels"),
                "bit_rate": audio.get("bit_rate"),
            }
            if audio
            else None
        ),
    }


def extract_frames(path: Path, duration: float, count: int, out_dir: Path) -> list[str]:
    out_dir.mkdir(parents=True, exist_ok=True)
    frames = []
    n = max(1, min(count, 12))
    for idx in range(n):
        ts = max(0.0, (duration * (idx + 0.5) / n) if duration > 0 else 0.0)
        out_file = out_dir / f"frame_{idx + 1:02d}.jpg"
        cmd = [
            "ffmpeg",
            "-y",
            "-ss",
            f"{ts:.3f}",
            "-i",
            str(path),
            "-frames:v",
            "1",
            "-q:v",
            "3",
            str(out_file),
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
        if res.returncode == 0 and out_file.is_file():
            frames.append(str(out_file.resolve()))
    return frames


def main() -> int:
    ap = argparse.ArgumentParser(description="Probe audio/video streams with ffprobe and optionally extract keyframes.")
    ap.add_argument("media", help="Path to audio or video file")
    ap.add_argument("--extract-frames", type=int, default=0, help="Number of evenly spaced keyframes to extract (1..12)")
    ap.add_argument("--out-dir", help="Output directory for extracted keyframes")
    args = ap.parse_args()

    path = Path(args.media)
    if not path.is_file():
        print(json.dumps({"ok": False, "error": f"file not found: {path}"}, ensure_ascii=False))
        return 1

    try:
        info = probe_media(path)
        if args.extract_frames > 0 and info.get("video"):
            out_dir = Path(args.out_dir) if args.out_dir else path.parent / f"{path.stem}_frames"
            info["extracted_frames"] = extract_frames(path, info["duration_sec"], args.extract_frames, out_dir)
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "path": str(path), "error": str(exc)}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
