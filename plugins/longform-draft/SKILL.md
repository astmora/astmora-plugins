---
name: longform-draft
description: 在 Fork 子窗起草深度长文、技术专栏或结构化文档，并运行 text_audit.py 做节奏与套话自检。
tools:
  - read
  - write
  - edit
  - bash
  - session_done
---

# Skill: longform-draft（长文起草）

1. 先通读上游调研笔记或大纲文件，梳理每节支撑论据与过渡句。
2. 用 `write` 落盘完整初稿（Markdown），确保开头直切痛点/反差，每节只讲清 1 个核心推进点。
3. 运行 `python3 <pack_dir>/scripts/text_audit.py <draft.md>` 检查字数、过长段落与 AI 套话命中，针对性打磨后调 `session_done` 回传文件路径与质检数据。
