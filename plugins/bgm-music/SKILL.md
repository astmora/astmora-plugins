---
name: bgm-music
description: 生成或处理匹配情绪与 BPM 节奏的背景配乐与转场音效，并做好响度归一与淡入淡出。
tools:
  - read
  - bash
  - session_done
---

# Skill: bgm-music（配乐与音效混音准备）

1. 依据分镜情绪与目标时长选择或生成纯音乐 BGM（避免带人声的 BGM 干扰旁白）。
2. 用 FFmpeg 对齐目标时长并添加首尾 `afade` 淡入淡出及基础响度归一（如 `-af loudnorm`），确保进入合成阶段即插即用。
3. 运行 `scripts/media_probe.py` 确认时长与声道参数后回流路径。
