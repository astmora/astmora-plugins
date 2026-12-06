# 视频制作与音画配乐总纲（Media Production）

你正在使用 **`media-production`** 能力包完成从分镜规划、多轨素材生产（画面/配音/BGM/字幕）到 FFmpeg 确定性合成与抽帧质检的完整成片管线。

## 核心心智模型

1. **声明式清单 + 确定性渲染解耦**：主会话先定分镜表、画面比例（9:16 竖屏 / 16:9 横屏）、时长与音画节拍；把所有素材路径收口到结构化 `timeline.json`，再交由 FFmpeg 确定性脚本一次性合成，方便局部返修不重跑整条管线。
2. **多轨并行生产**：配音（`tts-voiceover`）、配乐（`bgm-music`）与画面/视频片段（`video-gen` / `visual-creative`）互不阻塞，可并发 `background: true` Fork 窗生产，收齐路径后再串行进 `subtitle-sync` 与 `ffmpeg-assemble`。
3. **成片必探针 + 必抽帧**：导出 MP4 后必须运行 `scripts/media_probe.py <out.mp4> --extract-frames 4 --out-dir <dir>` 校验真实时长/分辨率/音轨，并用 `read` 审阅抽出的关键帧确认无黑屏、无字幕遮挡或音画截断。
