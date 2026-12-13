import { buildFallbackLiveHtml, computeGateMetrics, newId, nowIso } from "./logic.mjs";

const PROJECT_ID_DESC = "Studio 项目 ID 或绑定的 Astmora project_id（省略则取首个活跃项目）";
const EPIC_ID_DESC = "迭代 Epic ID（省略则取该项目的默认活跃迭代）";

export const MCP_TOOLS = [
  // ---- Legacy 26 tools (100% compatible) ----
  { name: "studio_list_projects", description: "列出 Astmora Studio 全部项目空间的摘要（含绑定 Astmora ID、迭代数、PRD/屏数/图钉数）。", inputSchema: { type: "object", properties: {} } },
  {
    name: "studio_create_project",
    description: "按项目维度新建一个产研项目空间（可绑定 astmoraProjectId 与代码仓库路径），自动附带首个迭代与初始页面。",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        tagline: { type: "string" },
        platform: { type: "string", enum: ["mobile-h5", "web-saas", "miniapp"] },
        astmoraProjectId: { type: "string" },
        repoPath: { type: "string" },
        brandColor: { type: "string" },
        initialEpicName: { type: "string" },
      },
    },
  },
  {
    name: "studio_get_project",
    description: "获取指定项目的元信息（Design Tokens、角色权限）及其下所有迭代 Epic 概览或指定 Epic 详情。",
    inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC } } },
  },
  { name: "studio_list_epics", description: "列出某个项目下的全部迭代（Epics）列表及其 PRD/画布/图钉统计。", inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC } } } },
  {
    name: "studio_create_epic",
    description: "在指定项目下新建一个增量迭代（Epic），自动复用项目级 Design Tokens。",
    inputSchema: { type: "object", required: ["name"], properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, id: { type: "string" }, name: { type: "string" }, summary: { type: "string" } } },
  },
  {
    name: "studio_list_prd_blocks",
    description: "列出指定项目及迭代下的结构化 PRD 块（支持按 feature / rule / edge_case / acceptance 过滤）。",
    inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC }, kind: { type: "string", enum: ["feature", "rule", "edge_case", "acceptance"] } } },
  },
  {
    name: "studio_upsert_prd_block",
    description: "在指定项目迭代下新增或更新 PRD 块；更新已有条目会自动将关联画布页面与 Story 标脏并 SSE 实时刷新前端。",
    inputSchema: {
      type: "object",
      required: ["id", "kind", "title", "content"],
      properties: {
        project_id: { type: "string", description: PROJECT_ID_DESC },
        epic_id: { type: "string", description: EPIC_ID_DESC },
        id: { type: "string" },
        kind: { type: "string", enum: ["feature", "rule", "edge_case", "acceptance"] },
        title: { type: "string" },
        content: { type: "string" },
        priority: { type: "string", enum: ["P0", "P1", "P2"] },
        screenIds: { type: "array", items: { type: "string" } },
        status: { type: "string", enum: ["draft", "in_review", "approved", "stale", "superseded"] },
      },
    },
  },
  {
    name: "studio_delete_prd_block",
    description: "删除指定项目迭代下的某条 PRD 块。",
    inputSchema: { type: "object", required: ["id"], properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC }, id: { type: "string" } } },
  },
  {
    name: "studio_audit_prd",
    description: "对指定项目迭代执行确定性 PRD 规范体检并回写批注。",
    inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC } } },
  },
  {
    name: "studio_list_screens",
    description: "列出指定项目迭代画布中的全部屏幕节点、跳转连线与评审图钉。",
    inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC } } },
  },
  {
    name: "studio_upsert_screen",
    description: "在指定项目迭代画布上新增或更新活原型屏幕（支持自包含 htmlCode），自动清除 stale 状态并实时刷新浏览器。",
    inputSchema: {
      type: "object",
      required: ["id", "title", "route"],
      properties: {
        project_id: { type: "string", description: PROJECT_ID_DESC },
        epic_id: { type: "string", description: EPIC_ID_DESC },
        id: { type: "string" },
        title: { type: "string" },
        route: { type: "string" },
        viewport: { type: "string", enum: ["mobile", "desktop"] },
        summary: { type: "string" },
        htmlCode: { type: "string" },
        linkedBlockIds: { type: "array", items: { type: "string" } },
        x: { type: "number" },
        y: { type: "number" },
        revisionNote: { type: "string" },
      },
    },
  },
  {
    name: "studio_upsert_edge",
    description: "新增或更新指定项目迭代中两块画布屏幕之间的跳转箭头连线。",
    inputSchema: {
      type: "object",
      required: ["source", "target", "label"],
      properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC }, id: { type: "string" }, source: { type: "string" }, target: { type: "string" }, label: { type: "string" } },
    },
  },
  {
    name: "studio_update_tokens",
    description: "更新项目级共享 Design Tokens（对该项目下全部迭代画布实时生效换肤）。",
    inputSchema: {
      type: "object",
      properties: {
        project_id: { type: "string", description: PROJECT_ID_DESC },
        brandColor: { type: "string" },
        brandSecondary: { type: "string" },
        surfaceBg: { type: "string" },
        cardBg: { type: "string" },
        textPrimary: { type: "string" },
        textMuted: { type: "string" },
        radiusPx: { type: "number" },
        fontScale: { type: "number" },
        safeAreaBottom: { type: "boolean" },
      },
    },
  },
  {
    name: "studio_add_pin",
    description: "在指定项目迭代的某屏坐标上添加一条跨角色评审图钉。",
    inputSchema: {
      type: "object",
      required: ["screenId", "content"],
      properties: {
        project_id: { type: "string", description: PROJECT_ID_DESC },
        epic_id: { type: "string", description: EPIC_ID_DESC },
        screenId: { type: "string" },
        xPercent: { type: "number" },
        yPercent: { type: "number" },
        authorRole: { type: "string", enum: ["pm", "ui", "dev", "qa"] },
        authorName: { type: "string" },
        content: { type: "string" },
      },
    },
  },
  {
    name: "studio_resolve_pin",
    description: "关闭指定评审图钉并记录修订说明。",
    inputSchema: { type: "object", required: ["pinId", "appliedNote"], properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC }, pinId: { type: "string" }, appliedNote: { type: "string" } } },
  },
  {
    name: "studio_upsert_story",
    description: "新增或更新指定项目迭代的研发看板 Story 任务卡片（todo / in_progress / in_review / done）。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        project_id: { type: "string", description: PROJECT_ID_DESC },
        epic_id: { type: "string", description: EPIC_ID_DESC },
        id: { type: "string" },
        title: { type: "string" },
        role: { type: "string", enum: ["frontend", "backend", "fullstack", "qa"] },
        priority: { type: "string", enum: ["P0", "P1", "P2"] },
        assignee: { type: "string" },
        estimateHours: { type: "number" },
        branchName: { type: "string" },
        status: { type: "string", enum: ["todo", "in_progress", "in_review", "done"] },
        linkedBlockIds: { type: "array", items: { type: "string" } },
        linkedScreenIds: { type: "array", items: { type: "string" } },
        checklist: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "studio_upsert_api_spec",
    description: "新增或更新指定项目迭代的后端接口契约。",
    inputSchema: {
      type: "object",
      required: ["method", "path", "summary"],
      properties: {
        project_id: { type: "string", description: PROJECT_ID_DESC },
        epic_id: { type: "string", description: EPIC_ID_DESC },
        method: { type: "string", enum: ["GET", "POST", "PUT", "DELETE"] },
        path: { type: "string" },
        summary: { type: "string" },
        idempotent: { type: "boolean" },
        authRequired: { type: "boolean" },
        requestExample: { type: "string" },
        responseExample: { type: "string" },
      },
    },
  },
  { name: "studio_list_stale_items", description: "列出指定项目迭代中被自动标脏（stale）的画布屏幕与研发 Story。", inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC } } } },
  { name: "studio_create_snapshot", description: "为指定项目迭代创建 PRD 与 Design Tokens 版本快照。", inputSchema: { type: "object", required: ["label"], properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC }, label: { type: "string" }, note: { type: "string" } } } },
  { name: "studio_export_handoff_markdown", description: "导出指定项目迭代的完整结构化研发交付 Spec（供 Coding Agent 直接消费）。", inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC } } } },
  { name: "studio_list_test_cases", description: "列出指定项目迭代的全部 QA 测试用例及执行通过率。", inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC } } } },
  {
    name: "studio_upsert_test_case",
    description: "新增或更新一条测试用例及其执行结果（untested / passed / failed / blocked）。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        project_id: { type: "string", description: PROJECT_ID_DESC },
        epic_id: { type: "string", description: EPIC_ID_DESC },
        id: { type: "string" },
        title: { type: "string" },
        priority: { type: "string", enum: ["P0", "P1", "P2"] },
        linkedBlockId: { type: "string" },
        linkedScreenId: { type: "string" },
        precondition: { type: "string" },
        steps: { type: "array", items: { type: "string" } },
        expected: { type: "string" },
        status: { type: "string", enum: ["untested", "passed", "failed", "blocked"] },
        lastRunner: { type: "string" },
      },
    },
  },
  { name: "studio_generate_test_cases_from_prd", description: "确定性从当前迭代 PRD 的验收标准（AC）与异常边界（Edge Cases）批量派生测试用例。", inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC } } } },
  { name: "studio_list_bugs", description: "列出指定项目迭代的全部 Bug 缺陷单及生命周期状态（active / confirmed / resolved / closed）。", inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC }, status: { type: "string", enum: ["active", "confirmed", "resolved", "closed"] } } } },
  {
    name: "studio_upsert_bug",
    description: "提交或推进一条 Bug 缺陷单（支持自动在画布页面上扎 Bug 钉；关单时自动关闭关联图钉）。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        project_id: { type: "string", description: PROJECT_ID_DESC },
        epic_id: { type: "string", description: EPIC_ID_DESC },
        id: { type: "string" },
        title: { type: "string" },
        severity: { type: "string", enum: ["blocker", "critical", "major", "minor"] },
        status: { type: "string", enum: ["active", "confirmed", "resolved", "closed"] },
        linkedBlockId: { type: "string" },
        linkedStoryId: { type: "string" },
        linkedScreenId: { type: "string" },
        linkedPinId: { type: "string" },
        reporter: { type: "string" },
        assignee: { type: "string" },
        reproSteps: { type: "string" },
        resolutionNote: { type: "string" },
        autoPinOnScreen: { type: "boolean" },
      },
    },
  },
  {
    name: "studio_create_release",
    description: "为指定项目迭代创建提测单或版本发布单，自动计算 4 项发布质量门禁指标。",
    inputSchema: { type: "object", required: ["version", "title"], properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC }, version: { type: "string" }, title: { type: "string" }, status: { type: "string", enum: ["draft", "testing", "released"] }, notes: { type: "string" } } },
  },
  // ---- New 20 v2 tools (46 total) ----
  { name: "studio_list_work_items", description: "列出项目级统一工作项（支持按 item_type / cycle_id / module_id 过滤）。", inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string" }, cycle_id: { type: "string" }, module_id: { type: "string" }, item_type: { type: "string", enum: ["story", "bug", "task", "sub_item"] } } } },
  { name: "studio_upsert_work_item", description: "新增或更新统一工作项（story / bug / task / sub_item），支持挂载到 Cycle、Module、Parent 与 PRD/画布。", inputSchema: { type: "object", required: ["id"], properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string" }, cycle_id: { type: "string" }, module_id: { type: "string" }, parent_id: { type: "string" }, id: { type: "string" }, item_type: { type: "string", enum: ["story", "bug", "task", "sub_item"] }, title: { type: "string" }, description: { type: "string" }, status: { type: "string" }, priority: { type: "string" }, assignee: { type: "string" }, due_date: { type: "string" } } } },
  { name: "studio_link_work_items", description: "建立两个工作项之间的阻塞/关联/重复关系（blocks / blocked_by / relates_to / duplicate）。", inputSchema: { type: "object", required: ["source_id", "target_id", "relation_type"], properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, source_id: { type: "string" }, target_id: { type: "string" }, relation_type: { type: "string", enum: ["blocks", "blocked_by", "relates_to", "duplicate"] } } } },
  { name: "studio_list_intake", description: "列出项目分诊收件箱（Intake）中的所有待处理反馈与线索。", inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC } } } },
  { name: "studio_create_intake", description: "向项目 Intake 收件箱投递一条新需求线索或缺陷反馈。", inputSchema: { type: "object", required: ["title"], properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, title: { type: "string" }, description: { type: "string" }, priority: { type: "string" }, linked_screen_id: { type: "string" } } } },
  { name: "studio_triage_intake", description: "对 Intake 条目进行分诊（accepted 可自动创建工作项 / declined / duplicate）。", inputSchema: { type: "object", required: ["intake_id", "decision"], properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, intake_id: { type: "string" }, decision: { type: "string", enum: ["accepted", "declined", "duplicate"] }, item_type: { type: "string", enum: ["story", "bug", "task"] }, cycle_id: { type: "string" }, module_id: { type: "string" } } } },
  { name: "studio_list_cycles", description: "列出项目的迭代冲刺（Cycles）及起止时间。", inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC } } } },
  { name: "studio_upsert_cycle", description: "创建或更新一个 Cycle 冲刺周期。", inputSchema: { type: "object", required: ["name", "start_date", "end_date"], properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, id: { type: "string" }, name: { type: "string" }, description: { type: "string" }, start_date: { type: "string" }, end_date: { type: "string" }, status: { type: "string", enum: ["draft", "active", "completed"] } } } },
  { name: "studio_list_modules", description: "列出项目的长期功能模块（Modules）。", inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC } } } },
  { name: "studio_upsert_module", description: "创建或更新项目的功能模块（Module）。", inputSchema: { type: "object", required: ["name"], properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, id: { type: "string" }, name: { type: "string" }, description: { type: "string" }, lead: { type: "string" }, status: { type: "string" } } } },
  { name: "studio_list_test_suites", description: "列出项目测试目录树（TestSuite）。", inputSchema: { type: "object", properties: { project_id: { type: "string", description: PROJECT_ID_DESC } } } },
  { name: "studio_create_test_run", description: "创建独立的测试回归执行批次（TestRun），保留每次回归历史。", inputSchema: { type: "object", required: ["name"], properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, epic_id: { type: "string", description: EPIC_ID_DESC }, test_plan_id: { type: "string" }, name: { type: "string" }, environment: { type: "string" } } } },
  { name: "studio_record_test_result", description: "记录某个测试批次（TestRun）中某条用例的执行结果。", inputSchema: { type: "object", required: ["test_run_id", "test_case_id", "status"], properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, test_run_id: { type: "string" }, test_case_id: { type: "string" }, status: { type: "string", enum: ["untested", "passed", "failed", "blocked"] }, notes: { type: "string" }, linked_bug_id: { type: "string" } } } },
  { name: "studio_search", description: "使用全库 FTS5 索引跨模块检索 PRD、屏幕、工作项、测试用例与接口契约。", inputSchema: { type: "object", required: ["query"], properties: { project_id: { type: "string" }, query: { type: "string" }, limit: { type: "number" } } } },
  { name: "studio_undo_agent_run", description: "按 agent_run_id 一键回滚某次 Agent 批量操作产生的所有变更。", inputSchema: { type: "object", required: ["agent_run_id"], properties: { project_id: { type: "string", description: PROJECT_ID_DESC }, agent_run_id: { type: "string" } } } },
];

export async function dispatchStudioTool(repo, actor, name, args = {}) {
  const wsId = actor?.workspaceId || repo.defaultWorkspaceId();
  const pid = () => repo.resolveProjectId(wsId, args.project_id || args.projectId);
  const eid = (p) => repo.resolveEpicId(p, args.epic_id || args.epicId);

  switch (name) {
    case "studio_list_projects":
      return { projects: repo.listProjectSummaries(wsId) };
    case "studio_create_project":
      return repo.createProject(actor, args);
    case "studio_get_project": {
      const p = pid();
      const ws = repo.getWorkspace(p);
      if (args.epic_id || args.epicId) {
        const targetE = eid(p);
        return { project: ws.project, epic: ws.epics.find((e) => e.id === targetE) || null };
      }
      return ws;
    }
    case "studio_list_epics": {
      const ws = repo.getWorkspace(pid());
      return {
        projectId: ws.project.id,
        epics: ws.epics.map((e) => ({
          id: e.id,
          name: e.name,
          status: e.status,
          summary: e.summary,
          prdCount: e.prdBlocks.length,
          screenCount: e.screens.length,
          openPinCount: e.pins.filter((p) => !p.resolved).length,
          storyCount: e.stories.length,
          bugCount: e.bugs.length,
        })),
      };
    }
    case "studio_create_epic":
      return repo.createEpic(actor, pid(), args);
    case "studio_list_prd_blocks": {
      const p = pid();
      const e = eid(p);
      const ws = repo.getWorkspace(p);
      let blocks = ws.epics.find((x) => x.id === e)?.prdBlocks || [];
      if (args.kind) blocks = blocks.filter((b) => b.kind === args.kind);
      return { projectId: p, epicId: e, prdBlocks: blocks };
    }
    case "studio_upsert_prd_block": {
      const p = pid();
      const e = eid(p);
      return { block: repo.upsertPrdBlock(actor, p, e, args) };
    }
    case "studio_delete_prd_block": {
      const p = pid();
      const e = eid(p);
      repo.deletePrdBlock(actor, p, e, args.id);
      return { ok: true };
    }
    case "studio_audit_prd": {
      const p = pid();
      const e = eid(p);
      const res = repo.auditEpic(actor, p, e);
      return { issueCount: res.issueCount, summary: res.summary };
    }
    case "studio_list_screens": {
      const p = pid();
      const e = eid(p);
      const epic = repo.getWorkspace(p).epics.find((x) => x.id === e);
      return { projectId: p, epicId: e, screens: epic?.screens || [], edges: epic?.edges || [], pins: epic?.pins || [] };
    }
    case "studio_upsert_screen": {
      const p = pid();
      const e = eid(p);
      const htmlCode =
        args.htmlCode ||
        buildFallbackLiveHtml(args.title || args.id, args.route || `/${args.id}`, args.summary || "", args.viewport || "mobile", null, []);
      return { screen: repo.upsertScreen(actor, p, e, { ...args, htmlCode }, args.revisionNote || "Agent 更新原型") };
    }
    case "studio_upsert_edge": {
      const p = pid();
      const e = eid(p);
      return { edge: repo.upsertEdge(actor, p, e, args) };
    }
    case "studio_update_tokens": {
      const p = pid();
      const ws = repo.getWorkspace(p);
      const nextTokens = { ...ws.project.tokens };
      for (const k of ["brandColor", "brandSecondary", "surfaceBg", "cardBg", "textPrimary", "textMuted", "radiusPx", "fontScale", "safeAreaBottom"]) {
        if (args[k] !== undefined) nextTokens[k] = args[k];
      }
      const updated = repo.saveProject(actor, p, { ...ws.project, tokens: nextTokens });
      return { tokens: updated.project.tokens };
    }
    case "studio_add_pin": {
      const p = pid();
      const e = eid(p);
      return { pin: repo.upsertPin(actor, p, e, args) };
    }
    case "studio_resolve_pin": {
      const p = pid();
      const e = eid(p);
      return { pin: repo.resolvePin(actor, p, e, args.pinId, args.appliedNote) };
    }
    case "studio_upsert_story": {
      const p = pid();
      const e = eid(p);
      return {
        workItem: repo.upsertWorkItem(actor, p, {
          ...args,
          epicId: e,
          itemType: "story",
        }),
      };
    }
    case "studio_upsert_api_spec": {
      const p = pid();
      const e = eid(p);
      return { spec: repo.upsertApiSpec(actor, p, e, args) };
    }
    case "studio_list_stale_items": {
      const p = pid();
      const e = eid(p);
      const epic = repo.getWorkspace(p).epics.find((x) => x.id === e);
      return {
        staleScreens: (epic?.screens || []).filter((s) => s.stale),
        staleStories: (epic?.stories || []).filter((s) => s.stale),
      };
    }
    case "studio_create_snapshot": {
      const p = pid();
      const e = eid(p);
      return { snapshot: repo.createSnapshot(actor, p, e, args.label, args.note || "") };
    }
    case "studio_export_handoff_markdown": {
      const p = pid();
      const e = eid(p);
      return { markdown: repo.exportHandoffMarkdown(p, e) };
    }
    case "studio_list_test_cases": {
      const p = pid();
      const e = eid(p);
      const list = repo.listTestCases(p, e);
      const passed = list.filter((t) => t.status === "passed").length;
      return { testCases: list, passRatio: list.length ? Math.round((passed / list.length) * 100) : 0 };
    }
    case "studio_upsert_test_case": {
      const p = pid();
      const e = eid(p);
      return { testCase: repo.upsertTestCase(actor, p, { ...args, epicId: e }) };
    }
    case "studio_generate_test_cases_from_prd": {
      const p = pid();
      const e = eid(p);
      const created = repo.generateTestCasesFromPrd(actor, p, e);
      return { createdCount: created.length, testCases: created };
    }
    case "studio_list_bugs": {
      const p = pid();
      const e = eid(p);
      let bugs = repo.listWorkItems(p, { epicId: e, itemType: "bug" });
      if (args.status) bugs = bugs.filter((b) => b.status === args.status);
      return { bugs };
    }
    case "studio_upsert_bug": {
      const p = pid();
      const e = eid(p);
      let linkedPinId = args.linkedPinId || null;
      if (args.autoPinOnScreen && args.linkedScreenId && !linkedPinId) {
        const pin = repo.upsertPin(actor, p, e, {
          screenId: args.linkedScreenId,
          authorRole: "qa",
          authorName: args.reporter || actor?.actorName || "QA Agent",
          content: `[Bug ${args.id}] ${args.title || ""}`,
          linkedBugId: args.id,
        });
        linkedPinId = pin.id;
      }
      return {
        bug: repo.upsertWorkItem(actor, p, {
          ...args,
          epicId: e,
          itemType: "bug",
          linkedBlockIds: args.linkedBlockId ? [args.linkedBlockId] : undefined,
          linkedScreenIds: args.linkedScreenId ? [args.linkedScreenId] : undefined,
          linkedPinId,
        }),
      };
    }
    case "studio_create_release": {
      const p = pid();
      const e = eid(p);
      return { release: repo.createRelease(actor, p, e, args) };
    }
    case "studio_list_work_items": {
      const p = pid();
      return {
        workItems: repo.listWorkItems(p, {
          epicId: args.epic_id || args.epicId,
          cycleId: args.cycle_id || args.cycleId,
          moduleId: args.module_id || args.moduleId,
          itemType: args.item_type || args.itemType,
        }),
      };
    }
    case "studio_upsert_work_item": {
      const p = pid();
      return {
        workItem: repo.upsertWorkItem(actor, p, {
          id: args.id,
          epicId: args.epic_id ?? args.epicId,
          cycleId: args.cycle_id ?? args.cycleId,
          moduleId: args.module_id ?? args.moduleId,
          parentId: args.parent_id ?? args.parentId,
          itemType: args.item_type ?? args.itemType,
          title: args.title,
          description: args.description,
          status: args.status,
          priority: args.priority,
          assignee: args.assignee,
          dueDate: args.due_date ?? args.dueDate,
        }),
      };
    }
    case "studio_link_work_items":
      return { relation: repo.addRelation(actor, pid(), args.source_id, args.target_id, args.relation_type) };
    case "studio_list_intake":
      return { intake: repo.listIntake(pid()) };
    case "studio_create_intake":
      return {
        intake: repo.upsertIntake(actor, pid(), {
          title: args.title,
          description: args.description || "",
          priority: args.priority || "P1",
          linkedScreenId: args.linked_screen_id || null,
          source: "agent",
        }),
      };
    case "studio_triage_intake":
      return repo.triageIntake(actor, pid(), args.intake_id, {
        decision: args.decision,
        itemType: args.item_type,
        cycleId: args.cycle_id,
        moduleId: args.module_id,
      });
    case "studio_list_cycles":
      return { cycles: repo.listCycles(pid()) };
    case "studio_upsert_cycle":
      return {
        cycle: repo.upsertCycle(actor, pid(), {
          id: args.id,
          name: args.name,
          description: args.description,
          startDate: args.start_date,
          endDate: args.end_date,
          status: args.status,
        }),
      };
    case "studio_list_modules":
      return { modules: repo.listModules(pid()) };
    case "studio_upsert_module":
      return { module: repo.upsertModule(actor, pid(), args) };
    case "studio_list_test_suites":
      return { suites: repo.listTestSuites(pid()) };
    case "studio_create_test_run":
      return repo.createTestRun(actor, pid(), {
        epicId: args.epic_id,
        testPlanId: args.test_plan_id,
        name: args.name,
        environment: args.environment || "staging",
      });
    case "studio_record_test_result":
      return {
        result: repo.recordTestRunResult(actor, pid(), args.test_run_id, {
          testCaseId: args.test_case_id,
          status: args.status,
          notes: args.notes || "",
          linkedBugId: args.linked_bug_id || null,
        }),
      };
    case "studio_search":
      return { hits: repo.search(args.query, args.project_id || null, args.limit || 30) };
    case "studio_undo_agent_run":
      return { ok: true, reverted: repo.undoAgentRun(actor, pid(), args.agent_run_id) };
    default:
      throw Object.assign(new Error(`Unknown MCP tool: ${name}`), { status: 400 });
  }
}

export async function handleMcpJsonRpc(repo, actor, req) {
  const id = req?.id ?? null;
  const method = String(req?.method || "");
  if (method === "notifications/initialized" || method.startsWith("notifications/")) {
    return { status: 202, body: null };
  }
  if (method === "initialize") {
    return {
      status: 200,
      body: {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "astmora-studio", version: "2.0.0" },
        },
      },
    };
  }
  if (method === "ping") {
    return { status: 200, body: { jsonrpc: "2.0", id, result: {} } };
  }
  if (method === "tools/list") {
    return { status: 200, body: { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } } };
  }
  if (method === "tools/call") {
    const toolName = req?.params?.name;
    const toolArgs = req?.params?.arguments || {};
    const agentActor = {
      ...actor,
      actorType: "agent",
      actorId: actor?.actorId || "astmora-agent",
      actorName: actor?.actorName || "Astmora Agent",
      agentRunId: toolArgs.agent_run_id || newId("run"),
    };
    try {
      const out = await dispatchStudioTool(repo, agentActor, toolName, toolArgs);
      return {
        status: 200,
        body: {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(out, null, 2) }],
            isError: false,
          },
        },
      };
    } catch (e) {
      return {
        status: 200,
        body: {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: `Error: ${e?.message || e}` }],
            isError: true,
          },
        },
      };
    }
  }
  return {
    status: 200,
    body: { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } },
  };
}
