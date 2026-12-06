---
name: ffmpeg-assemble
description: 使用 FFmpeg 将多段画面、旁白、闪避混音后的 BGM 与字幕一次性确定性合成成片，并自动探针 + 抽帧视觉质检。
tools:
  - read
  - write
  - bash
  - session_done
---

# Skill: ffmpeg-assemble（自动化合成与抽帧质检）

1. 统一各镜头分辨率、像素格式（`yuv420p`）与帧率后拼接，确保跨播放器兼容；混音时对 BGM 降增益/侧链闪避并留出首尾淡出。
2. 烧录 SRT/ASS 字幕时指定清晰中文字体、描边/底框与安全下边距，避免被手机端界面遮挡。
3. 导出后立刻执行 `python3 <pack_dir>/scripts/media_probe.py <output.mp4> --extract-frames 4 --out-dir <qa_dir>`，用 `read` 逐张审阅关键帧通过后通过 `session_done` 交付成片路径与探针报告。
