import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  evalJsonPath,
  evaluateAssertions,
  newId,
  nowIso,
  substituteVars,
} from "./logic.mjs";
import { httpErr, safeJsonParse } from "./repo.mjs";

export function attachRepoExtensions(repo, getLocalPort) {
  const db = repo.db;

  // =========================================================================
  // Local Workspaces & Backup
  // =========================================================================
  repo.listWorkspaces = () =>
    db
      .prepare("SELECT * FROM workspaces ORDER BY created_at ASC")
      .all()
      .map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        mode: "local",
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

  repo.createBackup = () => {
    const dir = path.join(repo.dataDir, "backups");
    fs.mkdirSync(dir, { recursive: true });
    const stamp = nowIso().replace(/[:.]/g, "-");
    const dest = path.join(dir, `studio-${stamp}.db`);
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch {
      // ignore
    }
    fs.copyFileSync(repo.dbPath, dest);
    return dest;
  };

  // =========================================================================
  // Apifox: Environments, Collections, Requests, Execute, Scenarios, Mock
  // =========================================================================
  repo.listApiEnvironments = (projectId) =>
    db
      .prepare("SELECT * FROM api_environments WHERE project_id = ? ORDER BY is_default DESC, created_at ASC")
      .all(projectId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        name: r.name,
        baseUrl: r.base_url || "",
        variables: safeJsonParse(r.variables_json, {}),
        isDefault: Boolean(r.is_default),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

  repo.upsertApiEnvironment = (actor, projectId, env) => {
    const now = nowIso();
    const id = env.id ? String(env.id).trim() : newId("env");
    const existing = db.prepare("SELECT created_at FROM api_environments WHERE id = ?").get(id);
    if (env.isDefault) {
      db.prepare("UPDATE api_environments SET is_default = 0 WHERE project_id = ?").run(projectId);
    }
    db.prepare(
      `INSERT INTO api_environments (id, project_id, name, base_url, variables_json, is_default, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, base_url=excluded.base_url, variables_json=excluded.variables_json, is_default=excluded.is_default, updated_at=excluded.updated_at`
    ).run(id, projectId, env.name || "默认环境", env.baseUrl || "", JSON.stringify(env.variables || {}), env.isDefault ? 1 : 0, existing?.created_at || now, now);
    const saved = repo.listApiEnvironments(projectId).find((e) => e.id === id);
    repo.emitChange(actor, projectId, null, "api_environment", id, "upsert", `保存环境「${saved.name}」`);
    return saved;
  };

  repo.deleteApiEnvironment = (actor, projectId, eid) => {
    db.prepare("DELETE FROM api_environments WHERE project_id = ? AND id = ?").run(projectId, eid);
    repo.emitChange(actor, projectId, null, "api_environment", eid, "delete", `删除环境 ${eid}`);
  };

  repo.listApiCollections = (projectId) =>
    db
      .prepare("SELECT * FROM api_collections WHERE project_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC")
      .all(projectId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        parentId: r.parent_id || null,
        name: r.name,
        description: r.description || "",
        sortOrder: Number(r.sort_order || 0),
        deletedAt: r.deleted_at || null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

  repo.upsertApiCollection = (actor, projectId, coll) => {
    const now = nowIso();
    const id = coll.id ? String(coll.id).trim() : newId("coll");
    const existing = db.prepare("SELECT created_at FROM api_collections WHERE id = ?").get(id);
    db.prepare(
      `INSERT INTO api_collections (id, project_id, parent_id, name, description, sort_order, deleted_at, created_at, updated_at)
       VALUES (?,?,?,?,?,?,NULL,?,?)
       ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id, name=excluded.name, description=excluded.description, sort_order=excluded.sort_order, deleted_at=NULL, updated_at=excluded.updated_at`
    ).run(id, projectId, coll.parentId || null, coll.name || "未命名目录", coll.description || "", Number(coll.sortOrder || 0), existing?.created_at || now, now);
    const saved = repo.listApiCollections(projectId).find((c) => c.id === id);
    repo.emitChange(actor, projectId, null, "api_collection", id, "upsert", `接口目录「${saved.name}」`);
    return saved;
  };

  repo.deleteApiCollection = (actor, projectId, cid) => {
    const now = nowIso();
    db.prepare("UPDATE api_collections SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(now, now, projectId, cid);
    repo.emitChange(actor, projectId, null, "api_collection", cid, "delete", `删除接口目录 ${cid}`);
  };

  const rowToApiReq = (r) => ({
    id: r.id,
    projectId: r.project_id,
    collectionId: r.collection_id || null,
    name: r.name,
    method: r.method || "GET",
    url: r.url || "",
    status: r.status || "developing",
    headers: safeJsonParse(r.headers_json, []),
    queryParams: safeJsonParse(r.query_params_json, []),
    bodyType: r.body_type || "none",
    bodyContent: r.body_content || "",
    assertions: safeJsonParse(r.assertions_json, []),
    extractors: safeJsonParse(r.extractors_json, []),
    mockEnabled: Boolean(r.mock_enabled),
    mockStatus: Number(r.mock_status || 200),
    mockBody: r.mock_body || "{}",
    description: r.description || "",
    linkedBlockId: r.linked_block_id || null,
    deletedAt: r.deleted_at || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  });

  repo.listApiRequests = (projectId) =>
    db
      .prepare("SELECT * FROM api_requests WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at ASC")
      .all(projectId)
      .map(rowToApiReq);

  repo.upsertApiRequest = (actor, projectId, req) => {
    const now = nowIso();
    const id = req.id ? String(req.id).trim() : newId("api");
    const existing = db.prepare("SELECT created_at FROM api_requests WHERE id = ?").get(id);
    const method = String(req.method || "GET").trim().toUpperCase() || "GET";
    db.prepare(
      `INSERT INTO api_requests (
         id, project_id, collection_id, name, method, url, status,
         headers_json, query_params_json, body_type, body_content,
         assertions_json, extractors_json, mock_enabled, mock_status, mock_body,
         description, linked_block_id, deleted_at, created_at, updated_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?)
       ON CONFLICT(id) DO UPDATE SET
         collection_id=excluded.collection_id, name=excluded.name, method=excluded.method,
         url=excluded.url, status=excluded.status, headers_json=excluded.headers_json,
         query_params_json=excluded.query_params_json, body_type=excluded.body_type,
         body_content=excluded.body_content, assertions_json=excluded.assertions_json,
         extractors_json=excluded.extractors_json, mock_enabled=excluded.mock_enabled,
         mock_status=excluded.mock_status, mock_body=excluded.mock_body,
         description=excluded.description, linked_block_id=excluded.linked_block_id,
         deleted_at=NULL, updated_at=excluded.updated_at`
    ).run(
      id,
      projectId,
      req.collectionId || null,
      req.name || `${method} ${req.url || "/"}`,
      method,
      req.url || "",
      req.status || "developing",
      JSON.stringify(req.headers || []),
      JSON.stringify(req.queryParams || []),
      req.bodyType || "none",
      req.bodyContent || "",
      JSON.stringify(req.assertions || []),
      JSON.stringify(req.extractors || []),
      req.mockEnabled ? 1 : 0,
      Number(req.mockStatus || 200),
      req.mockBody || "{}",
      req.description || "",
      req.linkedBlockId || null,
      existing?.created_at || now,
      now
    );
    const saved = rowToApiReq(db.prepare("SELECT * FROM api_requests WHERE id = ?").get(id));
    repo.emitChange(actor, projectId, null, "api_request", id, "upsert", `${saved.method} ${saved.url}`);
    return saved;
  };

  repo.deleteApiRequest = (actor, projectId, rid) => {
    const now = nowIso();
    db.prepare("UPDATE api_requests SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(now, now, projectId, rid);
    db.prepare("DELETE FROM test_case_api_links WHERE project_id = ? AND api_request_id = ?").run(projectId, rid);
    repo.emitChange(actor, projectId, null, "api_request", rid, "delete", `删除接口 ${rid}`);
  };

  repo.executeApiRequest = async (projectId, apiReq, environmentId, runtimeVars = {}, extraMeta = {}) => {
    const envs = repo.listApiEnvironments(projectId);
    const env = envs.find((e) => e.id === environmentId) || envs.find((e) => e.isDefault) || null;
    const localBase = `http://127.0.0.1:${getLocalPort()}`;
    const vars = {
      projectId,
      baseUrl: env?.baseUrl || localBase,
      ...(env?.variables || {}),
      ...runtimeVars,
    };

    let rawUrl = substituteVars(apiReq.url || "", vars).trim();
    if (!rawUrl) rawUrl = "/api/health";
    if (rawUrl.startsWith("/")) {
      const prefix = (vars.baseUrl || localBase).replace(/\/+$/, "");
      rawUrl = `${prefix}${rawUrl}`;
    } else if (!/^https?:\/\//i.test(rawUrl)) {
      const prefix = (vars.baseUrl || localBase).replace(/\/+$/, "");
      rawUrl = `${prefix}/${rawUrl}`;
    }

    const u = new URL(rawUrl);
    for (const qp of apiReq.queryParams || []) {
      if (qp.enabled === false || !qp.key) continue;
      u.searchParams.set(substituteVars(qp.key, vars), substituteVars(qp.value || "", vars));
    }

    const headers = {};
    for (const h of apiReq.headers || []) {
      if (h.enabled === false || !h.key) continue;
      headers[substituteVars(h.key, vars)] = substituteVars(h.value || "", vars);
    }

    const method = String(apiReq.method || "GET").toUpperCase();
    let body;
    if (!["GET", "HEAD"].includes(method) && apiReq.bodyType && apiReq.bodyType !== "none") {
      body = substituteVars(apiReq.bodyContent || "", vars);
      if (apiReq.bodyType === "json" && !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
        headers["Content-Type"] = "application/json";
      } else if (
        apiReq.bodyType === "form-urlencoded" &&
        !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")
      ) {
        headers["Content-Type"] = "application/x-www-form-urlencoded";
      }
    }

    const started = Date.now();
    try {
      const resp = await fetch(u.toString(), {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(20000),
      });
      const bodyText = await resp.text();
      const durationMs = Date.now() - started;
      const responseHeaders = {};
      resp.headers.forEach((v, k) => {
        responseHeaders[k] = v;
      });
      let bodyJson = null;
      try {
        bodyJson = JSON.parse(bodyText);
      } catch {
        bodyJson = null;
      }

      const extractedVars = {};
      for (const ext of apiReq.extractors || []) {
        if (ext.enabled === false || !ext.varName) continue;
        if (ext.source === "header") {
          const val = responseHeaders[String(ext.expression || "").toLowerCase()];
          if (val !== undefined) extractedVars[ext.varName] = String(val);
        } else {
          const jp = evalJsonPath(bodyJson, ext.expression);
          if (jp.found && jp.value !== undefined) {
            extractedVars[ext.varName] = typeof jp.value === "object" ? JSON.stringify(jp.value) : String(jp.value);
          }
        }
      }

      const assertions = evaluateAssertions(apiReq.assertions, {
        statusCode: resp.status,
        durationMs,
        bodyText,
        bodyJson,
      });
      const passed = assertions.length > 0 ? assertions.every((a) => a.passed) : resp.status >= 200 && resp.status < 400;

      return {
        stepName: extraMeta.stepName || apiReq.name || `${method} ${u.pathname}`,
        apiRequestId: apiReq.id || null,
        testCaseId: extraMeta.testCaseId || null,
        method,
        resolvedUrl: u.toString(),
        statusCode: resp.status,
        durationMs,
        responseSize: Buffer.byteLength(bodyText, "utf8"),
        responseHeaders,
        responseBody: bodyText.slice(0, 64 * 1024),
        assertions,
        extractedVars,
        passed,
        error: null,
      };
    } catch (e) {
      return {
        stepName: extraMeta.stepName || apiReq.name || `${method} ${u.pathname}`,
        apiRequestId: apiReq.id || null,
        testCaseId: extraMeta.testCaseId || null,
        method,
        resolvedUrl: u.toString(),
        statusCode: 0,
        durationMs: Date.now() - started,
        responseSize: 0,
        responseHeaders: {},
        responseBody: "",
        assertions: [],
        extractedVars: {},
        passed: false,
        error: String(e?.message || e),
      };
    }
  };

  repo.listTestScenarios = (projectId) =>
    db
      .prepare("SELECT * FROM test_scenarios WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at DESC")
      .all(projectId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        name: r.name,
        description: r.description || "",
        environmentId: r.environment_id || null,
        steps: safeJsonParse(r.steps_json, []),
        deletedAt: r.deleted_at || null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

  repo.upsertTestScenario = (actor, projectId, sc) => {
    const now = nowIso();
    const id = sc.id ? String(sc.id).trim() : newId("scen");
    const existing = db.prepare("SELECT created_at FROM test_scenarios WHERE id = ?").get(id);
    db.prepare(
      `INSERT INTO test_scenarios (id, project_id, name, description, environment_id, steps_json, deleted_at, created_at, updated_at)
       VALUES (?,?,?,?,?,?,NULL,?,?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description, environment_id=excluded.environment_id, steps_json=excluded.steps_json, deleted_at=NULL, updated_at=excluded.updated_at`
    ).run(id, projectId, sc.name || "自动化场景", sc.description || "", sc.environmentId || null, JSON.stringify(sc.steps || []), existing?.created_at || now, now);
    const saved = repo.listTestScenarios(projectId).find((s) => s.id === id);
    repo.emitChange(actor, projectId, null, "test_scenario", id, "upsert", `自动化场景「${saved.name}」`);
    return saved;
  };

  repo.deleteTestScenario = (actor, projectId, sid) => {
    const now = nowIso();
    db.prepare("UPDATE test_scenarios SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(now, now, projectId, sid);
    repo.emitChange(actor, projectId, null, "test_scenario", sid, "delete", `删除自动化场景 ${sid}`);
  };

  repo.listAutomationRuns = (projectId) =>
    db
      .prepare("SELECT * FROM automation_runs WHERE project_id = ? ORDER BY created_at DESC LIMIT 50")
      .all(projectId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        targetType: r.target_type,
        targetId: r.target_id,
        targetName: r.target_name,
        environmentId: r.environment_id || null,
        environmentName: r.environment_name || "",
        status: r.status,
        totalCount: Number(r.total_count || 0),
        passedCount: Number(r.passed_count || 0),
        failedCount: Number(r.failed_count || 0),
        durationMs: Number(r.duration_ms || 0),
        results: safeJsonParse(r.results_json, []),
        triggeredBy: r.triggered_by || "",
        createdAt: r.created_at,
      }));

  repo.runAutomation = async (actor, projectId, { targetType, targetId, environmentId }) => {
    const allReqs = repo.listApiRequests(projectId);
    const reqMap = new Map(allReqs.map((r) => [r.id, r]));
    const envs = repo.listApiEnvironments(projectId);
    const env = envs.find((e) => e.id === environmentId) || envs.find((e) => e.isDefault) || null;
    let targetName = targetId;
    const queue = [];

    if (targetType === "test_scenario") {
      const sc = repo.listTestScenarios(projectId).find((s) => s.id === targetId);
      if (!sc) throw httpErr(404, `Scenario not found: ${targetId}`);
      targetName = sc.name;
      for (const st of sc.steps || []) {
        if (st.enabled === false) continue;
        const r = reqMap.get(st.apiRequestId);
        if (r) queue.push({ apiReq: r, stepName: st.name || r.name });
      }
    } else if (targetType === "api_collection") {
      const coll = repo.listApiCollections(projectId).find((c) => c.id === targetId);
      targetName = coll?.name || targetId;
      for (const r of allReqs.filter((x) => x.collectionId === targetId)) {
        queue.push({ apiReq: r, stepName: r.name });
      }
    } else if (targetType === "test_case") {
      const tc = repo.listTestCases(projectId).find((c) => c.id === targetId);
      if (!tc) throw httpErr(404, `TestCase not found: ${targetId}`);
      targetName = tc.title;
      const r = tc.linkedApiRequestId ? reqMap.get(tc.linkedApiRequestId) : null;
      if (r) queue.push({ apiReq: r, stepName: tc.title, testCaseId: tc.id });
    } else if (targetType === "test_suite" || targetType === "test_plan") {
      let tcs = repo.listTestCases(projectId);
      if (targetType === "test_suite") {
        const suite = repo.listTestSuites(projectId).find((s) => s.id === targetId);
        targetName = suite?.name || targetId;
        tcs = tcs.filter((c) => c.suiteId === targetId);
      } else {
        const plan = repo.listTestPlans(projectId).find((p) => p.id === targetId);
        targetName = plan?.name || targetId;
        const set = new Set(plan?.testCaseIds || []);
        tcs = tcs.filter((c) => set.has(c.id));
      }
      for (const tc of tcs) {
        const r = tc.linkedApiRequestId ? reqMap.get(tc.linkedApiRequestId) : null;
        if (r) queue.push({ apiReq: r, stepName: tc.title, testCaseId: tc.id });
      }
    }

    const started = Date.now();
    const vars = {};
    const results = [];
    for (const item of queue) {
      const res = await repo.executeApiRequest(projectId, item.apiReq, env?.id, vars, {
        stepName: item.stepName,
        testCaseId: item.testCaseId,
      });
      Object.assign(vars, res.extractedVars || {});
      results.push(res);
      if (item.testCaseId) {
        db.prepare("UPDATE test_cases SET status = ?, last_runner = ?, last_run_at = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(
          res.passed ? "passed" : "failed",
          "Automation Runner",
          nowIso(),
          nowIso(),
          projectId,
          item.testCaseId
        );
      }
    }

    const passedCount = results.filter((r) => r.passed).length;
    const failedCount = results.length - passedCount;
    const id = newId("arun");
    const now = nowIso();
    const durationMs = Date.now() - started;
    const status = failedCount === 0 ? "passed" : "failed";
    db.prepare(
      `INSERT INTO automation_runs (
        id, project_id, target_type, target_id, target_name, environment_id, environment_name,
        status, total_count, passed_count, failed_count, duration_ms, results_json, triggered_by, created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id,
      projectId,
      targetType,
      targetId,
      targetName,
      env?.id || null,
      env?.name || "默认环境",
      status,
      results.length,
      passedCount,
      failedCount,
      durationMs,
      JSON.stringify(results),
      actor?.actorName || "本地开发者",
      now
    );
    const run = {
      id,
      projectId,
      targetType,
      targetId,
      targetName,
      environmentId: env?.id || null,
      environmentName: env?.name || "默认环境",
      status,
      totalCount: results.length,
      passedCount,
      failedCount,
      durationMs,
      results,
      triggeredBy: actor?.actorName || "本地开发者",
      createdAt: now,
    };
    repo.emitChange(actor, projectId, null, "automation_run", id, "run", `自动化执行 ${targetName}: ${passedCount}/${results.length}`);
    return run;
  };

  repo.matchMockRequest = (projectId, method, reqPath) => {
    const clean = `/${String(reqPath || "").replace(/^\/+/, "")}`;
    const m = String(method || "GET").toUpperCase();
    const reqs = repo.listApiRequests(projectId).filter((r) => r.mockEnabled);
    for (const r of reqs) {
      if (r.method.toUpperCase() !== m && r.method.toUpperCase() !== "ANY") continue;
      let p = String(r.url || "")
        .replace(/^\{\{baseUrl\}\}/, "")
        .replace(/^https?:\/\/[^/]+/, "")
        .replace(new RegExp(`^/?api/mock/${projectId}`), "");
      p = `/${p.replace(/^\/+/, "").split("?")[0]}`;
      if (p === clean || p.endsWith(clean) || clean.endsWith(p)) {
        return { status: r.mockStatus || 200, body: r.mockBody || "{}" };
      }
    }
    return null;
  };

  // =========================================================================
  // Project Drive, Versions, Shares, Attachments, Local Mounts
  // =========================================================================
  const rowToDriveNode = (r) => ({
    id: r.id,
    projectId: r.project_id,
    parentId: r.parent_id || null,
    ancestorPath: safeJsonParse(r.ancestor_path_json, []),
    nodeType: r.node_type,
    name: r.name,
    mountLocalPath: r.mount_local_path || null,
    currentVersionId: r.current_version_id || null,
    currentBlobSha256: r.current_blob_sha256 || null,
    versionCount: Number(r.version_count || 0),
    mimeType: r.mime_type || "application/octet-stream",
    sizeBytes: Number(r.size_bytes || 0),
    createdBy: r.created_by || "",
    version: Number(r.version || 1),
    deletedAt: r.deleted_at || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  });

  repo.listDrive = (projectId, parentId) => {
    const rows =
      parentId === undefined
        ? db
            .prepare("SELECT * FROM drive_nodes WHERE project_id = ? AND deleted_at IS NULL ORDER BY node_type DESC, name ASC")
            .all(projectId)
        : parentId
          ? db
              .prepare("SELECT * FROM drive_nodes WHERE project_id = ? AND parent_id = ? AND deleted_at IS NULL ORDER BY node_type DESC, name ASC")
              .all(projectId, parentId)
          : db
              .prepare("SELECT * FROM drive_nodes WHERE project_id = ? AND parent_id IS NULL AND deleted_at IS NULL ORDER BY node_type DESC, name ASC")
              .all(projectId);
    return rows.map(rowToDriveNode);
  };

  repo._computeAncestors = (projectId, parentId) => {
    if (!parentId) return [];
    const parent = db.prepare("SELECT id, ancestor_path_json FROM drive_nodes WHERE project_id = ? AND id = ?").get(projectId, parentId);
    if (!parent) return [];
    return [...safeJsonParse(parent.ancestor_path_json, []), parent.id];
  };

  repo.createDriveFolder = (actor, projectId, name, parentId = null) => {
    const id = newId("drv");
    const now = nowIso();
    const ancestors = repo._computeAncestors(projectId, parentId);
    db.prepare(
      `INSERT INTO drive_nodes (id, project_id, parent_id, ancestor_path_json, node_type, name, version_count, mime_type, size_bytes, created_by, version, created_at, updated_at)
       VALUES (?,?,?,?,'folder',?,0,'inode/directory',0,?,1,?,?)`
    ).run(id, projectId, parentId || null, JSON.stringify(ancestors), name || "新建文件夹", actor?.actorName || "本地开发者", now, now);
    const node = rowToDriveNode(db.prepare("SELECT * FROM drive_nodes WHERE id = ?").get(id));
    repo.emitChange(actor, projectId, null, "drive_node", id, "create", `新建网盘文件夹「${node.name}」`);
    return node;
  };

  repo.mountLocalDir = (actor, projectId, name, localPath, parentId = null) => {
    const abs = path.resolve(String(localPath || "").trim());
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
      throw httpErr(400, `本地目录不存在: ${abs}`);
    }
    const id = newId("mnt");
    const now = nowIso();
    const ancestors = repo._computeAncestors(projectId, parentId);
    db.prepare(
      `INSERT INTO drive_nodes (id, project_id, parent_id, ancestor_path_json, node_type, name, mount_local_path, version_count, mime_type, size_bytes, created_by, version, created_at, updated_at)
       VALUES (?,?,?,?,'mount',?,?,0,'inode/directory',0,?,1,?,?)`
    ).run(id, projectId, parentId || null, JSON.stringify(ancestors), name || path.basename(abs), abs, actor?.actorName || "本地开发者", now, now);
    const node = rowToDriveNode(db.prepare("SELECT * FROM drive_nodes WHERE id = ?").get(id));
    repo.emitChange(actor, projectId, null, "drive_node", id, "mount", `挂载本地目录「${node.name}」`);
    return node;
  };

  repo._resolveMountedPath = (projectId, nid, subPath = "") => {
    const row = db.prepare("SELECT * FROM drive_nodes WHERE project_id = ? AND id = ? AND node_type = 'mount' AND deleted_at IS NULL").get(projectId, nid);
    if (!row || !row.mount_local_path) throw httpErr(404, `Mount not found: ${nid}`);
    const root = fs.realpathSync(row.mount_local_path);
    const cleanSub = String(subPath || "").replace(/^\/+/, "");
    if (cleanSub.includes("..")) throw httpErr(400, "Invalid path");
    const target = path.resolve(root, cleanSub);
    if (target !== root && !target.startsWith(root + path.sep)) throw httpErr(403, "Path escapes mount root");
    return { root, target };
  };

  repo.listMountedDir = (projectId, nid, subPath = "") => {
    const { root, target } = repo._resolveMountedPath(projectId, nid, subPath);
    if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) throw httpErr(404, "Directory not found");
    return fs
      .readdirSync(target, { withFileTypes: true })
      .filter((e) => !e.name.startsWith(".git"))
      .slice(0, 500)
      .map((e) => {
        const full = path.join(target, e.name);
        let sizeBytes = 0;
        try {
          if (e.isFile()) sizeBytes = fs.statSync(full).size;
        } catch {
          // ignore
        }
        return {
          name: e.name,
          isDir: e.isDirectory(),
          sizeBytes,
          path: path.relative(root, full).replace(/\\/g, "/"),
        };
      })
      .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
  };

  repo.readMountedFile = (projectId, nid, subPath) => {
    const { target } = repo._resolveMountedPath(projectId, nid, subPath);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) throw httpErr(404, "File not found");
    return { bytes: fs.readFileSync(target), filename: path.basename(target) };
  };

  repo.uploadDriveFile = (actor, projectId, { filename, bytes, mimeType, parentId = null, note = "" }) => {
    const cleanName = path.basename(String(filename || "untitled.bin").trim()) || "untitled.bin";
    const blob = repo.blobs.put(bytes, mimeType || "application/octet-stream");
    const now = nowIso();
    const existing = parentId
      ? db
          .prepare("SELECT * FROM drive_nodes WHERE project_id = ? AND parent_id = ? AND name = ? AND node_type = 'file' AND deleted_at IS NULL")
          .get(projectId, parentId, cleanName)
      : db
          .prepare("SELECT * FROM drive_nodes WHERE project_id = ? AND parent_id IS NULL AND name = ? AND node_type = 'file' AND deleted_at IS NULL")
          .get(projectId, cleanName);

    const nodeId = existing?.id || newId("drv");
    const versionNo = existing ? Number(existing.version_count || 0) + 1 : 1;
    const versionId = newId("ver");
    const ancestors = repo._computeAncestors(projectId, parentId);

    db.prepare(
      `INSERT INTO drive_file_versions (id, node_id, project_id, version_no, blob_sha256, size_bytes, mime_type, note, created_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).run(versionId, nodeId, projectId, versionNo, blob.sha256, blob.sizeBytes, blob.mimeType, note || `v${versionNo}`, actor?.actorName || "本地开发者", now);

    if (existing) {
      db.prepare(
        `UPDATE drive_nodes SET current_version_id=?, current_blob_sha256=?, version_count=?, mime_type=?, size_bytes=?, version=version+1, updated_at=? WHERE id=?`
      ).run(versionId, blob.sha256, versionNo, blob.mimeType, blob.sizeBytes, now, nodeId);
    } else {
      db.prepare(
        `INSERT INTO drive_nodes (id, project_id, parent_id, ancestor_path_json, node_type, name, current_version_id, current_blob_sha256, version_count, mime_type, size_bytes, created_by, version, created_at, updated_at)
         VALUES (?,?,?,?,'file',?,?,?,?,?,?,?,1,?,?)`
      ).run(nodeId, projectId, parentId || null, JSON.stringify(ancestors), cleanName, versionId, blob.sha256, versionNo, blob.mimeType, blob.sizeBytes, actor?.actorName || "本地开发者", now, now);
    }

    const node = rowToDriveNode(db.prepare("SELECT * FROM drive_nodes WHERE id = ?").get(nodeId));
    const version = {
      id: versionId,
      nodeId,
      projectId,
      versionNo,
      blobSha256: blob.sha256,
      sizeBytes: blob.sizeBytes,
      mimeType: blob.mimeType,
      note: note || `v${versionNo}`,
      createdBy: actor?.actorName || "本地开发者",
      createdAt: now,
    };
    repo.upsertSearchIndex("drive_node", nodeId, projectId, cleanName, `${blob.mimeType} ${note}`);
    repo.emitChange(actor, projectId, null, "drive_node", nodeId, "upload", `上传网盘文件「${cleanName}」(v${versionNo})`);
    return { node, version };
  };

  repo.listDriveVersions = (projectId, nid) =>
    db
      .prepare("SELECT * FROM drive_file_versions WHERE project_id = ? AND node_id = ? ORDER BY version_no DESC")
      .all(projectId, nid)
      .map((r) => ({
        id: r.id,
        nodeId: r.node_id,
        projectId: r.project_id,
        versionNo: Number(r.version_no),
        blobSha256: r.blob_sha256,
        sizeBytes: Number(r.size_bytes),
        mimeType: r.mime_type,
        note: r.note || "",
        createdBy: r.created_by || "",
        createdAt: r.created_at,
      }));

  repo.rollbackDriveVersion = (actor, projectId, nid, versionId) => {
    const ver = db.prepare("SELECT * FROM drive_file_versions WHERE project_id = ? AND node_id = ? AND id = ?").get(projectId, nid, versionId);
    if (!ver) throw httpErr(404, `Drive version not found: ${versionId}`);
    const now = nowIso();
    db.prepare(
      "UPDATE drive_nodes SET current_version_id=?, current_blob_sha256=?, mime_type=?, size_bytes=?, version=version+1, updated_at=? WHERE id=?"
    ).run(ver.id, ver.blob_sha256, ver.mime_type, ver.size_bytes, now, nid);
    const node = rowToDriveNode(db.prepare("SELECT * FROM drive_nodes WHERE id = ?").get(nid));
    repo.emitChange(actor, projectId, null, "drive_node", nid, "rollback", `回滚文件「${node.name}」至 v${ver.version_no}`);
    return node;
  };

  repo.renameOrMoveDriveNode = (actor, projectId, nid, { name, parentId }) => {
    const cur = db.prepare("SELECT * FROM drive_nodes WHERE project_id = ? AND id = ? AND deleted_at IS NULL").get(projectId, nid);
    if (!cur) throw httpErr(404, `Drive node not found: ${nid}`);
    const nextParent = parentId !== undefined ? parentId || null : cur.parent_id;
    const ancestors = repo._computeAncestors(projectId, nextParent);
    const now = nowIso();
    db.prepare("UPDATE drive_nodes SET name=?, parent_id=?, ancestor_path_json=?, version=version+1, updated_at=? WHERE id=?").run(
      name !== undefined ? name : cur.name,
      nextParent,
      JSON.stringify(ancestors),
      now,
      nid
    );
    const node = rowToDriveNode(db.prepare("SELECT * FROM drive_nodes WHERE id = ?").get(nid));
    repo.emitChange(actor, projectId, null, "drive_node", nid, "update", `更新网盘条目「${node.name}」`);
    return node;
  };

  repo.deleteDriveNode = (actor, projectId, nid) => {
    const now = nowIso();
    db.prepare("UPDATE drive_nodes SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(now, now, projectId, nid);
    repo.deleteSearchIndex("drive_node", nid, projectId);
    repo.emitChange(actor, projectId, null, "drive_node", nid, "delete", `删除网盘条目 ${nid}`);
  };

  repo.sendDriveToCanvas = (actor, projectId, nid, epicId) => {
    const node = db.prepare("SELECT * FROM drive_nodes WHERE project_id = ? AND id = ? AND deleted_at IS NULL").get(projectId, nid);
    if (!node || !node.current_blob_sha256) throw httpErr(404, `Drive file not found: ${nid}`);
    const eid = repo.resolveEpicId(projectId, epicId);
    const isHtml = (node.mime_type || "").includes("html") || /\.html?$/i.test(node.name);
    const screen = repo.upsertScreen(
      actor,
      projectId,
      eid,
      {
        id: newId("scr"),
        title: node.name.replace(/\.[^.]+$/, ""),
        route: `/${node.name.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase()}`,
        viewport: "mobile",
        template: isHtml ? "live-html" : "image-mockup",
        summary: `来自项目网盘：${node.name}`,
        htmlBlobSha256: isHtml ? node.current_blob_sha256 : null,
        imageBlobSha256: isHtml ? null : node.current_blob_sha256,
      },
      `从网盘 ${node.name} 导入`
    );
    return { screen, epicId: eid };
  };

  repo.createDriveShare = (actor, projectId, nid, passcode = null, expiresHours = 72) => {
    const id = newId("shr");
    const token = crypto.randomBytes(16).toString("hex");
    const now = nowIso();
    const passcodeHash = passcode ? crypto.createHash("sha256").update(String(passcode)).digest("hex") : null;
    const expiresAt = expiresHours ? new Date(Date.now() + Number(expiresHours) * 3600_000).toISOString() : null;
    db.prepare(
      "INSERT INTO drive_share_links (id, node_id, project_id, token, passcode_hash, expires_at, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)"
    ).run(id, nid, projectId, token, passcodeHash, expiresAt, actor?.actorName || "本地开发者", now);
    return {
      id,
      nodeId: nid,
      projectId,
      token,
      hasPasscode: Boolean(passcodeHash),
      expiresAt,
      createdBy: actor?.actorName || "本地开发者",
      createdAt: now,
    };
  };

  repo.getDriveShareByToken = (token, passcode) => {
    const link = db.prepare("SELECT * FROM drive_share_links WHERE token = ?").get(token);
    if (!link) throw httpErr(404, "Share link not found");
    if (link.expires_at && new Date(link.expires_at) < new Date()) throw httpErr(410, "Share link expired");
    if (link.passcode_hash) {
      const hash = passcode ? crypto.createHash("sha256").update(String(passcode)).digest("hex") : "";
      if (hash !== link.passcode_hash) throw httpErr(403, "Invalid share passcode");
    }
    const node = db.prepare("SELECT * FROM drive_nodes WHERE id = ? AND deleted_at IS NULL").get(link.node_id);
    if (!node) throw httpErr(404, "Shared file no longer exists");
    return { link, node: rowToDriveNode(node) };
  };

  repo.listAttachments = (projectId, entityType, entityId) =>
    db
      .prepare(
        `SELECT a.*, d.name AS drive_node_name, d.mime_type, d.current_blob_sha256
         FROM entity_attachments a LEFT JOIN drive_nodes d ON d.id = a.drive_node_id
         WHERE a.project_id = ? AND a.entity_type = ? AND a.entity_id = ? ORDER BY a.created_at DESC`
      )
      .all(projectId, entityType, entityId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        entityType: r.entity_type,
        entityId: r.entity_id,
        driveNodeId: r.drive_node_id,
        driveNodeName: r.drive_node_name || r.drive_node_id,
        mimeType: r.mime_type || "application/octet-stream",
        blobSha256: r.current_blob_sha256 || null,
        createdBy: r.created_by || "",
        createdAt: r.created_at,
      }));

  repo.listDriveReferences = (projectId, nid) =>
    db
      .prepare(
        `SELECT a.*, d.name AS drive_node_name, d.mime_type, d.current_blob_sha256
         FROM entity_attachments a LEFT JOIN drive_nodes d ON d.id = a.drive_node_id
         WHERE a.project_id = ? AND a.drive_node_id = ? ORDER BY a.created_at DESC`
      )
      .all(projectId, nid)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        entityType: r.entity_type,
        entityId: r.entity_id,
        driveNodeId: r.drive_node_id,
        driveNodeName: r.drive_node_name || r.drive_node_id,
        mimeType: r.mime_type || "application/octet-stream",
        blobSha256: r.current_blob_sha256 || null,
        createdBy: r.created_by || "",
        createdAt: r.created_at,
      }));

  repo.addAttachment = (actor, projectId, entityType, entityId, driveNodeId) => {
    const id = newId("att");
    const now = nowIso();
    db.prepare(
      "INSERT OR IGNORE INTO entity_attachments (id, project_id, entity_type, entity_id, drive_node_id, created_by, created_at) VALUES (?,?,?,?,?,?,?)"
    ).run(id, projectId, entityType, entityId, driveNodeId, actor?.actorName || "本地开发者", now);
    return repo.listAttachments(projectId, entityType, entityId).find((a) => a.driveNodeId === driveNodeId);
  };

  // =========================================================================
  // Meetings
  // =========================================================================
  repo.listMeetingRooms = (projectId) =>
    db
      .prepare("SELECT * FROM meeting_rooms WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at ASC")
      .all(projectId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        name: r.name,
        roomType: r.room_type || "video",
        access: r.access || "open",
        provider: r.provider || "mesh",
        autoRecord: Boolean(r.auto_record),
        autoTranscribe: Boolean(r.auto_transcribe),
        activeScreenId: r.active_screen_id || null,
        createdBy: r.created_by || "",
        deletedAt: r.deleted_at || null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

  repo.upsertMeetingRoom = (actor, projectId, room) => {
    const now = nowIso();
    const id = room.id ? String(room.id).trim() : newId("room");
    const existing = db.prepare("SELECT created_at FROM meeting_rooms WHERE id = ?").get(id);
    db.prepare(
      `INSERT INTO meeting_rooms (id, project_id, name, room_type, access, provider, auto_record, auto_transcribe, active_screen_id, created_by, deleted_at, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,NULL,?,?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, room_type=excluded.room_type, access=excluded.access, provider=excluded.provider, auto_record=excluded.auto_record, auto_transcribe=excluded.auto_transcribe, active_screen_id=excluded.active_screen_id, deleted_at=NULL, updated_at=excluded.updated_at`
    ).run(
      id,
      projectId,
      room.name || "评审会议室",
      room.roomType || "video",
      room.access || "open",
      room.provider || "mesh",
      room.autoRecord ? 1 : 0,
      room.autoTranscribe ? 1 : 0,
      room.activeScreenId || null,
      actor?.actorName || "本地开发者",
      existing?.created_at || now,
      now
    );
    const saved = repo.listMeetingRooms(projectId).find((m) => m.id === id);
    repo.emitChange(actor, projectId, null, "meeting_room", id, "upsert", `会议室「${saved.name}」`);
    return saved;
  };

  repo.listMeetingNotes = (projectId, roomId) => {
    const rows = roomId
      ? db.prepare("SELECT * FROM meeting_notes WHERE project_id = ? AND room_id = ? ORDER BY updated_at DESC").all(projectId, roomId)
      : db.prepare("SELECT * FROM meeting_notes WHERE project_id = ? ORDER BY updated_at DESC").all(projectId);
    return rows.map((r) => ({
      id: r.id,
      roomId: r.room_id,
      projectId: r.project_id,
      title: r.title,
      transcript: r.transcript || "",
      summary: r.summary || "",
      actionItems: safeJsonParse(r.action_items_json, []),
      recordingNodeId: r.recording_node_id || null,
      createdBy: r.created_by || "",
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  };

  repo.saveMeetingNote = (actor, projectId, note) => {
    const now = nowIso();
    const id = note.id ? String(note.id).trim() : newId("mnote");
    const existing = db.prepare("SELECT created_at FROM meeting_notes WHERE id = ?").get(id);
    const roomId = note.roomId || repo.listMeetingRooms(projectId)[0]?.id || "room-default";
    db.prepare(
      `INSERT INTO meeting_notes (id, room_id, project_id, title, transcript, summary, action_items_json, recording_node_id, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET title=excluded.title, transcript=excluded.transcript, summary=excluded.summary, action_items_json=excluded.action_items_json, recording_node_id=excluded.recording_node_id, updated_at=excluded.updated_at`
    ).run(
      id,
      roomId,
      projectId,
      note.title || "会议纪要",
      note.transcript || "",
      note.summary || "",
      JSON.stringify(note.actionItems || []),
      note.recordingNodeId || null,
      actor?.actorName || "本地开发者",
      existing?.created_at || now,
      now
    );
    const saved = repo.listMeetingNotes(projectId).find((n) => n.id === id);
    repo.upsertSearchIndex("meeting_note", id, projectId, saved.title, `${saved.summary} ${saved.transcript}`);
    repo.emitChange(actor, projectId, null, "meeting_note", id, "upsert", `保存会议纪要「${saved.title}」`);
    return saved;
  };

  // =========================================================================
  // Git Status & Project Bundle Export/Import
  // =========================================================================
  repo.gitStatus = (projectId) => {
    const ws = repo.getWorkspace(projectId);
    const repoPath = String(ws.project.repoPath || "").trim();
    if (!repoPath || !fs.existsSync(repoPath)) {
      return { available: false, repoPath, branch: null, dirtyFiles: [], recentCommits: [], error: repoPath ? "目录不存在" : "尚未绑定本地代码仓路径" };
    }
    try {
      const branch = execFileSync("git", ["-C", repoPath, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8", timeout: 4000 }).trim();
      const porcelain = execFileSync("git", ["-C", repoPath, "status", "--porcelain"], { encoding: "utf8", timeout: 4000 });
      const dirtyFiles = porcelain.split(/\r?\n/).filter(Boolean).slice(0, 60);
      const logRaw = execFileSync("git", ["-C", repoPath, "log", "-n", "12", "--pretty=format:%h%x09%s%x09%cI%x09%an"], { encoding: "utf8", timeout: 4000 });
      const recentCommits = logRaw
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          const [hash, subject, at, author] = line.split("\t");
          return { hash: hash || "", subject: subject || "", at: at || "", author: author || "" };
        });
      return { available: true, repoPath, branch, dirtyFiles, recentCommits, error: null };
    } catch (e) {
      return { available: false, repoPath, branch: null, dirtyFiles: [], recentCommits: [], error: String(e?.message || e) };
    }
  };

  repo.exportProjectBundle = (projectId) => {
    const ws = repo.getWorkspace(projectId);
    const payload = {
      format: "astmora-studio-bundle-v2",
      exportedAt: nowIso(),
      workspace: ws,
      workItems: repo.listWorkItems(projectId),
      cycles: repo.listCycles(projectId),
      modules: repo.listModules(projectId),
      intake: repo.listIntake(projectId),
      apiEnvironments: repo.listApiEnvironments(projectId),
      apiCollections: repo.listApiCollections(projectId),
      apiRequests: repo.listApiRequests(projectId),
      testSuites: repo.listTestSuites(projectId),
      testPlans: repo.listTestPlans(projectId),
      testScenarios: repo.listTestScenarios(projectId),
    };
    return zlib.gzipSync(Buffer.from(JSON.stringify(payload, null, 2), "utf8"));
  };

  repo.importProjectBundle = (actor, rawBuf) => {
    let text;
    try {
      text = zlib.gunzipSync(rawBuf).toString("utf8");
    } catch {
      text = rawBuf.toString("utf8");
    }
    const parsed = JSON.parse(text);
    const ws = parsed.workspace || parsed;
    if (!ws?.project?.name) throw httpErr(400, "Invalid bundle payload");
    const created = repo.createProject(actor, {
      id: ws.project.id,
      name: ws.project.name,
      tagline: ws.project.tagline,
      platform: ws.project.platform,
      repoPath: ws.project.repoPath,
      astmoraProjectId: ws.project.astmoraProjectId,
      brandColor: ws.project.tokens?.brandColor,
    });
    const pid = created.project.id;
    for (const epic of ws.epics || []) repo.saveEpic(actor, pid, epic);
    for (const m of parsed.modules || []) repo.upsertModule(actor, pid, m);
    for (const c of parsed.cycles || []) repo.upsertCycle(actor, pid, c);
    for (const w of parsed.workItems || []) repo.upsertWorkItem(actor, pid, w, { silent: true });
    return repo.getWorkspace(pid).project;
  };
}
