import { EventEmitter } from "node:events";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { LocalFsBlobStore } from "./blobs.mjs";
import {
  buildFallbackLiveHtml,
  computeGateMetrics,
  defaultScreenStates,
  defaultTokens,
  defaultUserRoles,
  deriveTestCasesFromPrd,
  exportEpicHandoffMarkdown,
  lintPrdBlocks,
  newId,
  nowIso,
  parseDataUrl,
  sanitizeId,
} from "./logic.mjs";
import { DEFAULT_LOCAL_WS_ID, SCHEMA_SQL } from "./schema.mjs";

export function safeJsonParse(raw, fallback) {
  if (raw === null || raw === undefined || raw === "") return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function httpErr(status, message) {
  return Object.assign(new Error(message), { status });
}

export class StudioRepo {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.mode = "local";
    this.dbPath = path.join(dataDir, "studio.db");
    this.blobs = new LocalFsBlobStore(dataDir);
    this.events = new EventEmitter();
    this.events.setMaxListeners(128);
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec(SCHEMA_SQL);
    this._ensureDefaultWorkspace();
  }

  defaultWorkspaceId() {
    return DEFAULT_LOCAL_WS_ID;
  }

  localActor(workspaceId) {
    return {
      actorType: "human",
      actorId: "local-dev",
      actorName: "本地开发者",
      workspaceId: workspaceId || this.defaultWorkspaceId(),
      role: "owner",
      agentRunId: null,
    };
  }

  _ensureDefaultWorkspace() {
    const now = nowIso();
    const wsId = this.defaultWorkspaceId();
    const existing = this.db.prepare("SELECT id FROM workspaces WHERE id = ?").get(wsId);
    if (!existing) {
      this.db
        .prepare(
          "INSERT OR IGNORE INTO workspaces (id, name, slug, mode, created_at, updated_at) VALUES (?,?,?,?,?,?)"
        )
        .run(wsId, "本地产研空间", "local-default", "local", now, now);
    }
    const existingUser = this.db.prepare("SELECT id FROM users WHERE id = 'local-dev'").get();
    if (!existingUser) {
      this.db
        .prepare("INSERT OR IGNORE INTO users (id, email, name, password_hash, created_at) VALUES (?,?,?,?,?)")
        .run("local-dev", "dev@local.astmora", "本地开发者", "", now);
      this.db
        .prepare(
          "INSERT OR IGNORE INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?,?,?,?,?)"
        )
        .run("wm-local-default", wsId, "local-dev", "owner", now);
    }
  }

  emitChange(actor, projectId, epicId, entityType, entityId, action, summary, diffBefore = null, diffAfter = null) {
    const ts = nowIso();
    const ev = {
      type: "studio_change",
      source: actor?.actorType || "human",
      workspaceId: actor?.workspaceId || this.defaultWorkspaceId(),
      projectId: projectId || "",
      epicId: epicId || null,
      entityType,
      entityId,
      action,
      summary,
      timestamp: ts,
    };
    if (projectId) {
      try {
        this.db
          .prepare(
            `INSERT INTO activity_events (
              id, workspace_id, project_id, entity_type, entity_id, action, summary,
              actor_type, actor_id, actor_name, agent_run_id, diff_before_json, diff_after_json, created_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
          )
          .run(
            newId("act"),
            ev.workspaceId,
            projectId,
            entityType,
            entityId,
            action,
            summary,
            actor?.actorType || "human",
            actor?.actorId || "local-dev",
            actor?.actorName || "本地开发者",
            actor?.agentRunId || null,
            diffBefore ? JSON.stringify(diffBefore) : null,
            diffAfter ? JSON.stringify(diffAfter) : null,
            ts
          );
      } catch {
        // ignore audit failure
      }
    }
    this.events.emit("change", ev);
  }

  upsertSearchIndex(entityType, entityId, projectId, title, body) {
    try {
      this.db
        .prepare("DELETE FROM search_index WHERE entity_type = ? AND entity_id = ? AND project_id = ?")
        .run(entityType, entityId, projectId);
      this.db
        .prepare(
          "INSERT INTO search_index (entity_type, entity_id, project_id, title, body, updated_at) VALUES (?,?,?,?,?,?)"
        )
        .run(entityType, entityId, projectId, String(title || ""), String(body || ""), nowIso());
    } catch {
      // ignore FTS error
    }
  }

  deleteSearchIndex(entityType, entityId, projectId) {
    try {
      this.db
        .prepare("DELETE FROM search_index WHERE entity_type = ? AND entity_id = ? AND project_id = ?")
        .run(entityType, entityId, projectId);
    } catch {
      // ignore
    }
  }

  // ---- Project & Epic Resolution ----
  resolveProjectId(workspaceId, candidate) {
    const ws = workspaceId || this.defaultWorkspaceId();
    const raw = String(candidate || "").trim();
    if (raw) {
      const byId = this.db
        .prepare("SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL")
        .get(raw);
      if (byId) return byId.id;
      const byAstmora = this.db
        .prepare("SELECT id FROM projects WHERE astmora_project_id = ? AND deleted_at IS NULL")
        .get(raw);
      if (byAstmora) return byAstmora.id;
      throw httpErr(404, `Project not found: ${raw}`);
    }
    const first = this.db
      .prepare("SELECT id FROM projects WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1")
      .get(ws) ||
      this.db.prepare("SELECT id FROM projects WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1").get();
    if (!first) throw httpErr(404, "No active projects found");
    return first.id;
  }

  resolveEpicId(projectId, candidate) {
    const raw = String(candidate || "").trim();
    if (raw) {
      const row = this.db
        .prepare("SELECT id FROM epics WHERE project_id = ? AND id = ? AND deleted_at IS NULL")
        .get(projectId, raw);
      if (row) return row.id;
    }
    const proj = this.db.prepare("SELECT active_epic_id FROM projects WHERE id = ?").get(projectId);
    if (proj?.active_epic_id) {
      const check = this.db
        .prepare("SELECT id FROM epics WHERE project_id = ? AND id = ? AND deleted_at IS NULL")
        .get(projectId, proj.active_epic_id);
      if (check) return check.id;
    }
    const first = this.db
      .prepare("SELECT id FROM epics WHERE project_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC LIMIT 1")
      .get(projectId);
    if (first) return first.id;
    throw httpErr(404, `No active epic in project ${projectId}`);
  }

  // ---- Row Mappers ----
  _rowToProject(r) {
    const epicRows = this.db
      .prepare("SELECT id FROM epics WHERE project_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC")
      .all(r.id);
    return {
      id: r.id,
      workspaceId: r.workspace_id,
      name: r.name,
      tagline: r.tagline || "",
      platform: r.platform || "web-saas",
      status: r.status || "active",
      visibility: r.visibility || "workspace",
      astmoraProjectId: r.astmora_project_id || "",
      repoPath: r.repo_path || "",
      tokens: safeJsonParse(r.tokens_json, defaultTokens(r.platform)),
      userRoles: safeJsonParse(r.user_roles_json, defaultUserRoles()),
      activeEpicId: r.active_epic_id || epicRows[0]?.id || "",
      epicIds: epicRows.map((e) => e.id),
      version: Number(r.version || 1),
      deletedAt: r.deleted_at || null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  _rowToPrdBlock(r) {
    return {
      id: r.id,
      projectId: r.project_id,
      epicId: r.epic_id,
      kind: r.kind,
      title: r.title,
      content: r.content || "",
      priority: r.priority || "P0",
      screenIds: safeJsonParse(r.screen_ids_json, []),
      status: r.status || "draft",
      checked: Boolean(r.checked),
      auditNote: safeJsonParse(r.audit_note_json, null),
      reviewNote: r.review_note || null,
      approvedBy: r.approved_by || null,
      approvedAt: r.approved_at || null,
      version: Number(r.version || 1),
      deletedAt: r.deleted_at || null,
    };
  }

  _rowToScreen(r) {
    const htmlCode = r.html_blob_sha256 ? this.blobs.getUtf8(r.html_blob_sha256) : null;
    let imageDataUrl = null;
    if (r.image_blob_sha256) {
      try {
        const blob = this.blobs.get(r.image_blob_sha256);
        if (blob) imageDataUrl = `data:${blob.mimeType};base64,${blob.bytes.toString("base64")}`;
      } catch {
        // ignore missing blob
      }
    }
    return {
      id: r.id,
      projectId: r.project_id,
      epicId: r.epic_id,
      title: r.title,
      route: r.route || "",
      viewport: r.viewport || "mobile",
      template: r.template || "live-html",
      summary: r.summary || "",
      x: Number(r.x || 0),
      y: Number(r.y || 0),
      linkedBlockIds: safeJsonParse(r.linked_block_ids_json, []),
      stale: Boolean(r.stale),
      staleReason: r.stale_reason || null,
      htmlCode,
      imageDataUrl,
      htmlBlobSha256: r.html_blob_sha256 || null,
      imageBlobSha256: r.image_blob_sha256 || null,
      states: safeJsonParse(r.states_json, defaultScreenStates()),
      customSections: safeJsonParse(r.custom_sections_json, null),
      revisions: safeJsonParse(r.revisions_json, []),
      version: Number(r.version || 1),
      deletedAt: r.deleted_at || null,
    };
  }

  _rowToEdge(r) {
    return {
      id: r.id,
      projectId: r.project_id,
      epicId: r.epic_id,
      source: r.source,
      target: r.target,
      label: r.label || "",
      condition: r.condition || null,
    };
  }

  _rowToPin(r) {
    return {
      id: r.id,
      projectId: r.project_id,
      epicId: r.epic_id,
      screenId: r.screen_id,
      xPercent: Number(r.x_percent ?? 50),
      yPercent: Number(r.y_percent ?? 50),
      authorRole: r.author_role || "pm",
      authorName: r.author_name || "产品经理",
      selector: r.selector || null,
      content: r.content || "",
      resolved: Boolean(r.resolved),
      linkedBugId: r.linked_bug_id || null,
      aiAppliedNote: r.ai_applied_note || null,
      createdAt: r.created_at,
    };
  }

  _rowToWorkItem(r) {
    return {
      id: r.id,
      projectId: r.project_id,
      epicId: r.epic_id || null,
      cycleId: r.cycle_id || null,
      moduleId: r.module_id || null,
      parentId: r.parent_id || null,
      itemType: r.item_type || "story",
      title: r.title,
      description: r.description || "",
      role: r.role || "fullstack",
      priority: r.priority || "P0",
      severity: r.severity || null,
      status: r.status || "todo",
      assignee: r.assignee || "待认领",
      reporter: r.reporter || "",
      estimateHours: Number(r.estimate_hours ?? 4),
      branchName: r.branch_name || null,
      prUrl: r.pr_url || null,
      dueDate: r.due_date || null,
      labels: safeJsonParse(r.labels_json, []),
      linkedBlockIds: safeJsonParse(r.linked_block_ids_json, []),
      linkedScreenIds: safeJsonParse(r.linked_screen_ids_json, []),
      linkedStoryId: r.linked_story_id || null,
      linkedPinId: r.linked_pin_id || null,
      stale: Boolean(r.stale),
      staleReason: r.stale_reason || null,
      checklist: safeJsonParse(r.checklist_json, []),
      reproSteps: r.repro_steps || "",
      resolutionNote: r.resolution_note || null,
      version: Number(r.version || 1),
      deletedAt: r.deleted_at || null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  _rowToTestCase(r, apiLinkMap) {
    return {
      id: r.id,
      projectId: r.project_id,
      epicId: r.epic_id,
      suiteId: r.suite_id || null,
      title: r.title,
      priority: r.priority || "P0",
      caseType: r.case_type || "functional",
      reviewStatus: r.review_status || "approved",
      linkedBlockId: r.linked_block_id || null,
      linkedScreenId: r.linked_screen_id || null,
      linkedApiRequestId: apiLinkMap ? apiLinkMap.get(r.id) || null : null,
      precondition: r.precondition || "",
      steps: safeJsonParse(r.steps_json, []),
      expected: r.expected || "",
      status: r.status || "untested",
      lastRunner: r.last_runner || null,
      lastRunAt: r.last_run_at || null,
      version: Number(r.version || 1),
      deletedAt: r.deleted_at || null,
    };
  }

  _apiLinkMap(projectId) {
    const rows = this.db
      .prepare("SELECT test_case_id, api_request_id FROM test_case_api_links WHERE project_id = ?")
      .all(projectId);
    const map = new Map();
    for (const r of rows) map.set(r.test_case_id, r.api_request_id);
    return map;
  }

  _assembleEpic(projectId, epicRow) {
    const eid = epicRow.id;
    const prdBlocks = this.db
      .prepare("SELECT * FROM prd_blocks WHERE project_id = ? AND epic_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC")
      .all(projectId, eid)
      .map((r) => this._rowToPrdBlock(r));

    const screens = this.db
      .prepare("SELECT * FROM screens WHERE project_id = ? AND epic_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC")
      .all(projectId, eid)
      .map((r) => this._rowToScreen(r));

    const edges = this.db
      .prepare("SELECT * FROM flow_edges WHERE project_id = ? AND epic_id = ?")
      .all(projectId, eid)
      .map((r) => this._rowToEdge(r));

    const pins = this.db
      .prepare("SELECT * FROM annotation_pins WHERE project_id = ? AND epic_id = ? ORDER BY created_at ASC")
      .all(projectId, eid)
      .map((r) => this._rowToPin(r));

    const workItems = this.db
      .prepare("SELECT * FROM work_items WHERE project_id = ? AND epic_id = ? AND deleted_at IS NULL ORDER BY created_at ASC")
      .all(projectId, eid)
      .map((r) => this._rowToWorkItem(r));

    const stories = workItems
      .filter((w) => w.itemType === "story" || w.itemType === "task")
      .map((w) => ({
        id: w.id,
        title: w.title,
        role: w.role || "fullstack",
        priority: w.priority || "P0",
        assignee: w.assignee || "待认领",
        estimateHours: w.estimateHours ?? 4,
        branchName: w.branchName || null,
        linkedBlockIds: w.linkedBlockIds || [],
        linkedScreenIds: w.linkedScreenIds || [],
        status: w.status || "todo",
        stale: w.stale,
        staleReason: w.staleReason,
        checklist: w.checklist || [],
      }));

    const bugs = workItems
      .filter((w) => w.itemType === "bug")
      .map((w) => ({
        id: w.id,
        title: w.title,
        severity: w.severity || "major",
        status: w.status || "active",
        linkedBlockId: w.linkedBlockIds?.[0] || null,
        linkedStoryId: w.linkedStoryId || null,
        linkedScreenId: w.linkedScreenIds?.[0] || null,
        linkedPinId: w.linkedPinId || null,
        reporter: w.reporter || "",
        assignee: w.assignee || "待认领",
        reproSteps: w.reproSteps || "",
        resolutionNote: w.resolutionNote || null,
        createdAt: w.createdAt,
        updatedAt: w.updatedAt,
      }));

    const apiSpecs = this.db
      .prepare("SELECT * FROM api_specs WHERE project_id = ? AND epic_id = ? AND deleted_at IS NULL ORDER BY updated_at ASC")
      .all(projectId, eid)
      .map((r) => ({
        id: r.id,
        method: r.method,
        path: r.path,
        summary: r.summary || "",
        idempotent: Boolean(r.idempotent),
        authRequired: Boolean(r.auth_required),
        requestExample: r.request_example || "",
        responseExample: r.response_example || "{}",
      }));

    const linkMap = this._apiLinkMap(projectId);
    const testCases = this.db
      .prepare("SELECT * FROM test_cases WHERE project_id = ? AND epic_id = ? AND deleted_at IS NULL ORDER BY created_at ASC")
      .all(projectId, eid)
      .map((r) => this._rowToTestCase(r, linkMap));

    const releases = this.db
      .prepare("SELECT * FROM releases WHERE project_id = ? AND epic_id = ? ORDER BY created_at DESC")
      .all(projectId, eid)
      .map((r) => ({
        id: r.id,
        version: r.version_tag,
        title: r.title,
        status: r.status,
        notes: r.notes || "",
        gateMetrics: safeJsonParse(r.gate_metrics_json, computeGateMetrics(prdBlocks, workItems, testCases)),
        createdAt: r.created_at,
      }));

    const snapRows = this.db
      .prepare("SELECT * FROM prd_snapshots WHERE project_id = ? AND epic_id = ? ORDER BY created_at DESC")
      .all(projectId, eid);
    const snapshots = snapRows.length
      ? snapRows.map((s) => ({
          id: s.id,
          label: s.label,
          note: s.note || "",
          createdAt: s.created_at,
          prdBlocks: safeJsonParse(s.prd_blocks_json, []),
          tokens: safeJsonParse(s.tokens_json, defaultTokens()),
          screenCount: Number(s.screen_count || 0),
        }))
      : safeJsonParse(epicRow.snapshots_json, []);

    return {
      id: epicRow.id,
      projectId,
      name: epicRow.name,
      summary: epicRow.summary || "",
      status: epicRow.status || "in_progress",
      goals: safeJsonParse(epicRow.goals_json, []),
      nonGoals: safeJsonParse(epicRow.non_goals_json, []),
      stateMachineMermaid: epicRow.state_machine_mermaid || "",
      prdBlocks,
      screens,
      edges,
      pins,
      stories,
      apiSpecs,
      testCases,
      bugs,
      releases,
      snapshots,
      createdAt: epicRow.created_at,
      updatedAt: epicRow.updated_at,
    };
  }

  // ---- Projects ----
  listProjectSummaries(workspaceId) {
    const ws = workspaceId || this.defaultWorkspaceId();
    const rows = this.db
      .prepare("SELECT * FROM projects WHERE (workspace_id = ? OR ? = 'ws-local-default') AND deleted_at IS NULL ORDER BY updated_at DESC")
      .all(ws, ws);
    return rows.map((r) => {
      const tokens = safeJsonParse(r.tokens_json, defaultTokens(r.platform));
      const epics = this.db
        .prepare("SELECT id, name, status FROM epics WHERE project_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC")
        .all(r.id);
      const prdCount = this.db.prepare("SELECT COUNT(*) c FROM prd_blocks WHERE project_id = ? AND deleted_at IS NULL").get(r.id).c;
      const approvedPrdCount = this.db
        .prepare("SELECT COUNT(*) c FROM prd_blocks WHERE project_id = ? AND status = 'approved' AND deleted_at IS NULL")
        .get(r.id).c;
      const screenCount = this.db.prepare("SELECT COUNT(*) c FROM screens WHERE project_id = ? AND deleted_at IS NULL").get(r.id).c;
      const staleScreenCount = this.db
        .prepare("SELECT COUNT(*) c FROM screens WHERE project_id = ? AND stale = 1 AND deleted_at IS NULL")
        .get(r.id).c;
      const openPinCount = this.db
        .prepare("SELECT COUNT(*) c FROM annotation_pins WHERE project_id = ? AND resolved = 0")
        .get(r.id).c;
      const storyTotalCount = this.db
        .prepare("SELECT COUNT(*) c FROM work_items WHERE project_id = ? AND item_type IN ('story','task') AND deleted_at IS NULL")
        .get(r.id).c;
      const storyDoneCount = this.db
        .prepare("SELECT COUNT(*) c FROM work_items WHERE project_id = ? AND item_type IN ('story','task') AND status = 'done' AND deleted_at IS NULL")
        .get(r.id).c;
      const openBugCount = this.db
        .prepare("SELECT COUNT(*) c FROM work_items WHERE project_id = ? AND item_type = 'bug' AND status != 'closed' AND deleted_at IS NULL")
        .get(r.id).c;
      const workItemCount = this.db
        .prepare("SELECT COUNT(*) c FROM work_items WHERE project_id = ? AND deleted_at IS NULL")
        .get(r.id).c;
      const testCaseCount = this.db.prepare("SELECT COUNT(*) c FROM test_cases WHERE project_id = ? AND deleted_at IS NULL").get(r.id).c;
      const testPassedCount = this.db
        .prepare("SELECT COUNT(*) c FROM test_cases WHERE project_id = ? AND status = 'passed' AND deleted_at IS NULL")
        .get(r.id).c;
      const driveFileCount = this.db
        .prepare("SELECT COUNT(*) c FROM drive_nodes WHERE project_id = ? AND node_type = 'file' AND deleted_at IS NULL")
        .get(r.id).c;

      return {
        id: r.id,
        workspaceId: r.workspace_id,
        name: r.name,
        tagline: r.tagline || "",
        platform: r.platform || "web-saas",
        status: r.status || "active",
        astmoraProjectId: r.astmora_project_id || "",
        repoPath: r.repo_path || "",
        brandColor: tokens.brandColor || "#20744a",
        brandSecondary: tokens.brandSecondary || "#239956",
        epicCount: epics.length,
        epicNames: epics.map((e) => ({ id: e.id, name: e.name, status: e.status })),
        prdCount,
        approvedPrdCount,
        screenCount,
        staleScreenCount,
        openPinCount,
        storyDoneCount,
        storyTotalCount,
        testCaseCount,
        testPassedCount,
        openBugCount,
        workItemCount,
        driveFileCount,
        updatedAt: r.updated_at,
      };
    });
  }

  getWorkspace(projectId) {
    const pRow = this.db.prepare("SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL").get(projectId);
    if (!pRow) throw httpErr(404, `Project not found: ${projectId}`);
    const project = this._rowToProject(pRow);
    const epicRows = this.db
      .prepare("SELECT * FROM epics WHERE project_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC")
      .all(projectId);
    const epics = epicRows.map((e) => this._assembleEpic(projectId, e));
    return { project, epics };
  }

  createProject(actor, input) {
    const now = nowIso();
    const id = input.id ? sanitizeId(input.id) : newId("proj");
    const name = String(input.name || "").trim();
    if (!name) throw httpErr(400, "Project name is required");
    const platform = input.platform || "web-saas";
    const tokens = defaultTokens(platform, input.brandColor || "#20744a");
    const epicId = "epic-01-mvp";
    const wsId = actor?.workspaceId || this.defaultWorkspaceId();

    this.db
      .prepare(
        `INSERT INTO projects (
          id, workspace_id, name, tagline, platform, status, visibility, astmora_project_id, repo_path,
          tokens_json, user_roles_json, active_epic_id, version, deleted_at, created_at, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,NULL,?,?)
        ON CONFLICT(id) DO UPDATE SET
          name=excluded.name, tagline=excluded.tagline, platform=excluded.platform,
          astmora_project_id=excluded.astmora_project_id, repo_path=excluded.repo_path,
          deleted_at=NULL, updated_at=excluded.updated_at`
      )
      .run(
        id,
        wsId,
        name,
        input.tagline || "按项目维度沉淀 Design System，并按迭代 Epic 持续演进 PRD 与活原型",
        platform,
        "active",
        "workspace",
        input.astmoraProjectId || "",
        input.repoPath || "",
        JSON.stringify(tokens),
        JSON.stringify(defaultUserRoles()),
        epicId,
        now,
        now
      );

    this.db
      .prepare(
        `INSERT OR IGNORE INTO epics (
          id, project_id, sort_order, name, summary, status, goals_json, non_goals_json,
          state_machine_mermaid, snapshots_json, version, deleted_at, created_at, updated_at
        ) VALUES (?,?,0,?,?,'in_progress',?,?,?,?,1,NULL,?,?)`
      )
      .run(
        epicId,
        id,
        input.initialEpicName || "v1.0 核心主流程 (MVP)",
        `${name} 首个迭代`,
        JSON.stringify(["完成核心主流程 PRD 与活原型评审", "打通前后端接口契约与回归测试"]),
        JSON.stringify(["首期不做非核心边缘配置项"]),
        "stateDiagram-v2\n  [*] --> Draft\n  Draft --> InReview\n  InReview --> Approved\n  Approved --> Released",
        "[]",
        now,
        now
      );

    const htmlCode = buildFallbackLiveHtml(
      `${name} 首页`,
      "/home",
      `${name} 核心业务入口`,
      platform === "web-saas" ? "desktop" : "mobile",
      [
        { id: "s1", type: "banner", title: name, subtitle: input.tagline || "统一产研工作空间" },
        { id: "s2", type: "stats", title: "核心指标", items: ["需求 4", "原型 1", "任务 2"] },
      ],
      []
    );
    const htmlBlob = this.blobs.put(Buffer.from(htmlCode, "utf8"), "text/html");
    this.db
      .prepare(
        `INSERT OR IGNORE INTO screens (
          id, project_id, epic_id, sort_order, title, route, viewport, template, summary, x, y,
          linked_block_ids_json, stale, stale_reason, html_blob_sha256, image_blob_sha256,
          states_json, custom_sections_json, revisions_json, version, deleted_at, created_at, updated_at
        ) VALUES ('scr-home',?,?,0,?,?,?,'live-html',?,80,80,'[]',0,NULL,?,NULL,?,NULL,?,1,NULL,?,?)`
      )
      .run(
        id,
        epicId,
        `${name} 首页`,
        "/home",
        platform === "web-saas" ? "desktop" : "mobile",
        `${name} 核心业务入口`,
        htmlBlob.sha256,
        JSON.stringify(defaultScreenStates()),
        JSON.stringify([{ version: 1, note: "初始化首页原型", at: now }]),
        now,
        now
      );

    // Default Drive folders & general chat channel & meeting room
    for (const [fid, fname] of [
      [`drv-${id}-design`, "设计稿与素材"],
      [`drv-${id}-docs`, "需求与文档"],
      [`drv-${id}-meetings`, "会议录音与纪要"],
    ]) {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO drive_nodes (
            id, project_id, parent_id, ancestor_path_json, node_type, name,
            version_count, mime_type, size_bytes, created_by, version, created_at, updated_at
          ) VALUES (?,?,NULL,'[]','folder',?,0,'inode/directory',0,?,1,?,?)`
        )
        .run(fid, id, fname, actor?.actorName || "系统", now, now);
    }
    this.db
      .prepare(
        `INSERT OR IGNORE INTO chat_channels (id, project_id, name, topic, channel_type, created_by, created_at, updated_at)
         VALUES (?,?, '产研协同', '项目需求、设计与研发同步频道', 'public', ?, ?, ?)`
      )
      .run(`ch-${id}-general`, id, actor?.actorName || "系统", now, now);
    this.db
      .prepare(
        `INSERT OR IGNORE INTO meeting_rooms (id, project_id, name, room_type, access, provider, auto_record, auto_transcribe, created_by, created_at, updated_at)
         VALUES (?, ?, '产研评审室', 'video', 'open', 'mesh', 0, 0, ?, ?, ?)`
      )
      .run(`room-${id}-review`, id, actor?.actorName || "系统", now, now);

    this.upsertSearchIndex("project", id, id, name, input.tagline || "");
    this.emitChange(actor, id, epicId, "project", id, "create", `创建项目「${name}」`);
    return this.getWorkspace(id);
  }

  saveProject(actor, projectId, project, expectedVersion) {
    const cur = this.db.prepare("SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL").get(projectId);
    if (!cur) throw httpErr(404, `Project not found: ${projectId}`);
    if (expectedVersion !== undefined && expectedVersion !== null && Number(cur.version) !== Number(expectedVersion)) {
      throw httpErr(409, `Version conflict: expected ${expectedVersion}, current ${cur.version}`);
    }
    const now = nowIso();
    const nextVersion = Number(cur.version || 1) + 1;
    this.db
      .prepare(
        `UPDATE projects SET
          name = ?, tagline = ?, platform = ?, status = ?, visibility = ?,
          astmora_project_id = ?, repo_path = ?, tokens_json = ?, user_roles_json = ?,
          active_epic_id = ?, version = ?, updated_at = ?
        WHERE id = ?`
      )
      .run(
        project.name ?? cur.name,
        project.tagline ?? cur.tagline,
        project.platform ?? cur.platform,
        project.status ?? cur.status,
        project.visibility ?? cur.visibility,
        project.astmoraProjectId ?? cur.astmora_project_id,
        project.repoPath ?? cur.repo_path,
        JSON.stringify(project.tokens ?? safeJsonParse(cur.tokens_json, defaultTokens())),
        JSON.stringify(project.userRoles ?? safeJsonParse(cur.user_roles_json, defaultUserRoles())),
        project.activeEpicId ?? cur.active_epic_id,
        nextVersion,
        now,
        projectId
      );
    this.upsertSearchIndex("project", projectId, projectId, project.name ?? cur.name, project.tagline ?? cur.tagline);
    this.emitChange(actor, projectId, null, "project", projectId, "update", `更新项目配置「${project.name ?? cur.name}」`);
    return this.getWorkspace(projectId);
  }

  deleteProject(actor, projectId) {
    const now = nowIso();
    this.db.prepare("UPDATE projects SET deleted_at = ?, updated_at = ? WHERE id = ?").run(now, now, projectId);
    this.deleteSearchIndex("project", projectId, projectId);
    this.emitChange(actor, projectId, null, "project", projectId, "delete", `删除项目 ${projectId}`);
  }

  seedDemoIfEmpty(actor) {
    const cnt = this.db.prepare("SELECT COUNT(*) c FROM projects WHERE deleted_at IS NULL").get().c;
    if (cnt > 0) return 0;
    const ws = this.createProject(actor, {
      id: "proj-astmora-demo",
      name: "Astmora 产研示范空间",
      tagline: "开箱即用的本地产研空间 · PRD / 蓝湖活原型 / 多视图工作项 / 网盘 / 评审会议室",
      platform: "web-saas",
      brandColor: "#20744a",
      initialEpicName: "v1.0 核心主流程 (MVP)",
    });
    const pid = ws.project.id;
    const eid = ws.epics[0].id;
    const now = nowIso();
    this.upsertPrdBlock(actor, pid, eid, {
      id: "FEAT-01",
      kind: "feature",
      title: "统一产研协同工作台",
      content: "支持项目级 Design Tokens、结构化 PRD 审批、活原型画布与多视图研发看板联动。",
      priority: "P0",
      screenIds: ["scr-home"],
      status: "approved",
      checked: true,
    });
    this.upsertPrdBlock(actor, pid, eid, {
      id: "AC-01",
      kind: "acceptance",
      title: "PRD 修改自动标脏下游原型与任务",
      content: "Given 需求块已关联画布页面；When 更新 PRD 内容；Then 对应屏幕与 Story 自动标记 stale 并推送 SSE 刷新。",
      priority: "P0",
      screenIds: ["scr-home"],
      status: "approved",
      checked: true,
    });
    const mod = this.upsertModule(actor, pid, {
      id: "mod-core",
      name: "核心产研引擎",
      description: "PRD / Canvas / WorkItems / QA 一体化核心模块",
      lead: "本地开发者",
      status: "active",
    });
    const cyc = this.upsertCycle(actor, pid, {
      id: "cyc-sprint-1",
      epicId: eid,
      name: "Sprint 1 · 插件化落地",
      description: "完成本地插件化安装与全模块闭环",
      status: "active",
      startDate: now.slice(0, 10),
      endDate: new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10),
    });
    this.upsertWorkItem(actor, pid, {
      id: "WI-001",
      epicId: eid,
      cycleId: cyc.id,
      moduleId: mod.id,
      itemType: "story",
      title: "完成本地插件化安装与跨主机代理",
      description: "支持从 Astmora 插件市场一键安装，自动托管运行并同步 46 个 MCP 工具。",
      role: "fullstack",
      priority: "P0",
      status: "in_progress",
      assignee: "本地开发者",
      estimateHours: 8,
      linkedBlockIds: ["FEAT-01"],
      linkedScreenIds: ["scr-home"],
      checklist: ["零编译单文件 Node 后端", "通用反向代理与实时主题同步", "46 个 MCP 工具自动挂载"],
    });
    this.upsertIntake(actor, pid, {
      id: "in-001",
      title: "支持将蓝湖原型批注一键转为缺陷工单",
      description: "在画布定位图钉上点击转 Bug，自动关联屏幕和责任人。",
      source: "human",
      status: "pending",
      priority: "P1",
      linkedScreenId: "scr-home",
      reporter: "产品经理",
    });
    return 1;
  }

  // ---- Epics ----
  createEpic(actor, projectId, input) {
    const now = nowIso();
    const id = input.id ? sanitizeId(input.id) : newId("epic");
    const name = String(input.name || "").trim();
    if (!name) throw httpErr(400, "Epic name is required");
    const maxOrder =
      this.db.prepare("SELECT COALESCE(MAX(sort_order), -1) m FROM epics WHERE project_id = ?").get(projectId).m ?? -1;
    this.db
      .prepare(
        `INSERT INTO epics (
          id, project_id, sort_order, name, summary, status, goals_json, non_goals_json,
          state_machine_mermaid, snapshots_json, version, deleted_at, created_at, updated_at
        ) VALUES (?,?,?,?,?,'in_progress','[]','[]','','[]',1,NULL,?,?)
        ON CONFLICT(project_id, id) DO UPDATE SET name=excluded.name, summary=excluded.summary, deleted_at=NULL, updated_at=excluded.updated_at`
      )
      .run(id, projectId, maxOrder + 1, name, input.summary || "", now, now);
    this.db.prepare("UPDATE projects SET active_epic_id = ?, updated_at = ? WHERE id = ?").run(id, now, projectId);
    this.emitChange(actor, projectId, id, "epic", id, "create", `新建迭代「${name}」`);
    return this.getWorkspace(projectId);
  }

  saveEpic(actor, projectId, epic) {
    const now = nowIso();
    const eid = sanitizeId(epic.id);
    const exists = this.db.prepare("SELECT 1 FROM epics WHERE project_id = ? AND id = ?").get(projectId, eid);
    if (!exists) {
      this.db
        .prepare(
          `INSERT INTO epics (id, project_id, sort_order, name, summary, status, goals_json, non_goals_json, state_machine_mermaid, snapshots_json, version, created_at, updated_at)
           VALUES (?,?,0,?,?,?,?,?,?,?,1,?,?)`
        )
        .run(
          eid,
          projectId,
          epic.name || eid,
          epic.summary || "",
          epic.status || "in_progress",
          JSON.stringify(epic.goals || []),
          JSON.stringify(epic.nonGoals || []),
          epic.stateMachineMermaid || "",
          JSON.stringify(epic.snapshots || []),
          now,
          now
        );
    } else {
      this.db
        .prepare(
          `UPDATE epics SET name=?, summary=?, status=?, goals_json=?, non_goals_json=?, state_machine_mermaid=?, version=version+1, deleted_at=NULL, updated_at=? WHERE project_id=? AND id=?`
        )
        .run(
          epic.name || eid,
          epic.summary || "",
          epic.status || "in_progress",
          JSON.stringify(epic.goals || []),
          JSON.stringify(epic.nonGoals || []),
          epic.stateMachineMermaid || "",
          now,
          projectId,
          eid
        );
    }

    if (Array.isArray(epic.prdBlocks)) {
      const keep = new Set();
      epic.prdBlocks.forEach((b, idx) => {
        if (!b?.id) return;
        keep.add(b.id);
        this.upsertPrdBlock(actor, projectId, eid, { ...b, sortOrder: idx }, { silent: true });
      });
      const existing = this.db
        .prepare("SELECT id FROM prd_blocks WHERE project_id = ? AND epic_id = ? AND deleted_at IS NULL")
        .all(projectId, eid);
      for (const row of existing) {
        if (!keep.has(row.id)) {
          this.db
            .prepare("UPDATE prd_blocks SET deleted_at = ? WHERE project_id = ? AND epic_id = ? AND id = ?")
            .run(now, projectId, eid, row.id);
        }
      }
    }

    if (Array.isArray(epic.screens)) {
      const keep = new Set();
      epic.screens.forEach((s, idx) => {
        if (!s?.id) return;
        keep.add(s.id);
        this.upsertScreen(actor, projectId, eid, { ...s, sortOrder: idx }, null, { silent: true });
      });
      const existing = this.db
        .prepare("SELECT id FROM screens WHERE project_id = ? AND epic_id = ? AND deleted_at IS NULL")
        .all(projectId, eid);
      for (const row of existing) {
        if (!keep.has(row.id)) {
          this.db
            .prepare("UPDATE screens SET deleted_at = ? WHERE project_id = ? AND epic_id = ? AND id = ?")
            .run(now, projectId, eid, row.id);
        }
      }
    }

    if (Array.isArray(epic.edges)) {
      this.db.prepare("DELETE FROM flow_edges WHERE project_id = ? AND epic_id = ?").run(projectId, eid);
      for (const e of epic.edges) {
        this.upsertEdge(actor, projectId, eid, e, { silent: true });
      }
    }

    if (Array.isArray(epic.pins)) {
      for (const pin of epic.pins) {
        this.upsertPin(actor, projectId, eid, pin, { silent: true });
      }
    }

    if (Array.isArray(epic.apiSpecs)) {
      for (const sp of epic.apiSpecs) {
        this.upsertApiSpec(actor, projectId, eid, sp, { silent: true });
      }
    }

    if (Array.isArray(epic.stories)) {
      for (const st of epic.stories) {
        this.upsertWorkItem(
          actor,
          projectId,
          {
            id: st.id,
            epicId: eid,
            itemType: "story",
            title: st.title,
            role: st.role,
            priority: st.priority,
            assignee: st.assignee,
            estimateHours: st.estimateHours,
            branchName: st.branchName,
            linkedBlockIds: st.linkedBlockIds,
            linkedScreenIds: st.linkedScreenIds,
            status: st.status,
            stale: st.stale,
            staleReason: st.staleReason,
            checklist: st.checklist,
          },
          { silent: true }
        );
      }
    }

    if (Array.isArray(epic.bugs)) {
      for (const bg of epic.bugs) {
        this.upsertWorkItem(
          actor,
          projectId,
          {
            id: bg.id,
            epicId: eid,
            itemType: "bug",
            title: bg.title,
            severity: bg.severity,
            status: bg.status,
            linkedBlockIds: bg.linkedBlockId ? [bg.linkedBlockId] : [],
            linkedScreenIds: bg.linkedScreenId ? [bg.linkedScreenId] : [],
            linkedStoryId: bg.linkedStoryId,
            linkedPinId: bg.linkedPinId,
            reporter: bg.reporter,
            assignee: bg.assignee,
            reproSteps: bg.reproSteps,
            resolutionNote: bg.resolutionNote,
          },
          { silent: true }
        );
      }
    }

    if (Array.isArray(epic.testCases)) {
      for (const tc of epic.testCases) {
        this.upsertTestCase(actor, projectId, { ...tc, epicId: eid }, { silent: true });
      }
    }

    if (Array.isArray(epic.releases)) {
      for (const rel of epic.releases) {
        this.db
          .prepare(
            `INSERT INTO releases (id, project_id, epic_id, version_tag, title, status, notes, gate_metrics_json, created_at)
             VALUES (?,?,?,?,?,?,?,?,?)
             ON CONFLICT(project_id, id) DO UPDATE SET
               version_tag=excluded.version_tag, title=excluded.title, status=excluded.status,
               notes=excluded.notes, gate_metrics_json=excluded.gate_metrics_json`
          )
          .run(
            rel.id || newId("rel"),
            projectId,
            eid,
            rel.version || "v1.0.0",
            rel.title || "发布单",
            rel.status || "testing",
            rel.notes || "",
            JSON.stringify(rel.gateMetrics || computeGateMetrics(epic.prdBlocks, [], epic.testCases)),
            rel.createdAt || now
          );
      }
    }

    this.db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(now, projectId);
    this.emitChange(actor, projectId, eid, "epic", eid, "update", `保存迭代「${epic.name || eid}」`);
    return this.getWorkspace(projectId);
  }

  deleteEpic(actor, projectId, epicId) {
    const now = nowIso();
    this.db
      .prepare("UPDATE epics SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND id = ?")
      .run(now, now, projectId, epicId);
    const next = this.db
      .prepare("SELECT id FROM epics WHERE project_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC LIMIT 1")
      .get(projectId);
    if (next) {
      this.db.prepare("UPDATE projects SET active_epic_id = ?, updated_at = ? WHERE id = ?").run(next.id, now, projectId);
    }
    this.emitChange(actor, projectId, epicId, "epic", epicId, "delete", `删除迭代 ${epicId}`);
    return this.getWorkspace(projectId);
  }

  auditEpic(actor, projectId, epicId) {
    const ws = this.getWorkspace(projectId);
    const epic = ws.epics.find((e) => e.id === epicId);
    if (!epic) throw httpErr(404, `Epic not found: ${epicId}`);
    const lint = lintPrdBlocks(epic.prdBlocks);
    const now = nowIso();
    for (const b of lint.updatedBlocks) {
      this.db
        .prepare("UPDATE prd_blocks SET audit_note_json = ?, updated_at = ? WHERE project_id = ? AND epic_id = ? AND id = ?")
        .run(b.auditNote ? JSON.stringify(b.auditNote) : null, now, projectId, epicId, b.id);
    }
    this.emitChange(actor, projectId, epicId, "prd_block", epicId, "audit", lint.summary);
    return {
      issueCount: lint.issueCount,
      summary: lint.summary,
      workspace: this.getWorkspace(projectId),
    };
  }

  // ---- PRD Blocks & Snapshots ----
  upsertPrdBlock(actor, projectId, epicId, block, opts = {}) {
    const now = nowIso();
    const id = block.id ? String(block.id).trim() : newId("PRD");
    const existing = this.db
      .prepare("SELECT * FROM prd_blocks WHERE project_id = ? AND epic_id = ? AND id = ?")
      .get(projectId, epicId, id);
    const before = existing ? this._rowToPrdBlock(existing) : null;
    const version = existing ? Number(existing.version || 1) + 1 : 1;
    const sortOrder = block.sortOrder ?? existing?.sort_order ?? 0;

    this.db
      .prepare(
        `INSERT INTO prd_blocks (
          id, project_id, epic_id, sort_order, kind, title, content, priority,
          screen_ids_json, status, checked, audit_note_json, review_note, approved_by, approved_at,
          version, deleted_at, created_at, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?)
        ON CONFLICT(project_id, epic_id, id) DO UPDATE SET
          sort_order=excluded.sort_order, kind=excluded.kind, title=excluded.title,
          content=excluded.content, priority=excluded.priority, screen_ids_json=excluded.screen_ids_json,
          status=excluded.status, checked=excluded.checked, audit_note_json=excluded.audit_note_json,
          review_note=excluded.review_note, approved_by=excluded.approved_by, approved_at=excluded.approved_at,
          version=excluded.version, deleted_at=NULL, updated_at=excluded.updated_at`
      )
      .run(
        id,
        projectId,
        epicId,
        sortOrder,
        block.kind || existing?.kind || "feature",
        block.title ?? existing?.title ?? id,
        block.content ?? existing?.content ?? "",
        block.priority || existing?.priority || "P0",
        JSON.stringify(block.screenIds ?? safeJsonParse(existing?.screen_ids_json, [])),
        block.status || existing?.status || "draft",
        block.checked ? 1 : 0,
        block.auditNote ? JSON.stringify(block.auditNote) : existing?.audit_note_json ?? null,
        block.reviewNote ?? existing?.review_note ?? null,
        block.approvedBy ?? existing?.approved_by ?? null,
        block.approvedAt ?? existing?.approved_at ?? null,
        version,
        existing?.created_at || now,
        now
      );

    // Propagate stale to linked screens & work items when content changes
    if (existing && (block.content !== existing.content || block.title !== existing.title)) {
      const reason = `上游 PRD [${id}] 已变更`;
      const screenIds = new Set(block.screenIds ?? safeJsonParse(existing.screen_ids_json, []));
      for (const sRow of this.db
        .prepare("SELECT id, linked_block_ids_json FROM screens WHERE project_id = ? AND epic_id = ? AND deleted_at IS NULL")
        .all(projectId, epicId)) {
        const linked = safeJsonParse(sRow.linked_block_ids_json, []);
        if (screenIds.has(sRow.id) || linked.includes(id)) {
          this.db
            .prepare("UPDATE screens SET stale = 1, stale_reason = ?, updated_at = ? WHERE project_id = ? AND epic_id = ? AND id = ?")
            .run(reason, now, projectId, epicId, sRow.id);
        }
      }
      for (const wRow of this.db
        .prepare("SELECT id, linked_block_ids_json FROM work_items WHERE project_id = ? AND deleted_at IS NULL")
        .all(projectId)) {
        const linked = safeJsonParse(wRow.linked_block_ids_json, []);
        if (linked.includes(id)) {
          this.db
            .prepare("UPDATE work_items SET stale = 1, stale_reason = ?, updated_at = ? WHERE project_id = ? AND id = ?")
            .run(reason, now, projectId, wRow.id);
        }
      }
    }

    const saved = this._rowToPrdBlock(
      this.db.prepare("SELECT * FROM prd_blocks WHERE project_id = ? AND epic_id = ? AND id = ?").get(projectId, epicId, id)
    );
    this.upsertSearchIndex("prd_block", id, projectId, saved.title, saved.content);
    if (!opts.silent) {
      this.emitChange(actor, projectId, epicId, "prd_block", id, existing ? "update" : "create", `更新 PRD [${id}] ${saved.title}`, before, saved);
    }
    return saved;
  }

  transitionPrdStatus(actor, projectId, epicId, blockId, status, reviewNote) {
    const existing = this.db
      .prepare("SELECT * FROM prd_blocks WHERE project_id = ? AND epic_id = ? AND id = ? AND deleted_at IS NULL")
      .get(projectId, epicId, blockId);
    if (!existing) throw httpErr(404, `PRD block not found: ${blockId}`);
    const now = nowIso();
    const approvedBy = status === "approved" ? actor?.actorName || "本地开发者" : existing.approved_by;
    const approvedAt = status === "approved" ? now : existing.approved_at;
    this.db
      .prepare(
        "UPDATE prd_blocks SET status=?, review_note=?, approved_by=?, approved_at=?, version=version+1, updated_at=? WHERE project_id=? AND epic_id=? AND id=?"
      )
      .run(status, reviewNote ?? existing.review_note, approvedBy, approvedAt, now, projectId, epicId, blockId);
    const saved = this._rowToPrdBlock(
      this.db.prepare("SELECT * FROM prd_blocks WHERE project_id = ? AND epic_id = ? AND id = ?").get(projectId, epicId, blockId)
    );
    this.emitChange(actor, projectId, epicId, "prd_block", blockId, "status", `PRD [${blockId}] 状态变更 -> ${status}`);
    return saved;
  }

  deletePrdBlock(actor, projectId, epicId, blockId) {
    const now = nowIso();
    this.db
      .prepare("UPDATE prd_blocks SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND epic_id = ? AND id = ?")
      .run(now, now, projectId, epicId, blockId);
    this.deleteSearchIndex("prd_block", blockId, projectId);
    this.emitChange(actor, projectId, epicId, "prd_block", blockId, "delete", `删除 PRD [${blockId}]`);
  }

  createSnapshot(actor, projectId, epicId, label, note) {
    const ws = this.getWorkspace(projectId);
    const epic = ws.epics.find((e) => e.id === epicId);
    if (!epic) throw httpErr(404, `Epic not found: ${epicId}`);
    const id = newId("snap");
    const now = nowIso();
    this.db
      .prepare(
        "INSERT INTO prd_snapshots (id, project_id, epic_id, label, note, prd_blocks_json, tokens_json, screen_count, created_at) VALUES (?,?,?,?,?,?,?,?,?)"
      )
      .run(
        id,
        projectId,
        epicId,
        label || `基线 ${now.slice(0, 10)}`,
        note || "",
        JSON.stringify(epic.prdBlocks),
        JSON.stringify(ws.project.tokens),
        epic.screens.length,
        now
      );
    const snap = {
      id,
      label: label || `基线 ${now.slice(0, 10)}`,
      note: note || "",
      createdAt: now,
      prdBlocks: epic.prdBlocks,
      tokens: ws.project.tokens,
      screenCount: epic.screens.length,
    };
    this.emitChange(actor, projectId, epicId, "snapshot", id, "create", `创建基线快照「${snap.label}」`);
    return snap;
  }

  // ---- Screens, Edges, Pins, Legacy API Specs ----
  upsertScreen(actor, projectId, epicId, screen, revisionNote = null, opts = {}) {
    const now = nowIso();
    const id = screen.id ? sanitizeId(screen.id) : newId("scr");
    const existing = this.db
      .prepare("SELECT * FROM screens WHERE project_id = ? AND epic_id = ? AND id = ?")
      .get(projectId, epicId, id);
    const before = existing ? this._rowToScreen(existing) : null;

    let htmlSha = screen.htmlBlobSha256 ?? existing?.html_blob_sha256 ?? null;
    if (typeof screen.htmlCode === "string" && screen.htmlCode.length > 0) {
      htmlSha = this.blobs.put(Buffer.from(screen.htmlCode, "utf8"), "text/html").sha256;
    }
    let imgSha = screen.imageBlobSha256 ?? existing?.image_blob_sha256 ?? null;
    if (typeof screen.imageDataUrl === "string" && screen.imageDataUrl.startsWith("data:")) {
      const parsed = parseDataUrl(screen.imageDataUrl);
      if (parsed) imgSha = this.blobs.put(parsed.buf, parsed.mime).sha256;
    }

    const version = existing ? Number(existing.version || 1) + 1 : 1;
    const revisions = Array.isArray(screen.revisions)
      ? [...screen.revisions]
      : safeJsonParse(existing?.revisions_json, []);
    if (revisionNote) {
      revisions.push({ version, note: revisionNote, at: now });
    }
    const stale = typeof screen.stale === "boolean" ? (screen.stale ? 1 : 0) : 0;

    this.db
      .prepare(
        `INSERT INTO screens (
          id, project_id, epic_id, sort_order, title, route, viewport, template, summary, x, y,
          linked_block_ids_json, stale, stale_reason, html_blob_sha256, image_blob_sha256,
          states_json, custom_sections_json, revisions_json, version, deleted_at, created_at, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?)
        ON CONFLICT(project_id, epic_id, id) DO UPDATE SET
          sort_order=excluded.sort_order, title=excluded.title, route=excluded.route,
          viewport=excluded.viewport, template=excluded.template, summary=excluded.summary,
          x=excluded.x, y=excluded.y, linked_block_ids_json=excluded.linked_block_ids_json,
          stale=excluded.stale, stale_reason=excluded.stale_reason,
          html_blob_sha256=excluded.html_blob_sha256, image_blob_sha256=excluded.image_blob_sha256,
          states_json=excluded.states_json, custom_sections_json=excluded.custom_sections_json,
          revisions_json=excluded.revisions_json, version=excluded.version, deleted_at=NULL, updated_at=excluded.updated_at`
      )
      .run(
        id,
        projectId,
        epicId,
        screen.sortOrder ?? existing?.sort_order ?? 0,
        screen.title ?? existing?.title ?? id,
        screen.route ?? existing?.route ?? `/${id}`,
        screen.viewport || existing?.viewport || "mobile",
        screen.template || existing?.template || "live-html",
        screen.summary ?? existing?.summary ?? "",
        Number(screen.x ?? existing?.x ?? 80),
        Number(screen.y ?? existing?.y ?? 80),
        JSON.stringify(screen.linkedBlockIds ?? safeJsonParse(existing?.linked_block_ids_json, [])),
        stale,
        stale ? screen.staleReason ?? existing?.stale_reason ?? null : null,
        htmlSha,
        imgSha,
        JSON.stringify(screen.states ?? safeJsonParse(existing?.states_json, defaultScreenStates())),
        screen.customSections !== undefined
          ? JSON.stringify(screen.customSections)
          : existing?.custom_sections_json ?? null,
        JSON.stringify(revisions),
        version,
        existing?.created_at || now,
        now
      );

    const saved = this._rowToScreen(
      this.db.prepare("SELECT * FROM screens WHERE project_id = ? AND epic_id = ? AND id = ?").get(projectId, epicId, id)
    );
    this.upsertSearchIndex("screen", id, projectId, saved.title, `${saved.route} ${saved.summary}`);
    if (!opts.silent) {
      this.emitChange(actor, projectId, epicId, "screen", id, existing ? "update" : "create", `更新画布屏幕「${saved.title}」`, before, saved);
    }
    return saved;
  }

  deleteScreen(actor, projectId, epicId, screenId) {
    const now = nowIso();
    this.db
      .prepare("UPDATE screens SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND epic_id = ? AND id = ?")
      .run(now, now, projectId, epicId, screenId);
    this.deleteSearchIndex("screen", screenId, projectId);
    this.emitChange(actor, projectId, epicId, "screen", screenId, "delete", `删除屏幕 ${screenId}`);
  }

  upsertEdge(actor, projectId, epicId, edge, opts = {}) {
    const id = edge.id || `edge-${edge.source}-${edge.target}`;
    this.db
      .prepare(
        `INSERT INTO flow_edges (id, project_id, epic_id, source, target, label, condition)
         VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(project_id, epic_id, id) DO UPDATE SET
           source=excluded.source, target=excluded.target, label=excluded.label, condition=excluded.condition`
      )
      .run(id, projectId, epicId, edge.source, edge.target, edge.label || "", edge.condition || null);
    const saved = { id, projectId, epicId, source: edge.source, target: edge.target, label: edge.label || "", condition: edge.condition || null };
    if (!opts.silent) {
      this.emitChange(actor, projectId, epicId, "edge", id, "upsert", `连线 ${edge.source} -> ${edge.target}`);
    }
    return saved;
  }

  upsertPin(actor, projectId, epicId, pin, opts = {}) {
    const id = pin.id || newId("pin");
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO annotation_pins (
          id, project_id, epic_id, screen_id, x_percent, y_percent,
          author_role, author_name, selector, content, resolved, linked_bug_id, ai_applied_note, created_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(project_id, epic_id, id) DO UPDATE SET
          screen_id=excluded.screen_id, x_percent=excluded.x_percent, y_percent=excluded.y_percent,
          selector=excluded.selector, content=excluded.content, resolved=excluded.resolved,
          linked_bug_id=excluded.linked_bug_id, ai_applied_note=excluded.ai_applied_note`
      )
      .run(
        id,
        projectId,
        epicId,
        pin.screenId,
        Number(pin.xPercent ?? 50),
        Number(pin.yPercent ?? 50),
        pin.authorRole || "pm",
        pin.authorName || actor?.actorName || "产品经理",
        pin.selector || null,
        pin.content || "",
        pin.resolved ? 1 : 0,
        pin.linkedBugId || null,
        pin.aiAppliedNote || null,
        pin.createdAt || now
      );
    const saved = this._rowToPin(
      this.db.prepare("SELECT * FROM annotation_pins WHERE project_id = ? AND epic_id = ? AND id = ?").get(projectId, epicId, id)
    );
    if (!opts.silent) {
      this.emitChange(actor, projectId, epicId, "pin", id, "upsert", `批注图钉：${saved.content.slice(0, 40)}`);
    }
    return saved;
  }

  resolvePin(actor, projectId, epicId, pinId, appliedNote) {
    this.db
      .prepare("UPDATE annotation_pins SET resolved = 1, ai_applied_note = ? WHERE project_id = ? AND epic_id = ? AND id = ?")
      .run(appliedNote || "已处理", projectId, epicId, pinId);
    const row = this.db
      .prepare("SELECT * FROM annotation_pins WHERE project_id = ? AND epic_id = ? AND id = ?")
      .get(projectId, epicId, pinId);
    if (!row) throw httpErr(404, `Pin not found: ${pinId}`);
    const saved = this._rowToPin(row);
    this.emitChange(actor, projectId, epicId, "pin", pinId, "resolve", `关闭图钉 ${pinId}`);
    return saved;
  }

  upsertApiSpec(actor, projectId, epicId, spec, opts = {}) {
    const id = spec.id || newId("spec");
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO api_specs (id, project_id, epic_id, method, path, summary, idempotent, auth_required, request_example, response_example, deleted_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,NULL,?)
         ON CONFLICT(project_id, epic_id, id) DO UPDATE SET
           method=excluded.method, path=excluded.path, summary=excluded.summary,
           idempotent=excluded.idempotent, auth_required=excluded.auth_required,
           request_example=excluded.request_example, response_example=excluded.response_example,
           deleted_at=NULL, updated_at=excluded.updated_at`
      )
      .run(
        id,
        projectId,
        epicId,
        String(spec.method || "GET").toUpperCase(),
        spec.path || "/",
        spec.summary || "",
        spec.idempotent ? 1 : 0,
        spec.authRequired !== false ? 1 : 0,
        spec.requestExample || "",
        spec.responseExample || "{}",
        now
      );
    const saved = {
      id,
      method: String(spec.method || "GET").toUpperCase(),
      path: spec.path || "/",
      summary: spec.summary || "",
      idempotent: Boolean(spec.idempotent),
      authRequired: spec.authRequired !== false,
      requestExample: spec.requestExample || "",
      responseExample: spec.responseExample || "{}",
    };
    this.upsertSearchIndex("api_spec", id, projectId, `${saved.method} ${saved.path}`, saved.summary);
    if (!opts.silent) {
      this.emitChange(actor, projectId, epicId, "api_spec", id, "upsert", `接口契约 ${saved.method} ${saved.path}`);
    }
    return saved;
  }

  // ---- Work Items, Relations, Modules, Cycles, Intake, Saved Views ----
  listWorkItems(projectId, filters = {}) {
    let sql = "SELECT * FROM work_items WHERE project_id = ? AND deleted_at IS NULL";
    const args = [projectId];
    if (filters.epicId) {
      sql += " AND epic_id = ?";
      args.push(filters.epicId);
    }
    if (filters.cycleId) {
      sql += " AND cycle_id = ?";
      args.push(filters.cycleId);
    }
    if (filters.moduleId) {
      sql += " AND module_id = ?";
      args.push(filters.moduleId);
    }
    if (filters.itemType) {
      sql += " AND item_type = ?";
      args.push(filters.itemType);
    }
    sql += " ORDER BY updated_at DESC";
    return this.db.prepare(sql).all(...args).map((r) => this._rowToWorkItem(r));
  }

  getWorkItem(projectId, wid) {
    const r = this.db
      .prepare("SELECT * FROM work_items WHERE project_id = ? AND id = ? AND deleted_at IS NULL")
      .get(projectId, wid);
    if (!r) throw httpErr(404, `WorkItem not found: ${wid}`);
    return this._rowToWorkItem(r);
  }

  upsertWorkItem(actor, projectId, item, opts = {}) {
    const now = nowIso();
    const id = item.id ? String(item.id).trim() : newId("WI");
    const existing = this.db.prepare("SELECT * FROM work_items WHERE project_id = ? AND id = ?").get(projectId, id);
    if (
      opts.expectedVersion !== undefined &&
      opts.expectedVersion !== null &&
      existing &&
      Number(existing.version) !== Number(opts.expectedVersion)
    ) {
      throw httpErr(409, `Version conflict: expected ${opts.expectedVersion}, current ${existing.version}`);
    }
    const before = existing ? this._rowToWorkItem(existing) : null;
    const version = existing ? Number(existing.version || 1) + 1 : 1;

    this.db
      .prepare(
        `INSERT INTO work_items (
          id, project_id, epic_id, cycle_id, module_id, parent_id, item_type,
          title, description, role, priority, severity, status, assignee, reporter,
          estimate_hours, branch_name, pr_url, due_date, labels_json, linked_block_ids_json,
          linked_screen_ids_json, linked_story_id, linked_pin_id, stale, stale_reason,
          checklist_json, repro_steps, resolution_note, version, deleted_at, created_at, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?)
        ON CONFLICT(project_id, id) DO UPDATE SET
          epic_id=excluded.epic_id, cycle_id=excluded.cycle_id, module_id=excluded.module_id,
          parent_id=excluded.parent_id, item_type=excluded.item_type, title=excluded.title,
          description=excluded.description, role=excluded.role, priority=excluded.priority,
          severity=excluded.severity, status=excluded.status, assignee=excluded.assignee,
          reporter=excluded.reporter, estimate_hours=excluded.estimate_hours, branch_name=excluded.branch_name,
          pr_url=excluded.pr_url, due_date=excluded.due_date, labels_json=excluded.labels_json,
          linked_block_ids_json=excluded.linked_block_ids_json, linked_screen_ids_json=excluded.linked_screen_ids_json,
          linked_story_id=excluded.linked_story_id, linked_pin_id=excluded.linked_pin_id,
          stale=excluded.stale, stale_reason=excluded.stale_reason, checklist_json=excluded.checklist_json,
          repro_steps=excluded.repro_steps, resolution_note=excluded.resolution_note,
          version=excluded.version, deleted_at=NULL, updated_at=excluded.updated_at`
      )
      .run(
        id,
        projectId,
        item.epicId !== undefined ? item.epicId || null : existing?.epic_id ?? null,
        item.cycleId !== undefined ? item.cycleId || null : existing?.cycle_id ?? null,
        item.moduleId !== undefined ? item.moduleId || null : existing?.module_id ?? null,
        item.parentId !== undefined ? item.parentId || null : existing?.parent_id ?? null,
        item.itemType || existing?.item_type || "story",
        item.title ?? existing?.title ?? id,
        item.description ?? existing?.description ?? "",
        item.role || existing?.role || "fullstack",
        item.priority || existing?.priority || "P0",
        item.severity !== undefined ? item.severity || null : existing?.severity ?? null,
        item.status || existing?.status || (item.itemType === "bug" ? "active" : "todo"),
        item.assignee ?? existing?.assignee ?? "待认领",
        item.reporter ?? existing?.reporter ?? actor?.actorName ?? "",
        Number(item.estimateHours ?? existing?.estimate_hours ?? 4),
        item.branchName !== undefined ? item.branchName || null : existing?.branch_name ?? null,
        item.prUrl !== undefined ? item.prUrl || null : existing?.pr_url ?? null,
        item.dueDate !== undefined ? item.dueDate || null : existing?.due_date ?? null,
        JSON.stringify(item.labels ?? safeJsonParse(existing?.labels_json, [])),
        JSON.stringify(item.linkedBlockIds ?? safeJsonParse(existing?.linked_block_ids_json, [])),
        JSON.stringify(item.linkedScreenIds ?? safeJsonParse(existing?.linked_screen_ids_json, [])),
        item.linkedStoryId !== undefined ? item.linkedStoryId || null : existing?.linked_story_id ?? null,
        item.linkedPinId !== undefined ? item.linkedPinId || null : existing?.linked_pin_id ?? null,
        item.stale !== undefined ? (item.stale ? 1 : 0) : existing?.stale ?? 0,
        item.staleReason !== undefined ? item.staleReason || null : existing?.stale_reason ?? null,
        JSON.stringify(item.checklist ?? safeJsonParse(existing?.checklist_json, [])),
        item.reproSteps ?? existing?.repro_steps ?? "",
        item.resolutionNote !== undefined ? item.resolutionNote || null : existing?.resolution_note ?? null,
        version,
        existing?.created_at || now,
        now
      );

    // If bug closed, resolve linked pin automatically
    if ((item.itemType === "bug" || existing?.item_type === "bug") && item.status === "closed") {
      const pinId = item.linkedPinId || existing?.linked_pin_id;
      if (pinId) {
        this.db
          .prepare("UPDATE annotation_pins SET resolved = 1, ai_applied_note = COALESCE(ai_applied_note, ?) WHERE project_id = ? AND id = ?")
          .run(item.resolutionNote || `关联 Bug [${id}] 已关闭`, projectId, pinId);
      }
    }

    const saved = this.getWorkItem(projectId, id);
    this.upsertSearchIndex("work_item", id, projectId, saved.title, `${saved.description} ${saved.reproSteps}`);
    if (!opts.silent) {
      this.emitChange(actor, projectId, saved.epicId, "work_item", id, existing ? "update" : "create", `工作项 [${id}] ${saved.title}`, before, saved);
    }
    return saved;
  }

  deleteWorkItem(actor, projectId, wid) {
    const now = nowIso();
    this.db.prepare("UPDATE work_items SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(now, now, projectId, wid);
    this.deleteSearchIndex("work_item", wid, projectId);
    this.emitChange(actor, projectId, null, "work_item", wid, "delete", `删除工作项 ${wid}`);
  }

  listRelations(projectId, wid) {
    return this.db
      .prepare("SELECT * FROM work_item_relations WHERE project_id = ? AND (source_id = ? OR target_id = ?) ORDER BY created_at DESC")
      .all(projectId, wid, wid)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        sourceId: r.source_id,
        targetId: r.target_id,
        relationType: r.relation_type,
        createdAt: r.created_at,
      }));
  }

  addRelation(actor, projectId, sourceId, targetId, relationType) {
    const id = newId("rel");
    const now = nowIso();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO work_item_relations (id, project_id, source_id, target_id, relation_type, created_at)
         VALUES (?,?,?,?,?,?)`
      )
      .run(id, projectId, sourceId, targetId, relationType || "relates_to", now);
    this.emitChange(actor, projectId, null, "work_item", sourceId, "link", `${sourceId} ${relationType} ${targetId}`);
    return { id, projectId, sourceId, targetId, relationType: relationType || "relates_to", createdAt: now };
  }

  listModules(projectId) {
    return this.db
      .prepare("SELECT * FROM modules WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at ASC")
      .all(projectId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        name: r.name,
        description: r.description || "",
        lead: r.lead || "",
        status: r.status || "active",
        startDate: r.start_date || null,
        targetDate: r.target_date || null,
        version: Number(r.version || 1),
        deletedAt: r.deleted_at || null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  upsertModule(actor, projectId, mod) {
    const now = nowIso();
    const id = mod.id ? String(mod.id).trim() : newId("mod");
    const existing = this.db.prepare("SELECT * FROM modules WHERE id = ?").get(id);
    this.db
      .prepare(
        `INSERT INTO modules (id, project_id, name, description, lead, status, start_date, target_date, version, deleted_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,1,NULL,?,?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, description=excluded.description, lead=excluded.lead, status=excluded.status,
           start_date=excluded.start_date, target_date=excluded.target_date, version=version+1, deleted_at=NULL, updated_at=excluded.updated_at`
      )
      .run(
        id,
        projectId,
        mod.name || id,
        mod.description || "",
        mod.lead || "",
        mod.status || "active",
        mod.startDate || null,
        mod.targetDate || null,
        existing?.created_at || now,
        now
      );
    const saved = this.listModules(projectId).find((m) => m.id === id);
    this.emitChange(actor, projectId, null, "module", id, existing ? "update" : "create", `模块「${saved.name}」`);
    return saved;
  }

  deleteModule(actor, projectId, mid) {
    const now = nowIso();
    this.db.prepare("UPDATE modules SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(now, now, projectId, mid);
    this.emitChange(actor, projectId, null, "module", mid, "delete", `删除模块 ${mid}`);
  }

  listCycles(projectId) {
    return this.db
      .prepare("SELECT * FROM cycles WHERE project_id = ? AND deleted_at IS NULL ORDER BY start_date DESC, created_at DESC")
      .all(projectId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        epicId: r.epic_id || null,
        name: r.name,
        description: r.description || "",
        status: r.status || "active",
        startDate: r.start_date,
        endDate: r.end_date,
        version: Number(r.version || 1),
        deletedAt: r.deleted_at || null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  upsertCycle(actor, projectId, cycle) {
    const now = nowIso();
    const id = cycle.id ? String(cycle.id).trim() : newId("cyc");
    const existing = this.db.prepare("SELECT * FROM cycles WHERE id = ?").get(id);
    const today = now.slice(0, 10);
    const twoWeeks = new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);
    this.db
      .prepare(
        `INSERT INTO cycles (id, project_id, epic_id, name, description, status, start_date, end_date, version, deleted_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,1,NULL,?,?)
         ON CONFLICT(id) DO UPDATE SET
           epic_id=excluded.epic_id, name=excluded.name, description=excluded.description, status=excluded.status,
           start_date=excluded.start_date, end_date=excluded.end_date, version=version+1, deleted_at=NULL, updated_at=excluded.updated_at`
      )
      .run(
        id,
        projectId,
        cycle.epicId || null,
        cycle.name || id,
        cycle.description || "",
        cycle.status || "active",
        cycle.startDate || today,
        cycle.endDate || twoWeeks,
        existing?.created_at || now,
        now
      );
    const saved = this.listCycles(projectId).find((c) => c.id === id);
    this.emitChange(actor, projectId, saved.epicId, "cycle", id, existing ? "update" : "create", `迭代周期「${saved.name}」`);
    return saved;
  }

  deleteCycle(actor, projectId, cid) {
    const now = nowIso();
    this.db.prepare("UPDATE cycles SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(now, now, projectId, cid);
    this.emitChange(actor, projectId, null, "cycle", cid, "delete", `删除迭代周期 ${cid}`);
  }

  cycleBurndown(projectId, cid) {
    const cycle = this.db.prepare("SELECT * FROM cycles WHERE project_id = ? AND id = ?").get(projectId, cid);
    if (!cycle) throw httpErr(404, `Cycle not found: ${cid}`);
    const items = this.listWorkItems(projectId, { cycleId: cid });
    const totalHours = items.reduce((s, w) => s + Number(w.estimateHours || 0), 0);
    const remainingItems = items.filter((w) => w.status !== "done" && w.status !== "closed");
    const remainingHours = remainingItems.reduce((s, w) => s + Number(w.estimateHours || 0), 0);

    const start = new Date(cycle.start_date || nowIso());
    const end = new Date(cycle.end_date || nowIso());
    const days = Math.max(1, Math.min(60, Math.round((end - start) / 86400_000)));
    const todayStr = nowIso().slice(0, 10);
    const snapMap = new Map();
    for (const s of this.db.prepare("SELECT * FROM cycle_snapshots WHERE cycle_id = ?").all(cid)) {
      snapMap.set(s.snapshot_date, s);
    }

    const points = [];
    for (let i = 0; i <= days; i++) {
      const d = new Date(start.getTime() + i * 86400_000).toISOString().slice(0, 10);
      const idealHours = Number(Math.max(0, totalHours * (1 - i / days)).toFixed(1));
      const snap = snapMap.get(d);
      points.push({
        date: d,
        totalItems: snap ? snap.total_items : items.length,
        remainingItems: snap ? snap.remaining_items : d <= todayStr ? remainingItems.length : remainingItems.length,
        remainingHours: snap ? Number(snap.remaining_hours) : remainingHours,
        idealHours,
      });
    }
    return points;
  }

  rolloverCycle(actor, projectId, cid, targetCycleId) {
    const now = nowIso();
    const res = this.db
      .prepare(
        "UPDATE work_items SET cycle_id = ?, updated_at = ? WHERE project_id = ? AND cycle_id = ? AND status NOT IN ('done','closed') AND deleted_at IS NULL"
      )
      .run(targetCycleId, now, projectId, cid);
    this.emitChange(actor, projectId, null, "cycle", cid, "rollover", `结转未完成工作项 -> ${targetCycleId}`);
    return Number(res.changes || 0);
  }

  listIntake(projectId) {
    return this.db
      .prepare("SELECT * FROM intake_items WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at DESC")
      .all(projectId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        title: r.title,
        description: r.description || "",
        source: r.source || "human",
        status: r.status || "pending",
        priority: r.priority || "P1",
        linkedWorkItemId: r.linked_work_item_id || null,
        linkedScreenId: r.linked_screen_id || null,
        reporter: r.reporter || "",
        version: Number(r.version || 1),
        deletedAt: r.deleted_at || null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  upsertIntake(actor, projectId, item) {
    const now = nowIso();
    const id = item.id ? String(item.id).trim() : newId("in");
    const existing = this.db.prepare("SELECT * FROM intake_items WHERE id = ?").get(id);
    this.db
      .prepare(
        `INSERT INTO intake_items (id, project_id, title, description, source, status, priority, linked_work_item_id, linked_screen_id, reporter, version, deleted_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,1,NULL,?,?)
         ON CONFLICT(id) DO UPDATE SET
           title=excluded.title, description=excluded.description, source=excluded.source, status=excluded.status,
           priority=excluded.priority, linked_work_item_id=excluded.linked_work_item_id,
           linked_screen_id=excluded.linked_screen_id, reporter=excluded.reporter, version=version+1, deleted_at=NULL, updated_at=excluded.updated_at`
      )
      .run(
        id,
        projectId,
        item.title || id,
        item.description || "",
        item.source || "human",
        item.status || "pending",
        item.priority || "P1",
        item.linkedWorkItemId || null,
        item.linkedScreenId || null,
        item.reporter || actor?.actorName || "",
        existing?.created_at || now,
        now
      );
    const saved = this.listIntake(projectId).find((x) => x.id === id);
    this.emitChange(actor, projectId, null, "intake", id, existing ? "update" : "create", `Intake「${saved.title}」`);
    return saved;
  }

  triageIntake(actor, projectId, iid, payload) {
    const row = this.db.prepare("SELECT * FROM intake_items WHERE project_id = ? AND id = ? AND deleted_at IS NULL").get(projectId, iid);
    if (!row) throw httpErr(404, `Intake item not found: ${iid}`);
    const dec = String(payload.decision || "").toLowerCase();
    const status = dec === "accept" || dec === "accepted" ? "accepted" : dec === "decline" || dec === "declined" ? "declined" : "duplicate";
    let workItem;
    let linkedWorkItemId = row.linked_work_item_id || null;
    if (status === "accepted") {
      workItem = this.upsertWorkItem(actor, projectId, {
        epicId: payload.epicId || null,
        cycleId: payload.cycleId || null,
        moduleId: payload.moduleId || null,
        itemType: payload.itemType || "story",
        title: row.title,
        description: row.description,
        priority: row.priority || "P1",
        linkedScreenIds: row.linked_screen_id ? [row.linked_screen_id] : [],
        reporter: row.reporter || actor?.actorName || "",
      });
      linkedWorkItemId = workItem.id;
    }
    const now = nowIso();
    this.db
      .prepare("UPDATE intake_items SET status = ?, linked_work_item_id = ?, version = version + 1, updated_at = ? WHERE id = ?")
      .run(status, linkedWorkItemId, now, iid);
    const intake = this.listIntake(projectId).find((x) => x.id === iid);
    this.emitChange(actor, projectId, null, "intake", iid, "triage", `分诊 Intake「${row.title}」-> ${status}`);
    return { intake, workItem };
  }

  listSavedViews(projectId) {
    return this.db
      .prepare("SELECT * FROM saved_views WHERE project_id = ? ORDER BY created_at ASC")
      .all(projectId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        name: r.name,
        layout: r.layout || "kanban",
        filtersJson: r.filters_json || "{}",
        groupBy: r.group_by || "status",
        createdBy: r.created_by || "",
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  upsertSavedView(actor, projectId, view) {
    const now = nowIso();
    const id = view.id ? String(view.id).trim() : newId("view");
    const existing = this.db.prepare("SELECT created_at FROM saved_views WHERE id = ?").get(id);
    this.db
      .prepare(
        `INSERT INTO saved_views (id, project_id, name, layout, filters_json, group_by, created_by, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, layout=excluded.layout, filters_json=excluded.filters_json, group_by=excluded.group_by, updated_at=excluded.updated_at`
      )
      .run(
        id,
        projectId,
        view.name || "自定义视图",
        view.layout || "kanban",
        typeof view.filtersJson === "string" ? view.filtersJson : JSON.stringify(view.filtersJson || {}),
        view.groupBy || "status",
        view.createdBy || actor?.actorName || "",
        existing?.created_at || now,
        now
      );
    return this.listSavedViews(projectId).find((v) => v.id === id);
  }

  deleteSavedView(projectId, vid) {
    this.db.prepare("DELETE FROM saved_views WHERE project_id = ? AND id = ?").run(projectId, vid);
  }

  // ---- 4-Layer QA ----
  listTestSuites(projectId) {
    return this.db
      .prepare("SELECT * FROM test_suites WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at ASC")
      .all(projectId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        parentId: r.parent_id || null,
        name: r.name,
        description: r.description || "",
        deletedAt: r.deleted_at || null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  upsertTestSuite(actor, projectId, suite) {
    const now = nowIso();
    const id = suite.id ? String(suite.id).trim() : newId("suite");
    const existing = this.db.prepare("SELECT created_at FROM test_suites WHERE id = ?").get(id);
    this.db
      .prepare(
        `INSERT INTO test_suites (id, project_id, parent_id, name, description, deleted_at, created_at, updated_at)
         VALUES (?,?,?,?,?,NULL,?,?)
         ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id, name=excluded.name, description=excluded.description, deleted_at=NULL, updated_at=excluded.updated_at`
      )
      .run(id, projectId, suite.parentId || null, suite.name || id, suite.description || "", existing?.created_at || now, now);
    const saved = this.listTestSuites(projectId).find((s) => s.id === id);
    this.emitChange(actor, projectId, null, "test_suite", id, "upsert", `测试目录「${saved.name}」`);
    return saved;
  }

  deleteTestSuite(actor, projectId, sid) {
    const now = nowIso();
    this.db.prepare("UPDATE test_suites SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(now, now, projectId, sid);
    this.emitChange(actor, projectId, null, "test_suite", sid, "delete", `删除测试目录 ${sid}`);
  }

  listTestCases(projectId, epicId) {
    const linkMap = this._apiLinkMap(projectId);
    const rows = epicId
      ? this.db
          .prepare("SELECT * FROM test_cases WHERE project_id = ? AND epic_id = ? AND deleted_at IS NULL ORDER BY created_at ASC")
          .all(projectId, epicId)
      : this.db
          .prepare("SELECT * FROM test_cases WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at ASC")
          .all(projectId);
    return rows.map((r) => this._rowToTestCase(r, linkMap));
  }

  upsertTestCase(actor, projectId, tc, opts = {}) {
    const now = nowIso();
    const id = tc.id ? String(tc.id).trim() : newId("TC");
    const existing = this.db.prepare("SELECT * FROM test_cases WHERE project_id = ? AND id = ?").get(projectId, id);
    const epicId = tc.epicId || existing?.epic_id || this.resolveEpicId(projectId);
    this.db
      .prepare(
        `INSERT INTO test_cases (
          id, project_id, epic_id, suite_id, title, priority, case_type, review_status,
          linked_block_id, linked_screen_id, precondition, steps_json, expected, status,
          last_runner, last_run_at, version, deleted_at, created_at, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,NULL,?,?)
        ON CONFLICT(project_id, id) DO UPDATE SET
          epic_id=excluded.epic_id, suite_id=excluded.suite_id, title=excluded.title,
          priority=excluded.priority, case_type=excluded.case_type, review_status=excluded.review_status,
          linked_block_id=excluded.linked_block_id, linked_screen_id=excluded.linked_screen_id,
          precondition=excluded.precondition, steps_json=excluded.steps_json, expected=excluded.expected,
          status=excluded.status, last_runner=excluded.last_runner, last_run_at=excluded.last_run_at,
          version=version+1, deleted_at=NULL, updated_at=excluded.updated_at`
      )
      .run(
        id,
        projectId,
        epicId,
        tc.suiteId !== undefined ? tc.suiteId || null : existing?.suite_id ?? null,
        tc.title ?? existing?.title ?? id,
        tc.priority || existing?.priority || "P0",
        tc.caseType || existing?.case_type || "functional",
        tc.reviewStatus || existing?.review_status || "approved",
        tc.linkedBlockId !== undefined ? tc.linkedBlockId || null : existing?.linked_block_id ?? null,
        tc.linkedScreenId !== undefined ? tc.linkedScreenId || null : existing?.linked_screen_id ?? null,
        tc.precondition ?? existing?.precondition ?? "",
        JSON.stringify(tc.steps ?? safeJsonParse(existing?.steps_json, [])),
        tc.expected ?? existing?.expected ?? "",
        tc.status || existing?.status || "untested",
        tc.lastRunner !== undefined ? tc.lastRunner || null : existing?.last_runner ?? null,
        tc.lastRunAt !== undefined ? tc.lastRunAt || null : existing?.last_run_at ?? null,
        existing?.created_at || now,
        now
      );

    if (tc.linkedApiRequestId !== undefined) {
      if (tc.linkedApiRequestId) {
        this.db
          .prepare(
            "INSERT INTO test_case_api_links (project_id, test_case_id, api_request_id, updated_at) VALUES (?,?,?,?) ON CONFLICT(project_id, test_case_id) DO UPDATE SET api_request_id=excluded.api_request_id, updated_at=excluded.updated_at"
          )
          .run(projectId, id, tc.linkedApiRequestId, now);
      } else {
        this.db.prepare("DELETE FROM test_case_api_links WHERE project_id = ? AND test_case_id = ?").run(projectId, id);
      }
    }

    const linkMap = this._apiLinkMap(projectId);
    const saved = this._rowToTestCase(
      this.db.prepare("SELECT * FROM test_cases WHERE project_id = ? AND id = ?").get(projectId, id),
      linkMap
    );
    this.upsertSearchIndex("test_case", id, projectId, saved.title, `${saved.precondition} ${saved.expected}`);
    if (!opts.silent) {
      this.emitChange(actor, projectId, epicId, "test_case", id, existing ? "update" : "create", `测试用例 [${id}] ${saved.title}`);
    }
    return saved;
  }

  deleteTestCase(actor, projectId, tid) {
    const now = nowIso();
    this.db.prepare("UPDATE test_cases SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(now, now, projectId, tid);
    this.deleteSearchIndex("test_case", tid, projectId);
    this.emitChange(actor, projectId, null, "test_case", tid, "delete", `删除测试用例 ${tid}`);
  }

  listTestPlans(projectId) {
    return this.db
      .prepare("SELECT * FROM test_plans WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at DESC")
      .all(projectId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        name: r.name,
        description: r.description || "",
        testCaseIds: safeJsonParse(r.test_case_ids_json, []),
        deletedAt: r.deleted_at || null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  upsertTestPlan(actor, projectId, plan) {
    const now = nowIso();
    const id = plan.id ? String(plan.id).trim() : newId("plan");
    const existing = this.db.prepare("SELECT created_at FROM test_plans WHERE id = ?").get(id);
    this.db
      .prepare(
        `INSERT INTO test_plans (id, project_id, name, description, test_case_ids_json, deleted_at, created_at, updated_at)
         VALUES (?,?,?,?,?,NULL,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description, test_case_ids_json=excluded.test_case_ids_json, deleted_at=NULL, updated_at=excluded.updated_at`
      )
      .run(id, projectId, plan.name || id, plan.description || "", JSON.stringify(plan.testCaseIds || []), existing?.created_at || now, now);
    const saved = this.listTestPlans(projectId).find((p) => p.id === id);
    this.emitChange(actor, projectId, null, "test_plan", id, "upsert", `测试计划「${saved.name}」`);
    return saved;
  }

  deleteTestPlan(actor, projectId, tpid) {
    const now = nowIso();
    this.db.prepare("UPDATE test_plans SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(now, now, projectId, tpid);
    this.emitChange(actor, projectId, null, "test_plan", tpid, "delete", `删除测试计划 ${tpid}`);
  }

  listTestRuns(projectId) {
    return this.db
      .prepare("SELECT * FROM test_runs WHERE project_id = ? ORDER BY created_at DESC")
      .all(projectId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        epicId: r.epic_id || null,
        testPlanId: r.test_plan_id || null,
        name: r.name,
        environment: r.environment || "staging",
        status: r.status || "active",
        dueDate: r.due_date || null,
        createdBy: r.created_by || "",
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  createTestRun(actor, projectId, payload) {
    const now = nowIso();
    const id = newId("run");
    this.db
      .prepare(
        `INSERT INTO test_runs (id, project_id, epic_id, test_plan_id, name, environment, status, due_date, created_by, created_at, updated_at)
         VALUES (?,?,?,?,?,?,'active',?,?,?,?)`
      )
      .run(
        id,
        projectId,
        payload.epicId || null,
        payload.testPlanId || null,
        payload.name || `回归批次 ${now.slice(0, 10)}`,
        payload.environment || "staging",
        payload.dueDate || null,
        actor?.actorName || "本地开发者",
        now,
        now
      );

    let cases = this.listTestCases(projectId, payload.epicId);
    if (payload.testPlanId) {
      const plan = this.listTestPlans(projectId).find((p) => p.id === payload.testPlanId);
      if (plan && plan.testCaseIds.length) {
        const set = new Set(plan.testCaseIds);
        cases = cases.filter((c) => set.has(c.id));
      }
    }
    const results = [];
    for (const tc of cases) {
      const rid = newId("res");
      this.db
        .prepare(
          `INSERT INTO test_run_results (id, test_run_id, test_case_id, test_case_title, status, notes, runner, linked_bug_id, updated_at)
           VALUES (?,?,?,?,'untested','',?,NULL,?)`
        )
        .run(rid, id, tc.id, tc.title, "", now);
      results.push({
        id: rid,
        testRunId: id,
        testCaseId: tc.id,
        testCaseTitle: tc.title,
        status: "untested",
        notes: "",
        runner: "",
        linkedBugId: null,
        updatedAt: now,
      });
    }
    const run = this.listTestRuns(projectId).find((r) => r.id === id);
    this.emitChange(actor, projectId, payload.epicId || null, "test_run", id, "create", `创建测试批次「${run.name}」`);
    return { run, results };
  }

  getTestRunResults(runId) {
    return this.db
      .prepare("SELECT * FROM test_run_results WHERE test_run_id = ? ORDER BY test_case_id ASC")
      .all(runId)
      .map((r) => ({
        id: r.id,
        testRunId: r.test_run_id,
        testCaseId: r.test_case_id,
        testCaseTitle: r.test_case_title,
        status: r.status || "untested",
        notes: r.notes || "",
        runner: r.runner || "",
        linkedBugId: r.linked_bug_id || null,
        updatedAt: r.updated_at,
      }));
  }

  recordTestRunResult(actor, projectId, runId, payload) {
    const now = nowIso();
    const tc = this.db.prepare("SELECT title FROM test_cases WHERE project_id = ? AND id = ?").get(projectId, payload.testCaseId);
    const runner = actor?.actorName || "本地开发者";
    const existing = this.db
      .prepare("SELECT id FROM test_run_results WHERE test_run_id = ? AND test_case_id = ?")
      .get(runId, payload.testCaseId);
    const rid = existing?.id || newId("res");
    this.db
      .prepare(
        `INSERT INTO test_run_results (id, test_run_id, test_case_id, test_case_title, status, notes, runner, linked_bug_id, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT(test_run_id, test_case_id) DO UPDATE SET
           status=excluded.status, notes=excluded.notes, runner=excluded.runner, linked_bug_id=excluded.linked_bug_id, updated_at=excluded.updated_at`
      )
      .run(rid, runId, payload.testCaseId, tc?.title || payload.testCaseId, payload.status || "passed", payload.notes || "", runner, payload.linkedBugId || null, now);
    this.db
      .prepare("UPDATE test_cases SET status = ?, last_runner = ?, last_run_at = ?, updated_at = ? WHERE project_id = ? AND id = ?")
      .run(payload.status || "passed", runner, now, now, projectId, payload.testCaseId);
    const saved = this.getTestRunResults(runId).find((r) => r.testCaseId === payload.testCaseId);
    this.emitChange(actor, projectId, null, "test_run", runId, "record", `用例 ${payload.testCaseId} -> ${payload.status}`);
    return saved;
  }

  createRelease(actor, projectId, epicId, payload) {
    const ws = this.getWorkspace(projectId);
    const epic = ws.epics.find((e) => e.id === epicId);
    if (!epic) throw httpErr(404, `Epic not found: ${epicId}`);
    const workItems = this.listWorkItems(projectId, { epicId });
    const metrics = computeGateMetrics(epic.prdBlocks, workItems, epic.testCases);
    const id = newId("rel");
    const now = nowIso();
    this.db
      .prepare(
        "INSERT INTO releases (id, project_id, epic_id, version_tag, title, status, notes, gate_metrics_json, created_at) VALUES (?,?,?,?,?,?,?,?,?)"
      )
      .run(id, projectId, epicId, payload.version || "v1.0.0", payload.title || "提测单", payload.status || "testing", payload.notes || "", JSON.stringify(metrics), now);
    const rel = { id, version: payload.version || "v1.0.0", title: payload.title || "提测单", status: payload.status || "testing", notes: payload.notes || "", gateMetrics: metrics, createdAt: now };
    this.emitChange(actor, projectId, epicId, "release", id, "create", `创建版本发布单 ${rel.version}`);
    return rel;
  }

  // ---- Comments, Chat, Activity, Undo, Search, Trash, MyWork, Notifications ----
  listComments(projectId, entityType, entityId) {
    let sql = "SELECT * FROM entity_comments WHERE project_id = ?";
    const args = [projectId];
    if (entityType) {
      sql += " AND entity_type = ?";
      args.push(entityType);
    }
    if (entityId) {
      sql += " AND entity_id = ?";
      args.push(entityId);
    }
    sql += " ORDER BY created_at ASC";
    return this.db.prepare(sql).all(...args).map((r) => ({
      id: r.id,
      projectId: r.project_id,
      entityType: r.entity_type,
      entityId: r.entity_id,
      authorId: r.author_id,
      authorName: r.author_name,
      authorType: r.author_type,
      body: r.body,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  createComment(actor, projectId, { entityType, entityId, body }) {
    const id = newId("cmt");
    const now = nowIso();
    this.db
      .prepare(
        "INSERT INTO entity_comments (id, project_id, entity_type, entity_id, author_id, author_name, author_type, body, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
      )
      .run(id, projectId, entityType, entityId, actor?.actorId || "local-dev", actor?.actorName || "本地开发者", actor?.actorType || "human", body || "", now, now);
    const saved = {
      id,
      projectId,
      entityType,
      entityId,
      authorId: actor?.actorId || "local-dev",
      authorName: actor?.actorName || "本地开发者",
      authorType: actor?.actorType || "human",
      body: body || "",
      createdAt: now,
      updatedAt: now,
    };
    this.emitChange(actor, projectId, null, "comment", id, "create", `发表评论`);
    return saved;
  }

  listChannels(projectId) {
    return this.db
      .prepare("SELECT * FROM chat_channels WHERE project_id = ? ORDER BY created_at ASC")
      .all(projectId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        name: r.name,
        topic: r.topic || "",
        channelType: r.channel_type || "public",
        createdBy: r.created_by || "",
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  createChannel(actor, projectId, chan) {
    const id = chan.id ? String(chan.id).trim() : newId("ch");
    const now = nowIso();
    this.db
      .prepare(
        "INSERT INTO chat_channels (id, project_id, name, topic, channel_type, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, topic=excluded.topic, updated_at=excluded.updated_at"
      )
      .run(id, projectId, chan.name || "新频道", chan.topic || "", chan.channelType || "public", actor?.actorName || "本地开发者", now, now);
    const saved = this.listChannels(projectId).find((c) => c.id === id);
    this.emitChange(actor, projectId, null, "channel", id, "create", `创建频道 #${saved.name}`);
    return saved;
  }

  listChannelMessages(projectId, cid) {
    return this.db
      .prepare("SELECT * FROM chat_messages WHERE project_id = ? AND channel_id = ? ORDER BY created_at ASC")
      .all(projectId, cid)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        channelId: r.channel_id,
        authorId: r.author_id,
        authorName: r.author_name,
        authorType: r.author_type,
        body: r.body,
        linkedEntityType: r.linked_entity_type || null,
        linkedEntityId: r.linked_entity_id || null,
        createdAt: r.created_at,
      }));
  }

  sendChannelMessage(actor, projectId, cid, payload) {
    const id = newId("msg");
    const now = nowIso();
    this.db
      .prepare(
        "INSERT INTO chat_messages (id, project_id, channel_id, author_id, author_name, author_type, body, linked_entity_type, linked_entity_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
      )
      .run(id, projectId, cid, actor?.actorId || "local-dev", actor?.actorName || "本地开发者", actor?.actorType || "human", payload.body || "", payload.linkedEntityType || null, payload.linkedEntityId || null, now);
    const saved = {
      id,
      projectId,
      channelId: cid,
      authorId: actor?.actorId || "local-dev",
      authorName: actor?.actorName || "本地开发者",
      authorType: actor?.actorType || "human",
      body: payload.body || "",
      linkedEntityType: payload.linkedEntityType || null,
      linkedEntityId: payload.linkedEntityId || null,
      createdAt: now,
    };
    this.emitChange(actor, projectId, null, "chat_message", id, "create", `频道消息`);
    return saved;
  }

  listActivity(projectId, limit = 50, actorType) {
    let sql = "SELECT * FROM activity_events WHERE project_id = ?";
    const args = [projectId];
    if (actorType) {
      sql += " AND actor_type = ?";
      args.push(actorType);
    }
    sql += " ORDER BY created_at DESC LIMIT ?";
    args.push(Math.min(200, Math.max(1, Number(limit) || 50)));
    return this.db.prepare(sql).all(...args).map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      projectId: r.project_id,
      entityType: r.entity_type,
      entityId: r.entity_id,
      action: r.action,
      summary: r.summary,
      actorType: r.actor_type,
      actorId: r.actor_id,
      actorName: r.actor_name,
      agentRunId: r.agent_run_id || null,
      diffBeforeJson: r.diff_before_json || null,
      diffAfterJson: r.diff_after_json || null,
      createdAt: r.created_at,
    }));
  }

  undoAgentRun(actor, projectId, runId) {
    const events = this.db
      .prepare("SELECT * FROM activity_events WHERE project_id = ? AND agent_run_id = ? ORDER BY created_at DESC")
      .all(projectId, runId);
    let reverted = 0;
    const now = nowIso();
    for (const ev of events) {
      const before = safeJsonParse(ev.diff_before_json, null);
      if (ev.entity_type === "work_item") {
        if (before) this.upsertWorkItem(actor, projectId, before, { silent: true });
        else this.db.prepare("UPDATE work_items SET deleted_at = ? WHERE project_id = ? AND id = ?").run(now, projectId, ev.entity_id);
        reverted++;
      } else if (ev.entity_type === "prd_block" && before?.epicId) {
        this.upsertPrdBlock(actor, projectId, before.epicId, before, { silent: true });
        reverted++;
      } else if (ev.entity_type === "screen" && before?.epicId) {
        this.upsertScreen(actor, projectId, before.epicId, before, "撤销 Agent 变更", { silent: true });
        reverted++;
      }
    }
    this.emitChange(actor, projectId, null, "project", projectId, "undo", `撤销 Agent Run ${runId}（回滚 ${reverted} 项）`);
    return reverted;
  }

  listTrash(projectId) {
    const items = [];
    const tables = [
      ["work_item", "SELECT id, title, deleted_at FROM work_items WHERE project_id = ? AND deleted_at IS NOT NULL"],
      ["prd_block", "SELECT id, title, deleted_at FROM prd_blocks WHERE project_id = ? AND deleted_at IS NOT NULL"],
      ["screen", "SELECT id, title, deleted_at FROM screens WHERE project_id = ? AND deleted_at IS NOT NULL"],
      ["test_case", "SELECT id, title, deleted_at FROM test_cases WHERE project_id = ? AND deleted_at IS NOT NULL"],
      ["drive_node", "SELECT id, name AS title, deleted_at FROM drive_nodes WHERE project_id = ? AND deleted_at IS NOT NULL"],
      ["module", "SELECT id, name AS title, deleted_at FROM modules WHERE project_id = ? AND deleted_at IS NOT NULL"],
      ["cycle", "SELECT id, name AS title, deleted_at FROM cycles WHERE project_id = ? AND deleted_at IS NOT NULL"],
    ];
    for (const [entityType, sql] of tables) {
      for (const r of this.db.prepare(sql).all(projectId)) {
        items.push({ entityType, entityId: r.id, projectId, title: r.title, deletedAt: r.deleted_at });
      }
    }
    return items.sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)));
  }

  restoreTrash(actor, projectId, entityType, entityId) {
    const map = {
      work_item: "work_items",
      prd_block: "prd_blocks",
      screen: "screens",
      test_case: "test_cases",
      drive_node: "drive_nodes",
      module: "modules",
      cycle: "cycles",
      api_request: "api_requests",
      api_collection: "api_collections",
      test_suite: "test_suites",
      test_plan: "test_plans",
      test_scenario: "test_scenarios",
    };
    const tbl = map[entityType];
    if (!tbl) throw httpErr(400, `Unsupported trash entityType: ${entityType}`);
    this.db.prepare(`UPDATE ${tbl} SET deleted_at = NULL, updated_at = ? WHERE project_id = ? AND id = ?`).run(nowIso(), projectId, entityId);
    this.emitChange(actor, projectId, null, entityType, entityId, "restore", `从回收站恢复 ${entityType}:${entityId}`);
  }

  search(q, projectId, limit = 30) {
    const clean = String(q || "").trim();
    if (!clean) return [];
    const cap = Math.min(100, Math.max(1, Number(limit) || 30));
    const hits = [];
    try {
      const ftsQ = clean.replace(/["']/g, " ").trim();
      const sql = projectId
        ? "SELECT entity_type, entity_id, project_id, title, substr(body,1,160) AS snippet, updated_at FROM search_index WHERE project_id = ? AND search_index MATCH ? LIMIT ?"
        : "SELECT entity_type, entity_id, project_id, title, substr(body,1,160) AS snippet, updated_at FROM search_index WHERE search_index MATCH ? LIMIT ?";
      const rows = projectId ? this.db.prepare(sql).all(projectId, `"${ftsQ}"`, cap) : this.db.prepare(sql).all(`"${ftsQ}"`, cap);
      for (const r of rows) {
        hits.push({
          entityType: r.entity_type,
          entityId: r.entity_id,
          projectId: r.project_id,
          title: r.title,
          snippet: r.snippet || "",
          updatedAt: r.updated_at,
        });
      }
    } catch {
      // fallback to LIKE
    }
    if (hits.length === 0) {
      const like = `%${clean}%`;
      const sql = projectId
        ? "SELECT entity_type, entity_id, project_id, title, substr(body,1,160) AS snippet, updated_at FROM search_index WHERE project_id = ? AND (title LIKE ? OR body LIKE ?) LIMIT ?"
        : "SELECT entity_type, entity_id, project_id, title, substr(body,1,160) AS snippet, updated_at FROM search_index WHERE (title LIKE ? OR body LIKE ?) LIMIT ?";
      const rows = projectId ? this.db.prepare(sql).all(projectId, like, like, cap) : this.db.prepare(sql).all(like, like, cap);
      for (const r of rows) {
        hits.push({
          entityType: r.entity_type,
          entityId: r.entity_id,
          projectId: r.project_id,
          title: r.title,
          snippet: r.snippet || "",
          updatedAt: r.updated_at,
        });
      }
    }
    return hits;
  }

  myWork(actor) {
    const openWorkItems = this.db
      .prepare("SELECT * FROM work_items WHERE deleted_at IS NULL AND status NOT IN ('done','closed') ORDER BY updated_at DESC LIMIT 40")
      .all()
      .map((r) => this._rowToWorkItem(r));
    const pendingPrds = this.db
      .prepare("SELECT * FROM prd_blocks WHERE deleted_at IS NULL AND status IN ('draft','in_review','stale') ORDER BY updated_at DESC LIMIT 30")
      .all()
      .map((r) => this._rowToPrdBlock(r));
    const recentAgentActivity = this.db
      .prepare("SELECT * FROM activity_events ORDER BY created_at DESC LIMIT 25")
      .all()
      .map((r) => ({
        id: r.id,
        workspaceId: r.workspace_id,
        projectId: r.project_id,
        entityType: r.entity_type,
        entityId: r.entity_id,
        action: r.action,
        summary: r.summary,
        actorType: r.actor_type,
        actorId: r.actor_id,
        actorName: r.actor_name,
        agentRunId: r.agent_run_id || null,
        createdAt: r.created_at,
      }));
    const notifications = this.listNotifications(actor);
    return { openWorkItems, pendingPrds, recentAgentActivity, notifications };
  }

  listNotifications(actor) {
    return this.db
      .prepare("SELECT * FROM notifications WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50")
      .all(actor?.workspaceId || this.defaultWorkspaceId())
      .map((r) => ({
        id: r.id,
        workspaceId: r.workspace_id,
        projectId: r.project_id || null,
        recipientId: r.recipient_id,
        title: r.title,
        body: r.body,
        entityType: r.entity_type || null,
        entityId: r.entity_id || null,
        readAt: r.read_at || null,
        createdAt: r.created_at,
      }));
  }

  markNotificationsRead(actor, id) {
    const now = nowIso();
    if (id) {
      this.db.prepare("UPDATE notifications SET read_at = ? WHERE id = ?").run(now, id);
    } else {
      this.db
        .prepare("UPDATE notifications SET read_at = ? WHERE workspace_id = ? AND read_at IS NULL")
        .run(now, actor?.workspaceId || this.defaultWorkspaceId());
    }
  }

  generateTestCasesFromPrd(actor, projectId, epicId) {
    const ws = this.getWorkspace(projectId);
    const epic = ws.epics.find((e) => e.id === epicId);
    if (!epic) throw httpErr(404, `Epic not found: ${epicId}`);
    const derived = deriveTestCasesFromPrd(projectId, epicId, epic.prdBlocks, epic.testCases);
    const saved = derived.map((tc) => this.upsertTestCase(actor, projectId, tc, { silent: true }));
    if (saved.length > 0) {
      this.emitChange(actor, projectId, epicId, "test_case", epicId, "generate", `从 PRD 派生 ${saved.length} 条测试用例`);
    }
    return saved;
  }

  exportHandoffMarkdown(projectId, epicId) {
    const ws = this.getWorkspace(projectId);
    const eid = this.resolveEpicId(projectId, epicId);
    const epic = ws.epics.find((e) => e.id === eid);
    if (!epic) throw httpErr(404, `Epic not found: ${eid}`);
    return exportEpicHandoffMarkdown(ws.project, epic);
  }
}
