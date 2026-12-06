---
name: browser-browse
description: 面向强动态渲染或交互型网页的真实浏览器深挖与快照抽取。
tools:
  - bash
  - read
  - session_done
---

# Skill: browser-browse（动态网页深挖）

1. 普通静态页先用 `scripts/fetch_extract.py` 轻量抽取；仅当页面依赖 JS 渲染、分页交互或图表时再启用真实浏览器（Playwright / MCP browser）。
2. 优先读取 DOM/无障碍快照文本以节省视觉 Token；需要核验图表或视觉排版时再截图并用 `read` 查看。
3. 严禁绕过验证码或访问控制；遇强鉴权/反爬拦截立即停止并在 `session_done` 如实上报。
