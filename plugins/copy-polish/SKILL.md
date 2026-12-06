---
name: copy-polish
description: 多遍精修与祛 AI 味：删冗词、换具体动词、压紧节奏并保真事实。
tools:
  - read
  - edit
  - bash
  - session_done
---

# Skill: copy-polish（祛 AI 味与节奏精修）

1. 先运行 `python3 <pack_dir>/scripts/text_audit.py <file>` 定位全部 AI 套话、超长段与重复起手式。
2. 三遍精修：第一遍删空话废话（通常可砍掉 15%~25% 冗余字数）；第二遍把抽象名词改回具体动作与画面；第三遍朗读检查长短句错落感。
3. 核对数字与事实未被误改，重跑 `text_audit.py` 验证达标后通过 `session_done` 回流改动摘要。
