---
name: arch-plan
description: 在主会话拆解实现方案、模块边界、并行/串行 Fork 窗口计划与验证路径。
tools:
  - read
  - session_open
---

# Skill: arch-plan（架构方案与拆窗）

1. 先读关键入口文件与现有模块边界，列出最小变更文件清单及模块间数据流。
2. 按依赖关系拆分 Fork 窗口：
   - 互不冲突的独立模块/调研可并发 `session_open(capability="coding", background=true)`；
   - 有上下游依赖的改动串行推进，并将前一步产出的文件路径与契约写清到下一个 `goal`。
3. 明确每步的验证命令（如 `cargo test`、`npm run build`、`pytest`），确保实现与测试同窗闭环。
