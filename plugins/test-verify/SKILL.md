---
name: test-verify
description: 运行构建、类型检查、单元测试与集成检查，产出客观可核验的验证报告。
tools:
  - read
  - bash
  - session_done
---

# Skill: test-verify（构建与测试验收）

1. 运行 `python3 <pack_dir>/scripts/repo_probe.py <repo_dir>` 识别项目构建与测试命令。
2. 按序执行编译/类型检查与测试套件，记录真实命令、通过/失败计数与退出码。
3. 若出现失败，提取核心失败堆栈与根因位置（不粘贴整屏冗余日志）后通过 `session_done` 返回。
