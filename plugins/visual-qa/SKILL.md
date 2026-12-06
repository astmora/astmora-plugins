---
name: visual-qa
description: 对任意图片/关键帧/UI 截图执行多模态视觉质检，输出可落地的缺陷清单与返修指令。
tools:
  - read
  - bash
  - session_done
---

# Skill: visual-qa（多模态视觉自检）

1. 先跑 `python3 <pack_dir>/scripts/image_inspect.py <img_path>` 获取分辨率、宽高比、亮度与主色板客观指标。
2. 用 `read` 加载图像，逐项核查：主体完整性（无多余手指/畸变）、文字准确性（无错字乱码截断）、构图平衡与对比度可读性、是否符合需求规范。
3. 输出结构化判定（`PASS` / `REVISE`）及精确到区域的修改指令。
