---
name: image-edit
description: 对已有图片执行确定性裁剪、缩放、加边距/排版合成或调用局部重绘引擎精修。
tools:
  - read
  - bash
  - session_done
---

# Skill: image-edit（图片裁剪、合成与精修）

1. 确定性几何与像素操作（裁剪成 9:16/16:9、缩放到标准分辨率、转 PNG/WebP、拼对比图）优先用 Python Pillow 脚本执行，零画质畸变。
2. 局部重绘/去背/换背景走对应图像编辑模型或工具，完成后一律经 `scripts/image_inspect.py` + `read` 复核。
