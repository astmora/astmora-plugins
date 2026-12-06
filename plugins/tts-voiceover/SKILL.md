---
name: tts-voiceover
description: 生成情绪自然、语速可控的旁白配音轨，并用 ffprobe 实测每段精确时长供字幕与剪辑对齐。
tools:
  - read
  - bash
  - session_done
---

# Skill: tts-voiceover（配音轨生产）

1. 预处理口播文本：将数字、缩写与停顿标点规范化，避免 TTS 误读；按镜头或段落切分便于精准对齐。
2. 调用环境可用的 TTS API/CLI 生成音频文件（统一 44.1kHz/48kHz WAV 或高码率 MP3）。
3. 用 `python3 <pack_dir>/scripts/media_probe.py <audio>` 测量真实精确时长（秒），在 `session_done` 回传音频路径与逐段时长 JSON。
