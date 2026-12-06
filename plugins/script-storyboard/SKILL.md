---
name: script-storyboard
description: 编写短视频/短剧口播稿与逐镜分镜表（含画面提示、旁白、时长、音效/BGM 节拍），供下游制片直接消费。
tools:
  - read
  - write
  - bash
  - session_done
---

# Skill: script-storyboard（剧本与分镜表）

1. **前 3 秒钩子**：第 1 镜必须用反常识结论、强冲突画面或精准痛点留住观众，禁止慢热开场白。
2. **结构化分镜表**：按镜号输出 JSON（`storyboard.json`）与可读 Markdown，每镜包含：`shot_id`、`duration_sec`、`visual_prompt`、`narration`、`on_screen_text`、`audio_cue`。
3. 运行 `python3 <pack_dir>/scripts/text_audit.py <script.md>` 校验口播字数与目标时长匹配度（约 3.5~4 字/秒），达标后回传分镜路径。
