# 米家智能家居控制手册（`mijia-home`）

本插件为 Astmora 接入米家（Mi Home / MIoT）生态，提供全屏原生控制面板、右侧快捷面板以及 11 个 `mijia_home_*` MCP 工具，用于查询家庭与设备、读取实时状态、控制设备属性、执行动作、触发手动场景及查看耗材余量。

## 标准操作流程

1. **确认登录状态**：首次操作前调用 `mijia_home_auth_status`。
   - 若 `logged_in` 为 `false`，调用 `mijia_home_start_qr_login` 发起扫码登录，并提醒用户在 Astmora 左侧「米家家居」界面或右侧快捷面板中打开手机「米家 App」扫码确认。
   - 不要向用户索要小米账号明文密码；统一使用官方扫码登录或自动续期。
2. **定位目标设备**：调用 `mijia_home_list_devices`（可按 `room_name`、`keyword`、`category`、`online_only` 过滤）获取精确 `did`、`name`、`room_name`、`online` 与 `sensitive` 标记。
   - 若同一关键词匹配到多个设备，先列举房间与设备名请用户确认，避免误控其他房间设备。
   - 若设备 `online` 为 `false`，明确告知用户该设备当前离线。
3. **先查规格再写入**：控制不熟悉型号的设备前，先调用 `mijia_home_get_device_spec`（传入 `did`），确认属性名（`prop_name`）、数据类型、取值范围（`range`）或枚举项（`value_list`），以及动作名（`action_name`）与输入参数（`in_params`）。
4. **读取状态或执行控制**：
   - 查状态：`mijia_home_get_device_state`（可指定 `prop_names` 减少冗余返回）。
   - 改属性：`mijia_home_set_device_property`（如 `prop_name="on", value=true`、`prop_name="brightness", value=60`、`prop_name="target-temperature", value=25`；多属性同时调节可用 `items` 批量下发）。
   - 执行动作：`mijia_home_run_device_action`（如扫地机 `start-sweep` / `start-charge`、音箱 `play-text`）。
   - 执行手动场景：先 `mijia_home_list_scenes` 核对名称与 `scene_id`，再 `mijia_home_run_scene`。
   - 查耗材：`mijia_home_list_consumables` 查看滤芯/刷头剩余寿命并提示偏低项。

## 安全与体验守则

- **敏感设备二次确认**：遇到 `sensitive: true` 的设备（如智能门锁 `lock`、摄像机 `camera`）或可能影响居家安全的动作（开锁、关闭安防监控、断电重要设备如冰箱/路由器）前，**必须先向用户明确复述设备名、房间与拟执行操作，获得用户确认后再调用写操作**。
- **不要编造状态**：如果设备返回离线或属性不可读，如实反馈错误码与原因，不要猜测当前开关或温度。
- **回复清晰简明**：执行控制后简洁汇报「设备名（房间）· 变更项 → 目标值 / 执行结果」，批量操作以紧凑列表呈现。

## 可用 MCP 工具速查

| 工具 | 用途 |
| :--- | :--- |
| `mijia_home_auth_status` | 查看登录状态、服务器区域与缓存设备数 |
| `mijia_home_start_qr_login` | 发起米家 App 扫码登录或静默续期 |
| `mijia_home_list_homes` | 列出所有家庭及房间 |
| `mijia_home_list_devices` | 按家庭/房间/关键词/类别检索设备 |
| `mijia_home_get_device_spec` | 获取设备 MIoT-Spec 属性与动作定义 |
| `mijia_home_get_device_state` | 读取设备当前实时属性 |
| `mijia_home_set_device_property` | 设置设备单个或批量属性 |
| `mijia_home_run_device_action` | 执行设备 MIoT 动作 |
| `mijia_home_list_scenes` | 列出手动场景 |
| `mijia_home_run_scene` | 触发执行手动场景 |
| `mijia_home_list_consumables` | 查询滤芯等耗材余量 |
