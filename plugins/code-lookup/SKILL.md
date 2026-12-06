---
name: code-lookup
description: 主会话只读速查单个关键文件、配置或接口定义，不启动重子窗。
tools:
  - read
---

# Skill: code-lookup（只读速查）

1. 已知目标路径时，直接在主会话用 `read` 读取关键文件（单次最高 800 行 / 48KB）；若能预判关联文件（如 `mod.rs` + 核心实现 + 类型定义），在**同一轮并发发出多个 `read`** 一次拿齐，避免多轮往返。
2. 若需要全仓 `rg` 搜索、多文件追踪或执行命令，立即切换 `session_open(capability="coding")` 交给子窗，不把主会话撑胖。
