---
name: astmora-studio
description: 纯本地全流程产研项目管理工作台（PRD / 活原型画布 / 工作项 / Cycles / Modules / Intake / API & Mock / 4层 QA），内置 41 个 studio_* MCP 工具。
---

# 项目管理 Studio (`astmora-studio`) 使用规范

本插件由 Astmora 本地自动托管运行（零外部依赖、纯本地 SQLite WAL + FTS5），通过 `/api/mcp` 向智能体挂载 **41 个 `studio_*` 工具**，并与界面通过 SSE 实时同步。

## 核心工作流

1. **先确认项目与迭代上下文**：
   - 调用 `studio_list_projects` 获取全部项目（支持 Studio `project_id` 或绑定的 `astmoraProjectId`）。
   - 调用 `studio_get_project` 或 `studio_list_epics` 获取当前项目的 Design Tokens、PRD、画布屏幕与研发任务。
2. **结构化 PRD 与规范体检**：
   - 使用 `studio_upsert_prd_block` 编写 `feature` / `rule` / `edge_case` / `acceptance` 块；更新已有块会自动将下游画布与 Story 标记为 `stale`。
   - 调用 `studio_audit_prd` 执行确定性 PRD 规范体检；调用 `studio_create_snapshot` 冻结基线快照。
3. **交互活原型画布（Canvas）**：
   - 使用 `studio_upsert_screen` 生成或更新带自包含 `htmlCode` 的可交互原型屏，使用 `studio_upsert_edge` 连线，使用 `studio_update_tokens` 全项目一键换肤。
   - 使用 `studio_add_pin` / `studio_resolve_pin` 进行定位批注闭环。
4. **敏捷研发与工作项（WorkItems / Cycles / Modules / Intake）**：
   - 使用 `studio_list_work_items` / `studio_upsert_work_item` / `studio_link_work_items` 管理 `story` / `bug` / `task` / `sub_item`。
   - 使用 `studio_create_intake` / `studio_triage_intake` 管理需求收件箱分诊；使用 `studio_upsert_cycle` 与 `studio_upsert_module` 规划冲刺和模块。
5. **QA 回归、全文检索与 AI 回滚**：
   - 使用 `studio_generate_test_cases_from_prd`、`studio_create_test_run`、`studio_record_test_result`、`studio_upsert_bug`、`studio_create_release` 完成测试与发布门禁。
   - 使用 `studio_search` 做全库 FTS5 检索；如需撤销某次批量操作，调用 `studio_undo_agent_run`。
   - 使用 `studio_export_handoff_markdown` 一键导出完整研发交付 Spec。
