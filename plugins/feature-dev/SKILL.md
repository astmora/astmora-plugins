---
name: feature-dev
description: 在 Fork 子窗完成新功能端到端开发：摸底约定、最小化实现、补齐单测并实跑构建测试通过。
tools:
  - read
  - write
  - edit
  - bash
  - session_done
---

# Skill: feature-dev（功能开发）

1. **摸底**：先运行包脚本 `python3 <pack_dir>/scripts/repo_probe.py <repo_dir>` 摸清技术栈、分支与测试入口。
2. **对齐风格**：精读相邻模块 1~2 个文件，严格沿用现有命名、错误处理与目录结构。
3. **实现 + 测试**：用 `edit` / `write` 落盘核心实现与覆盖关键路径/边界条件的自动化测试。
4. **实测收口**：用 `bash` 跑构建与测试确认退出码 `0`，检查 `git diff --stat` 无多余改动后调 `session_done` 回流交付。
