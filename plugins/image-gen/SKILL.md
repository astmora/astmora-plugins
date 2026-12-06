---
name: image-gen
description: 根据视觉方向撰写高质量生图提示词、调用可用生图引擎/脚本出图并完成规格核查。
tools:
  - read
  - write
  - bash
  - session_done
---

# Skill: image-gen（文生图/图生图）

1. 先把需求拆为结构化提示词：主体动作 + 景别构图 + 光影色温 + 材质细节 + 画幅比例（必要时附参考图保持角色一致性）。
2. 调用环境已配置的生图 API/CLI/本地管线保存图片到目标输出目录。
3. 立刻运行 `python3 <pack_dir>/scripts/image_inspect.py <img_path>` 校验尺寸与色板，并调 `read` 肉眼质检通过后再回流路径。
