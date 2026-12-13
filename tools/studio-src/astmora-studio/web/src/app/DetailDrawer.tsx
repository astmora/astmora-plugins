import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ExternalLink,
  GitBranch,
  Link2,
  ListChecks,
  Maximize2,
  Minimize2,
  Paperclip,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { CommentsPanel } from "@/components/CommentsPanel";
import { MarkdownView } from "@/components/MarkdownView";
import { PriorityBadge, StatusBadge } from "@/components/ui";
import { apiClient, resolveBlobUrl } from "@/lib/apiClient";
import { formatShortTime } from "@/lib/studioHelpers";
import { useWorkbenchStore } from "@/stores/workbenchStore";
import type { WorkItem, WorkItemRelation } from "@/types";

export function DetailDrawer() {
  const qc = useQueryClient();
  const drawer = useWorkbenchStore((s) => s.drawer);
  const openDrawer = useWorkbenchStore((s) => s.openDrawer);
  const projectId = useWorkbenchStore((s) => s.selectedProjectId);
  const epicId = useWorkbenchStore((s) => s.selectedEpicId);
  const setActiveSection = useWorkbenchStore((s) => s.setActiveSection);
  const openInspector = useWorkbenchStore((s) => s.openInspector);

  const [expanded, setExpanded] = useState(false);
  const [bottomTab, setBottomTab] = useState<"comments" | "timeline">("comments");

  // WorkItem editing buffers
  const [titleDraft, setTitleDraft] = useState("");
  const [descDraft, setDescDraft] = useState("");
  const [descMode, setDescMode] = useState<"preview" | "edit">("preview");
  const [subTitle, setSubTitle] = useState("");
  const [checkText, setCheckText] = useState("");
  const [labelText, setLabelText] = useState("");
  const [relTargetId, setRelTargetId] = useState("");
  const [relType, setRelType] = useState<WorkItemRelation["relationType"]>("relates_to");

  const { data: workspace } = useQuery({
    queryKey: ["workspace", projectId],
    queryFn: () => apiClient.getWorkspace(projectId),
    enabled: Boolean(drawer && projectId),
  });

  const { data: workItemsData } = useQuery({
    queryKey: ["workItems", projectId],
    queryFn: () => apiClient.listWorkItems(projectId),
    enabled: Boolean(drawer && projectId),
  });

  const { data: cyclesData } = useQuery({
    queryKey: ["cycles", projectId],
    queryFn: () => apiClient.listCycles(projectId),
    enabled: Boolean(drawer && projectId && drawer.type === "work_item"),
  });

  const { data: modulesData } = useQuery({
    queryKey: ["modules", projectId],
    queryFn: () => apiClient.listModules(projectId),
    enabled: Boolean(drawer && projectId && drawer.type === "work_item"),
  });

  const { data: relationsData } = useQuery({
    queryKey: ["workItemRelations", projectId, drawer?.id],
    queryFn: () => apiClient.listRelations(projectId, drawer!.id),
    enabled: Boolean(drawer && projectId && drawer.type === "work_item"),
  });

  const { data: attachmentsData } = useQuery({
    queryKey: ["attachments", projectId, drawer?.type, drawer?.id],
    queryFn: () => apiClient.listAttachments(projectId, drawer!.type, drawer!.id),
    enabled: Boolean(drawer && projectId),
  });

  const { data: activityData } = useQuery({
    queryKey: ["activity", projectId],
    queryFn: () => apiClient.listActivity(projectId, 40),
    enabled: Boolean(drawer && projectId && bottomTab === "timeline"),
  });

  const allWorkItems = workItemsData?.workItems ?? [];
  const workItem = allWorkItems.find((w) => w.id === drawer?.id);

  useEffect(() => {
    if (workItem) {
      setTitleDraft(workItem.title);
      setDescDraft(workItem.description || workItem.reproSteps || "");
    }
  }, [workItem?.id, workItem?.title, workItem?.description, workItem?.reproSteps]);

  if (!drawer || !projectId) return null;

  const activeEpic =
    workspace?.epics.find((e) => e.id === (epicId || workspace.project.activeEpicId)) ??
    workspace?.epics[0];
  const prdBlock = workspace?.epics.flatMap((e) => e.prdBlocks).find((b) => b.id === drawer.id);
  const screen = workspace?.epics.flatMap((e) => e.screens).find((s) => s.id === drawer.id);
  const testCase = workspace?.epics.flatMap((e) => e.testCases).find((tc) => tc.id === drawer.id);
  const attachments = attachmentsData?.attachments ?? [];

  const subItems = workItem ? allWorkItems.filter((w) => w.parentId === workItem.id) : [];
  const relations = relationsData?.relations ?? [];
  const cycles = cyclesData?.cycles ?? [];
  const modules = modulesData?.modules ?? [];
  const epics = workspace?.epics ?? [];
  const entityEvents = (activityData?.events ?? []).filter(
    (ev) => ev.entityId === drawer.id
  );

  const patchItem = async (next: WorkItem) => {
    await apiClient.patchWorkItem(projectId, next.id, next, next.version);
    await qc.invalidateQueries({ queryKey: ["workItems", projectId] });
    await qc.invalidateQueries({ queryKey: ["workspace", projectId] });
    await qc.invalidateQueries({ queryKey: ["projects"] });
  };

  const widthCls =
    drawer.type === "work_item"
      ? expanded
        ? "w-[960px] max-w-[96vw]"
        : "w-[740px] max-w-[94vw]"
      : "w-[440px] max-w-[92vw]";

  return (
    <aside
      className={`${widthCls} border-l border-[var(--line)] bg-[var(--panel)] h-full flex flex-col shrink-0 shadow-2xl z-30 transition-all`}
    >
      <div className="h-[52px] px-5 border-b border-[var(--line)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-[var(--accent-soft)] text-[var(--accent)] font-semibold">
            {drawer.type}
          </span>
          <span className="text-[12.5px] font-mono text-[var(--muted)] truncate">
            {drawer.id}
          </span>
          {workItem && <StatusBadge status={workItem.status} />}
        </div>
        <div className="flex items-center gap-1">
          {drawer.type === "work_item" && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? "收缩抽屉宽度" : "宽屏聚焦视图"}
              className="p-1.5 rounded-lg hover:bg-[var(--surface-subtle)] text-[var(--muted)]"
            >
              {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => openDrawer(null)}
            className="p-1.5 rounded-lg hover:bg-[var(--surface-subtle)] text-[var(--muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Main Detail Column */}
        <div className="flex-1 min-w-0 overflow-y-auto p-5 space-y-5 text-[13px]">
          {drawer.type === "work_item" && workItem && (
            <>
              <input
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => {
                  if (titleDraft.trim() && titleDraft !== workItem.title) {
                    void patchItem({ ...workItem, title: titleDraft.trim() });
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && titleDraft.trim()) {
                    void patchItem({ ...workItem, title: titleDraft.trim() });
                  }
                }}
                className="w-full text-[17px] font-bold bg-transparent border border-transparent hover:border-[var(--line)] focus:border-[var(--accent)] rounded-lg px-2 py-1 -mx-2 outline-none"
              />

              {/* Markdown Description with Edit / Preview */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[var(--muted)]">详细规格 / 描述</span>
                  <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setDescMode("preview")}
                      className={`px-2 py-0.5 rounded-md ${
                        descMode === "preview" ? "bg-[var(--panel)] font-medium" : "text-[var(--muted)]"
                      }`}
                    >
                      阅读预览
                    </button>
                    <button
                      type="button"
                      onClick={() => setDescMode("edit")}
                      className={`px-2 py-0.5 rounded-md ${
                        descMode === "edit" ? "bg-[var(--panel)] font-medium" : "text-[var(--muted)]"
                      }`}
                    >
                      编辑 Markdown
                    </button>
                  </div>
                </div>

                {descMode === "edit" ? (
                  <div className="space-y-2">
                    <textarea
                      rows={5}
                      value={descDraft}
                      onChange={(e) => setDescDraft(e.target.value)}
                      className="studio-textarea font-mono text-[12.5px]"
                      placeholder="支持 Markdown（- [ ] 清单、#WI-1 引用、**加粗**）..."
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={async () => {
                          await patchItem({ ...workItem, description: descDraft });
                          setDescMode("preview");
                        }}
                        className="studio-btn-primary !h-7"
                      >
                        保存描述
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    onClick={() => setDescMode("edit")}
                    className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)]/50 cursor-text hover:border-[var(--line-strong)]"
                  >
                    {descDraft ? (
                      <MarkdownView content={descDraft} />
                    ) : (
                      <span className="text-[var(--muted)] text-[12px]">点击添加工作项描述...</span>
                    )}
                  </div>
                )}
              </div>

              {/* Sub-Items Tree */}
              <div className="space-y-2.5 pt-2 border-t border-[var(--line)]">
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold flex items-center gap-1.5">
                    <ListChecks className="w-3.5 h-3.5 text-[var(--accent)]" />
                    子任务拆解 Sub-items ({subItems.filter((s) => s.status === "done").length}/{subItems.length})
                  </span>
                </div>
                {subItems.length > 0 && (
                  <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] overflow-hidden">
                    {subItems.map((sub) => (
                      <div
                        key={sub.id}
                        className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-[var(--surface-subtle)]"
                      >
                        <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={sub.status === "done" || sub.status === "closed"}
                            onChange={(e) =>
                              void patchItem({
                                ...sub,
                                status: e.target.checked ? "done" : "todo",
                              })
                            }
                            className="accent-[var(--accent)]"
                          />
                          <span
                            className={`text-[12.5px] truncate ${
                              sub.status === "done" ? "line-through text-[var(--muted)]" : ""
                            }`}
                          >
                            {sub.title}
                          </span>
                        </label>
                        <button
                          type="button"
                          onClick={() => openDrawer({ type: "work_item", id: sub.id })}
                          className="text-[11px] font-mono text-[var(--muted)] hover:text-[var(--accent)]"
                        >
                          {sub.id}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!subTitle.trim()) return;
                    const now = new Date().toISOString();
                    await apiClient.upsertWorkItem(projectId, {
                      id: `SUB-${Date.now().toString(36).toUpperCase()}`,
                      projectId,
                      epicId: workItem.epicId,
                      cycleId: workItem.cycleId,
                      moduleId: workItem.moduleId,
                      parentId: workItem.id,
                      itemType: "sub_item",
                      title: subTitle.trim(),
                      description: "",
                      role: workItem.role,
                      priority: "P1",
                      status: "todo",
                      assignee: workItem.assignee,
                      reporter: "子任务拆解",
                      estimateHours: 2,
                      labels: [],
                      linkedBlockIds: [],
                      linkedScreenIds: [],
                      stale: false,
                      checklist: [],
                      reproSteps: "",
                      version: 1,
                      createdAt: now,
                      updatedAt: now,
                    });
                    setSubTitle("");
                    await qc.invalidateQueries({ queryKey: ["workItems", projectId] });
                  }}
                  className="flex gap-2"
                >
                  <input
                    value={subTitle}
                    onChange={(e) => setSubTitle(e.target.value)}
                    placeholder="+ 输入子任务标题并回车..."
                    className="studio-input flex-1 !h-8 !text-[12px]"
                  />
                  <button type="submit" className="studio-btn-secondary !h-8">
                    添加子项
                  </button>
                </form>
              </div>

              {/* Checklist */}
              <div className="space-y-2 pt-2 border-t border-[var(--line)]">
                <div className="text-[12.5px] font-semibold">验收检查清单 (Checklist · {workItem.checklist.length})</div>
                {workItem.checklist.map((ck, idx) => (
                  <div
                    key={idx}
                    className="px-3 py-1.5 rounded-lg bg-[var(--surface-subtle)] flex items-center justify-between text-[12px]"
                  >
                    <span>{ck}</span>
                    <button
                      type="button"
                      onClick={() =>
                        void patchItem({
                          ...workItem,
                          checklist: workItem.checklist.filter((_, i) => i !== idx),
                        })
                      }
                      className="text-[var(--muted)] hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!checkText.trim()) return;
                    void patchItem({
                      ...workItem,
                      checklist: [...workItem.checklist, checkText.trim()],
                    });
                    setCheckText("");
                  }}
                  className="flex gap-2"
                >
                  <input
                    value={checkText}
                    onChange={(e) => setCheckText(e.target.value)}
                    placeholder="+ 添加验收检查项..."
                    className="studio-input flex-1 !h-8 !text-[12px]"
                  />
                  <button type="submit" className="studio-btn-secondary !h-8">
                    添加
                  </button>
                </form>
              </div>

              {/* Dependencies & Relations */}
              <div className="space-y-2 pt-2 border-t border-[var(--line)]">
                <div className="text-[12.5px] font-semibold flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                  依赖与关联关系 ({relations.length})
                </div>
                {relations.map((rel) => {
                  const otherId = rel.sourceId === workItem.id ? rel.targetId : rel.sourceId;
                  const other = allWorkItems.find((w) => w.id === otherId);
                  return (
                    <div
                      key={rel.id}
                      className="px-3 py-2 rounded-lg border border-[var(--line)] flex items-center justify-between text-[12px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-1.5 py-0.5 rounded bg-[var(--surface-subtle)] font-mono text-[11px]">
                          {rel.relationType}
                        </span>
                        <button
                          type="button"
                          onClick={() => openDrawer({ type: "work_item", id: otherId })}
                          className="font-medium text-[var(--accent)] hover:underline truncate"
                        >
                          {otherId} {other ? `· ${other.title}` : ""}
                        </button>
                      </div>
                    </div>
                  );
                })}
                <div className="flex gap-2">
                  <select
                    value={relType}
                    onChange={(e) =>
                      setRelType(e.target.value as WorkItemRelation["relationType"])
                    }
                    className="studio-select !h-8 !text-[12px]"
                  >
                    <option value="blocks">阻塞 blocks</option>
                    <option value="blocked_by">被阻塞 blocked_by</option>
                    <option value="relates_to">关联 relates_to</option>
                    <option value="duplicate">重复 duplicate</option>
                  </select>
                  <select
                    value={relTargetId}
                    onChange={(e) => setRelTargetId(e.target.value)}
                    className="studio-select flex-1 !h-8 !text-[12px]"
                  >
                    <option value="">选择关联工单...</option>
                    {allWorkItems
                      .filter((w) => w.id !== workItem.id)
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.id} · {w.title}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={!relTargetId}
                    onClick={async () => {
                      if (!relTargetId) return;
                      await apiClient.addRelation(projectId, workItem.id, relTargetId, relType);
                      setRelTargetId("");
                      await qc.invalidateQueries({
                        queryKey: ["workItemRelations", projectId, workItem.id],
                      });
                    }}
                    className="studio-btn-secondary !h-8"
                  >
                    建立关联
                  </button>
                </div>
              </div>
            </>
          )}

          {drawer.type === "prd_block" && prdBlock && (
            <div className="space-y-3">
              <h3 className="text-[16px] font-bold text-[var(--text)]">{prdBlock.title}</h3>
              <div className="flex gap-2 items-center">
                <StatusBadge status={prdBlock.status} />
                <PriorityBadge priority={prdBlock.priority} />
                <span className="text-[12px] text-[var(--muted)]">v{prdBlock.version}</span>
              </div>
              <div className="p-4 rounded-xl bg-[var(--surface-subtle)] border border-[var(--line)]">
                <MarkdownView content={prdBlock.content} />
              </div>
              {prdBlock.status !== "approved" && activeEpic && (
                <button
                  type="button"
                  onClick={async () => {
                    await apiClient.transitionPrdStatus(
                      projectId,
                      prdBlock.epicId || activeEpic.id,
                      prdBlock.id,
                      "approved",
                      "侧边抽屉快速批准"
                    );
                    await qc.invalidateQueries({ queryKey: ["workspace", projectId] });
                  }}
                  className="studio-btn-primary"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  批准此受控 PRD 区块
                </button>
              )}
            </div>
          )}

          {drawer.type === "screen" && screen && (
            <div className="space-y-3">
              <h3 className="text-[16px] font-bold text-[var(--text)]">{screen.title}</h3>
              <div className="text-[12.5px] text-[var(--muted)]">
                路由：<code className="font-mono">{screen.route}</code> · 模板：{screen.template}
              </div>
              <p className="text-[var(--muted)]">{screen.summary}</p>
              <button
                type="button"
                onClick={() => {
                  setActiveSection("canvas");
                  openInspector(screen.id, "interact");
                }}
                className="studio-btn-primary"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                打开交互检验与红线标尺
              </button>
            </div>
          )}

          {drawer.type === "test_case" && testCase && (
            <div className="space-y-3">
              <h3 className="text-[16px] font-bold text-[var(--text)]">{testCase.title}</h3>
              <div className="flex items-center gap-2">
                <StatusBadge status={testCase.status} />
                <PriorityBadge priority={testCase.priority} />
              </div>
              <div className="text-[var(--muted)]">前置条件：{testCase.precondition || "无"}</div>
              <ol className="list-decimal pl-5 space-y-1 text-[var(--text)]">
                {testCase.steps.map((st, idx) => (
                  <li key={idx}>{st}</li>
                ))}
              </ol>
              <div className="p-3 rounded-xl bg-[var(--surface-subtle)] border border-[var(--line)]">
                预期结果：{testCase.expected}
              </div>
            </div>
          )}

          {/* Attachments (direct upload + preview) */}
          <div className="pt-3 border-t border-[var(--line)] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[12.5px] flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5 text-[var(--accent)]" />
                附件 ({attachments.length})
              </span>
              <label className="studio-btn-secondary !h-7 !px-2.5 cursor-pointer !text-[11.5px]">
                <Upload className="w-3 h-3" />
                上传附件
                <input
                  type="file"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const uploaded = await apiClient.uploadDriveFile(
                      projectId,
                      f,
                      f.name,
                      null,
                      `挂载至 ${drawer.type}:${drawer.id}`
                    );
                    await apiClient.addAttachment(
                      projectId,
                      drawer.type,
                      drawer.id,
                      uploaded.node.id
                    );
                    await qc.invalidateQueries({
                      queryKey: ["attachments", projectId, drawer.type, drawer.id],
                    });
                  }}
                />
              </label>
            </div>

            {attachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--surface-subtle)] border border-[var(--line)] gap-2"
              >
                <span className="truncate font-medium text-[12.5px]">{att.driveNodeName}</span>
                {att.blobSha256 && (
                  <a
                    href={resolveBlobUrl(att.blobSha256, att.driveNodeName)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[var(--accent)] hover:underline shrink-0 text-[12px]"
                  >
                    下载/预览
                  </a>
                )}
              </div>
            ))}
          </div>

          {/* Bottom Collaboration Tabs: Comments | Activity Timeline */}
          <div className="pt-3 border-t border-[var(--line)] space-y-3">
            <div className="flex gap-2 border-b border-[var(--line)] pb-2">
              <button
                type="button"
                onClick={() => setBottomTab("comments")}
                className={`px-2.5 py-1 rounded-md text-[12px] font-medium ${
                  bottomTab === "comments"
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "text-[var(--muted)]"
                }`}
              >
                评论讨论
              </button>
              <button
                type="button"
                onClick={() => setBottomTab("timeline")}
                className={`px-2.5 py-1 rounded-md text-[12px] font-medium ${
                  bottomTab === "timeline"
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "text-[var(--muted)]"
                }`}
              >
                动态时间线
              </button>
            </div>

            {bottomTab === "comments" ? (
              <CommentsPanel
                projectId={projectId}
                entityType={drawer.type}
                entityId={drawer.id}
              />
            ) : (
              <div className="space-y-2">
                {entityEvents.length === 0 ? (
                  <div className="text-[12px] text-[var(--muted)] py-4 text-center">
                    暂无历史变更记录
                  </div>
                ) : (
                  entityEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="p-2.5 rounded-lg border border-[var(--line)] text-[12px] flex justify-between gap-2"
                    >
                      <span>{ev.summary}</span>
                      <span className="text-[var(--muted)] shrink-0">
                        {ev.actorName} · {formatShortTime(ev.createdAt)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Properties Rail for WorkItems (Plane/Linear Style) */}
        {drawer.type === "work_item" && workItem && (
          <div className="w-[236px] shrink-0 border-l border-[var(--line)] bg-[var(--sidebar-bg)] p-4 overflow-y-auto space-y-3.5 text-[12px]">
            <div className="font-semibold text-[11.5px] text-[var(--muted)] uppercase tracking-wider">
              工作项属性
            </div>

            <div>
              <label className="block text-[var(--muted)] mb-1">状态</label>
              <select
                value={workItem.status}
                onChange={(e) => void patchItem({ ...workItem, status: e.target.value })}
                className="studio-select w-full !h-8 !text-[12px]"
              >
                <option value="todo">待办 (todo)</option>
                <option value="in_progress">开发中 (in_progress)</option>
                <option value="in_review">评审中 (in_review)</option>
                <option value="done">已完成 (done)</option>
                <option value="active">待确认 Bug (active)</option>
                <option value="confirmed">修复中 (confirmed)</option>
                <option value="resolved">待回归 (resolved)</option>
                <option value="closed">已关闭 (closed)</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[var(--muted)] mb-1">优先级</label>
                <select
                  value={workItem.priority}
                  onChange={(e) => void patchItem({ ...workItem, priority: e.target.value })}
                  className="studio-select w-full !h-8 !text-[12px]"
                >
                  <option value="P0">P0</option>
                  <option value="P1">P1</option>
                  <option value="P2">P2</option>
                </select>
              </div>
              <div>
                <label className="block text-[var(--muted)] mb-1">工时(h)</label>
                <input
                  type="number"
                  step={0.5}
                  value={workItem.estimateHours}
                  onChange={(e) =>
                    void patchItem({
                      ...workItem,
                      estimateHours: Number(e.target.value) || 0,
                    })
                  }
                  className="studio-input w-full !h-8 !text-[12px]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[var(--muted)] mb-1">负责人</label>
              <input
                defaultValue={workItem.assignee}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== workItem.assignee) {
                    void patchItem({ ...workItem, assignee: v });
                  }
                }}
                className="studio-input w-full !h-8 !text-[12px]"
              />
            </div>

            <div>
              <label className="block text-[var(--muted)] mb-1">所属周期 Cycle</label>
              <select
                value={workItem.cycleId ?? ""}
                onChange={(e) =>
                  void patchItem({ ...workItem, cycleId: e.target.value || null })
                }
                className="studio-select w-full !h-8 !text-[12px]"
              >
                <option value="">未排入周期</option>
                {cycles.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[var(--muted)] mb-1">功能模块 Module</label>
              <select
                value={workItem.moduleId ?? ""}
                onChange={(e) =>
                  void patchItem({ ...workItem, moduleId: e.target.value || null })
                }
                className="studio-select w-full !h-8 !text-[12px]"
              >
                <option value="">未归属模块</option>
                {modules.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[var(--muted)] mb-1">关联 Epic</label>
              <select
                value={workItem.epicId ?? ""}
                onChange={(e) =>
                  void patchItem({ ...workItem, epicId: e.target.value || null })
                }
                className="studio-select w-full !h-8 !text-[12px]"
              >
                <option value="">未关联 Epic</option>
                {epics.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[var(--muted)] mb-1">截止日期 Due Date</label>
              <input
                type="date"
                value={workItem.dueDate ? workItem.dueDate.slice(0, 10) : ""}
                onChange={(e) =>
                  void patchItem({ ...workItem, dueDate: e.target.value || null })
                }
                className="studio-input w-full !h-8 !text-[12px]"
              />
            </div>

            <div>
              <label className="block text-[var(--muted)] mb-1">Git 分支 / PR</label>
              <div className="flex items-center gap-1.5">
                <GitBranch className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
                <input
                  defaultValue={workItem.branchName ?? ""}
                  placeholder="feat/..."
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v !== (workItem.branchName ?? "")) {
                      void patchItem({ ...workItem, branchName: v || null });
                    }
                  }}
                  className="studio-input w-full !h-8 !text-[12px] font-mono"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[var(--muted)]">标签 Labels</label>
              <div className="flex flex-wrap gap-1">
                {workItem.labels.map((lb) => (
                  <span
                    key={lb}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--panel)] border border-[var(--line)] text-[11px]"
                  >
                    {lb}
                    <button
                      type="button"
                      onClick={() =>
                        void patchItem({
                          ...workItem,
                          labels: workItem.labels.filter((x) => x !== lb),
                        })
                      }
                      className="text-[var(--muted)] hover:text-rose-600"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = labelText.trim();
                  if (!clean || workItem.labels.includes(clean)) return;
                  void patchItem({ ...workItem, labels: [...workItem.labels, clean] });
                  setLabelText("");
                }}
                className="flex gap-1"
              >
                <input
                  value={labelText}
                  onChange={(e) => setLabelText(e.target.value)}
                  placeholder="+ 标签"
                  className="studio-input flex-1 !h-7 !text-[11.5px]"
                />
                <button type="submit" className="studio-btn-secondary !h-7 !px-2">
                  <Plus className="w-3 h-3" />
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
