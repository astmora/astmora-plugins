import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRightLeft,
  CalendarRange,
  Flame,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
} from "lucide-react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CommentsPanel } from "@/components/CommentsPanel";
import {
  AssignWorkItemsModal,
  BreakdownStatsPanel,
  computeWorkItemBreakdown,
  ScopedWorkItemsPane,
  StackedProgressBar,
} from "@/components/PlaneCollectionParts";
import { EmptyState, ModalShell, PageHeader, StatusBadge } from "@/components/ui";
import { apiClient } from "@/lib/apiClient";
import { useWorkbenchStore } from "@/stores/workbenchStore";
import type { Cycle } from "@/types";

export function CyclesView() {
  const qc = useQueryClient();
  const projectId = useWorkbenchStore((s) => s.selectedProjectId);
  const openDrawer = useWorkbenchStore((s) => s.openDrawer);

  const [activeCycleId, setActiveCycleId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "draft" | "completed">("all");
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCycle, setEditingCycle] = useState<Cycle | null>(null);
  const [formName, setFormName] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [formStatus, setFormStatus] = useState<Cycle["status"]>("active");
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() =>
    new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10)
  );

  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignTargetCycle, setAssignTargetCycle] = useState<Cycle | null>(null);
  const [rolloverOpen, setRolloverOpen] = useState(false);
  const [rolloverSource, setRolloverSource] = useState<Cycle | null>(null);
  const [targetCycleId, setTargetCycleId] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  const { data: cyclesData } = useQuery({
    queryKey: ["cycles", projectId],
    queryFn: () => apiClient.listCycles(projectId),
    enabled: Boolean(projectId),
  });

  const { data: workItemsData } = useQuery({
    queryKey: ["workItems", projectId],
    queryFn: () => apiClient.listWorkItems(projectId),
    enabled: Boolean(projectId),
  });

  const cycles = cyclesData?.cycles ?? [];
  const workItems = (workItemsData?.workItems ?? []).filter((w) => w.itemType !== "sub_item");
  const activeCycle = activeCycleId
    ? cycles.find((c) => c.id === activeCycleId) ?? null
    : null;
  const spotlightCycle = cycles.find((c) => c.status === "active") ?? null;
  const burndownTargetCycle = activeCycle ?? spotlightCycle;

  const { data: burndownData } = useQuery({
    queryKey: ["burndown", projectId, burndownTargetCycle?.id],
    queryFn: () => apiClient.cycleBurndown(projectId, burndownTargetCycle!.id),
    enabled: Boolean(projectId && burndownTargetCycle?.id),
  });

  const filteredCycles = useMemo(
    () =>
      statusFilter === "all"
        ? cycles
        : cycles.filter((c) => c.status === statusFilter),
    [cycles, statusFilter]
  );

  if (!projectId) {
    return (
      <EmptyState
        icon={<CalendarRange className="w-5 h-5" />}
        title="未选择项目"
        description="请在左侧边栏选择项目以规划 Plane 迭代周期 (Cycles)。"
      />
    );
  }

  const refreshAll = async () => {
    await qc.invalidateQueries({ queryKey: ["cycles", projectId] });
    await qc.invalidateQueries({ queryKey: ["workItems", projectId] });
    await qc.invalidateQueries({ queryKey: ["burndown", projectId] });
  };

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const daysRemaining = (end: string) =>
    Math.max(0, Math.ceil((new Date(end).getTime() - Date.now()) / 86400_000));

  const openCreateModal = () => {
    setEditingCycle(null);
    setFormName("");
    setFormDesc("");
    setFormStatus("active");
    setStartDate(new Date().toISOString().slice(0, 10));
    setEndDate(new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10));
    setModalOpen(true);
  };

  const openEditModal = (c: Cycle) => {
    setEditingCycle(c);
    setFormName(c.name);
    setFormDesc(c.description);
    setFormStatus(c.status);
    setStartDate(c.startDate.slice(0, 10));
    setEndDate(c.endDate.slice(0, 10));
    setModalOpen(true);
  };

  const openRolloverFor = (c: Cycle) => {
    setRolloverSource(c);
    const other = cycles.find((x) => x.id !== c.id);
    setTargetCycleId(other?.id ?? "");
    setRolloverOpen(true);
  };

  const handleDeleteCycle = async (c: Cycle) => {
    if (!confirm(`确认删除迭代周期「${c.name}」？周期内的工作项将保留在 Backlog。`)) {
      return;
    }
    await apiClient.deleteCycle(projectId, c.id);
    if (activeCycleId === c.id) setActiveCycleId(null);
    await refreshAll();
    notify(`已删除周期「${c.name}」`);
  };

  const detailItems = activeCycle
    ? workItems.filter((w) => w.cycleId === activeCycle.id)
    : [];
  const detailBreakdown = computeWorkItemBreakdown(detailItems);

  const spotlightItems = spotlightCycle
    ? workItems.filter((w) => w.cycleId === spotlightCycle.id)
    : [];
  const spotlightBreakdown = computeWorkItemBreakdown(spotlightItems);

  const renderBurndownChart = (heightClass: string) =>
    burndownData?.burndown?.length ? (
      <div className={`${heightClass} w-full`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={burndownData.burndown}>
            <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
            <XAxis dataKey="date" tick={{ fontSize: 10.5 }} />
            <YAxis tick={{ fontSize: 10.5 }} width={34} />
            <Tooltip />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Line
              type="monotone"
              dataKey="idealHours"
              name="理想剩余(h)"
              stroke="#94a3b8"
              strokeDasharray="4 4"
            />
            <Line
              type="monotone"
              dataKey="remainingHours"
              name="实际剩余(h)"
              stroke="#1f7a4c"
              strokeWidth={2}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    ) : (
      <div className="py-8 text-center text-[12px] text-[var(--muted)]">
        移入带预估工时的工单即可绘制实时燃尽线
      </div>
    );

  return (
    <div className="h-full flex flex-col">
      <PageHeader
        icon={<CalendarRange className="w-4 h-4" />}
        title={activeCycle ? `迭代周期 / ${activeCycle.name}` : "迭代周期 (Cycles)"}
        count={activeCycle ? detailItems.length : cycles.length}
        subtitle={
          activeCycle
            ? `${activeCycle.startDate.slice(0, 10)} → ${activeCycle.endDate.slice(0, 10)} · 剩余 ${daysRemaining(activeCycle.endDate)} 天`
            : "对齐 Plane Cycles：当前冲刺高光看板、多段进度燃尽曲线与未完成项跨期结转"
        }
        actions={
          activeCycle ? (
            <>
              <button
                type="button"
                onClick={() => setActiveCycleId(null)}
                className="studio-btn-secondary"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                返回周期列表
              </button>
              <button
                type="button"
                onClick={() => {
                  setAssignTargetCycle(activeCycle);
                  setAssignModalOpen(true);
                }}
                className="studio-btn-secondary"
              >
                <UserPlus className="w-3.5 h-3.5 text-[var(--accent)]" />
                关联已有工单
              </button>
              {cycles.length >= 2 && (
                <button
                  type="button"
                  onClick={() => openRolloverFor(activeCycle)}
                  className="studio-btn-primary"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  结转未完成项
                </button>
              )}
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                className="studio-btn-secondary"
              >
                {sidebarOpen ? (
                  <PanelRightClose className="w-3.5 h-3.5" />
                ) : (
                  <PanelRightOpen className="w-3.5 h-3.5" />
                )}
                属性侧栏
              </button>
            </>
          ) : (
            <button type="button" onClick={openCreateModal} className="studio-btn-primary">
              <Plus className="w-3.5 h-3.5" />
              新建迭代周期
            </button>
          )
        }
      />

      {toast && (
        <div className="mx-6 mt-3 px-4 py-2 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/25 text-[12.5px]">
          {toast}
        </div>
      )}

      {!activeCycle ? (
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Status Filter Tabs */}
          <div className="px-6 py-3 border-b border-[var(--line)] bg-[var(--sidebar-bg)] flex items-center gap-1.5 flex-wrap text-[12px]">
            {[
              { id: "all" as const, label: "全部周期", count: cycles.length },
              {
                id: "active" as const,
                label: "进行中",
                count: cycles.filter((c) => c.status === "active").length,
              },
              {
                id: "draft" as const,
                label: "规划中",
                count: cycles.filter((c) => c.status === "draft").length,
              },
              {
                id: "completed" as const,
                label: "已结束",
                count: cycles.filter((c) => c.status === "completed").length,
              },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setStatusFilter(t.id)}
                className={`px-3 py-1 rounded-lg border transition ${
                  statusFilter === t.id
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                    : "border-[var(--line)] bg-[var(--panel)] text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                {t.label} ({t.count})
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {cycles.length === 0 ? (
              <EmptyState
                icon={<CalendarRange className="w-5 h-5" />}
                title="暂无冲刺迭代周期"
                description="创建 Sprint 周期并纳入工作项后，自动生成工时燃尽曲线与结转流转。"
                action={
                  <button type="button" onClick={openCreateModal} className="studio-btn-primary">
                    <Plus className="w-3.5 h-3.5" />
                    新建首个迭代周期
                  </button>
                }
              />
            ) : (
              <>
                {/* Active Cycle Spotlight Banner */}
                {spotlightCycle && (statusFilter === "all" || statusFilter === "active") && (
                  <section className="rounded-2xl border border-[var(--accent)]/35 bg-[var(--panel)] p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center shadow-xs">
                    <div className="lg:col-span-7 space-y-3.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 text-[11px] font-semibold">
                          <Flame className="w-3.5 h-3.5" />
                          当前冲刺周期 (Active Cycle)
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-700 text-[11px] font-medium">
                          剩余 {daysRemaining(spotlightCycle.endDate)} 天
                        </span>
                      </div>

                      <div>
                        <h2 className="text-[18px] font-bold">{spotlightCycle.name}</h2>
                        <p className="text-[12.5px] text-[var(--muted)] mt-0.5">
                          {spotlightCycle.startDate.slice(0, 10)} →{" "}
                          {spotlightCycle.endDate.slice(0, 10)}
                          {spotlightCycle.description ? ` · ${spotlightCycle.description}` : ""}
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[12px]">
                          <span>
                            交付完成 {spotlightBreakdown.done}/{spotlightBreakdown.total} 项 · 累计{" "}
                            {spotlightBreakdown.totalHours}h
                          </span>
                          <span className="font-mono font-bold text-[var(--accent)]">
                            {spotlightBreakdown.pct}%
                          </span>
                        </div>
                        <StackedProgressBar breakdown={spotlightBreakdown} heightClass="h-2.5" />
                      </div>

                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setActiveCycleId(spotlightCycle.id)}
                          className="studio-btn-primary"
                        >
                          进入周期工作台
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAssignTargetCycle(spotlightCycle);
                            setAssignModalOpen(true);
                          }}
                          className="studio-btn-secondary"
                        >
                          <UserPlus className="w-3.5 h-3.5 text-[var(--accent)]" />
                          关联已有工单
                        </button>
                        {cycles.length >= 2 && (
                          <button
                            type="button"
                            onClick={() => openRolloverFor(spotlightCycle)}
                            className="studio-btn-secondary"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                            结转未完成项
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="lg:col-span-5 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-3">
                      <div className="text-[11.5px] font-semibold text-[var(--muted)] mb-1">
                        实时工时燃尽曲线
                      </div>
                      {renderBurndownChart("h-44")}
                    </div>
                  </section>
                )}

                {/* Cycle Cards Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {filteredCycles.map((c) => {
                    const bd = computeWorkItemBreakdown(
                      workItems.filter((w) => w.cycleId === c.id)
                    );
                    return (
                      <div
                        key={c.id}
                        onClick={() => setActiveCycleId(c.id)}
                        className="group cursor-pointer rounded-xl border border-[var(--line)] bg-[var(--panel)] hover:border-[var(--accent)]/60 p-5 flex flex-col justify-between gap-4 transition"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h3 className="font-semibold text-[14.5px] truncate group-hover:text-[var(--accent)]">
                                {c.name}
                              </h3>
                              <div className="text-[11.5px] font-mono text-[var(--muted)] mt-0.5">
                                {c.startDate.slice(0, 10)} → {c.endDate.slice(0, 10)}
                              </div>
                            </div>
                            <StatusBadge status={c.status} />
                          </div>
                          <p className="text-[12px] text-[var(--muted)] line-clamp-2 min-h-[32px]">
                            {c.description || "Sprint 迭代交付周期"}
                          </p>
                        </div>

                        <div className="space-y-3 pt-2 border-t border-[var(--line)]">
                          <div className="space-y-1.5">
                            <div className="flex justify-between text-[11.5px]">
                              <span className="text-[var(--muted)]">
                                {bd.done}/{bd.total} 项 · 剩 {daysRemaining(c.endDate)} 天
                              </span>
                              <span className="font-mono font-semibold">{bd.pct}%</span>
                            </div>
                            <StackedProgressBar breakdown={bd} />
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11.5px] text-[var(--muted)]">
                              总工时 {bd.totalHours}h
                            </span>
                            <div
                              className="flex items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => openEditModal(c)}
                                title="编辑周期"
                                className="p-1.5 rounded-lg hover:bg-[var(--surface-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCycle(c)}
                                title="删除周期"
                                className="p-1.5 rounded-lg hover:bg-rose-500/10 text-[var(--muted)] hover:text-rose-600"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        /* Plane Cycle Detail Workspace */
        <div className="flex-1 min-h-0 flex">
          <div className="flex-1 min-w-0 overflow-y-auto p-6 space-y-5">
            <ScopedWorkItemsPane
              items={detailItems}
              quickPlaceholder={`在「${activeCycle.name}」周期内速建工作项（输入标题后按回车）...`}
              emptyLabel="此周期暂未包含工作项，可在上方输入框速建或点击「关联已有工单」。"
              removeLabel="移出当前周期"
              onQuickCreate={async (title) => {
                const now = new Date().toISOString();
                await apiClient.upsertWorkItem(projectId, {
                  id: `WI-${Date.now().toString(36).toUpperCase()}`,
                  projectId,
                  cycleId: activeCycle.id,
                  itemType: "story",
                  title,
                  description: "",
                  role: "fullstack",
                  priority: "P1",
                  status: "todo",
                  assignee: "待认领",
                  reporter: "周期速建",
                  estimateHours: 4,
                  dueDate: activeCycle.endDate.slice(0, 10),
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
                await refreshAll();
                notify(`已创建工作项并加入「${activeCycle.name}」`);
              }}
              onOpenItem={(id) => openDrawer({ type: "work_item", id })}
              onRemoveItem={async (wi) => {
                await apiClient.patchWorkItem(
                  projectId,
                  wi.id,
                  { ...wi, cycleId: null },
                  wi.version
                );
                await refreshAll();
              }}
            />
          </div>

          {sidebarOpen && (
            <aside className="w-[340px] shrink-0 border-l border-[var(--line)] bg-[var(--panel)] overflow-y-auto p-5 space-y-5">
              <div className="space-y-3 pb-4 border-b border-[var(--line)]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[13px]">周期属性</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditModal(activeCycle)}
                      className="studio-btn-ghost !h-7 !px-2 text-[11.5px]"
                    >
                      <Pencil className="w-3 h-3" />
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCycle(activeCycle)}
                      className="studio-btn-ghost !h-7 !px-2 text-rose-600 text-[11.5px]"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[var(--muted)] mb-1">
                    周期状态
                  </label>
                  <select
                    value={activeCycle.status}
                    onChange={async (e) => {
                      await apiClient.upsertCycle(projectId, {
                        ...activeCycle,
                        status: e.target.value as Cycle["status"],
                      });
                      await refreshAll();
                    }}
                    className="studio-select w-full !h-8 !text-[12px]"
                  >
                    <option value="draft">规划中 (Draft)</option>
                    <option value="active">进行中 (Active)</option>
                    <option value="completed">已完成 (Completed)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[12px]">
                  <div>
                    <span className="block text-[11px] text-[var(--muted)]">时间跨度</span>
                    <span className="font-mono text-[11px]">
                      {activeCycle.startDate.slice(0, 10)} ~ {activeCycle.endDate.slice(0, 10)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-[var(--muted)]">总预估工时</span>
                    <span className="font-mono font-semibold">{detailBreakdown.totalHours}h</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pb-4 border-b border-[var(--line)]">
                <div className="text-[12px] font-semibold">工时燃尽曲线</div>
                {renderBurndownChart("h-44")}
              </div>

              <BreakdownStatsPanel breakdown={detailBreakdown} />

              <div className="pt-4 border-t border-[var(--line)]">
                <CommentsPanel
                  projectId={projectId}
                  entityType="cycle"
                  entityId={activeCycle.id}
                />
              </div>
            </aside>
          )}
        </div>
      )}

      {/* Create / Edit Cycle Modal */}
      <ModalShell
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingCycle ? `编辑周期：${editingCycle.name}` : "新建 Plane 迭代周期"}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!formName.trim()) return;
            const now = new Date().toISOString();
            const res = await apiClient.upsertCycle(projectId, {
              id: editingCycle?.id || `CYC-${Date.now().toString(36).toUpperCase()}`,
              projectId,
              name: formName.trim(),
              description: formDesc.trim() || "Sprint 迭代周期",
              status: formStatus,
              startDate,
              endDate,
              version: editingCycle?.version ?? 1,
              createdAt: editingCycle?.createdAt ?? now,
              updatedAt: now,
            });
            setModalOpen(false);
            if (!editingCycle) setActiveCycleId(res.cycle.id);
            await refreshAll();
            notify(editingCycle ? "周期已更新" : "迭代周期已创建");
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">
              周期名称 *
            </label>
            <input
              autoFocus
              required
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="例如：Sprint 14 · 灰度上线"
              className="studio-input w-full"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">
              周期目标描述
            </label>
            <textarea
              rows={2}
              value={formDesc}
              onChange={(e) => setFormDesc(e.target.value)}
              placeholder="描述本冲刺的核心交付里程碑..."
              className="studio-textarea"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">
              周期状态
            </label>
            <select
              value={formStatus}
              onChange={(e) => setFormStatus(e.target.value as Cycle["status"])}
              className="studio-select w-full"
            >
              <option value="draft">规划中 (Draft)</option>
              <option value="active">进行中 (Active)</option>
              <option value="completed">已完成 (Completed)</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">
                开始日期
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="studio-input w-full"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">
                结束日期
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="studio-input w-full"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="studio-btn-secondary"
            >
              取消
            </button>
            <button type="submit" className="studio-btn-primary">
              {editingCycle ? "保存修改" : "创建周期"}
            </button>
          </div>
        </form>
      </ModalShell>

      <AssignWorkItemsModal
        open={assignModalOpen}
        onClose={() => setAssignModalOpen(false)}
        title={`关联工作项至「${assignTargetCycle?.name ?? ""}」`}
        items={workItems.filter((w) => w.cycleId !== assignTargetCycle?.id)}
        onAssign={async (wi) => {
          if (!assignTargetCycle) return;
          await apiClient.patchWorkItem(
            projectId,
            wi.id,
            { ...wi, cycleId: assignTargetCycle.id },
            wi.version
          );
          await refreshAll();
        }}
      />

      {/* Rollover Modal */}
      <ModalShell
        open={rolloverOpen}
        onClose={() => setRolloverOpen(false)}
        title={`结转未完成项 (${rolloverSource?.name ?? ""})`}
        maxWidth="max-w-md"
      >
        <div className="space-y-3.5 text-[12.5px]">
          <p className="text-[var(--muted)]">
            将当前周期内尚未完成（非 done / closed 状态）的工作项批量结转到目标周期，并将本周期标记为已完成。
          </p>
          <div>
            <label className="block font-medium text-[var(--muted)] mb-1">目标承接周期</label>
            <select
              value={targetCycleId}
              onChange={(e) => setTargetCycleId(e.target.value)}
              className="studio-select w-full"
            >
              {cycles
                .filter((c) => c.id !== rolloverSource?.id)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRolloverOpen(false)}
              className="studio-btn-secondary"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!rolloverSource || !targetCycleId}
              onClick={async () => {
                if (!rolloverSource || !targetCycleId) return;
                const res = await apiClient.rolloverCycle(
                  projectId,
                  rolloverSource.id,
                  targetCycleId
                );
                setRolloverOpen(false);
                if (activeCycleId === rolloverSource.id) {
                  setActiveCycleId(targetCycleId);
                }
                await refreshAll();
                notify(`已结转 ${res.moved} 个未完成工作项至目标周期`);
              }}
              className="studio-btn-primary"
            >
              确认执行结转
            </button>
          </div>
        </div>
      </ModalShell>
    </div>
  );
}
