import fs from "node:fs";
import path from "node:path";
import { nowIso } from "./logic.mjs";
import { dispatchStudioTool, handleMcpJsonRpc, MCP_TOOLS } from "./mcp.mjs";
import { httpErr } from "./repo.mjs";

const MIME_BY_EXT = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".pdf": "application/pdf",
  ".webm": "video/webm",
  ".mp4": "video/mp4",
  ".mp3": "audio/mpeg",
};

function guessMime(filePath) {
  const ext = path.extname(String(filePath || "")).toLowerCase();
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
  });
  res.end(body);
}

function readRawBody(req, maxBytes = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(httpErr(413, "Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJsonBody(req) {
  const buf = await readRawBody(req, 16 * 1024 * 1024);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch (e) {
    throw httpErr(400, `Invalid JSON body: ${e.message}`);
  }
}

function parseMultipart(buf, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(String(contentType || ""));
  if (!m) throw httpErr(400, "Missing multipart boundary");
  const boundary = `--${m[1] || m[2]}`;
  const bBuf = Buffer.from(boundary);
  const fields = {};
  const files = [];

  let pos = buf.indexOf(bBuf);
  while (pos >= 0) {
    const partStart = pos + bBuf.length;
    if (buf.slice(partStart, partStart + 2).toString() === "--") break;
    let headerStart = partStart;
    if (buf[headerStart] === 13 && buf[headerStart + 1] === 10) headerStart += 2;
    const headerEnd = buf.indexOf(Buffer.from("\r\n\r\n"), headerStart);
    if (headerEnd < 0) break;
    const nextPos = buf.indexOf(bBuf, headerEnd + 4);
    if (nextPos < 0) break;
    let bodyEnd = nextPos;
    if (buf[bodyEnd - 2] === 13 && buf[bodyEnd - 1] === 10) bodyEnd -= 2;

    const headerText = buf.slice(headerStart, headerEnd).toString("utf8");
    const partBody = buf.slice(headerEnd + 4, bodyEnd);
    const disp = /content-disposition:\s*[^\r\n]+/i.exec(headerText)?.[0] || "";
    const name = /name="([^"]+)"/i.exec(disp)?.[1] || "";
    const filename = /filename="([^"]*)"/i.exec(disp)?.[1];
    const partMime = /content-type:\s*([^\r\n;]+)/i.exec(headerText)?.[1]?.trim() || "application/octet-stream";

    if (filename !== undefined) {
      files.push({ fieldName: name, filename, mimeType: partMime, bytes: partBody });
    } else if (name) {
      fields[name] = partBody.toString("utf8");
    }
    pos = nextPos;
  }
  return { fields, files };
}

function matchPath(pattern, pathname) {
  const pParts = pattern.split("/").filter(Boolean);
  const uParts = pathname.split("/").filter(Boolean);
  const params = {};
  for (let i = 0; i < pParts.length; i++) {
    const pp = pParts[i];
    if (pp.startsWith("*")) {
      params[pp.slice(1)] = uParts.slice(i).map(decodeURIComponent).join("/");
      return params;
    }
    if (i >= uParts.length) return null;
    if (pp.startsWith(":")) {
      params[pp.slice(1)] = decodeURIComponent(uParts[i]);
    } else if (pp !== uParts[i]) {
      return null;
    }
  }
  return uParts.length === pParts.length ? params : null;
}

export function createRequestHandler({ repo, staticDir }) {
  const staticRoot = staticDir && fs.existsSync(staticDir) ? fs.realpathSync(staticDir) : null;

  const serveStatic = (req, res, pathname) => {
    if (!staticRoot) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Astmora Studio static UI not found.");
      return;
    }
    let rel = pathname.replace(/^\/+/, "");
    if (!rel) rel = "index.html";
    if (rel.includes("..")) {
      res.writeHead(400);
      res.end("Bad path");
      return;
    }
    const candidate = path.resolve(staticRoot, rel);
    const tryFile = (filePath, cache) => {
      if (!filePath.startsWith(staticRoot)) return false;
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return false;
      const bytes = fs.readFileSync(filePath);
      res.writeHead(200, {
        "Content-Type": guessMime(filePath),
        "Cache-Control": cache,
      });
      res.end(bytes);
      return true;
    };
    const cache = rel === "index.html" ? "no-cache" : rel.startsWith("assets/") ? "public, max-age=31536000, immutable" : "public, max-age=300";
    if (tryFile(candidate, cache)) return;
    if (!rel.startsWith("assets/") && tryFile(path.join(staticRoot, "index.html"), "no-cache")) return;
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  };

  return async function handleRequest(req, res) {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      });
      res.end();
      return;
    }

    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    const pathname = url.pathname;
    const method = (req.method || "GET").toUpperCase();
    const wsHeader = req.headers["x-studio-workspace"];
    const actor = repo.localActor(typeof wsHeader === "string" && wsHeader.trim() ? wsHeader.trim() : undefined);
    const resolvePid = (raw) => repo.resolveProjectId(actor.workspaceId, raw);

    try {
      let m;

      // ---- Well-known / Health / SSE / MCP / RPC ----
      if (method === "GET" && pathname === "/.well-known/astmora-plugin.json") {
        const base = `http://${req.headers.host || "127.0.0.1"}`;
        return sendJson(res, 200, {
          schema_version: 1,
          id: "astmora-studio",
          name: "Astmora Studio",
          version: "2.0.0",
          category: "product",
          description: `AI 时代全流程产研协作工作台（${MCP_TOOLS.length} 个 MCP 工具）`,
          icon: "folder-kanban",
          health_url: "/api/health",
          mcp_url: "/api/mcp",
          rpc_url: "/api/rpc",
          ui_url: `${base}/?embed=1`,
          auth_type: "none",
          capabilities: ["ui", "tools", "prompt"],
        });
      }

      if (method === "GET" && (pathname === "/api/health" || pathname === "/health")) {
        const projects = repo.listProjectSummaries(actor.workspaceId);
        const totalEpics = projects.reduce((s, p) => s + p.epicCount, 0);
        return sendJson(res, 200, {
          ok: true,
          status: "online",
          service: "astmora-studio",
          version: "2.0.0",
          mode: "local",
          dbBackend: "sqlite-node",
          blobBackend: repo.blobs.backendName(),
          architecture: "plugin-managed-local-v2",
          summary: `Astmora Studio v2.0 本地模式（${projects.length} 个项目 · ${totalEpics} 个迭代 · ${MCP_TOOLS.length} 个 MCP 工具）`,
          project_count: projects.length,
          epic_count: totalEpics,
          mcp_tool_count: MCP_TOOLS.length,
          timestamp: nowIso(),
        });
      }

      if (method === "GET" && pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "Access-Control-Allow-Origin": "*",
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, timestamp: nowIso() })}\n\n`);
        const onChange = (ev) => {
          try {
            res.write(`event: studio_change\ndata: ${JSON.stringify(ev)}\n\n`);
          } catch {
            // ignore
          }
        };
        repo.events.on("change", onChange);
        const timer = setInterval(() => {
          try {
            res.write(": keepalive\n\n");
          } catch {
            // ignore
          }
        }, 20000);
        req.on("close", () => {
          clearInterval(timer);
          repo.events.off("change", onChange);
        });
        return;
      }

      if (method === "GET" && (pathname === "/api/mcp" || pathname === "/mcp")) {
        return sendJson(res, 200, {
          protocol: "mcp-http-jsonrpc",
          service: "astmora-studio",
          version: "2.0.0",
          tool_count: MCP_TOOLS.length,
          tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
        });
      }

      if (method === "POST" && (pathname === "/api/mcp" || pathname === "/mcp")) {
        const body = await readJsonBody(req);
        const out = await handleMcpJsonRpc(repo, actor, body);
        if (out.status === 202) {
          res.writeHead(202);
          res.end();
          return;
        }
        return sendJson(res, out.status, out.body);
      }

      if (method === "POST" && (pathname === "/api/rpc" || pathname === "/rpc")) {
        const body = await readJsonBody(req);
        const rpcMethod = String(body.method || "").trim();
        const params = body.params || {};
        if (rpcMethod === "health" || rpcMethod === "ping") {
          return sendJson(res, 200, { ok: true, result: { status: "online", tools: MCP_TOOLS.length } });
        }
        const toolName = rpcMethod.startsWith("studio_") ? rpcMethod : `studio_${rpcMethod}`;
        const result = await dispatchStudioTool(repo, actor, toolName, params);
        return sendJson(res, 200, { ok: true, result });
      }

      // ---- Mock Gateway ----
      if ((m = matchPath("/api/mock/:pid/*rest", pathname))) {
        const pid = resolvePid(m.pid);
        const matched = repo.matchMockRequest(pid, method, m.rest);
        if (!matched) throw httpErr(404, `Mock 未命中或未开启: ${method} /${m.rest}`);
        const trimmed = String(matched.body || "").trimStart();
        const ct = trimmed.startsWith("{") || trimmed.startsWith("[") ? "application/json; charset=utf-8" : "text/plain; charset=utf-8";
        res.writeHead(matched.status, { "Content-Type": ct, "Access-Control-Allow-Origin": "*" });
        res.end(matched.body);
        return;
      }

      // ---- Local Runtime / Workspaces / Backup ----
      if (method === "GET" && pathname === "/api/v2/runtime") {
        return sendJson(res, 200, {
          mode: "local",
          dbBackend: "sqlite-node",
          blobBackend: repo.blobs.backendName(),
          defaultWorkspaceId: repo.defaultWorkspaceId(),
          version: "2.0.0",
        });
      }
      if (method === "GET" && pathname === "/api/v2/auth/me") return sendJson(res, 200, { actor });
      if (method === "GET" && pathname === "/api/v2/workspaces") return sendJson(res, 200, { workspaces: repo.listWorkspaces() });
      if (method === "POST" && pathname === "/api/v2/system/backup") {
        return sendJson(res, 200, { ok: true, path: repo.createBackup() });
      }

      // ---- My Work, Notifications, Search ----
      if (method === "GET" && pathname === "/api/v2/my-work") return sendJson(res, 200, repo.myWork(actor));
      if (method === "GET" && pathname === "/api/v2/notifications") return sendJson(res, 200, { notifications: repo.listNotifications(actor) });
      if (method === "POST" && pathname === "/api/v2/notifications/read") {
        const body = await readJsonBody(req);
        repo.markNotificationsRead(actor, body.id);
        return sendJson(res, 200, { ok: true });
      }
      if (method === "GET" && pathname === "/api/v2/search") {
        return sendJson(res, 200, {
          hits: repo.search(url.searchParams.get("q") || "", url.searchParams.get("projectId") || null, url.searchParams.get("limit") || 30),
        });
      }

      // ---- Projects & Epics (legacy + v2) ----
      if (pathname === "/api/projects") {
        if (method === "GET") return sendJson(res, 200, { projects: repo.listProjectSummaries(actor.workspaceId) });
        if (method === "POST") {
          const body = await readJsonBody(req);
          const workspace = repo.createProject(actor, body);
          return sendJson(res, 200, { workspace, projects: repo.listProjectSummaries(actor.workspaceId) });
        }
        if (method === "PUT") {
          const body = await readJsonBody(req);
          if (body.action === "reset") repo.seedDemoIfEmpty(actor);
          return sendJson(res, 200, { projects: repo.listProjectSummaries(actor.workspaceId) });
        }
      }
      if ((m = matchPath("/api/projects/:pid", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, repo.getWorkspace(pid));
        if (method === "PUT") {
          const body = await readJsonBody(req);
          return sendJson(res, 200, repo.saveProject(actor, pid, body.project || body));
        }
        if (method === "DELETE") {
          repo.deleteProject(actor, pid);
          return sendJson(res, 200, { projects: repo.listProjectSummaries(actor.workspaceId) });
        }
      }
      if ((m = matchPath("/api/projects/:pid/epics", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "POST") return sendJson(res, 200, repo.createEpic(actor, pid, await readJsonBody(req)));
        if (method === "PUT") {
          const body = await readJsonBody(req);
          return sendJson(res, 200, repo.saveEpic(actor, pid, body.epic || body));
        }
        if (method === "DELETE") {
          const eid = url.searchParams.get("epicId") || "";
          return sendJson(res, 200, repo.deleteEpic(actor, pid, eid));
        }
      }
      if (method === "POST" && (m = matchPath("/api/projects/:pid/epics/:eid/audit", pathname))) {
        return sendJson(res, 200, repo.auditEpic(actor, resolvePid(m.pid), m.eid));
      }

      if (method === "POST" && pathname === "/api/v2/projects/import-bundle") {
        const raw = await readRawBody(req);
        const project = repo.importProjectBundle(actor, raw);
        return sendJson(res, 200, { ok: true, project });
      }
      if (method === "PATCH" && (m = matchPath("/api/v2/projects/:pid", pathname))) {
        const body = await readJsonBody(req);
        const ws = repo.saveProject(actor, resolvePid(m.pid), body.project || body, body.expectedVersion);
        return sendJson(res, 200, { project: ws.project });
      }
      if (method === "GET" && (m = matchPath("/api/v2/projects/:pid/bundle", pathname))) {
        const pid = resolvePid(m.pid);
        const gz = repo.exportProjectBundle(pid);
        res.writeHead(200, {
          "Content-Type": "application/gzip",
          "Content-Disposition": `attachment; filename="${pid}.studio.json.gz"`,
        });
        res.end(gz);
        return;
      }
      if (method === "GET" && (m = matchPath("/api/v2/projects/:pid/readable-export", pathname))) {
        const pid = resolvePid(m.pid);
        const md = repo.exportHandoffMarkdown(pid, url.searchParams.get("epicId"));
        res.writeHead(200, {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="${pid}-handoff.md"`,
        });
        res.end(md);
        return;
      }
      if (method === "GET" && (m = matchPath("/api/v2/projects/:pid/git-status", pathname))) {
        return sendJson(res, 200, repo.gitStatus(resolvePid(m.pid)));
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/git-webhook", pathname))) {
        const body = await readJsonBody(req);
        repo.emitChange(actor, resolvePid(m.pid), null, "project", m.pid, "git_webhook", `收到 Git Webhook: ${body.ref || body.event || "push"}`);
        return sendJson(res, 200, { ok: true });
      }
      if (method === "GET" && (m = matchPath("/api/v2/projects/:pid/activity", pathname))) {
        return sendJson(res, 200, {
          events: repo.listActivity(resolvePid(m.pid), url.searchParams.get("limit"), url.searchParams.get("actorType")),
        });
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/agent-runs/:runId/undo", pathname))) {
        return sendJson(res, 200, { ok: true, reverted: repo.undoAgentRun(actor, resolvePid(m.pid), m.runId) });
      }
      if (method === "GET" && (m = matchPath("/api/v2/projects/:pid/trash", pathname))) {
        return sendJson(res, 200, { items: repo.listTrash(resolvePid(m.pid)) });
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/trash/restore", pathname))) {
        const body = await readJsonBody(req);
        repo.restoreTrash(actor, resolvePid(m.pid), body.entityType, body.entityId);
        return sendJson(res, 200, { ok: true });
      }

      // ---- PRD / Canvas Entity Routes ----
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/epics/:eid/prd-blocks", pathname))) {
        return sendJson(res, 200, { block: repo.upsertPrdBlock(actor, resolvePid(m.pid), m.eid, await readJsonBody(req)) });
      }
      if (method === "PATCH" && (m = matchPath("/api/v2/projects/:pid/epics/:eid/prd-blocks/:bid/status", pathname))) {
        const body = await readJsonBody(req);
        return sendJson(res, 200, { block: repo.transitionPrdStatus(actor, resolvePid(m.pid), m.eid, m.bid, body.status, body.reviewNote) });
      }
      if (method === "DELETE" && (m = matchPath("/api/v2/projects/:pid/epics/:eid/prd-blocks/:bid", pathname))) {
        repo.deletePrdBlock(actor, resolvePid(m.pid), m.eid, m.bid);
        return sendJson(res, 200, { ok: true });
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/epics/:eid/snapshots", pathname))) {
        const body = await readJsonBody(req);
        return sendJson(res, 200, { snapshot: repo.createSnapshot(actor, resolvePid(m.pid), m.eid, body.label, body.note) });
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/epics/:eid/screens", pathname))) {
        const body = await readJsonBody(req);
        return sendJson(res, 200, { screen: repo.upsertScreen(actor, resolvePid(m.pid), m.eid, body.screen || body, body.revisionNote) });
      }
      if (method === "DELETE" && (m = matchPath("/api/v2/projects/:pid/epics/:eid/screens/:sid", pathname))) {
        repo.deleteScreen(actor, resolvePid(m.pid), m.eid, m.sid);
        return sendJson(res, 200, { ok: true });
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/epics/:eid/edges", pathname))) {
        return sendJson(res, 200, { edge: repo.upsertEdge(actor, resolvePid(m.pid), m.eid, await readJsonBody(req)) });
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/epics/:eid/pins", pathname))) {
        return sendJson(res, 200, { pin: repo.upsertPin(actor, resolvePid(m.pid), m.eid, await readJsonBody(req)) });
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/epics/:eid/pins/:pinId/resolve", pathname))) {
        const body = await readJsonBody(req);
        return sendJson(res, 200, { pin: repo.resolvePin(actor, resolvePid(m.pid), m.eid, m.pinId, body.appliedNote) });
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/epics/:eid/api-specs", pathname))) {
        return sendJson(res, 200, { spec: repo.upsertApiSpec(actor, resolvePid(m.pid), m.eid, await readJsonBody(req)) });
      }

      // ---- Work Items, Relations, Modules, Cycles, Intake, SavedViews ----
      if ((m = matchPath("/api/v2/projects/:pid/work-items", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") {
          return sendJson(res, 200, {
            workItems: repo.listWorkItems(pid, {
              epicId: url.searchParams.get("epicId"),
              cycleId: url.searchParams.get("cycleId"),
              moduleId: url.searchParams.get("moduleId"),
              itemType: url.searchParams.get("itemType"),
            }),
          });
        }
        if (method === "POST") return sendJson(res, 200, { workItem: repo.upsertWorkItem(actor, pid, await readJsonBody(req)) });
      }
      if ((m = matchPath("/api/v2/projects/:pid/work-items/:wid", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "PATCH") {
          const body = await readJsonBody(req);
          return sendJson(res, 200, {
            workItem: repo.upsertWorkItem(actor, pid, { ...(body.workItem || body), id: m.wid }, { expectedVersion: body.expectedVersion }),
          });
        }
        if (method === "DELETE") {
          repo.deleteWorkItem(actor, pid, m.wid);
          return sendJson(res, 200, { ok: true });
        }
      }
      if ((m = matchPath("/api/v2/projects/:pid/work-items/:wid/relations", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, { relations: repo.listRelations(pid, m.wid) });
        if (method === "POST") {
          const body = await readJsonBody(req);
          return sendJson(res, 200, { relation: repo.addRelation(actor, pid, m.wid, body.targetId, body.relationType) });
        }
      }

      if ((m = matchPath("/api/v2/projects/:pid/modules", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, { modules: repo.listModules(pid) });
        if (method === "POST") return sendJson(res, 200, { module: repo.upsertModule(actor, pid, await readJsonBody(req)) });
      }
      if (method === "DELETE" && (m = matchPath("/api/v2/projects/:pid/modules/:mid", pathname))) {
        repo.deleteModule(actor, resolvePid(m.pid), m.mid);
        return sendJson(res, 200, { ok: true });
      }

      if ((m = matchPath("/api/v2/projects/:pid/cycles", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, { cycles: repo.listCycles(pid) });
        if (method === "POST") return sendJson(res, 200, { cycle: repo.upsertCycle(actor, pid, await readJsonBody(req)) });
      }
      if (method === "DELETE" && (m = matchPath("/api/v2/projects/:pid/cycles/:cid", pathname))) {
        repo.deleteCycle(actor, resolvePid(m.pid), m.cid);
        return sendJson(res, 200, { ok: true });
      }
      if (method === "GET" && (m = matchPath("/api/v2/projects/:pid/cycles/:cid/burndown", pathname))) {
        return sendJson(res, 200, { burndown: repo.cycleBurndown(resolvePid(m.pid), m.cid) });
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/cycles/:cid/rollover", pathname))) {
        const body = await readJsonBody(req);
        return sendJson(res, 200, { ok: true, moved: repo.rolloverCycle(actor, resolvePid(m.pid), m.cid, body.targetCycleId) });
      }

      if ((m = matchPath("/api/v2/projects/:pid/comments", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, { comments: repo.listComments(pid, url.searchParams.get("entityType"), url.searchParams.get("entityId")) });
        if (method === "POST") return sendJson(res, 200, { comment: repo.createComment(actor, pid, await readJsonBody(req)) });
      }

      if ((m = matchPath("/api/v2/projects/:pid/intake", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, { intake: repo.listIntake(pid) });
        if (method === "POST") return sendJson(res, 200, { intake: repo.upsertIntake(actor, pid, await readJsonBody(req)) });
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/intake/:iid/triage", pathname))) {
        return sendJson(res, 200, repo.triageIntake(actor, resolvePid(m.pid), m.iid, await readJsonBody(req)));
      }

      if ((m = matchPath("/api/v2/projects/:pid/saved-views", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, { views: repo.listSavedViews(pid) });
        if (method === "POST") return sendJson(res, 200, { view: repo.upsertSavedView(actor, pid, await readJsonBody(req)) });
      }
      if (method === "DELETE" && (m = matchPath("/api/v2/projects/:pid/saved-views/:vid", pathname))) {
        repo.deleteSavedView(resolvePid(m.pid), m.vid);
        return sendJson(res, 200, { ok: true });
      }

      // ---- 4-Layer QA ----
      if ((m = matchPath("/api/v2/projects/:pid/test-suites", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, { suites: repo.listTestSuites(pid) });
        if (method === "POST") return sendJson(res, 200, { suite: repo.upsertTestSuite(actor, pid, await readJsonBody(req)) });
      }
      if (method === "DELETE" && (m = matchPath("/api/v2/projects/:pid/test-suites/:sid", pathname))) {
        repo.deleteTestSuite(actor, resolvePid(m.pid), m.sid);
        return sendJson(res, 200, { ok: true });
      }
      if ((m = matchPath("/api/v2/projects/:pid/test-cases", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, { testCases: repo.listTestCases(pid) });
        if (method === "POST") return sendJson(res, 200, { testCase: repo.upsertTestCase(actor, pid, await readJsonBody(req)) });
      }
      if (method === "DELETE" && (m = matchPath("/api/v2/projects/:pid/test-cases/:tid", pathname))) {
        repo.deleteTestCase(actor, resolvePid(m.pid), m.tid);
        return sendJson(res, 200, { ok: true });
      }
      if ((m = matchPath("/api/v2/projects/:pid/test-plans", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, { plans: repo.listTestPlans(pid) });
        if (method === "POST") return sendJson(res, 200, { plan: repo.upsertTestPlan(actor, pid, await readJsonBody(req)) });
      }
      if (method === "DELETE" && (m = matchPath("/api/v2/projects/:pid/test-plans/:tpid", pathname))) {
        repo.deleteTestPlan(actor, resolvePid(m.pid), m.tpid);
        return sendJson(res, 200, { ok: true });
      }
      if ((m = matchPath("/api/v2/projects/:pid/test-runs", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, { runs: repo.listTestRuns(pid) });
        if (method === "POST") return sendJson(res, 200, repo.createTestRun(actor, pid, await readJsonBody(req)));
      }
      if (method === "GET" && (m = matchPath("/api/v2/projects/:pid/test-runs/:rid", pathname))) {
        return sendJson(res, 200, { results: repo.getTestRunResults(m.rid) });
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/test-runs/:rid/results", pathname))) {
        return sendJson(res, 200, { result: repo.recordTestRunResult(actor, resolvePid(m.pid), m.rid, await readJsonBody(req)) });
      }

      // ---- Apifox & Automation ----
      if ((m = matchPath("/api/v2/projects/:pid/api-environments", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, { environments: repo.listApiEnvironments(pid) });
        if (method === "POST") return sendJson(res, 200, { environment: repo.upsertApiEnvironment(actor, pid, await readJsonBody(req)) });
      }
      if (method === "DELETE" && (m = matchPath("/api/v2/projects/:pid/api-environments/:eid", pathname))) {
        repo.deleteApiEnvironment(actor, resolvePid(m.pid), m.eid);
        return sendJson(res, 200, { ok: true });
      }
      if ((m = matchPath("/api/v2/projects/:pid/api-collections", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, { collections: repo.listApiCollections(pid) });
        if (method === "POST") return sendJson(res, 200, { collection: repo.upsertApiCollection(actor, pid, await readJsonBody(req)) });
      }
      if (method === "DELETE" && (m = matchPath("/api/v2/projects/:pid/api-collections/:cid", pathname))) {
        repo.deleteApiCollection(actor, resolvePid(m.pid), m.cid);
        return sendJson(res, 200, { ok: true });
      }
      if ((m = matchPath("/api/v2/projects/:pid/api-requests", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, { requests: repo.listApiRequests(pid) });
        if (method === "POST") return sendJson(res, 200, { request: repo.upsertApiRequest(actor, pid, await readJsonBody(req)) });
      }
      if (method === "DELETE" && (m = matchPath("/api/v2/projects/:pid/api-requests/:rid", pathname))) {
        repo.deleteApiRequest(actor, resolvePid(m.pid), m.rid);
        return sendJson(res, 200, { ok: true });
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/api-execute", pathname))) {
        const body = await readJsonBody(req);
        const result = await repo.executeApiRequest(resolvePid(m.pid), body.request || body, body.environmentId);
        return sendJson(res, 200, { result });
      }
      if ((m = matchPath("/api/v2/projects/:pid/test-scenarios", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") return sendJson(res, 200, { scenarios: repo.listTestScenarios(pid) });
        if (method === "POST") return sendJson(res, 200, { scenario: repo.upsertTestScenario(actor, pid, await readJsonBody(req)) });
      }
      if (method === "DELETE" && (m = matchPath("/api/v2/projects/:pid/test-scenarios/:sid", pathname))) {
        repo.deleteTestScenario(actor, resolvePid(m.pid), m.sid);
        return sendJson(res, 200, { ok: true });
      }
      if (method === "GET" && (m = matchPath("/api/v2/projects/:pid/automation/runs", pathname))) {
        return sendJson(res, 200, { runs: repo.listAutomationRuns(resolvePid(m.pid)) });
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/automation/run", pathname))) {
        const run = await repo.runAutomation(actor, resolvePid(m.pid), await readJsonBody(req));
        return sendJson(res, 200, { run });
      }

      // ---- Blobs & Entity Attachments ----
      if (method === "GET" && (m = matchPath("/api/v2/blobs/:sha", pathname))) {
        const blob = repo.blobs.get(m.sha);
        if (!blob) throw httpErr(404, "Blob not found");
        const dl = url.searchParams.get("download");
        const hdrs = {
          "Content-Type": blob.mimeType,
          "Cache-Control": "public, max-age=31536000, immutable",
        };
        if (dl) hdrs["Content-Disposition"] = `attachment; filename="${encodeURIComponent(dl)}"`;
        res.writeHead(200, hdrs);
        res.end(blob.bytes);
        return;
      }
      if (method === "POST" && (m = matchPath("/api/v2/projects/:pid/drive/upload", pathname))) {
        const raw = await readRawBody(req, 64 * 1024 * 1024);
        const { fields, files } = parseMultipart(raw, req.headers["content-type"]);
        const file = files[0];
        if (!file) throw httpErr(400, "Missing uploaded file");
        const fname = fields.filename || file.filename || "upload.bin";
        const mime = file.mimeType && file.mimeType !== "application/octet-stream" ? file.mimeType : guessMime(fname);
        return sendJson(
          res,
          200,
          repo.uploadDriveFile(actor, resolvePid(m.pid), {
            filename: fname,
            bytes: file.bytes,
            mimeType: mime,
            parentId: fields.parentId || null,
            note: fields.note || "",
          })
        );
      }
      if ((m = matchPath("/api/v2/projects/:pid/attachments", pathname))) {
        const pid = resolvePid(m.pid);
        if (method === "GET") {
          return sendJson(res, 200, {
            attachments: repo.listAttachments(pid, url.searchParams.get("entityType") || "", url.searchParams.get("entityId") || ""),
          });
        }
        if (method === "POST") {
          const body = await readJsonBody(req);
          return sendJson(res, 200, { attachment: repo.addAttachment(actor, pid, body.entityType, body.entityId, body.driveNodeId) });
        }
      }

      // ---- Unknown API route -> 404 JSON, else Static SPA ----
      if (pathname.startsWith("/api/")) {
        return sendJson(res, 404, { error: `API route not found: ${method} ${pathname}` });
      }
      return serveStatic(req, res, pathname);
    } catch (err) {
      const status = Number(err?.status) || 500;
      sendJson(res, status, { ok: false, error: String(err?.message || err) });
    }
  };
}
