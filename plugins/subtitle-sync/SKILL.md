---
name: subtitle-sync
description: 基于真实配音时长或 ASR 时间戳生成精准、断句自然、长度安全的 SRT/ASS 字幕文件。
tools:
  - read
  - write
  - bash
  - session_done
---

# Skill: subtitle-sync（字幕精准打轴）

1. 以真实配音轨时长（或逐句音频时长 / ASR 词级时间戳）为唯一基准，严禁拍脑袋估时间轴。
2. 按语义自然断行：竖屏单行 ≤ 14 中文字、横屏 ≤ 20 中文字，单条字幕不超过 2 行，时间轴严格递增无重叠。
3. 用 Python 校验 SRT 序号连续性、时间戳格式合法性及尾字幕不超过视频总时长后回传 `.srt` 路径。
