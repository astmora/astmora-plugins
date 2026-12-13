---
name: phone-autopilot
description: 通过 Astmora 原生内置 `device_control` 工具操控在线 Android 手机与跨端桌面（零外部 CLI 依赖），优先使用免 Root 独立平行虚拟屏，支持端侧 ML Kit OCR + 无障碍 UI 树对齐、批量动作与人类实时接管。
tools:
  - device_control
  - read
  - session_done
---

# Skill: phone-autopilot（Astmora 原生手机与跨端设备操控）

全部设备操控统一通过内置原生工具 **`device_control`** 完成（底层直连 Astmora 原生控制引擎 `astmora-control` + `astmora-mesh` + Android `/ws` `AndroidControlExecutor`，**零外部 CLI 依赖**）。

- 若当前会话工具列表尚未挂载 `device_control`，先调用 `activate_tools(groups=["device"])` 即可在下一轮即时挂载。
- 省略 `device_id` 时：手机类动作会自动选取唯一在线 Android 手机（有多台时先 `action="list"` 查看并用 `device_id` 指定）；桌面类动作默认本机，跨机传 Mesh 节点 ID 或设备名。

## 1. 先探活与查设备
1. 发现所有在线设备：`device_control(action="list")` → 确认在线 Android 手机与桌面节点 `id` / `name` / `host_platform`。
2. 探活手机状态：`device_control(action="status", kind="phone")` → 确认电量、`accessibilityConnected`（无障碍服务）、`shellPrivileged`（UID 2000 特权引擎）与已有 `virtualDisplays`。
3. 若 `shellPrivileged: false`（例如手机重启或刚安装更新），可先调用 `device_control(action="system", op="boost")` 自动通过 Shizuku / Root 唤醒免录屏特权引擎。

## 2. 优先使用「独立平行虚拟屏」（不打扰手机主屏）
当 `shellPrivileged: true` 且任务是操作单个 App（如查快递、比价、查设置、看消息）时，**默认在独立虚拟屏操作**：
1. 打开/复用虚拟屏：`device_control(action="virtual", op="open", app="<应用名或包名>")` → 记下返回的 `displayId`。
2. 观察界面（后续所有观察与动作都带 `display_id`）：
   - **首选图文对齐**：`device_control(action="screen", display_id=<id>)`（离线中文 ML Kit OCR `lines` + 无障碍可点击 `targets` + 截图自动以多模态图像附带，不占文本 Token；纯看文本结构时传 `omit_image=true`）。
   - **纯结构化快查**：`device_control(action="ui_snapshot", display_id=<id>, limit=120)`（零图像开销，返回 `shortId` 如 `n15` 与节点树）。
3. 执行动作：
   - 语义点击：`device_control(action="action", operation="click", target="n15", display_id=<id>)`（`target` 也可传可见文案）
   - 坐标点击/长按：`device_control(action="action", operation="tap", x=540, y=960, display_id=<id>)`（长按加 `long_press=true`）
   - 滚动/滑动：`device_control(action="action", operation="scroll", direction="down", display_id=<id>)` 或 `operation="swipe", x1=..., y1=..., x2=..., y2=...`
   - 输入文字：`device_control(action="action", operation="type", text="关键词", target="n8", clear=true, submit=true, display_id=<id>)`
   - 导航键：`device_control(action="action", operation="key", key="back", display_id=<id>)`（支持 `back` / `home` / `enter` / `recents`）
   - 连续已知步骤批处理：`device_control(action="steps", display_id=<id>, steps=[{"operation":"click","text":"搜索"},{"operation":"type","text":"咖啡","submit":true}])`
4. 任务结束后清理：`device_control(action="virtual", op="close", display_id=<id>)`（不打断手机主屏）。

## 3. 物理主屏与系统快捷能力
- 若操作依赖系统主屏（或 `shellPrivileged: false` 仅开启无障碍服务），省略 `display_id` 直接对主屏执行 `screen` / `ui_snapshot` / `action` / `steps`。
- 系统快捷能力直达（免点界面）：
  - 应用与链接：`device_control(action="system", op="apps")`、`op="app_open", app="..."`、`op="url_open", url="https://..."`
  - 剪贴板：`device_control(action="clipboard")`（读） / `device_control(action="clipboard", text="...")`（写）
  - 硬件与提醒：`op="volume"` / `brightness` / `torch` / `alarm` / `timer` / `reminder` / `notify`

## 4. 跨端桌面控制（Windows / Linux / macOS）
- 看状态与显示器：`device_control(action="status", device_id="<desktop_id或local>")`
- 截屏：`device_control(action="screen", device_id="...")`
- Windows 优先语义树：`device_control(action="ui_snapshot", device_id="...")` + `device_control(action="action", uia=true, ...)`
- 键鼠与文本：`device_control(action="action", input_kind="mouse|key|hotkey|text", ...)`
- 桌面虚拟屏：`device_control(action="virtual", op="status|apply", mode="extend|exclusive|off", ...)`

## 5. 高危红线与人工接管
- **桌面人类优先**：若 `desktop.status` 或动作返回提示人类正在接管桌面（`human_takeover`），立即暂停操作等待释放。
- **严禁自动确认敏感动作**：严禁自动点击支付确认、转账、下单付款、生物识别验证、密码登录、验证码、外发敏感消息、删除重要数据或卸载应用（Android 端侧也会对敏感界面返回 `sensitive_confirm_required`）。
- 遇到验证码、登录验证或最终确认页时**立即停手**：必要时可将虚拟屏应用切回主屏（`device_control(action="virtual", op="show", display_id=<id>)`），或提示用户通过 Astmora 远控画面接管，并通过 `session_done` 回传当前进度由用户拍板。
