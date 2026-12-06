---
name: life-compare
description: 在 Fork 子窗完成外卖、餐饮、出行或日用消费的多源信息核查与结构化比价，回流清晰决策卡片。
tools:
  - read
  - bash
  - memory_recall
  - session_done
---

# Skill: life-compare（生活多源比价）

1. 先查 `memory_recall` 获取用户常驻地址、饮食偏好、配送费敏感度与忌口规则。
2. 收集 3~5 个候选方案，统一对齐字段：店名/方案、到手总价（单列配送费/打包费/满减）、自取 vs 配送差价、预计耗时与评分/核心优缺点。
3. 按综合性价比排序，通过 `session_done` 回流一眼可拍板的精炼对比表与首推理由。
