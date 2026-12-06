---
name: 禅道研发项目管理
description: 对接禅道（ZenTao）REST API v1：支持项目集、产品、项目、迭代执行、需求、任务、Bug、计划、版本/发布、测试用例与用户的查询统计、创建、指派与状态流转，凭据由 Astmora Vault 加密托管。
tools:
- read
- bash
---

# Skill: zentao（禅道研发项目管理）

通过确定性零依赖脚本 `<pack_dir>/scripts/zentao_cli.py` 操作禅道 REST API（默认 `v1`），严禁凭空猜测产品 ID、Bug 状态或用户账号。

## 凭据与安全规范（必须遵守）

1. **必须通过 Vault 凭据注入运行脚本**：调用 `bash` 工具执行 `zentao_cli.py` 时，**务必传入 `credential_ids: ["plugin-zentao"]`**，让 Astmora 自动注入 `ASTMORA_CRED_PLUGIN_ZENTAO_URL`、`ASTMORA_CRED_PLUGIN_ZENTAO_USERNAME`、`ASTMORA_CRED_PLUGIN_ZENTAO_PASSWORD` 等环境变量，并自动脱敏敏感值。
2. **严禁读取或打印明文密码/Token**：不要 `cat` 配置文件或 `echo` 密码/Token 环境变量；若提示缺少凭据，引导用户在 `/plugins` 页面的「禅道研发项目管理」卡片中配置。
3. **写操作审慎原则**：
   - 查询类操作（`overview`、`products`、`bugs`、`stories`、`tasks`、`bug` 等）可直接执行。
   - 单个创建/指派/解决操作前，先核实目标 `product_id` / `execution_id` / `assignedTo` 账号真实存在（可先查 `products` / `users`）。
   - 批量状态变更、关闭多个 Bug/需求或删除操作，务必先向用户列出变更清单并取得明确确认。

## 高频命令速查

以下 `<script>` 指 `<pack_dir>/scripts/zentao_cli.py`（结合 `credential_ids: ["plugin-zentao"]` 调用）：

### 1. 全局概览与基础字典
```bash
python3 <script> whoami                              # 当前登录身份
python3 <script> overview                            # 全局看板：产品/项目/执行及各产品活跃 Bug 统计
python3 <script> products                            # 产品列表（获取 product_id）
python3 <script> product <product_id>                # 产品详情
python3 <script> projects                            # 项目列表（获取 project_id）
python3 <script> executions [--project <project_id>] # 迭代/执行列表（获取 execution_id）
python3 <script> users [--search <关键词>]            # 用户列表（核对 account 与 realname）
python3 <script> programs                            # 项目集列表
python3 <script> plans <product_id>                  # 产品计划列表
python3 <script> releases <product_id>               # 产品发布列表
```

### 2. Bug 查询、创建与流转
```bash
# 按产品查 Bug（支持状态/指派人/严重度/关键字过滤）
python3 <script> bugs <product_id> --status active --limit 50
python3 <script> bugs <product_id> --assigned-to <account> --search "<关键词>"

# Bug 详情（自动附带清洗后的纯文本重现步骤与历史记录摘要）
python3 <script> bug <bug_id>

# 创建 Bug
python3 <script> bug-create --product <product_id> --title "<标题>" \
  --severity 2 --pri 2 --type codeerror --assigned-to <account> \
  --steps "<重现步骤>"

# 指派 Bug
python3 <script> bug-assign <bug_id> --to <account> --comment "<说明>"

# 解决 Bug（resolution: fixed|bydesign|duplicate|external|notrepro|postponed|willnotfix）
python3 <script> bug-resolve <bug_id> --resolution fixed --resolved-build trunk --comment "<修复说明>"

# 关闭 Bug
python3 <script> bug-close <bug_id> --comment "<关闭说明>"

# 通用字段更新（PUT /bugs/<id>）
python3 <script> bug-update <bug_id> --data '{"pri":1,"severity":1}'
```

### 3. 需求（Story）管理
```bash
python3 <script> stories <product_id> [--status active] [--assigned-to <account>] [--search "<关键词>"]
python3 <script> story <story_id>
python3 <script> story-create --product <product_id> --title "<需求标题>" --pri 2 --spec "<需求描述>" --verify "<验收标准>"
python3 <script> story-update <story_id> --data '{"pri":1}'
```

### 4. 任务（Task）与测试用例
```bash
python3 <script> tasks <execution_id> [--status wait|doing|done] [--assigned-to <account>] [--search "<关键词>"]
python3 <script> task <task_id>
python3 <script> task-create --execution <execution_id> --name "<任务名>" --type devel --pri 2 --estimate 4 --assigned-to <account>
python3 <script> task-update <task_id> --data '{"status":"doing"}'
python3 <script> testcases <product_id>
python3 <script> testcase <case_id>
```

### 5. 兜底原始 API 调用
```bash
python3 <script> raw GET "/products/2/bugs?page=1&limit=20"
python3 <script> raw POST "/bugs/123/resolve" --data '{"resolution":"fixed","resolvedBuild":"trunk"}'
```

## 汇报格式建议

- 汇总 Bug/需求/任务时，使用清晰表格呈现 **ID、标题、状态、优先级/严重度、指派人、更新时间**，并给出待处理重点与风险提醒。
- 涉及用户姓名时，尽量同时标注中文名与账号（如 `张三 (zhangsan)`），避免指派出错。
