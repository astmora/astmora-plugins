---
name: director-board
description: 在主会话统筹导演分镜表、素材轨并行调度、成本/时长控制与成片最终审阅。
tools:
  - read
  - session_open
---

# Skill: director-board（导演统筹与成片审阅）

1. 将剧本拆成清晰时间轴清单（总时长、画幅、逐镜素材需求、旁白与 BGM 情绪曲线）。
2. 编排多窗口并发/串行流：先并行派发配音、BGM、画面/视频片段窗；收齐落盘路径后，再派 `media-production[subtitle-sync]` 与 `media-production[ffmpeg-assemble]` 合成导出。
3. 成片回流后，亲自 `read` 关键帧与 `media_probe.py` 报告，确认达到 `QUALITY_BAR.md` 后再向用户交付成品路径。
