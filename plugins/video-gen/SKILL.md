---
name: video-gen
description: 调用图生视频/文生视频引擎或静态图动态运镜（Ken Burns / FFmpeg zoompan）生成统一规格的视频镜头片段。
tools:
  - read
  - bash
  - session_done
---

# Skill: video-gen（视频镜头片段生产）

1. 明确每个镜头的目标分辨率、帧率（如 30fps）与时长；优先图生视频保持首帧一致性，或对高质量静态分镜图用 FFmpeg 运镜生成零畸变动态镜头。
2. 所有片段产出后逐条运行 `scripts/media_probe.py` 核验帧率、分辨率与有效时长，抽 1 帧用 `read` 检查画面质量。
3. 在 `session_done` 回传镜头清单 JSON（`shot_id` → `path` / `duration_sec`）。
