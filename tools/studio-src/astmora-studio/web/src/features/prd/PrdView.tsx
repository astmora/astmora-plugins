import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Bold,
  Camera,
  CheckCircle2,
  CheckSquare,
  Code,
  Columns2,
  Eye,
  FileText,
  FlaskConical,
  GitCompare,
  Heading3,
  Italic,
  Layers,
  List,
  ListChecks,
  Monitor,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  Smartphone,
  Trash2,
} from "lucide-react";
import { CommentsPanel } from "@/components/CommentsPanel";
import { MarkdownView } from "@/components/MarkdownView";
import { EmptyState, ModalShell, PageHeader, PriorityBadge, StatusBadge } from "@/components/ui";
import { apiClient } from "@/lib/apiClient";
import { formatShortTime, lintPrdBlocksClient } from "@/lib/studioHelpers";
import { useWorkbenchStore } from "@/stores/workbenchStore";
import type { PrdBlock, PrdBlockKind, PrdBlockStatus, ScreenNodeData } from "@/types";
import { MermaidPreview } from "./MermaidPreview";

const KIND_LABELS: Record<PrdBlockKind, string> = {
  feature: "功能规格",
  rule: "业务规则",
  edge_case: "边界异常",
  acceptance: "验收条件",
};

type EditorMode = "split" | "edit" | "preview";

export function PrdView() {
  const qc = useQueryClient();
  const projectId = useWorkbenchStore((s) => s.selectedProjectId);
  const epicId = useWorkbenchStore((s) => s.selectedEpicId);
  const setActiveSection = useWorkbenchStore((s) => s.setActiveSection);
  const setHighlightedScreenIds = useWorkbenchStore((s) => s.setHighlightedScreenIds);
  const openDrawer = useWorkbenchStore((s) => s.openDrawer);
  const openInspector = useWorkbenchStore((s) => s.openInspector);

  const [selectedBlockId, setSelectedBlockId] = useState<string>("");
  const [outlineSearch, setOutlineSearch] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newKind, setNewKind] = useState<PrdBlockKind>("feature");
  const [newPriority, setNewPriority] = useState("P0");
  const [newContent, setNewContent] = useState("");
  const [adding, setAdding] = useState(false);

  const [showSnapshots, setShowSnapshots] = useState(false);
  const [snapLabel, setSnapLabel] = useState("");
  const [compareSnapId, setCompareSnapId] = useState("");
  const [showMermaid, setShowMermaid] = useState(false);
  const [mermaidDraft, setMermaidDraft] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const { data: workspace } = useQuery({
    queryKey: ["workspace", projectId],
    queryFn: () => apiClient.getWorkspace(projectId),
    enabled: Boolean(projectId),
  });

  const activeEpic =
    workspace?.epics.find((e) => e.id === (epicId || workspace.project.activeEpicId)) ??
    workspace?.epics[0];

  const blocks = activeEpic?.prdBlocks ?? [];
  const lintIssues = useMemo(() => lintPrdBlocksClient(blocks), [blocks]);

  const filteredOutline = useMemo(() => {
    const q = outlineSearch.trim().toLowerCase();
    if (!q) return blocks;
    return blocks.filter(
      (b) =>
        b.id.toLowerCase().includes(q) ||
        b.title.toLowerCase().includes(q) ||
        b.content.toLowerCase().includes(q)
    );
  }, [blocks, outlineSearch]);

  if (!workspace || !activeEpic) {
    return (
      <EmptyState
        icon={<FileText className="w-5 h-5" />}
        title="未选择项目或迭代"
        description="请在左侧边栏选择项目后进入受控 PRD 工作台。"
      />
    );
  }

  const activeBlock = blocks.find((b) => b.id === selectedBlockId) ?? blocks[0] ?? null;

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["workspace", workspace.project.id] });
    await qc.invalidateQueries({ queryKey: ["projects"] });
  };

  const notify = (text: string) => {
    setMsg(text);
    setTimeout(() => setMsg(null), 2600);
  };

  const saveBlock = async (b: PrdBlock) => {
    await apiClient.upsertPrdBlock(workspace.project.id, activeEpic.id, b);
    await refresh();
    notify(`已保存 ${b.id}`);
  };

  const deriveStoryFromBlock = async (b: PrdBlock) => {
    const now = new Date().toISOString();
    const res = await apiClient.upsertWorkItem(workspace.project.id, {
      id: `ST-${Date.now().toString(36).toUpperCase()}`,
      projectId: workspace.project.id,
      epicId: activeEpic.id,
      itemType: "story",
      title: `实现: ${b.title}`,
      description: b.content,
      role: "fullstack",
      priority: b.priority,
      status: "todo",
      assignee: "待认领",
      reporter: "PRD 派生",
      estimateHours: 4,
      labels: ["prd-derived", b.kind],
      linkedBlockIds: [b.id],
      linkedScreenIds: b.screenIds,
      stale: false,
      checklist: [`对照受控 PRD ${b.id} 验收条件`],
      reproSteps: "",
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    await qc.invalidateQueries({ queryKey: ["workItems", workspace.project.id] });
    await refresh();
    openDrawer({ type: "work_item", id: res.workItem.id });
    notify(`已由 ${b.id} 派生 Story ${res.workItem.id}`);
  };

  const deriveTestCaseFromBlock = async (b: PrdBlock) => {
    const res = await apiClient.upsertTestCase(workspace.project.id, {
      id: `TC-${Date.now().toString(36).toUpperCase()}`,
      projectId: workspace.project.id,
      epicId: activeEpic.id,
      title: `验证: ${b.title}`,
      priority: b.priority,
      caseType: "functional",
      reviewStatus: "approved",
      linkedBlockId: b.id,
      linkedScreenId: b.screenIds[0] ?? null,
      precondition: `PRD ${b.id} 已处于 ${b.status} 状态`,
      steps: [
        `进入关联画面 ${b.screenIds.join(", ") || "主页面"}`,
        `按规格执行: ${b.content.slice(0, 60)}`,
      ],
      expected: "功能行为与状态流转符合受控 PRD 定义",
      status: "untested",
      version: 1,
    });
    await qc.invalidateQueries({ queryKey: ["qa", workspace.project.id] });
    await refresh();
    notify(`已生成测试用例 ${res.testCase.id}`);
  };

  const comparedSnapshot = activeEpic.snapshots.find((s) => s.id === compareSnapId);

  return (
    <div className="h-full flex flex-col">
      <PageHeader
        icon={<FileText className="w-4 h-4" />}
        title={`${activeEpic.name} · 受控 PRD`}
        count={blocks.length}
        subtitle={
          activeEpic.summary || "Markdown 分屏编辑 · 状态审批流转 · Linter 检查 · 画布原型卡片双向联动"
        }
        actions={
          <>
            <button
              type="button"
              onClick={async () => {
                const res = await apiClient.auditEpic(workspace.project.id, activeEpic.id);
                await refresh();
                notify(`服务端 Linter 审计完成: ${res.summary}`);
              }}
              className="studio-btn-secondary"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
              Linter 检查 ({lintIssues.length})
            </button>
            <button
              type="button"
              onClick={() => setShowMermaid((v) => !v)}
              className="studio-btn-secondary"
            >
              {showMermaid ? "隐藏状态机" : "状态机图"}
            </button>
            <button
              type="button"
              onClick={() => setShowSnapshots((v) => !v)}
              className="studio-btn-secondary"
            >
              <GitCompare className="w-3.5 h-3.5 text-[var(--accent)]" />
              快照对比 ({activeEpic.snapshots.length})
            </button>
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="studio-btn-primary"
            >
              <Plus className="w-3.5 h-3.5" />
              新增规格块
            </button>
          </>
        }
      />

      <div className="flex-1 min-h-0 flex">
        {/* PRD Outline */}
        <aside className="w-[272px] shrink-0 border-r border-[var(--line)] bg-[var(--sidebar-bg)] flex flex-col">
          <div className="p-2.5 border-b border-[var(--line)] space-y-2">
            <div className="text-[11.5px] font-semibold text-[var(--muted)] px-1 flex justify-between">
              <span>需求目录大纲</span>
              <span className="font-mono">{filteredOutline.length}</span>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={outlineSearch}
                onChange={(e) => setOutlineSearch(e.target.value)}
                placeholder="筛选 PRD 编号或标题..."
                className="studio-input !h-8 !pl-8 w-full !text-[12px]"
              />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {filteredOutline.map((b) => {
              const active = b.id === activeBlock?.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setSelectedBlockId(b.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-lg transition border ${
                    active
                      ? "border-[var(--accent)]/40 bg-[var(--panel)] shadow-xs"
                      : "border-transparent hover:bg-black/5"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-mono text-[11px] text-[var(--muted)]">{b.id}</span>
                    <StatusBadge status={b.status} />
                  </div>
                  <div className="font-medium text-[13px] truncate mt-1">{b.title}</div>
                  <div className="flex items-center justify-between text-[11px] text-[var(--muted)] mt-1">
                    <span>{KIND_LABELS[b.kind]}</span>
                    <span>
                      {b.priority} · {b.screenIds.length} 画面
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Main Split Editorial Canvas */}
        <div className="flex-1 min-w-0 overflow-y-auto p-6 space-y-5">
          {msg && (
            <div className="px-4 py-2.5 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/25 text-[12.5px]">
              {msg}
            </div>
          )}

          {showMermaid && (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[13.5px]">业务状态机 (Mermaid)</span>
                <button
                  type="button"
                  onClick={async () => {
                    await apiClient.saveEpic(workspace.project.id, {
                      ...activeEpic,
                      stateMachineMermaid: mermaidDraft ?? activeEpic.stateMachineMermaid,
                    });
                    await refresh();
                    notify("状态机语法已保存");
                  }}
                  className="studio-btn-primary !h-7"
                >
                  保存语法
                </button>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <textarea
                  rows={8}
                  value={mermaidDraft ?? activeEpic.stateMachineMermaid}
                  onChange={(e) => setMermaidDraft(e.target.value)}
                  className="studio-textarea font-mono text-[12px] bg-[var(--surface-subtle)]"
                />
                <MermaidPreview chart={mermaidDraft ?? activeEpic.stateMachineMermaid} />
              </div>
            </div>
          )}

          {showSnapshots && (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[13.5px]">基线快照与差异对比</span>
                <div className="flex gap-2">
                  <input
                    value={snapLabel}
                    onChange={(e) => setSnapLabel(e.target.value)}
                    placeholder="快照标签 (如 v1.2-定稿)"
                    className="studio-input w-56"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await apiClient.createSnapshot(
                        workspace.project.id,
                        activeEpic.id,
                        snapLabel.trim() || `Snapshot-${new Date().toLocaleTimeString()}`,
                        "人工基线定稿"
                      );
                      setSnapLabel("");
                      await refresh();
                      notify("已生成 PRD 基线快照");
                    }}
                    className="studio-btn-primary"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    拍摄快照
                  </button>
                </div>
              </div>

              {activeEpic.snapshots.length > 0 && (
                <div className="space-y-3">
                  <select
                    value={compareSnapId}
                    onChange={(e) => setCompareSnapId(e.target.value)}
                    className="studio-select w-80"
                  >
                    <option value="">选择历史快照与当前 PRD 对比...</option>
                    {activeEpic.snapshots.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label} ({formatShortTime(s.createdAt)} · {s.prdBlocks.length} 块)
                      </option>
                    ))}
                  </select>
                  {comparedSnapshot && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[12px]">
                      {blocks.map((cur) => {
                        const prev = comparedSnapshot.prdBlocks.find((pb) => pb.id === cur.id);
                        const changed =
                          !prev || prev.content !== cur.content || prev.title !== cur.title;
                        return (
                          <div
                            key={cur.id}
                            className={`p-3 rounded-xl border ${
                              changed
                                ? "border-amber-500/40 bg-amber-500/5"
                                : "border-[var(--line)] opacity-75"
                            }`}
                          >
                            <div className="font-semibold">
                              {cur.id} · {cur.title} {changed ? "（有变更）" : "（未变化）"}
                            </div>
                            {changed && prev && (
                              <div className="mt-1 text-rose-600 line-through">
                                旧: {prev.content.slice(0, 120)}
                              </div>
                            )}
                            {changed && (
                              <div className="mt-0.5 text-emerald-700">
                                新: {cur.content.slice(0, 120)}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeBlock ? (
            <PrdBlockEditorCard
              projectId={workspace.project.id}
              block={activeBlock}
              screens={activeEpic.screens}
              issues={lintIssues.filter((i) => i.blockId === activeBlock.id)}
              onSave={saveBlock}
              onTransition={async (status) => {
                await apiClient.transitionPrdStatus(
                  workspace.project.id,
                  activeEpic.id,
                  activeBlock.id,
                  status,
                  `变更状态为 ${status}`
                );
                await refresh();
                notify(`PRD ${activeBlock.id} 状态已变更为 ${status}`);
              }}
              onDelete={async () => {
                await apiClient.deletePrdBlock(workspace.project.id, activeEpic.id, activeBlock.id);
                setSelectedBlockId("");
                await refresh();
              }}
              onDeriveStory={() => deriveStoryFromBlock(activeBlock)}
              onDeriveTest={() => deriveTestCaseFromBlock(activeBlock)}
              onJumpCanvas={(screenIds) => {
                setHighlightedScreenIds(screenIds);
                setActiveSection("canvas");
              }}
              onInspectScreen={(screenId) => {
                setHighlightedScreenIds([screenId]);
                openInspector(screenId, "interact");
                setActiveSection("canvas");
              }}
            />
          ) : (
            <EmptyState
              icon={<FileText className="w-5 h-5" />}
              title="当前 Epic 暂无 PRD 规格块"
              description="通过受控 PRD 文档定义业务规则与验收条件，并与画布原型和研发任务双向绑定。"
              action={
                <button type="button" onClick={() => setAdding(true)} className="studio-btn-primary">
                  <Plus className="w-3.5 h-3.5" />
                  新增第一个规格块
                </button>
              }
            />
          )}
        </div>
      </div>

      <ModalShell
        open={adding}
        onClose={() => setAdding(false)}
        title="新建受控 PRD 规格块"
        icon={<FileText className="w-4 h-4" />}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newTitle.trim()) return;
            const id = `PRD-${Date.now().toString(36).toUpperCase()}`;
            await saveBlock({
              id,
              projectId: workspace.project.id,
              epicId: activeEpic.id,
              kind: newKind,
              title: newTitle.trim(),
              content: newContent.trim(),
              priority: newPriority,
              screenIds: [],
              status: "draft",
              checked: false,
              version: 1,
            });
            setSelectedBlockId(id);
            setNewTitle("");
            setNewContent("");
            setAdding(false);
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">规格标题 *</label>
            <input
              autoFocus
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="例如：下单风控拦截与金额校验规则"
              className="studio-input w-full"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">规格分类</label>
              <select
                value={newKind}
                onChange={(e) => setNewKind(e.target.value as PrdBlockKind)}
                className="studio-select w-full"
              >
                <option value="feature">功能规格 (feature)</option>
                <option value="rule">业务规则 (rule)</option>
                <option value="edge_case">边界异常 (edge_case)</option>
                <option value="acceptance">验收条件 (acceptance)</option>
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">优先级</label>
              <select
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value)}
                className="studio-select w-full"
              >
                <option value="P0">P0</option>
                <option value="P1">P1</option>
                <option value="P2">P2</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">
              详细规格（支持 Markdown 与 - [ ] 验收复选框）
            </label>
            <textarea
              rows={5}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="清晰描述触发时机、校验逻辑与预期状态变化..."
              className="studio-textarea"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAdding(false)} className="studio-btn-secondary">
              取消
            </button>
            <button type="submit" className="studio-btn-primary">
              创建规格块
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
}

function PrdBlockEditorCard({
  projectId,
  block,
  screens,
  issues,
  onSave,
  onTransition,
  onDelete,
  onDeriveStory,
  onDeriveTest,
  onJumpCanvas,
  onInspectScreen,
}: {
  projectId: string;
  block: PrdBlock;
  screens: ScreenNodeData[];
  issues: { severity: string; message: string; suggestion: string }[];
  onSave: (b: PrdBlock) => Promise<void>;
  onTransition: (status: PrdBlockStatus) => Promise<void>;
  onDelete: () => Promise<void>;
  onDeriveStory: () => Promise<void>;
  onDeriveTest: () => Promise<void>;
  onJumpCanvas: (screenIds: string[]) => void;
  onInspectScreen: (screenId: string) => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [title, setTitle] = useState(block.title);
  const [content, setContent] = useState(block.content);
  const [priority, setPriority] = useState(block.priority);
  const [screenIds, setScreenIds] = useState<string[]>(block.screenIds);
  const [editorMode, setEditorMode] = useState<EditorMode>("split");

  const [lastId, setLastId] = useState(block.id);
  if (block.id !== lastId) {
    setLastId(block.id);
    setTitle(block.title);
    setContent(block.content);
    setPriority(block.priority);
    setScreenIds(block.screenIds);
  }

  const insertSyntax = (prefix: string, suffix = "", placeholder = "") => {
    const el = textareaRef.current;
    if (!el) {
      setContent((prev) => `${prev}${prev ? "\n" : ""}${prefix}${placeholder}${suffix}`);
      return;
    }
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const selected = content.slice(start, end) || placeholder;
    const next = `${content.slice(0, start)}${prefix}${selected}${suffix}${content.slice(end)}`;
    setContent(next);
    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + prefix.length + selected.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const handleToggleCheckbox = (lineIndex: number, checked: boolean) => {
    const lines = content.split("\n");
    if (lineIndex < 0 || lineIndex >= lines.length) return;
    lines[lineIndex] = checked
      ? lines[lineIndex].replace(/-\s*\[\s*\]/, "- [x]")
      : lines[lineIndex].replace(/-\s*\[[xX]\]/, "- [ ]");
    setContent(lines.join("\n"));
  };

  const linkedScreens = screens.filter((s) => screenIds.includes(s.id));

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-6 space-y-5">
        {/* Header + View Switcher + Approval Stepper */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--line)]">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="font-mono font-bold text-[14px]">{block.id}</span>
            <span className="px-2 py-0.5 rounded-md bg-[var(--surface-subtle)] border border-[var(--line)] text-[11.5px]">
              {KIND_LABELS[block.kind]}
            </span>
            <StatusBadge status={block.status} />
            <PriorityBadge priority={block.priority} />
            <span className="text-[11.5px] text-[var(--muted)]">v{block.version}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Split / Edit / Preview Mode Switcher */}
            <div className="flex items-center rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-0.5 text-[11.5px]">
              <button
                type="button"
                onClick={() => setEditorMode("split")}
                className={`px-2.5 py-1 rounded-md inline-flex items-center gap-1 transition ${
                  editorMode === "split"
                    ? "bg-[var(--panel)] text-[var(--accent)] font-semibold shadow-2xs"
                    : "text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                分屏预览
              </button>
              <button
                type="button"
                onClick={() => setEditorMode("edit")}
                className={`px-2.5 py-1 rounded-md inline-flex items-center gap-1 transition ${
                  editorMode === "edit"
                    ? "bg-[var(--panel)] text-[var(--accent)] font-semibold shadow-2xs"
                    : "text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                <Pencil className="w-3.5 h-3.5" />
                纯编辑
              </button>
              <button
                type="button"
                onClick={() => setEditorMode("preview")}
                className={`px-2.5 py-1 rounded-md inline-flex items-center gap-1 transition ${
                  editorMode === "preview"
                    ? "bg-[var(--panel)] text-[var(--accent)] font-semibold shadow-2xs"
                    : "text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                纯阅读
              </button>
            </div>

            {block.status !== "in_review" && block.status !== "approved" && (
              <button
                type="button"
                onClick={() => onTransition("in_review")}
                className="studio-btn-secondary !h-8 text-amber-700"
              >
                提交评审
              </button>
            )}
            {block.status !== "approved" && (
              <button
                type="button"
                onClick={() => onTransition("approved")}
                className="studio-btn-primary !h-8"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                批准生效
              </button>
            )}
            {block.status === "approved" && (
              <button
                type="button"
                onClick={() => onTransition("superseded")}
                className="studio-btn-secondary !h-8"
              >
                标记废弃
              </button>
            )}
            <button
              type="button"
              onClick={onDelete}
              title="删除规格块"
              className="studio-btn-ghost !h-8 text-rose-600 hover:!bg-rose-500/10"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="md:col-span-4 studio-input font-semibold"
          />
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            className="studio-select"
          >
            <option value="P0">P0</option>
            <option value="P1">P1</option>
            <option value="P2">P2</option>
          </select>
        </div>

        {/* Markdown Formatting Toolbar (visible in Edit or Split mode) */}
        {editorMode !== "preview" && (
          <div className="flex flex-wrap items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--sidebar-bg)]">
            <button
              type="button"
              onClick={() => insertSyntax("### ", "", "子章节标题")}
              title="小标题"
              className="p-1.5 rounded hover:bg-black/5 text-[var(--muted)] hover:text-[var(--text)]"
            >
              <Heading3 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => insertSyntax("**", "**", "关键规则")}
              title="加粗"
              className="p-1.5 rounded hover:bg-black/5 text-[var(--muted)] hover:text-[var(--text)]"
            >
              <Bold className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => insertSyntax("*", "*", "补充说明")}
              title="斜体"
              className="p-1.5 rounded hover:bg-black/5 text-[var(--muted)] hover:text-[var(--text)]"
            >
              <Italic className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => insertSyntax("- ", "", "列表要点")}
              title="无序列表"
              className="p-1.5 rounded hover:bg-black/5 text-[var(--muted)] hover:text-[var(--text)]"
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => insertSyntax("- [ ] ", "", "验收检查项")}
              title="插入验收复选框"
              className="p-1.5 rounded hover:bg-black/5 text-[var(--muted)] hover:text-[var(--text)]"
            >
              <CheckSquare className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => insertSyntax("`", "`", "fieldName")}
              title="行内代码"
              className="p-1.5 rounded hover:bg-black/5 text-[var(--muted)] hover:text-[var(--text)]"
            >
              <Code className="w-3.5 h-3.5" />
            </button>
            <span className="h-4 w-px bg-[var(--line)] mx-1" />
            <button
              type="button"
              onClick={() =>
                insertSyntax(
                  "\n**Given** ",
                  "\n**When** 用户执行关键动作\n**Then** 系统完成状态流转并提示\n",
                  "前置条件与上下文"
                )
              }
              className="px-2 py-1 rounded text-[11.5px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
            >
              + Given / When / Then 模板
            </button>
          </div>
        )}

        {/* Split / Edit / Preview Canvas */}
        <div
          className={
            editorMode === "split"
              ? "grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch"
              : "space-y-2"
          }
        >
          {editorMode !== "preview" && (
            <textarea
              ref={textareaRef}
              rows={11}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="编写受控 PRD 规格内容，支持 Markdown 标题、加粗、#工单引用及 - [ ] 验收清单..."
              className="studio-textarea bg-[var(--surface-subtle)] leading-relaxed font-mono text-[12.5px] min-h-[260px]"
            />
          )}

          {editorMode !== "edit" && (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--canvas-bg)] p-4 min-h-[260px] overflow-y-auto">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] pb-2 mb-2 border-b border-[var(--line)] flex items-center justify-between">
                <span>实时渲染预览（支持直接勾选验收清单）</span>
                <span className="font-mono">#ID 自动高亮</span>
              </div>
              {content.trim() ? (
                <MarkdownView content={content} onToggleCheckbox={handleToggleCheckbox} />
              ) : (
                <div className="py-12 text-center text-[12px] text-[var(--muted)]">
                  暂无规格正文内容
                </div>
              )}
            </div>
          )}
        </div>

        {issues.length > 0 && (
          <div className="space-y-2">
            {issues.map((is, idx) => (
              <div
                key={idx}
                className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2.5"
              >
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-[12.5px] text-amber-800 dark:text-amber-200">
                    {is.message}
                  </div>
                  <div className="text-[12px] text-[var(--muted)] mt-0.5">{is.suggestion}</div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Linked Canvas Screen Cards + Screen Toggle Chips */}
        <div className="space-y-3 pt-2 border-t border-[var(--line)]">
          <div className="text-[12.5px] font-semibold flex items-center justify-between">
            <span>关联画布界面 ({screenIds.length})</span>
            {screenIds.length > 0 && (
              <button
                type="button"
                onClick={() => onJumpCanvas(screenIds)}
                className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline font-medium"
              >
                <Layers className="w-3.5 h-3.5" />
                在画布中定位全部关联画面
              </button>
            )}
          </div>

          {/* Visual Linked Screen Cards */}
          {linkedScreens.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {linkedScreens.map((scr) => (
                <button
                  key={scr.id}
                  type="button"
                  onClick={() => onInspectScreen(scr.id)}
                  className="text-left p-3 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] hover:border-[var(--accent)] transition group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[var(--accent)]">
                      {scr.viewport === "mobile" ? (
                        <Smartphone className="w-3.5 h-3.5" />
                      ) : (
                        <Monitor className="w-3.5 h-3.5" />
                      )}
                      {scr.viewport}
                    </span>
                    {scr.stale && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 text-[10px]">
                        需同步
                      </span>
                    )}
                  </div>
                  <div className="font-semibold text-[13px] mt-1 group-hover:text-[var(--accent)] truncate">
                    {scr.title}
                  </div>
                  <div className="text-[11px] font-mono text-[var(--muted)] truncate mt-0.5">
                    {scr.route || scr.template}
                  </div>
                  {scr.summary && (
                    <div className="text-[11.5px] text-[var(--muted)] line-clamp-1 mt-1">
                      {scr.summary}
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}

          {/* Toggle Chips for all epic screens */}
          <div className="flex flex-wrap gap-1.5">
            {screens.map((scr) => {
              const linked = screenIds.includes(scr.id);
              return (
                <button
                  key={scr.id}
                  type="button"
                  onClick={() =>
                    setScreenIds((prev) =>
                      prev.includes(scr.id) ? prev.filter((x) => x !== scr.id) : [...prev, scr.id]
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg border text-[12px] transition ${
                    linked
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                      : "border-[var(--line)] text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
                  }`}
                >
                  {linked ? "✓ " : "+ "}
                  {scr.title}
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-4 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            <button type="button" onClick={onDeriveStory} className="studio-btn-secondary">
              <ListChecks className="w-3.5 h-3.5 text-[var(--accent)]" />
              派生 Story 任务
            </button>
            <button type="button" onClick={onDeriveTest} className="studio-btn-secondary">
              <FlaskConical className="w-3.5 h-3.5 text-sky-600" />
              派生测试用例
            </button>
          </div>

          <button
            type="button"
            onClick={() => onSave({ ...block, title, content, priority, screenIds })}
            className="studio-btn-primary"
          >
            保存修改
          </button>
        </div>
      </div>

      {/* Block Discussion Comments */}
      <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
        <CommentsPanel projectId={projectId} entityType="prd_block" entityId={block.id} />
      </div>
    </div>
  );
}
