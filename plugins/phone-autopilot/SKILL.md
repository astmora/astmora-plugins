---
name: phone-autopilot
description: 在隔离 Fork 子窗通过 MoraLink 零信任控制面 CLI（moralink phone）操控 Android 手机，优先使用免 Root 独立虚拟屏 + 手机悬浮小窗（PiP）与可视化手势动效，支持端侧 ML Kit OCR + 无障碍 UI 树对齐与 60fps 人工接管。
tools:
  - read
  - bash
  - session_done
---

# Skill: phone-autopilot（MoraLink 零信任手机操控）

全部设备操控统一通过 `moralink phone --ai`（零信任加密通道，不限局域网/跨网均可用；省略 `-d` 自动选择在线 Android 手机，多台设备时用 `-d "<名称或资产ID>"` 指定；加 `--ai` 遵守手机端主权双锁与虚拟屏隔离策略）。

## 0. CLI 存在性前置检查（必须先执行）
- 先确认 `command -v moralink >/dev/null 2>&1` 是否成功；**若 `moralink` CLI 不存在，立即停止所有后续步骤**，并明确告知用户：`未检测到 moralink CLI，当前跨端设备控制功能不支持，请先安装 MoraLink`。

## 1. 先探活（必要时一键唤醒免录屏引擎）
- 运行 `moralink phone --ai status` 确认设备在线、`shellPrivileged`、`accessibilityConnected`、`overlayGranted`、`allowAiAgent`、`agentVirtualOnly` 与已有 `virtualDisplays`。
- 若 `shellPrivileged: false`（例如手机重启或 APK 刚更新），执行 `moralink phone --ai boost` 自动通过 Shizuku / Root 或本机 ADB 唤醒 UID 2000 特权引擎（大多数 `virtual` 指令也会在检测到引擎未启动时自动唤醒并重试）。
- 若 `allowAiAgent: false`，提示用户在手机端 MoraLink「本机」页开启「允许 AI Agent 操控本机」。

## 2. 优先使用「独立虚拟屏 + 手机悬浮小窗（PiP）与手势特效」（不打扰主屏）
当 `shellPrivileged: true` 且任务是操作单个 App（如查快递、比价、查设置、看消息）时，**默认在独立虚拟屏操作，并按需开启悬浮小窗让用户实时围观与接管**：
1. 打开/复用虚拟屏并弹出悬浮小窗：`moralink phone --ai virtual open <应用名或包名> --pip`（可选 `--pip-size small|medium|large`、`--watch-only`、`--caption "正在查询…"`；如不需要在手机屏幕展示小窗则去掉 `--pip`）→ 记下返回的 `displayId` 与 `port`（如 `displayId=3, port=16891`）。
   - 运行中随时开关、更新提示或贴边收起悬浮小窗：`moralink phone --ai virtual pip show --display <id>` / `caption "正在比价…"` / `dock`（收为贴边侧边条，向内滑动再呼出）/ `undock` / `hide` / `status`（小窗不抢占主屏焦点；若用户在主屏打开同应用，对应虚拟屏与小窗会自动安全关闭）。
2. 观察界面（后续所有观察与动作都带 `--display <displayId>`）：
   - **首选图文对齐**：`moralink phone --ai screen --display <id> --save /tmp/moralink_vd.jpg`（离线中文 ML Kit OCR + 无障碍可点击目标 `target` 与精确 `actionCenter`，base64 已剥离；需看视觉细节时用 `read` 查看 `/tmp/moralink_vd.jpg`）。
   - **纯结构化快查**：`moralink phone --ai snapshot --display <id> --limit 120`（零图像开销，返回 `shortId` 如 `n15` 与完整节点树）。
3. 执行动作（特权模式下自动走原生 `InputManager` 定向 `displayId` 注入，并同步在小窗/屏幕播放点击波纹、长按蓄力环、滑动彗星轨迹与输入胶囊手势动画）：
   - 语义点击：`moralink phone --ai action click <n15或可见文案> --display <id>`
   - 坐标点击/长按：`moralink phone --ai action tap <x> <y> [--long-press] --display <id>`
   - 滚动/滑动：`moralink phone --ai action scroll <up|down|left|right> --display <id>` 或 `action swipe x1 y1 x2 y2 --display <id>`
   - 输入文字：`moralink phone --ai action type "关键词" [--target n8] [--clear] [--submit] --display <id>`
   - 导航键：`moralink phone --ai action key <back|home|enter|recents> --display <id>`
   - 连续已知步骤批处理：`moralink phone --ai steps --display <id> --json '[{"operation":"click","text":"搜索"},{"operation":"type","text":"咖啡","submit":true}]'`
4. 任务结束后清理：`moralink phone --ai virtual close <应用名或包名>`（不会回流打断手机物理屏）。

## 3. 物理主屏与系统能力
- 若操作依赖系统主屏（且手机端已放开 `agentVirtualOnly: false`），去掉 `--display` 直接对主屏执行 `screen` / `snapshot` / `action` / `app open` / `url`（主屏同样会通过无障碍全穿透叠加层播放手势动效）。
- 长时间操作物理主屏时可按需使用 `moralink phone --ai power off` 息屏控机，结束务必 `moralink phone --ai power on`。
- 系统快捷能力直达（免点界面）：`apps`、`app open`、`url`、`clipboard set|get`、`alarm`、`timer`、`reminder`、`volume`、`brightness`、`torch`、`notify`。

## 4. 高危红线与 60fps 人工接管
- 严禁自动点击支付确认、转账、下单付款、生物识别验证、外发敏感消息、删除重要数据或卸载应用（端侧也会对支付/密码/指纹界面自动拦截并返回 `sensitive_confirm_required`）。
- 遇到验证码、登录验证或最终确认页时**立即停手**：
  1. 运行 `moralink phone --ai stream-url`（虚拟屏任务传 `--port <port>`）获取 60fps Web 实时接管链接（或若用户希望直接在手机上点，调用 `moralink phone --ai virtual show <app>` 拉回手机主屏，或弹出小窗 `virtual pip show --display <id>` 由用户在小窗内直控）；
  2. 通过 `session_done` 回传当前进度、截图路径与实时接管链接，由用户拍板或亲自操作。
