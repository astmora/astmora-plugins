---
name: device-quick
description: 在主会话或轻查询中通过 MoraLink 零信任 CLI（moralink phone）快速查询在线手机/设备状态、电量、前台应用与运行中的独立虚拟屏/悬浮小窗。
tools:
  - bash
  - read
  - session_open
---

# Skill: device-quick（设备状态速览）

1. **CLI 存在性前置检查**：先检查 `command -v moralink >/dev/null 2>&1`；**若未检测到 `moralink` CLI，立即停止操作并告知用户**：`未检测到 moralink CLI，当前跨端设备控制功能不支持，请先安装 MoraLink`。
2. **快速探活**：优先直接运行 `moralink phone --ai status`（或 `moralink phone devices`）确认目标 Android 手机在线状态、电量、充电状态、`shellPrivileged`（免录屏特权引擎）、`accessibilityConnected`、`overlayGranted`、当前前台应用以及运行中的虚拟屏与悬浮小窗（`pip`）状态。
3. **未登录或设备离线时**：若提示缺少服务端凭据，提示用户运行 `moralink login` / `moralink auth` 或在桌面端 MoraLink 登录；若 `shellPrivileged: false`，可执行 `moralink phone --ai boost` 自动唤醒。
4. **简单系统快捷指令**：设定闹钟/计时器、调节音量/亮度、开关手电筒、读写剪贴板、发送通知、打开 URL、开关小窗等原子操作，可直接用 `moralink phone --ai` 一步完成（例如 `moralink phone --ai alarm --hour 8 --minute 0 --message "起床"`、`moralink phone --ai timer --seconds 300`、`moralink phone --ai torch on`、`moralink phone --ai virtual pip status`）。
5. **复杂 App 交互走子窗**：需要看屏并连续点击操作 App 时，通过 `session_open(capability="life-device[phone-autopilot]")` 交给隔离 Fork 子窗执行，保持主会话轻快。
