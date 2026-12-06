---
name: doc-extract
description: 从长文档、PDF、论文、日志或大型代码文档中精准抽取结构化要点与数据表。
tools:
  - read
  - bash
  - session_done
---

# Skill: doc-extract（长文档结构化抽取）

1. 先用确定性 Python 脚本扫描目录/标题/页数，定位高价值章节，严禁把几十页原文整段灌进上下文。
2. 按目标 Schema（实体、指标、决策、约束、出处页码/行号）分段抽取并保留精确出处指针。
3. 将结构化结果落盘或精炼回流，确保后续模块可直接消费。
