---
name: device-quick
description: 通过 Astmora 原生内置 `device_control` 工具快速查询在线手机/电脑设备列表、电量、前台应用、运行中的虚拟屏，并执行闹钟/计时/亮度/音量/手电筒/剪贴板等原子快捷操作（零外部 CLI 依赖）。
tools:
  - device_control
  - read
  - session_open
---

# Skill: device-quick（Astmora 原生设备状态速览与快捷指令）

1. **按需挂载**：若当前工具列表尚未包含 `device_control`，先调用 `activate_tools(groups=["device"])`。
2. **发现与探活**：
   - 查看全部在线电脑与 Android 手机：`device_control(action="list")`
   - 查看 Android 手机状态（电量、无障碍、`shellPrivileged`、前台应用、`virtualDisplays`）：`device_control(action="status", kind="phone")`
   - 若 `shellPrivileged: false`，可执行 `device_control(action="system", op="boost")` 自动通过 Shizuku / Root 唤醒特权引擎。
3. **简单系统快捷指令**：设定闹钟/计时器、调节音量/亮度、开关手电筒、读写剪贴板、发送通知、打开应用/URL 等原子操作，可直接用 `device_control` 一步完成：
   - 闹钟/计时：`device_control(action="system", op="alarm", params={"hour": 8, "minute": 0, "message": "起床"})`、`device_control(action="system", op="timer", params={"seconds": 300})`
   - 开关手电筒/通知：`device_control(action="system", op="torch", params={"enabled": true})`、`device_control(action="system", op="notify", params={"title": "...", "body": "..."})`
   - 剪贴板：`device_control(action="clipboard")` / `device_control(action="clipboard", text="...")`
4. **复杂 App / 桌面 GUI 交互走子窗**：需要看屏并连续点击操作 App 或桌面界面时，通过 `session_open(role="action", capability="life-device[phone-autopilot]")` 交给隔离 Fork 子窗执行，保持主会话轻快。
