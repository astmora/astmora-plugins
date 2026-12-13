import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  FileText,
  FlaskConical,
  Folder,
  FolderPlus,
  GitBranch,
  Globe,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Upload,
  Webhook,
} from "lucide-react";
import {
  AutomationReportCard,
  AutomationStepDetails,
  formatPrettyJson,
  METHOD_BADGE_COLORS,
} from "@/components/AutomationReportCard";
import { CommentsPanel } from "@/components/CommentsPanel";
import { EmptyState, ModalShell, PageHeader } from "@/components/ui";
import { apiClient, resolveApiUrl } from "@/lib/apiClient";
import { exportEpicHandoffMarkdown } from "@/lib/studioHelpers";
import { useWorkbenchStore } from "@/stores/workbenchStore";
import type {
  ApiAssertion,
  ApiCollection,
  ApiEnvironment,
  ApiExecutionStepResult,
  ApiExtractor,
  ApiKeyValue,
  ApiRequest,
  AutomationRun,
} from "@/types";

const STATUS_DOT: Record<string, string> = {
  designing: "bg-slate-400",
  developing: "bg-sky-500",
  testing: "bg-amber-500",
  released: "bg-emerald-500",
  deprecated: "bg-rose-400",
};

const EMPTY_REQUEST = (projectId: string, collectionId?: string | null): ApiRequest => {
  const now = new Date().toISOString();
  return {
    id: `API-${Date.now().toString(36).toUpperCase()}`,
    projectId,
    collectionId: collectionId ?? null,
    name: "新建 HTTP 接口",
    method: "GET",
    url: "/api/health",
    status: "developing",
    headers: [],
    queryParams: [],
    bodyType: "none",
    bodyContent: "",
    assertions: [
      {
        id: `asrt-${Date.now().toString(36)}`,
        kind: "status_2xx",
        target: "",
        expected: "2xx",
        enabled: true,
      },
    ],
    extractors: [],
    mockEnabled: false,
    mockStatus: 200,
    mockBody: '{\n  "ok": true,\n  "traceId": "{{$uuid}}"\n}',
    description: "",
    linkedBlockId: null,
    createdAt: now,
    updatedAt: now,
  };
};

function buildCurlCommand(req: ApiRequest, baseUrl?: string): string {
  const resolved = req.url.startsWith("http")
    ? req.url
    : `${(baseUrl || "http://127.0.0.1:3740").replace(/\/$/, "")}${
        req.url.startsWith("/") ? "" : "/"
      }${req.url}`;
  const qs = req.queryParams
    .filter((p) => p.enabled && p.key.trim())
    .map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`)
    .join("&");
  const fullUrl = qs ? `${resolved}${resolved.includes("?") ? "&" : "?"}${qs}` : resolved;
  const parts = [`curl -X ${req.method} '${fullUrl}'`];
  for (const h of req.headers.filter((x) => x.enabled && x.key.trim())) {
    parts.push(`  -H '${h.key}: ${h.value}'`);
  }
  if (req.bodyType !== "none" && req.bodyContent.trim()) {
    parts.push(`  -d '${req.bodyContent.replace(/'/g, "'\\''")}'`);
  }
  return parts.join(" \\\n");
}

function buildMockUrl(projectId: string, reqUrl: string): string {
  const clean = reqUrl
    .trim()
    .replace(/^\{\{baseUrl\}\}/, "")
    .replace(/^https?:\/\/[^/]+/, "")
    .replace(new RegExp(`^/?api/mock/${projectId}/?`), "")
    .replace(/^\/+/, "");
  return `${window.location.origin}${resolveApiUrl(`/api/mock/${projectId}/${clean || "mock-endpoint"}`)}`;
}

export function ApiSpecsView() {
  const qc = useQueryClient();
  const projectId = useWorkbenchStore((s) => s.selectedProjectId);
  const epicId = useWorkbenchStore((s) => s.selectedEpicId);
  const openDrawer = useWorkbenchStore((s) => s.openDrawer);

  const [mainTab, setMainTab] = useState<"apifox" | "openapi" | "git">("apifox");
  const [reqMode, setReqMode] = useState<"run" | "doc" | "mock">("run");
  const [reqSubTab, setReqSubTab] = useState<"params" | "headers" | "body" | "assertions" | "extractors">("params");

  const [selectedEnvId, setSelectedEnvId] = useState<string>("");
  const [selectedRequestId, setSelectedRequestId] = useState<string>("");
  const [draft, setDraft] = useState<ApiRequest | null>(null);
  const [expandedColls, setExpandedColls] = useState<Record<string, boolean>>({});
  const [treeSearch, setTreeSearch] = useState("");
  const [methodFilter, setMethodFilter] = useState("ALL");

  const [executing, setExecuting] = useState(false);
  const [liveResult, setLiveResult] = useState<ApiExecutionStepResult | null>(null);
  const [batchRunReport, setBatchRunReport] = useState<AutomationRun | null>(null);

  // Modals
  const [collModalOpen, setCollModalOpen] = useState(false);
  const [editingColl, setEditingColl] = useState<ApiCollection | null>(null);
  const [collParentId, setCollParentId] = useState<string | null>(null);
  const [collName, setCollName] = useState("");

  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [editingEnv, setEditingEnv] = useState<ApiEnvironment | null>(null);
  const [envName, setEnvName] = useState("");
  const [envBaseUrl, setEnvBaseUrl] = useState("http://127.0.0.1:3740");
  const [envVarsText, setEnvVarsText] = useState("{}");

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importKind, setImportKind] = useState<"curl" | "openapi">("curl");
  const [importRaw, setImportRaw] = useState("");

  // Epic OpenAPI & Git tab state
  const [createOpen, setCreateOpen] = useState(false);
  const [method, setMethod] = useState("POST");
  const [path, setPath] = useState("");
  const [summary, setSummary] = useState("");
  const [reqJson, setReqJson] = useState("{}");
  const [respJson, setRespJson] = useState('{"ok": true}');
  const [copied, setCopied] = useState(false);
  const [webhookMsg, setWebhookMsg] = useState("feat: sync order api [WI-1]");
  const [webhookRes, setWebhookRes] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const { data: workspace } = useQuery({
    queryKey: ["workspace", projectId],
    queryFn: () => apiClient.getWorkspace(projectId),
    enabled: Boolean(projectId),
  });

  const { data: envData } = useQuery({
    queryKey: ["apifox", projectId, "envs"],
    queryFn: () => apiClient.listApiEnvironments(projectId),
    enabled: Boolean(projectId),
  });

  const { data: collData } = useQuery({
    queryKey: ["apifox", projectId, "colls"],
    queryFn: () => apiClient.listApiCollections(projectId),
    enabled: Boolean(projectId),
  });

  const { data: reqData } = useQuery({
    queryKey: ["apifox", projectId, "reqs"],
    queryFn: () => apiClient.listApiRequests(projectId),
    enabled: Boolean(projectId),
  });

  const { data: gitStatus, refetch: refetchGit } = useQuery({
    queryKey: ["gitStatus", projectId],
    queryFn: () => apiClient.gitStatus(projectId),
    enabled: Boolean(projectId && mainTab === "git"),
  });

  const envs = envData?.environments ?? [];
  const collections = collData?.collections ?? [];
  const requests = reqData?.requests ?? [];

  const activeEnv =
    envs.find((e) => e.id === selectedEnvId) ?? envs.find((e) => e.isDefault) ?? envs[0] ?? null;

  // Keep selected request hydrated into editable draft
  useEffect(() => {
    if (!requests.length) {
      setDraft(null);
      return;
    }
    const target =
      (selectedRequestId && requests.find((r) => r.id === selectedRequestId)) || requests[0];
    if (target) {
      setSelectedRequestId(target.id);
      setDraft(target);
      setLiveResult(null);
    }
  }, [projectId, requests.length, selectedRequestId]);

  const activeEpic =
    workspace?.epics.find((e) => e.id === (epicId || workspace.project.activeEpicId)) ??
    workspace?.epics[0];

  const filteredRequests = useMemo(() => {
    const q = treeSearch.trim().toLowerCase();
    return requests.filter((r) => {
      if (methodFilter !== "ALL" && r.method !== methodFilter) return false;
      if (
        q &&
        !r.name.toLowerCase().includes(q) &&
        !r.url.toLowerCase().includes(q) &&
        !r.method.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [requests, treeSearch, methodFilter]);

  if (!workspace || !activeEpic) {
    return (
      <EmptyState
        icon={<Code2 className="w-5 h-5" />}
        title="未选择项目或迭代"
        description="请选择项目进入 Apifox API 集合调试、Mock 服务与自动化测试台。"
      />
    );
  }

  const refreshApifox = async () => {
    await qc.invalidateQueries({ queryKey: ["apifox", projectId] });
  };

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const handleSaveDraft = async (override?: ApiRequest): Promise<ApiRequest | null> => {
    const payload = override ?? draft;
    if (!payload) return null;
    const res = await apiClient.upsertApiRequest(projectId, payload);
    setDraft(res.request);
    setSelectedRequestId(res.request.id);
    await refreshApifox();
    notify(`接口 ${res.request.method} ${res.request.url} 已保存`);
    return res.request;
  };

  const handleExecuteDraft = async (customUrl?: string) => {
    if (!draft) return;
    setExecuting(true);
    try {
      const targetReq = customUrl ? { ...draft, url: customUrl } : draft;
      const res = await apiClient.executeApiRequest(projectId, targetReq, activeEnv?.id);
      setLiveResult(res.result);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err));
    } finally {
      setExecuting(false);
    }
  };

  const handleRunCollection = async (col: ApiCollection) => {
    try {
      const res = await apiClient.runAutomation(projectId, {
        targetType: "api_collection",
        targetId: col.id,
        environmentId: activeEnv?.id,
      });
      setBatchRunReport(res.run);
      await qc.invalidateQueries({ queryKey: ["automation", projectId] });
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateBugFromStep = async (step: ApiExecutionStepResult) => {
    const now = new Date().toISOString();
    const failedMsgs = step.assertions
      .filter((a) => !a.passed)
      .map((a) => `- ${a.message} (实际: ${a.actual})`)
      .join("\n");
    const res = await apiClient.upsertWorkItem(projectId, {
      id: `BUG-${Date.now().toString(36).toUpperCase()}`,
      projectId,
      epicId: activeEpic.id,
      itemType: "bug",
      title: `[API 断言失败] ${step.method} ${step.stepName}`,
      description: `请求 URL：${step.resolvedUrl}\nHTTP 状态：${step.statusCode} · 耗时 ${step.durationMs}ms\n\n失败断言：\n${failedMsgs || step.error || "接口返回异常"}`,
      role: "backend",
      priority: "P0",
      severity: "major",
      status: "active",
      assignee: "后端研发",
      reporter: "Apifox 调试",
      estimateHours: 2,
      labels: ["api-failure"],
      linkedBlockIds: [],
      linkedScreenIds: [],
      stale: false,
      checklist: [`修复 ${step.method} ${step.resolvedUrl} 并复跑断言`],
      reproSteps: `POST /api-execute ${step.resolvedUrl}`,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    await qc.invalidateQueries({ queryKey: ["workItems", projectId] });
    openDrawer({ type: "work_item", id: res.workItem.id });
    notify(`已转成缺陷工单 ${res.workItem.id}`);
  };

  const handleExportOpenApi = () => {
    const paths: Record<string, Record<string, unknown>> = {};
    for (const r of requests) {
      const p = r.url.replace(/^\{\{baseUrl\}\}/, "") || "/";
      const m = r.method.toLowerCase();
      paths[p] = paths[p] || {};
      paths[p][m] = {
        summary: r.name,
        description: r.description,
        responses: {
          "200": {
            description: "Success",
          },
        },
      };
    }
    const spec = {
      openapi: "3.0.0",
      info: { title: `${workspace.project.name} API`, version: "2.0.0" },
      paths,
    };
    const blob = new Blob([JSON.stringify(spec, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${workspace.project.id}-openapi.json`;
    a.click();
    notify("已导出 OpenAPI 3.0 JSON 文件");
  };

  const handleImportSubmit = async () => {
    const raw = importRaw.trim();
    if (!raw) return;
    const now = new Date().toISOString();

    if (importKind === "curl") {
      const methodMatch = raw.match(/-X\s+([A-Za-z]+)/i);
      const urlMatch = raw.match(/['"]?(https?:\/\/[^\s'"]+|\/[^\s'"]+)['"]?/i);
      const headerMatches = Array.from(raw.matchAll(/-H\s+['"]([^:'"]+):\s*([^'"]+)['"]/gi));
      const dataMatch = raw.match(/(?:-d|--data|--data-raw)\s+['"]([\s\S]*?)['"]\s*(?:\\|\n|$)/i);
      const parsedMethod = (methodMatch?.[1] || (dataMatch ? "POST" : "GET")).toUpperCase();
      const parsedUrl = urlMatch?.[1] || "/api/health";
      const headers: ApiKeyValue[] = headerMatches.map((m) => ({
        key: m[1].trim(),
        value: m[2].trim(),
        enabled: true,
        description: "",
      }));
      const newReq: ApiRequest = {
        ...EMPTY_REQUEST(projectId, collections[0]?.id ?? null),
        name: `${parsedMethod} ${parsedUrl.split("?")[0].slice(0, 32)}`,
        method: parsedMethod,
        url: parsedUrl,
        headers,
        bodyType: dataMatch ? "json" : "none",
        bodyContent: dataMatch?.[1] ?? "",
        createdAt: now,
        updatedAt: now,
      };
      const saved = await apiClient.upsertApiRequest(projectId, newReq);
      setSelectedRequestId(saved.request.id);
      setDraft(saved.request);
      setImportRaw("");
      setImportModalOpen(false);
      await refreshApifox();
      notify("已从 cURL 导入接口");
      return;
    }

    try {
      const doc = JSON.parse(raw) as {
        info?: { title?: string };
        paths?: Record<string, Record<string, { summary?: string; description?: string }>>;
      };
      if (!doc.paths) {
        notify("JSON 中缺少 paths 字段");
        return;
      }
      const col = await apiClient.upsertApiCollection(projectId, {
        id: `COL-${Date.now().toString(36).toUpperCase()}`,
        projectId,
        parentId: null,
        name: doc.info?.title || "OpenAPI 导入集合",
        description: "从 OpenAPI JSON 导入",
        sortOrder: collections.length + 1,
        createdAt: now,
        updatedAt: now,
      });
      let imported = 0;
      for (const [p, methods] of Object.entries(doc.paths)) {
        for (const [m, op] of Object.entries(methods)) {
          const upper = m.toUpperCase();
          if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(upper)) continue;
          await apiClient.upsertApiRequest(projectId, {
            ...EMPTY_REQUEST(projectId, col.collection.id),
            id: `API-${Date.now().toString(36).toUpperCase()}-${imported}`,
            name: op?.summary || `${upper} ${p}`,
            method: upper,
            url: p,
            description: op?.description || "",
          });
          imported += 1;
        }
      }
      setImportRaw("");
      setImportModalOpen(false);
      await refreshApifox();
      notify(`已导入 OpenAPI 集合共 ${imported} 个接口`);
    } catch {
      notify("OpenAPI JSON 解析失败，请检查格式");
    }
  };

  const renderCollectionTree = (parentId: string | null, depth = 0) => {
    const subColls = collections.filter((c) => (c.parentId ?? null) === parentId);
    return subColls.map((col) => {
      const isExpanded = expandedColls[col.id] ?? true;
      const directReqs = filteredRequests.filter((r) => r.collectionId === col.id);
      return (
        <div key={col.id} className="space-y-0.5">
          <div
            style={{ paddingLeft: `${8 + depth * 12}px` }}
            className="group flex items-center justify-between gap-1 pr-1.5 py-1.5 rounded-lg hover:bg-black/[0.04] text-[12.5px]"
          >
            <button
              type="button"
              onClick={() =>
                setExpandedColls((p) => ({ ...p, [col.id]: !(p[col.id] ?? true) }))
              }
              className="flex items-center gap-1.5 min-w-0 flex-1 text-left font-medium"
            >
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
              )}
              <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">{col.name}</span>
            </button>
            <div className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                title="运行整组 API 集合"
                onClick={() => handleRunCollection(col)}
                className="p-1 rounded hover:bg-[var(--accent-soft)] text-[var(--accent)]"
              >
                <Play className="w-3 h-3" />
              </button>
              <button
                type="button"
                title="在该目录下新建接口"
                onClick={async () => {
                  const created = await handleSaveDraft(EMPTY_REQUEST(projectId, col.id));
                  if (created) setExpandedColls((p) => ({ ...p, [col.id]: true }));
                }}
                className="p-1 rounded hover:bg-black/5 text-[var(--muted)]"
              >
                <Plus className="w-3 h-3" />
              </button>
              <button
                type="button"
                title="新建子目录"
                onClick={() => {
                  setEditingColl(null);
                  setCollParentId(col.id);
                  setCollName("");
                  setCollModalOpen(true);
                }}
                className="p-1 rounded hover:bg-black/5 text-[var(--muted)]"
              >
                <FolderPlus className="w-3 h-3" />
              </button>
              <button
                type="button"
                title="编辑目录"
                onClick={() => {
                  setEditingColl(col);
                  setCollParentId(col.parentId ?? null);
                  setCollName(col.name);
                  setCollModalOpen(true);
                }}
                className="p-1 rounded hover:bg-black/5 text-[var(--muted)]"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                title="删除目录"
                onClick={async () => {
                  await apiClient.deleteApiCollection(projectId, col.id);
                  await refreshApifox();
                }}
                className="p-1 rounded hover:bg-rose-500/10 text-rose-600"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>

          {isExpanded && (
            <div className="space-y-0.5">
              {renderCollectionTree(col.id, depth + 1)}
              {directReqs.map((r) => {
                const active = draft?.id === r.id;
                return (
                  <div
                    key={r.id}
                    style={{ paddingLeft: `${26 + depth * 12}px` }}
                    onClick={() => {
                      setSelectedRequestId(r.id);
                      setDraft(r);
                      setLiveResult(null);
                    }}
                    className={`group cursor-pointer pr-2 py-1.5 rounded-lg flex items-center justify-between gap-1.5 text-[12px] transition ${
                      active
                        ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                        : "hover:bg-black/[0.04]"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`px-1 py-0.2 rounded font-mono text-[9.5px] font-bold border shrink-0 ${
                          METHOD_BADGE_COLORS[r.method] ?? "bg-[var(--surface-subtle)]"
                        }`}
                      >
                        {r.method.slice(0, 3)}
                      </span>
                      <span className="truncate">{r.name}</span>
                    </div>
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        STATUS_DOT[r.status] ?? "bg-slate-400"
                      }`}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    });
  };

  const ungroupedReqs = filteredRequests.filter(
    (r) => !r.collectionId || !collections.some((c) => c.id === r.collectionId)
  );
  const handoffMd = exportEpicHandoffMarkdown(workspace, activeEpic);

  return (
    <div className="h-full flex flex-col">
      <PageHeader
        icon={<Code2 className="w-4 h-4" />}
        title="API 集合与契约 (Apifox)"
        count={requests.length}
        subtitle="API 目录树 · 环境变量与在线断言调试 · 自动生成测试用例 · 本地 Mock 网关 · OpenAPI & Git"
        tabs={
          <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-0.5 text-[12px]">
            {[
              { id: "apifox" as const, label: `API 集合与调试 (${requests.length})` },
              { id: "openapi" as const, label: `Epic 契约与交付单 (${activeEpic.apiSpecs.length})` },
              { id: "git" as const, label: "本地 Git 与 Webhook" },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setMainTab(t.id)}
                className={`px-3 py-1 rounded-md transition ${
                  mainTab === t.id
                    ? "bg-[var(--panel)] text-[var(--text)] font-medium shadow-xs"
                    : "text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        }
        actions={
          mainTab === "apifox" ? (
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-2 h-8">
                <Globe className="w-3.5 h-3.5 text-[var(--accent)]" />
                <select
                  value={activeEnv?.id ?? ""}
                  onChange={(e) => setSelectedEnvId(e.target.value)}
                  className="bg-transparent text-[12px] font-medium outline-none max-w-[160px]"
                >
                  {envs.length === 0 ? (
                    <option value="">默认环境 (3740)</option>
                  ) : (
                    envs.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.name}
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    setEditingEnv(activeEnv);
                    setEnvName(activeEnv?.name ?? "本地开发环境");
                    setEnvBaseUrl(activeEnv?.baseUrl ?? "http://127.0.0.1:3740");
                    setEnvVarsText(JSON.stringify(activeEnv?.variables ?? {}, null, 2));
                    setEnvModalOpen(true);
                  }}
                  title="管理环境与变量"
                  className="p-0.5 text-[var(--muted)] hover:text-[var(--text)]"
                >
                  <Pencil className="w-3 h-3" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="studio-btn-secondary"
              >
                <Upload className="w-3.5 h-3.5" />
                导入 cURL / OpenAPI
              </button>
              <button
                type="button"
                onClick={handleExportOpenApi}
                className="studio-btn-secondary"
              >
                <Download className="w-3.5 h-3.5" />
                导出 OpenAPI
              </button>
            </div>
          ) : mainTab === "openapi" ? (
            <>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(handoffMd);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="studio-btn-secondary"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? "已复制交付单" : "复制 Handoff Markdown"}
              </button>
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="studio-btn-primary"
              >
                <Plus className="w-3.5 h-3.5" />
                新增接口契约
              </button>
            </>
          ) : null
        }
      />

      {toast && (
        <div className="mx-6 mt-2.5 px-4 py-2 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/25 text-[12.5px]">
          {toast}
        </div>
      )}

      {mainTab === "apifox" && (
        <div className="flex-1 min-h-0 flex">
          {/* Left Recursive Collection & Request Tree */}
          <aside className="w-[276px] shrink-0 border-r border-[var(--line)] bg-[var(--sidebar-bg)] flex flex-col">
            <div className="p-2.5 border-b border-[var(--line)] space-y-2">
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[var(--muted)] absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    value={treeSearch}
                    onChange={(e) => setTreeSearch(e.target.value)}
                    placeholder="过滤接口名称或 URL..."
                    className="studio-input !h-7 !pl-7 w-full !text-[11.5px]"
                  />
                </div>
                <select
                  value={methodFilter}
                  onChange={(e) => setMethodFilter(e.target.value)}
                  className="studio-select !h-7 !text-[11px] !px-2"
                >
                  <option value="ALL">ALL</option>
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                  <option value="PUT">PUT</option>
                  <option value="DELETE">DEL</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setEditingColl(null);
                    setCollParentId(null);
                    setCollName("");
                    setCollModalOpen(true);
                  }}
                  className="studio-btn-secondary !h-7 !text-[11.5px]"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-amber-500" />
                  + 目录
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveDraft(EMPTY_REQUEST(projectId, collections[0]?.id ?? null))}
                  className="studio-btn-primary !h-7 !text-[11.5px]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  + 新建接口
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {renderCollectionTree(null, 0)}

              {ungroupedReqs.length > 0 && (
                <div className="pt-2 space-y-0.5">
                  <div className="px-2 text-[10.5px] font-semibold text-[var(--muted)]">
                    未分组接口
                  </div>
                  {ungroupedReqs.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setSelectedRequestId(r.id);
                        setDraft(r);
                        setLiveResult(null);
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 text-[12px] text-left ${
                        draft?.id === r.id
                          ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                          : "hover:bg-black/[0.04]"
                      }`}
                    >
                      <span
                        className={`px-1 rounded font-mono text-[9.5px] font-bold border ${
                          METHOD_BADGE_COLORS[r.method] ?? "bg-[var(--surface-subtle)]"
                        }`}
                      >
                        {r.method.slice(0, 3)}
                      </span>
                      <span className="truncate">{r.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>

          {/* Right Apifox Workspace */}
          <div className="flex-1 min-w-0 overflow-y-auto p-5 space-y-4">
            {!draft ? (
              <EmptyState
                icon={<Code2 className="w-5 h-5" />}
                title="暂无 API 接口定义"
                description="点击左侧「+ 新建接口」或顶部「导入 cURL / OpenAPI」开始联调与 Mock。"
              />
            ) : (
              <>
                {/* Top Request Title & Mode Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
                  <div className="flex items-center gap-2 flex-1 min-w-[260px]">
                    <input
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      className="studio-input font-semibold flex-1 !h-8"
                    />
                    <select
                      value={draft.collectionId ?? ""}
                      onChange={(e) =>
                        setDraft({ ...draft, collectionId: e.target.value || null })
                      }
                      className="studio-select !h-8 !text-[12px] max-w-[160px]"
                    >
                      <option value="">未分组</option>
                      {collections.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={draft.status}
                      onChange={(e) => setDraft({ ...draft, status: e.target.value })}
                      className="studio-select !h-8 !text-[12px]"
                    >
                      <option value="designing">设计中</option>
                      <option value="developing">开发中</option>
                      <option value="testing">测试中</option>
                      <option value="released">已发布</option>
                      <option value="deprecated">已废弃</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="flex items-center rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-0.5 text-[11.5px]">
                      {[
                        { id: "run" as const, label: "在线调试 Run" },
                        { id: "doc" as const, label: "文档 Doc" },
                        { id: "mock" as const, label: `Mock ${draft.mockEnabled ? "ON" : ""}` },
                      ].map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setReqMode(m.id)}
                          className={`px-2.5 py-1 rounded-md transition ${
                            reqMode === m.id
                              ? "bg-[var(--panel)] text-[var(--accent)] font-semibold shadow-2xs"
                              : "text-[var(--muted)]"
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={async () => {
                        await apiClient.deleteApiRequest(projectId, draft.id);
                        setSelectedRequestId("");
                        await refreshApifox();
                        notify("已删除接口");
                      }}
                      title="删除接口"
                      className="studio-btn-ghost !h-8 text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Method + URL + Run / Save / Case Actions */}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={draft.method}
                    onChange={(e) => setDraft({ ...draft, method: e.target.value })}
                    className={`studio-select font-mono font-bold w-28 ${
                      METHOD_BADGE_COLORS[draft.method] ?? ""
                    }`}
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                    <option value="PUT">PUT</option>
                    <option value="PATCH">PATCH</option>
                    <option value="DELETE">DELETE</option>
                  </select>
                  <input
                    value={draft.url}
                    onChange={(e) => setDraft({ ...draft, url: e.target.value })}
                    placeholder="/api/v2/projects/{{projectId}}/modules 或 https://..."
                    className="studio-input flex-1 min-w-[240px] font-mono text-[12.5px]"
                  />
                  <button
                    type="button"
                    disabled={executing}
                    onClick={() => handleExecuteDraft()}
                    className="studio-btn-primary"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {executing ? "发送中..." : "发送并断言"}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveDraft()}
                    className="studio-btn-secondary"
                  >
                    保存
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const saved = await handleSaveDraft();
                      if (!saved) return;
                      await apiClient.upsertTestCase(projectId, {
                        id: `TC-${Date.now().toString(36).toUpperCase()}`,
                        projectId,
                        epicId: activeEpic.id,
                        title: `[API] ${saved.method} ${saved.name}`,
                        priority: "P0",
                        caseType: "api",
                        reviewStatus: "approved",
                        linkedApiRequestId: saved.id,
                        precondition: `环境 ${activeEnv?.name || "默认"} 就绪`,
                        steps: [`发送 ${saved.method} ${saved.url}`, `校验 ${saved.assertions.length} 条自动化断言`],
                        expected: "HTTP 请求成功且全部断言通过",
                        status: "untested",
                        version: 1,
                      });
                      await qc.invalidateQueries({ queryKey: ["qa", projectId] });
                      notify("已生成关联自动化测试用例并同步至 QA 用例库");
                    }}
                    className="studio-btn-secondary"
                  >
                    <FlaskConical className="w-3.5 h-3.5 text-sky-600" />
                    生成用例
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(buildCurlCommand(draft, activeEnv?.baseUrl));
                      notify("已复制 cURL 命令");
                    }}
                    className="studio-btn-ghost"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    cURL
                  </button>
                </div>

                {reqMode === "run" && (
                  <div className="space-y-4">
                    {/* Sub-tabs: Params / Headers / Body / Assertions / Extractors */}
                    <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] overflow-hidden">
                      <div className="px-3 pt-2 border-b border-[var(--line)] bg-[var(--sidebar-bg)] flex flex-wrap gap-1 text-[12px]">
                        {[
                          { id: "params" as const, label: `Params (${draft.queryParams.length})` },
                          { id: "headers" as const, label: `Headers (${draft.headers.length})` },
                          { id: "body" as const, label: `Body (${draft.bodyType})` },
                          { id: "assertions" as const, label: `断言 Assertions (${draft.assertions.length})` },
                          { id: "extractors" as const, label: `提取变量 Extractors (${draft.extractors.length})` },
                        ].map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => setReqSubTab(st.id)}
                            className={`px-3 py-1.5 border-b-2 font-medium transition ${
                              reqSubTab === st.id
                                ? "border-[var(--accent)] text-[var(--accent)]"
                                : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
                            }`}
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>

                      <div className="p-4">
                        {(reqSubTab === "params" || reqSubTab === "headers") && (
                          <KvEditorTable
                            rows={reqSubTab === "params" ? draft.queryParams : draft.headers}
                            onChange={(rows) =>
                              setDraft(
                                reqSubTab === "params"
                                  ? { ...draft, queryParams: rows }
                                  : { ...draft, headers: rows }
                              )
                            }
                            presetAction={
                              reqSubTab === "headers"
                                ? {
                                    label: "+ JSON Content-Type",
                                    onAdd: () =>
                                      setDraft({
                                        ...draft,
                                        headers: [
                                          ...draft.headers,
                                          {
                                            key: "Content-Type",
                                            value: "application/json",
                                            enabled: true,
                                            description: "JSON Body",
                                          },
                                        ],
                                      }),
                                  }
                                : undefined
                            }
                          />
                        )}

                        {reqSubTab === "body" && (
                          <div className="space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-3 text-[12px]">
                                {(["none", "json", "raw", "form-urlencoded"] as const).map((bt) => (
                                  <label key={bt} className="inline-flex items-center gap-1.5 cursor-pointer">
                                    <input
                                      type="radio"
                                      name="bodyType"
                                      checked={draft.bodyType === bt}
                                      onChange={() => setDraft({ ...draft, bodyType: bt })}
                                      className="accent-[var(--accent)]"
                                    />
                                    <span className="font-mono">{bt}</span>
                                  </label>
                                ))}
                              </div>
                              {draft.bodyType === "json" && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDraft({
                                      ...draft,
                                      bodyContent: formatPrettyJson(draft.bodyContent),
                                    })
                                  }
                                  className="studio-btn-secondary !h-7 !text-[11.5px]"
                                >
                                  格式化 JSON
                                </button>
                              )}
                            </div>
                            {draft.bodyType !== "none" && (
                              <textarea
                                rows={7}
                                value={draft.bodyContent}
                                onChange={(e) => setDraft({ ...draft, bodyContent: e.target.value })}
                                placeholder='{"name": "example", "projectId": "{{projectId}}"}'
                                className="studio-textarea font-mono text-[12px]"
                              />
                            )}
                          </div>
                        )}

                        {reqSubTab === "assertions" && (
                          <AssertionsEditor
                            assertions={draft.assertions}
                            onChange={(assertions) => setDraft({ ...draft, assertions })}
                          />
                        )}

                        {reqSubTab === "extractors" && (
                          <ExtractorsEditor
                            extractors={draft.extractors}
                            onChange={(extractors) => setDraft({ ...draft, extractors })}
                          />
                        )}
                      </div>
                    </div>

                    {/* Live Response Inspector */}
                    {liveResult && (
                      <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] overflow-hidden">
                        <div className="px-4 py-2.5 border-b border-[var(--line)] bg-[var(--surface-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                          <div className="flex items-center gap-3">
                            <span className="font-semibold">实时响应与断言结果</span>
                            <span
                              className={`px-2 py-0.5 rounded font-mono font-bold ${
                                liveResult.passed
                                  ? "bg-emerald-500/15 text-emerald-700"
                                  : "bg-rose-500/15 text-rose-700"
                              }`}
                            >
                              HTTP {liveResult.statusCode || "ERR"} ·{" "}
                              {liveResult.passed ? "通过" : "失败"}
                            </span>
                          </div>
                          <span className="font-mono text-[var(--muted)]">
                            {liveResult.durationMs}ms · {liveResult.responseSize} B ·{" "}
                            {liveResult.resolvedUrl}
                          </span>
                        </div>
                        <AutomationStepDetails
                          step={liveResult}
                          onCreateBug={handleCreateBugFromStep}
                        />
                      </div>
                    )}
                  </div>
                )}

                {reqMode === "doc" && (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5 space-y-4">
                      <div>
                        <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">
                          接口文档说明与前置契约备注
                        </label>
                        <textarea
                          rows={3}
                          value={draft.description}
                          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                          placeholder="描述业务语义、鉴权头要求、幂等行为与错误码说明..."
                          className="studio-textarea"
                        />
                      </div>

                      <div className="space-y-2">
                        <div className="text-[12px] font-semibold">代码调用片段</div>
                        <pre className="p-3 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] font-mono text-[11.5px] overflow-x-auto">
                          {buildCurlCommand(draft, activeEnv?.baseUrl)}
                        </pre>
                      </div>
                    </div>

                    <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
                      <CommentsPanel
                        projectId={projectId}
                        entityType="api_request"
                        entityId={draft.id}
                      />
                    </div>
                  </div>
                )}

                {reqMode === "mock" && (
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
                      <label className="inline-flex items-center gap-2 font-semibold text-[13.5px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draft.mockEnabled}
                          onChange={(e) => setDraft({ ...draft, mockEnabled: e.target.checked })}
                          className="h-4 w-4 accent-[var(--accent)]"
                        />
                        启用本地 Mock 网关拦截响应
                      </label>

                      <div className="flex items-center gap-2">
                        <span className="text-[12px] text-[var(--muted)]">返回状态码</span>
                        <input
                          type="number"
                          value={draft.mockStatus}
                          onChange={(e) =>
                            setDraft({ ...draft, mockStatus: Number(e.target.value) || 200 })
                          }
                          className="studio-input w-24 font-mono"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const saved = await handleSaveDraft({ ...draft, mockEnabled: true });
                            if (saved) {
                              await handleExecuteDraft(buildMockUrl(projectId, saved.url));
                            }
                          }}
                          className="studio-btn-primary"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          保存并测试 Mock
                        </button>
                      </div>
                    </div>

                    <div className="p-3 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)] flex items-center justify-between gap-2 text-[12px]">
                      <div className="min-w-0">
                        <span className="text-[var(--muted)] mr-2">实时 Mock URL:</span>
                        <code className="font-mono text-[var(--accent)] break-all">
                          {buildMockUrl(projectId, draft.url)}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(buildMockUrl(projectId, draft.url));
                          notify("已复制 Mock 地址");
                        }}
                        className="studio-btn-secondary !h-7 !px-2.5 shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                        复制地址
                      </button>
                    </div>

                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                        <span className="font-medium text-[var(--muted)]">
                          Mock 响应模板（支持动态占位符）
                        </span>
                        <div className="flex gap-1.5 flex-wrap">
                          {["{{$randomInt}}", "{{$uuid}}", "{{$timestamp}}", "{{$isoNow}}"].map(
                            (tag) => (
                              <button
                                key={tag}
                                type="button"
                                onClick={() =>
                                  setDraft({ ...draft, mockBody: `${draft.mockBody}${tag}` })
                                }
                                className="px-2 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-mono text-[11px]"
                              >
                                + {tag}
                              </button>
                            )
                          )}
                        </div>
                      </div>
                      <textarea
                        rows={9}
                        value={draft.mockBody}
                        onChange={(e) => setDraft({ ...draft, mockBody: e.target.value })}
                        className="studio-textarea font-mono text-[12px]"
                      />
                    </div>

                    {liveResult && (
                      <div className="rounded-xl border border-[var(--line)] overflow-hidden">
                        <AutomationStepDetails step={liveResult} />
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {mainTab === "openapi" && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--line)] bg-[var(--surface-subtle)] font-semibold text-[13px] flex items-center justify-between">
              <span>Epic OpenAPI 接口契约 ({activeEpic.apiSpecs.length})</span>
              <span className="text-[11.5px] font-normal text-[var(--muted)]">
                可一键推送到左侧「API 集合与调试」发起实时测试与断言
              </span>
            </div>
            {activeEpic.apiSpecs.length === 0 ? (
              <EmptyState
                icon={<Code2 className="w-5 h-5" />}
                title="暂无接口契约"
                description="录入接口 Method、路径与响应示例，随 Handoff 交付单同步给研发。"
              />
            ) : (
              <div className="divide-y divide-[var(--line)]">
                {activeEpic.apiSpecs.map((spec, idx) => (
                  <div
                    key={`${spec.method}-${spec.path}-${idx}`}
                    className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 font-mono text-[12.5px]">
                        <span className="px-2 py-0.5 rounded-md bg-[var(--accent-soft)] text-[var(--accent)] font-semibold">
                          {spec.method}
                        </span>
                        <span className="font-semibold text-[var(--text)]">{spec.path}</span>
                      </div>
                      <div className="text-[12px] text-[var(--muted)]">{spec.summary}</div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const created = await handleSaveDraft({
                          ...EMPTY_REQUEST(projectId, collections[0]?.id ?? null),
                          name: spec.summary || `${spec.method} ${spec.path}`,
                          method: spec.method.toUpperCase(),
                          url: spec.path,
                          bodyType: spec.method === "GET" ? "none" : "json",
                          bodyContent: spec.requestExample || "{}",
                          mockBody: spec.responseExample || "{}",
                          description: spec.summary,
                        });
                        if (created) setMainTab("apifox");
                      }}
                      className="studio-btn-secondary !h-8"
                    >
                      <FileText className="w-3.5 h-3.5 text-[var(--accent)]" />
                      导入到 API 集合
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {mainTab === "git" && (
        <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[13.5px] flex items-center gap-2">
                <GitBranch className="w-4 h-4 text-[var(--accent)]" />
                本地 Git 仓库体检
              </span>
              <button
                type="button"
                onClick={() => refetchGit()}
                className="studio-btn-secondary !h-7 !px-2.5"
              >
                <RefreshCw className="w-3 h-3" />
                刷新状态
              </button>
            </div>

            {gitStatus?.available ? (
              <div className="space-y-2.5 text-[12.5px]">
                <div className="text-[var(--muted)]">
                  仓库路径：<code className="font-mono text-[var(--text)]">{gitStatus.repoPath}</code>
                </div>
                <div>
                  当前分支：
                  <span className="ml-1 px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 font-mono font-semibold">
                    {gitStatus.branch}
                  </span>
                </div>
                <div>
                  未提交改动 ({gitStatus.dirtyFiles.length})
                  {gitStatus.dirtyFiles.length > 0 && (
                    <ul className="mt-1.5 p-2.5 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)] max-h-28 overflow-y-auto font-mono text-[11.5px] text-[var(--muted)]">
                      {gitStatus.dirtyFiles.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="space-y-1 pt-1">
                  <div className="font-semibold text-[12.5px]">最近提交记录</div>
                  {gitStatus.recentCommits.map((c) => (
                    <div
                      key={c.hash}
                      className="flex justify-between gap-2 text-[12px] py-1.5 border-b border-[var(--line)] last:border-0"
                    >
                      <span className="truncate">
                        <code className="text-[var(--accent)] mr-1.5">{c.hash.slice(0, 7)}</code>
                        {c.subject}
                      </span>
                      <span className="text-[var(--muted)] shrink-0">{c.author}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-[var(--surface-subtle)] border border-[var(--line)] text-[12.5px] text-[var(--muted)]">
                {gitStatus?.error ||
                  "请在「项目设置」中填写本地 Git 仓库路径 (repoPath) 查看分支与最近提交。"}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5 space-y-3">
            <div className="font-semibold text-[13.5px] flex items-center gap-2">
              <Webhook className="w-4 h-4 text-[var(--accent)]" />
              Git Commit / PR Webhook 联动测试
            </div>
            <div className="flex gap-2">
              <input
                value={webhookMsg}
                onChange={(e) => setWebhookMsg(e.target.value)}
                placeholder="Commit message 含 [WI-xxx] 或 [PRD-xxx]"
                className="studio-input flex-1 font-mono"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await apiClient.triggerGitWebhook(workspace.project.id, {
                    ref: "refs/heads/main",
                    commits: [{ message: webhookMsg, author: { name: "developer" } }],
                  });
                  await qc.invalidateQueries({ queryKey: ["activity", workspace.project.id] });
                  setWebhookRes(JSON.stringify(res));
                }}
                className="studio-btn-primary"
              >
                触发 Webhook
              </button>
            </div>
            {webhookRes && (
              <div className="text-[12px] text-[var(--accent)] font-mono">响应: {webhookRes}</div>
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      <ModalShell
        open={Boolean(batchRunReport)}
        onClose={() => setBatchRunReport(null)}
        title="API 集合批量自动化执行报告"
        maxWidth="max-w-4xl"
      >
        {batchRunReport && (
          <AutomationReportCard run={batchRunReport} onCreateBug={handleCreateBugFromStep} />
        )}
      </ModalShell>

      <ModalShell
        open={collModalOpen}
        onClose={() => setCollModalOpen(false)}
        title={editingColl ? "重命名 API 目录" : collParentId ? "新建子目录" : "新建 API 目录"}
        maxWidth="max-w-sm"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!collName.trim()) return;
            const now = new Date().toISOString();
            await apiClient.upsertApiCollection(projectId, {
              id: editingColl?.id || `COL-${Date.now().toString(36).toUpperCase()}`,
              projectId,
              parentId: collParentId,
              name: collName.trim(),
              description: editingColl?.description || "",
              sortOrder: editingColl?.sortOrder ?? collections.length + 1,
              createdAt: editingColl?.createdAt ?? now,
              updatedAt: now,
            });
            setCollModalOpen(false);
            await refreshApifox();
          }}
          className="space-y-3"
        >
          <input
            autoFocus
            required
            value={collName}
            onChange={(e) => setCollName(e.target.value)}
            placeholder="目录名称 (如 订单交易接口)..."
            className="studio-input w-full"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCollModalOpen(false)}
              className="studio-btn-secondary"
            >
              取消
            </button>
            <button type="submit" className="studio-btn-primary">
              保存目录
            </button>
          </div>
        </form>
      </ModalShell>

      <ModalShell
        open={envModalOpen}
        onClose={() => setEnvModalOpen(false)}
        title="环境与全局变量管理"
        maxWidth="max-w-xl"
      >
        <div className="space-y-4">
          {envs.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {envs.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => {
                    setEditingEnv(ev);
                    setEnvName(ev.name);
                    setEnvBaseUrl(ev.baseUrl);
                    setEnvVarsText(JSON.stringify(ev.variables ?? {}, null, 2));
                  }}
                  className={`px-2.5 py-1 rounded-lg border text-[12px] ${
                    editingEnv?.id === ev.id
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                      : "border-[var(--line)]"
                  }`}
                >
                  {ev.name} {ev.isDefault ? "(默认)" : ""}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setEditingEnv(null);
                  setEnvName("新测试环境");
                  setEnvBaseUrl("http://127.0.0.1:3740");
                  setEnvVarsText(JSON.stringify({ projectId }, null, 2));
                }}
                className="studio-btn-secondary !h-7"
              >
                + 新环境
              </button>
            </div>
          )}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              let parsedVars: Record<string, string> = {};
              try {
                parsedVars = JSON.parse(envVarsText || "{}");
              } catch {
                notify("环境变量必须为合法 JSON 对象");
                return;
              }
              const now = new Date().toISOString();
              const res = await apiClient.upsertApiEnvironment(projectId, {
                id: editingEnv?.id || `ENV-${Date.now().toString(36).toUpperCase()}`,
                projectId,
                name: envName.trim(),
                baseUrl: envBaseUrl.trim(),
                variables: parsedVars,
                isDefault: true,
                createdAt: editingEnv?.createdAt ?? now,
                updatedAt: now,
              });
              setSelectedEnvId(res.environment.id);
              setEnvModalOpen(false);
              await refreshApifox();
              notify(`环境「${res.environment.name}」已保存并设为当前默认`);
            }}
            className="space-y-3"
          >
            <div>
              <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">
                环境名称 *
              </label>
              <input
                required
                value={envName}
                onChange={(e) => setEnvName(e.target.value)}
                className="studio-input w-full"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">
                前置 Base URL
              </label>
              <input
                value={envBaseUrl}
                onChange={(e) => setEnvBaseUrl(e.target.value)}
                placeholder="http://127.0.0.1:3740"
                className="studio-input w-full font-mono"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">
                全局变量 JSON（可在 URL / Header / Body 中使用 {"{{key}}"} 引用）
              </label>
              <textarea
                rows={4}
                value={envVarsText}
                onChange={(e) => setEnvVarsText(e.target.value)}
                className="studio-textarea font-mono text-[12px]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEnvModalOpen(false)}
                className="studio-btn-secondary"
              >
                取消
              </button>
              <button type="submit" className="studio-btn-primary">
                保存并启用
              </button>
            </div>
          </form>
        </div>
      </ModalShell>

      <ModalShell
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="导入 cURL 命令或 OpenAPI 3.0 JSON"
      >
        <div className="space-y-3.5">
          <div className="flex gap-2 text-[12px]">
            <button
              type="button"
              onClick={() => setImportKind("curl")}
              className={`px-3 py-1 rounded-lg border ${
                importKind === "curl"
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                  : "border-[var(--line)]"
              }`}
            >
              粘贴 cURL 命令
            </button>
            <button
              type="button"
              onClick={() => setImportKind("openapi")}
              className={`px-3 py-1 rounded-lg border ${
                importKind === "openapi"
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                  : "border-[var(--line)]"
              }`}
            >
              粘贴 OpenAPI / Swagger JSON
            </button>
          </div>
          <textarea
            rows={8}
            value={importRaw}
            onChange={(e) => setImportRaw(e.target.value)}
            placeholder={
              importKind === "curl"
                ? "curl -X POST 'http://127.0.0.1:3740/api/v2/...' -H 'Content-Type: application/json' -d '{\"ok\":true}'"
                : '{\n  "openapi": "3.0.0",\n  "info": { "title": "Service API" },\n  "paths": { "/api/health": { "get": { "summary": "Health" } } }\n}'
            }
            className="studio-textarea font-mono text-[12px]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setImportModalOpen(false)}
              className="studio-btn-secondary"
            >
              取消
            </button>
            <button type="button" onClick={handleImportSubmit} className="studio-btn-primary">
              解析并导入
            </button>
          </div>
        </div>
      </ModalShell>

      <ModalShell
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新增 OpenAPI 契约"
        icon={<Code2 className="w-4 h-4" />}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!path.trim()) return;
            await apiClient.upsertApiSpec(workspace.project.id, activeEpic.id, {
              method,
              path: path.trim(),
              summary: summary.trim(),
              idempotent: method === "GET" || method === "PUT",
              authRequired: true,
              requestExample: reqJson,
              responseExample: respJson,
            });
            setPath("");
            setSummary("");
            setCreateOpen(false);
            await qc.invalidateQueries({ queryKey: ["workspace", workspace.project.id] });
          }}
          className="space-y-3.5"
        >
          <div className="grid grid-cols-4 gap-2.5">
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              className="studio-select font-mono"
            >
              <option value="GET">GET</option>
              <option value="POST">POST</option>
              <option value="PUT">PUT</option>
              <option value="DELETE">DELETE</option>
            </select>
            <input
              autoFocus
              required
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder="/api/v2/..."
              className="col-span-3 studio-input font-mono"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">
              接口说明
            </label>
            <input
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="简述业务功能、鉴权与幂等要求..."
              className="studio-input w-full"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">
                请求示例 JSON
              </label>
              <textarea
                rows={3}
                value={reqJson}
                onChange={(e) => setReqJson(e.target.value)}
                className="studio-textarea font-mono text-[12px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">
                响应示例 JSON
              </label>
              <textarea
                rows={3}
                value={respJson}
                onChange={(e) => setRespJson(e.target.value)}
                className="studio-textarea font-mono text-[12px]"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="studio-btn-secondary"
            >
              取消
            </button>
            <button type="submit" className="studio-btn-primary">
              保存契约
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
}

function KvEditorTable({
  rows,
  onChange,
  presetAction,
}: {
  rows: ApiKeyValue[];
  onChange: (rows: ApiKeyValue[]) => void;
  presetAction?: { label: string; onAdd: () => void };
}) {
  return (
    <div className="space-y-2">
      {rows.map((row, idx) => (
        <div key={idx} className="grid grid-cols-12 gap-2 items-center">
          <input
            type="checkbox"
            checked={row.enabled}
            onChange={(e) =>
              onChange(rows.map((r, i) => (i === idx ? { ...r, enabled: e.target.checked } : r)))
            }
            className="col-span-1 h-4 w-4 accent-[var(--accent)]"
          />
          <input
            value={row.key}
            onChange={(e) =>
              onChange(rows.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r)))
            }
            placeholder="Key"
            className="col-span-4 studio-input !h-8 font-mono !text-[12px]"
          />
          <input
            value={row.value}
            onChange={(e) =>
              onChange(rows.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)))
            }
            placeholder="Value (支持 {{var}})"
            className="col-span-6 studio-input !h-8 font-mono !text-[12px]"
          />
          <button
            type="button"
            onClick={() => onChange(rows.filter((_, i) => i !== idx))}
            className="col-span-1 p-1.5 text-rose-600 hover:bg-rose-500/10 rounded"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
      <div className="flex items-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => onChange([...rows, { key: "", value: "", enabled: true, description: "" }])}
          className="studio-btn-secondary !h-7 !text-[11.5px]"
        >
          <Plus className="w-3 h-3" />
          添加参数行
        </button>
        {presetAction && (
          <button
            type="button"
            onClick={presetAction.onAdd}
            className="studio-btn-ghost !h-7 !text-[11.5px]"
          >
            {presetAction.label}
          </button>
        )}
      </div>
    </div>
  );
}

function AssertionsEditor({
  assertions,
  onChange,
}: {
  assertions: ApiAssertion[];
  onChange: (next: ApiAssertion[]) => void;
}) {
  return (
    <div className="space-y-2">
      {assertions.map((a, idx) => (
        <div key={a.id} className="grid grid-cols-12 gap-2 items-center">
          <input
            type="checkbox"
            checked={a.enabled}
            onChange={(e) =>
              onChange(
                assertions.map((x, i) => (i === idx ? { ...x, enabled: e.target.checked } : x))
              )
            }
            className="col-span-1 h-4 w-4 accent-[var(--accent)]"
          />
          <select
            value={a.kind}
            onChange={(e) =>
              onChange(assertions.map((x, i) => (i === idx ? { ...x, kind: e.target.value } : x)))
            }
            className="col-span-4 studio-select !h-8 !text-[12px]"
          >
            <option value="status_2xx">状态码 2xx 成功</option>
            <option value="status_equals">状态码等于</option>
            <option value="json_path_exists">JSONPath 存在且非空</option>
            <option value="json_path_equals">JSONPath 等于预期值</option>
            <option value="body_contains">响应正文包含文本</option>
            <option value="response_time_lt">响应耗时小于 (ms)</option>
          </select>
          <input
            value={a.target}
            disabled={a.kind !== "json_path_exists" && a.kind !== "json_path_equals"}
            onChange={(e) =>
              onChange(assertions.map((x, i) => (i === idx ? { ...x, target: e.target.value } : x)))
            }
            placeholder="$.data.id"
            className="col-span-3 studio-input !h-8 font-mono !text-[12px] disabled:opacity-40"
          />
          <input
            value={a.expected}
            disabled={a.kind === "status_2xx" || a.kind === "json_path_exists"}
            onChange={(e) =>
              onChange(
                assertions.map((x, i) => (i === idx ? { ...x, expected: e.target.value } : x))
              )
            }
            placeholder="期望值"
            className="col-span-3 studio-input !h-8 font-mono !text-[12px] disabled:opacity-40"
          />
          <button
            type="button"
            onClick={() => onChange(assertions.filter((_, i) => i !== idx))}
            className="col-span-1 p-1.5 text-rose-600 hover:bg-rose-500/10 rounded"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() =>
          onChange([
            ...assertions,
            {
              id: `asrt-${Date.now().toString(36)}`,
              kind: "json_path_equals",
              target: "$.ok",
              expected: "true",
              enabled: true,
            },
          ])
        }
        className="studio-btn-secondary !h-7 !text-[11.5px]"
      >
        <Plus className="w-3 h-3" />
        添加断言规则
      </button>
    </div>
  );
}

function ExtractorsEditor({
  extractors,
  onChange,
}: {
  extractors: ApiExtractor[];
  onChange: (next: ApiExtractor[]) => void;
}) {
  return (
    <div className="space-y-2">
      {extractors.map((ex, idx) => (
        <div key={ex.id} className="grid grid-cols-12 gap-2 items-center">
          <input
            type="checkbox"
            checked={ex.enabled}
            onChange={(e) =>
              onChange(
                extractors.map((x, i) => (i === idx ? { ...x, enabled: e.target.checked } : x))
              )
            }
            className="col-span-1 h-4 w-4 accent-[var(--accent)]"
          />
          <input
            value={ex.varName}
            onChange={(e) =>
              onChange(extractors.map((x, i) => (i === idx ? { ...x, varName: e.target.value } : x)))
            }
            placeholder="变量名 (如 token)"
            className="col-span-3 studio-input !h-8 font-mono !text-[12px]"
          />
          <select
            value={ex.source}
            onChange={(e) =>
              onChange(extractors.map((x, i) => (i === idx ? { ...x, source: e.target.value } : x)))
            }
            className="col-span-3 studio-select !h-8 !text-[12px]"
          >
            <option value="json_path">JSON Body (JSONPath)</option>
            <option value="header">Response Header</option>
          </select>
          <input
            value={ex.expression}
            onChange={(e) =>
              onChange(
                extractors.map((x, i) => (i === idx ? { ...x, expression: e.target.value } : x))
              )
            }
            placeholder={ex.source === "header" ? "x-request-id" : "$.data.token"}
            className="col-span-4 studio-input !h-8 font-mono !text-[12px]"
          />
          <button
            type="button"
            onClick={() => onChange(extractors.filter((_, i) => i !== idx))}
            className="col-span-1 p-1.5 text-rose-600 hover:bg-rose-500/10 rounded"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() =>
          onChange([
            ...extractors,
            {
              id: `ext-${Date.now().toString(36)}`,
              varName: "extractedId",
              source: "json_path",
              expression: "$.id",
              enabled: true,
            },
          ])
        }
        className="studio-btn-secondary !h-7 !text-[11.5px]"
      >
        <Plus className="w-3 h-3" />
        添加变量提取器
      </button>
    </div>
  );
}
