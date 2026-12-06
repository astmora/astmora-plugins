---
name: webapp-qa
description: 对 Web 应用执行端到端启动、接口探活、页面渲染与关键交互自检，防止“编译过但页面挂”。
tools:
  - read
  - bash
  - session_done
---

# Skill: webapp-qa（Web 应用端到端与视觉自检）

1. **环境探测要完整**：探测无头浏览器能力时，同时检查 Python Playwright（`python3 -c "import playwright"`）、系统 Chromium/Chrome（`which chromium google-chrome`）与 Node 工具，不要只查单一生态而误判无浏览器。
2. **静态与接口探活**：启动或连接目标 Web 服务，校验关键页面、API 与静态资源返回 `200`；测试完务必停止临时服务，不留孤儿进程。
3. **真机截屏 + 多模态视觉审查**：优先运行包脚本 `python3 <pack_dir>/scripts/web_screenshot.py --dir <dir> --out <out_dir>`（或 `--url <url>`），检查 `page_errors` / `console_errors` / `failed_requests` 为空，并用 `read` 亲眼查看 `desktop.png` 与 `mobile.png`，排查布局左偏、元素裁切、遮挡或跨页残留 Toast 等肉眼问题。
4. **结构化回流**：在 `session_done` 中汇报真实命令与退出码、断言数、零报错证据与截图路径。
