---
name: Astmora 项目管理
description: 官方统一 AI 协同项目管理系统（多项目看板、甘特图、里程碑、QA 测试用例与 12 个 MCP 工具）
allowed-tools: read, mcp_call
---

# Skill: astmora-pm（统一 AI 协同项目管理）

当用户需要规划项目、拆分需求/任务/Bug、查看里程碑进度、更新工单状态、记录 QA 测试用例或汇总研发交付状态时，优先通过已自动挂载的 `plugin-astmora-pm` MCP 服务操作，用户可在左侧导航栏或右侧工作台「项目管理」面板实时看到同步更新。

## 可用 MCP 工具（`mcp_id: "plugin-astmora-pm"`）

1. **项目与概览**
   - `pm_list_projects`：列出全部项目
   - `pm_create_project`：创建新项目（`key`, `name`, `description`, `lead`）
   - `pm_project_summary`：获取项目各状态工单计数、里程碑进度与测试用例通过率
2. **工作项（Epic / Story / Task / Bug）**
   - `pm_list_items`：按项目、状态、优先级、经办人、关键字筛选工单
   - `pm_get_item`：读取工单详情与历史评论
   - `pm_create_item`：创建工单（支持 `kind`, `priority`, `milestone_id`, `assignee`, `start_date`, `due_date`, `estimate_hours`）
   - `pm_update_item`：推进状态（`backlog` -> `todo` -> `in_progress` -> `in_review` -> `done`）或更新字段
   - `pm_add_comment`：追加执行进展、PR 链接、验证记录或阻塞说明
3. **里程碑与 QA 测试用例**
   - `pm_list_milestones` / `pm_create_milestone`
   - `pm_list_testcases` / `pm_upsert_testcase`

## 协作规范

- 接手某个研发工单时，先 `pm_get_item` 确认验收标准，再将状态更新为 `in_progress`。
- 完成开发与验证后，先 `pm_add_comment` 写明修改文件与测试结果，再将状态流转至 `in_review` 或 `done`。
- 禁止编造不存在的项目 ID 或工单 ID，先通过 `pm_list_projects` / `pm_list_items` 查询确认。
