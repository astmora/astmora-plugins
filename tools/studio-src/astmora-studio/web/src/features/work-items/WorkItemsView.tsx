import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type SortingState,
} from "@tanstack/react-table";
import {
  BookmarkPlus,
  Calendar,
  GanttChartSquare,
  KanbanSquare,
  List,
  Plus,
  Search,
  Table2,
  Trash2,
} from "lucide-react";
import { EmptyState, ModalShell, PageHeader, PriorityBadge, StatusBadge } from "@/components/ui";
import { apiClient } from "@/lib/apiClient";
import { useWorkbenchStore } from "@/stores/workbenchStore";
import type { SavedView, WorkItem, WorkItemType } from "@/types";

type ViewLayout = "kanban" | "list" | "table" | "calendar" | "gantt";
type GroupByMode = "status" | "priority" | "assignee" | "cycle" | "module";

const STATUS_COLS = [
  { id: "todo", label: "待办", dot: "bg-slate-400" },
  { id: "in_progress", label: "开发中", dot: "bg-sky-500" },
  { id: "in_review", label: "评审/回归中", dot: "bg-amber-500" },
  { id: "done", label: "已完成", dot: "bg-emerald-500" },
];

const TYPE_LABELS: Record<string, string> = {
  story: "需求",
  bug: "缺陷",
  task: "任务",
  sub_item: "子任务",
};

function normalizeStatus(status: string): string {
  if (status === "active") return "todo";
  if (status === "confirmed") return "in_progress";
  if (status === "resolved") return "in_review";
  if (status === "closed") return "done";
  return STATUS_COLS.some((c) => c.id === status) ? status : "todo";
}

function KanbanCardContent({
  item,
  selected,
  subDone,
  subTotal,
  onToggleSelect,
}: {
  item: WorkItem;
  selected: boolean;
  subDone: number;
  subTotal: number;
  onToggleSelect?: () => void;
}) {
  return (
    <>
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={selected}
            readOnly={!onToggleSelect}
            onClick={(e) => e.stopPropagation()}
            onChange={onToggleSelect}
            className="accent-[var(--accent)]"
          />
          <span className="font-mono text-[var(--muted)]">{item.id}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span
            className={`px-1.5 py-0.5 rounded-md border text-[10.5px] font-medium ${
              item.itemType === "bug"
                ? "bg-rose-500/10 text-rose-700 border-rose-500/20"
                : "bg-[var(--surface-subtle)] text-[var(--muted)] border-[var(--line)]"
            }`}
          >
            {TYPE_LABELS[item.itemType] ?? item.itemType}
          </span>
          <PriorityBadge priority={item.priority} />
        </div>
      </div>

      <div className="font-semibold text-[13px] text-[var(--text)] line-clamp-2">{item.title}</div>

      {subTotal > 0 && (
        <div className="flex items-center gap-2 text-[11px] text-[var(--muted)]">
          <div className="flex-1 h-1 rounded-full bg-[var(--surface-subtle)] overflow-hidden">
            <div
              className="h-full bg-[var(--accent)]"
              style={{ width: `${Math.round((subDone * 100) / subTotal)}%` }}
            />
          </div>
          <span className="tabular-nums">
            {subDone}/{subTotal}
          </span>
        </div>
      )}

      <div className="flex items-center justify-between text-[11.5px] text-[var(--muted)] pt-0.5">
        <span className="truncate">{item.assignee}</span>
        <span className="shrink-0">
          {item.dueDate ? item.dueDate.slice(0, 10) : `${item.estimateHours}h`}
        </span>
      </div>
    </>
  );
}

const DraggableCard = memo(function DraggableCard({
  item,
  selected,
  subDone,
  subTotal,
  onToggleSelect,
  onOpen,
}: {
  item: WorkItem;
  selected: boolean;
  subDone: number;
  subTotal: number;
  onToggleSelect: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: item.id,
  });

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={() => onOpen(item.id)}
      className={`p-3.5 rounded-xl border bg-[var(--panel)] space-y-2 cursor-grab active:cursor-grabbing hover:border-[var(--line-strong)] transition-colors select-none touch-none ${
        selected ? "border-[var(--accent)] ring-1 ring-[var(--accent)]" : "border-[var(--line)]"
      } ${isDragging ? "opacity-35 border-dashed border-[var(--accent)]" : ""}`}
    >
      <KanbanCardContent
        item={item}
        selected={selected}
        subDone={subDone}
        subTotal={subTotal}
        onToggleSelect={() => onToggleSelect(item.id)}
      />
    </div>
  );
});

const DroppableColumn = memo(function DroppableColumn({
  id,
  label,
  dot,
  items,
  subStatsMap,
  selectedSet,
  onToggleSelect,
  onQuickAdd,
  onOpen,
}: {
  id: string;
  label: string;
  dot: string;
  items: WorkItem[];
  subStatsMap: Map<string, { done: number; total: number }>;
  selectedSet: Set<string>;
  onToggleSelect: (id: string) => void;
  onQuickAdd: (groupId: string, title: string) => Promise<void>;
  onOpen: (id: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  const [adding, setAdding] = useState(false);
  const [quickTitle, setQuickTitle] = useState("");

  return (
    <div
      ref={setNodeRef}
      className={`rounded-xl border p-3 flex flex-col gap-2.5 min-h-[440px] transition-colors ${
        isOver
          ? "border-[var(--accent)] bg-[var(--accent-soft)]"
          : "border-[var(--line)] bg-[var(--surface-subtle)]"
      }`}
    >
      <div className="flex items-center justify-between px-1 pb-1">
        <span className="font-semibold text-[12.5px] flex items-center gap-2 truncate">
          <span className={`w-2 h-2 rounded-full shrink-0 ${dot}`} />
          <span className="truncate">{label}</span>
        </span>
        <span className="px-2 py-0.5 rounded-md bg-[var(--panel)] border border-[var(--line)] text-[11px] text-[var(--muted)] tabular-nums">
          {items.length}
        </span>
      </div>

      <div className="space-y-2 flex-1">
        {items.map((wi) => {
          const stats = subStatsMap.get(wi.id);
          return (
            <DraggableCard
              key={wi.id}
              item={wi}
              selected={selectedSet.has(wi.id)}
              subDone={stats?.done ?? 0}
              subTotal={stats?.total ?? 0}
              onToggleSelect={onToggleSelect}
              onOpen={onOpen}
            />
          );
        })}
      </div>

      {adding ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!quickTitle.trim()) return;
            await onQuickAdd(id, quickTitle.trim());
            setQuickTitle("");
            setAdding(false);
          }}
          className="space-y-1.5"
        >
          <input
            autoFocus
            value={quickTitle}
            onChange={(e) => setQuickTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setAdding(false);
            }}
            placeholder="输入标题后回车创建..."
            className="studio-input w-full !h-8 !text-[12px]"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="studio-btn-ghost !h-7 !text-[11.5px]"
            >
              取消
            </button>
            <button type="submit" className="studio-btn-primary !h-7 !text-[11.5px]">
              添加
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="w-full py-1.5 rounded-lg text-[12px] text-[var(--muted)] hover:bg-[var(--panel)] hover:text-[var(--text)] flex items-center justify-center gap-1 transition"
        >
          <Plus className="w-3.5 h-3.5" />
          速建工作项
        </button>
      )}
    </div>
  );
});

const colHelper = createColumnHelper<WorkItem>();

export function WorkItemsView() {
  const qc = useQueryClient();
  const projectId = useWorkbenchStore((s) => s.selectedProjectId);
  const openDrawer = useWorkbenchStore((s) => s.openDrawer);
  const pendingSavedView = useWorkbenchStore((s) => s.pendingSavedView);
  const clearPendingSavedView = useWorkbenchStore((s) => s.clearPendingSavedView);

  const [layout, setLayout] = useState<ViewLayout>("kanban");
  const [groupBy, setGroupBy] = useState<GroupByMode>("status");
  const [searchQ, setSearchQ] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [cycleFilter, setCycleFilter] = useState("all");
  const [moduleFilter, setModuleFilter] = useState("all");
  const [includeSubItems, setIncludeSubItems] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [sorting, setSorting] = useState<SortingState>([]);

  const [createOpen, setCreateOpen] = useState(false);
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newType, setNewType] = useState<WorkItemType>("story");
  const [newPriority, setNewPriority] = useState("P1");
  const [newDue, setNewDue] = useState("");
  const [newCycleId, setNewCycleId] = useState("");
  const [newModuleId, setNewModuleId] = useState("");
  const [newHours, setNewHours] = useState("4");
  const [viewName, setViewName] = useState("");

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const applyViewConfig = useCallback((sv: SavedView) => {
    setLayout(sv.layout as ViewLayout);
    if (sv.groupBy) setGroupBy(sv.groupBy as GroupByMode);
    try {
      const p = JSON.parse(sv.filtersJson || "{}") as {
        typeFilter?: string;
        priorityFilter?: string;
        cycleFilter?: string;
        moduleFilter?: string;
      };
      setTypeFilter(p.typeFilter ?? "all");
      setPriorityFilter(p.priorityFilter ?? "all");
      setCycleFilter(p.cycleFilter !== undefined ? p.cycleFilter : "all");
      setModuleFilter(p.moduleFilter ?? "all");
    } catch {
      // ignore invalid filter JSON
    }
  }, []);

  useEffect(() => {
    if (pendingSavedView) {
      applyViewConfig(pendingSavedView);
      clearPendingSavedView();
    }
  }, [pendingSavedView, applyViewConfig, clearPendingSavedView]);

  useEffect(() => {
    const onQuick = () => setCreateOpen(true);
    window.addEventListener("studio:create-work-item", onQuick);
    return () => window.removeEventListener("studio:create-work-item", onQuick);
  }, []);

  const { data: itemsData } = useQuery({
    queryKey: ["workItems", projectId],
    queryFn: () => apiClient.listWorkItems(projectId),
    enabled: Boolean(projectId),
  });

  const { data: cyclesData } = useQuery({
    queryKey: ["cycles", projectId],
    queryFn: () => apiClient.listCycles(projectId),
    enabled: Boolean(projectId),
  });

  const { data: modulesData } = useQuery({
    queryKey: ["modules", projectId],
    queryFn: () => apiClient.listModules(projectId),
    enabled: Boolean(projectId),
  });

  const { data: viewsData } = useQuery({
    queryKey: ["savedViews", projectId],
    queryFn: () => apiClient.listSavedViews(projectId),
    enabled: Boolean(projectId),
  });

  const allItems = itemsData?.workItems ?? [];
  const cycles = cyclesData?.cycles ?? [];
  const modules = modulesData?.modules ?? [];
  const savedViews = viewsData?.views ?? [];

  const subStatsMap = useMemo(() => {
    const m = new Map<string, { done: number; total: number }>();
    for (const s of allItems) {
      if (!s.parentId) continue;
      const cur = m.get(s.parentId) ?? { done: 0, total: 0 };
      cur.total += 1;
      if (s.status === "done" || s.status === "closed") cur.done += 1;
      m.set(s.parentId, cur);
    }
    return m;
  }, [allItems]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const activeDragItem = useMemo(
    () => (activeDragId ? allItems.find((i) => i.id === activeDragId) ?? null : null),
    [allItems, activeDragId]
  );

  const toggleSelect = useCallback(
    (id: string) =>
      setSelectedIds((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      ),
    []
  );

  const handleOpenItem = useCallback(
    (id: string) => openDrawer({ type: "work_item", id }),
    [openDrawer]
  );

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveDragId(String(event.active.id));
  }, []);

  const items = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return allItems.filter((w) => {
      if (!includeSubItems && w.itemType === "sub_item") return false;
      if (typeFilter !== "all" && w.itemType !== typeFilter) return false;
      if (priorityFilter !== "all" && w.priority !== priorityFilter) return false;
      if (cycleFilter !== "all" && (w.cycleId ?? "") !== cycleFilter) return false;
      if (moduleFilter !== "all" && (w.moduleId ?? "") !== moduleFilter) return false;
      if (
        q &&
        !w.title.toLowerCase().includes(q) &&
        !w.id.toLowerCase().includes(q) &&
        !w.assignee.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allItems, includeSubItems, typeFilter, priorityFilter, cycleFilter, moduleFilter, searchQ]);

  const groups = useMemo(() => {
    if (groupBy === "status") {
      return STATUS_COLS.map((c) => ({
        id: c.id,
        label: c.label,
        dot: c.dot,
        items: items.filter((i) => normalizeStatus(i.status) === c.id),
      }));
    }
    if (groupBy === "priority") {
      return ["P0", "P1", "P2"].map((p) => ({
        id: p,
        label: `${p} 优先级`,
        dot: p === "P0" ? "bg-rose-500" : p === "P1" ? "bg-amber-500" : "bg-slate-400",
        items: items.filter((i) => i.priority === p),
      }));
    }
    if (groupBy === "cycle") {
      const list = cycles.map((c) => ({
        id: c.id,
        label: c.name,
        dot: c.status === "active" ? "bg-emerald-500" : "bg-slate-400",
        items: items.filter((i) => i.cycleId === c.id),
      }));
      list.push({
        id: "__none__",
        label: "Backlog（未排期）",
        dot: "bg-zinc-400",
        items: items.filter((i) => !i.cycleId),
      });
      return list;
    }
    if (groupBy === "module") {
      const list = modules.map((m) => ({
        id: m.id,
        label: m.name,
        dot: "bg-sky-500",
        items: items.filter((i) => i.moduleId === m.id),
      }));
      list.push({
        id: "__none__",
        label: "未归属模块",
        dot: "bg-zinc-400",
        items: items.filter((i) => !i.moduleId),
      });
      return list;
    }
    const assignees = Array.from(new Set(items.map((i) => i.assignee || "待认领")));
    return (assignees.length ? assignees : ["待认领"]).map((name) => ({
      id: name,
      label: name,
      dot: "bg-[var(--accent)]",
      items: items.filter((i) => (i.assignee || "待认领") === name),
    }));
  }, [groupBy, items, cycles, modules]);

  const columns = useMemo(
    () => [
      colHelper.display({
        id: "sel",
        header: "",
        cell: (c) => (
          <input
            type="checkbox"
            checked={selectedIds.includes(c.row.original.id)}
            onClick={(e) => e.stopPropagation()}
            onChange={() =>
              setSelectedIds((prev) =>
                prev.includes(c.row.original.id)
                  ? prev.filter((x) => x !== c.row.original.id)
                  : [...prev, c.row.original.id]
              )
            }
            className="accent-[var(--accent)]"
          />
        ),
      }),
      colHelper.accessor("id", { header: "编号" }),
      colHelper.accessor("itemType", {
        header: "类型",
        cell: (c) => TYPE_LABELS[c.getValue()] ?? c.getValue(),
      }),
      colHelper.accessor("title", { header: "标题" }),
      colHelper.accessor("priority", {
        header: "优先级",
        cell: (c) => <PriorityBadge priority={c.getValue()} />,
      }),
      colHelper.accessor("status", {
        header: "状态",
        cell: (c) => <StatusBadge status={c.getValue()} />,
      }),
      colHelper.accessor("assignee", { header: "负责人" }),
      colHelper.accessor("dueDate", {
        header: "截止日",
        cell: (c) => (c.getValue() ? String(c.getValue()).slice(0, 10) : "-"),
      }),
      colHelper.accessor("estimateHours", {
        header: "工时",
        cell: (c) => `${c.getValue()}h`,
      }),
    ],
    [selectedIds]
  );

  const table = useReactTable({
    data: items,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  // Compute Gantt range (21 days centered around today)
  const ganttDays = useMemo(() => {
    const start = new Date();
    start.setDate(start.getDate() - 5);
    return Array.from({ length: 21 }, (_, idx) => {
      const d = new Date(start);
      d.setDate(start.getDate() + idx);
      return d.toISOString().slice(0, 10);
    });
  }, []);

  if (!projectId) {
    return (
      <EmptyState
        icon={<KanbanSquare className="w-5 h-5" />}
        title="未选择项目"
        description="请在左侧边栏选择一个项目以管理需求、任务与缺陷。"
      />
    );
  }

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["workItems", projectId] });
    await qc.invalidateQueries({ queryKey: ["workspace", projectId] });
    await qc.invalidateQueries({ queryKey: ["projects"] });
  };

  const quickCreateInGroup = async (groupId: string, title: string) => {
    const now = new Date().toISOString();
    await apiClient.upsertWorkItem(projectId, {
      id: `WI-${Date.now().toString(36).toUpperCase()}`,
      projectId,
      cycleId: groupBy === "cycle" && groupId !== "__none__" ? groupId : null,
      moduleId: groupBy === "module" && groupId !== "__none__" ? groupId : null,
      itemType: "story",
      title,
      description: "",
      role: "fullstack",
      priority: groupBy === "priority" ? groupId : "P1",
      status: groupBy === "status" ? groupId : "todo",
      assignee: groupBy === "assignee" ? groupId : "待认领",
      reporter: "速建",
      estimateHours: 4,
      dueDate: now.slice(0, 10),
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
    await refresh();
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setActiveDragId(null);
    const { active, over } = event;
    if (!over) return;
    const item = allItems.find((i) => i.id === active.id);
    const targetGroup = String(over.id);
    if (!item) return;

    let patch: Partial<WorkItem> | null = null;
    if (groupBy === "status") {
      if (normalizeStatus(item.status) === targetGroup) return;
      const nextStatus =
        item.itemType === "bug"
          ? targetGroup === "todo"
            ? "active"
            : targetGroup === "in_progress"
            ? "confirmed"
            : targetGroup === "in_review"
            ? "resolved"
            : "closed"
          : targetGroup;
      patch = { status: nextStatus };
    } else if (groupBy === "priority") {
      if (item.priority === targetGroup) return;
      patch = { priority: targetGroup };
    } else if (groupBy === "cycle") {
      const nextCid = targetGroup === "__none__" ? null : targetGroup;
      if (item.cycleId === nextCid) return;
      patch = { cycleId: nextCid };
    } else if (groupBy === "module") {
      const nextMid = targetGroup === "__none__" ? null : targetGroup;
      if (item.moduleId === nextMid) return;
      patch = { moduleId: nextMid };
    } else if (groupBy === "assignee") {
      if (item.assignee === targetGroup) return;
      patch = { assignee: targetGroup };
    }

    if (!patch) return;
    const nextItem: WorkItem = { ...item, ...patch };
    const prevData = qc.getQueryData<{ workItems: WorkItem[] }>(["workItems", projectId]);

    // Optimistically move card in cache before awaiting network PATCH
    qc.setQueryData<{ workItems: WorkItem[] }>(["workItems", projectId], (old) =>
      old
        ? { workItems: old.workItems.map((w) => (w.id === item.id ? nextItem : w)) }
        : old
    );

    try {
      const res = await apiClient.patchWorkItem(projectId, item.id, nextItem, item.version);
      qc.setQueryData<{ workItems: WorkItem[] }>(["workItems", projectId], (old) =>
        old
          ? { workItems: old.workItems.map((w) => (w.id === item.id ? res.workItem : w)) }
          : old
      );
    } catch {
      if (prevData) {
        qc.setQueryData(["workItems", projectId], prevData);
      }
      await qc.invalidateQueries({ queryKey: ["workItems", projectId] });
    }
  };

  return (
    <div className="h-full flex flex-col">
      <PageHeader
        icon={<KanbanSquare className="w-4 h-4" />}
        title="任务与缺陷"
        count={items.length}
        tabs={
          <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-0.5 text-[12px]">
            {[
              { id: "kanban", label: "看板", icon: <KanbanSquare className="w-3.5 h-3.5" /> },
              { id: "list", label: "列表", icon: <List className="w-3.5 h-3.5" /> },
              { id: "table", label: "多维表格", icon: <Table2 className="w-3.5 h-3.5" /> },
              { id: "calendar", label: "日历", icon: <Calendar className="w-3.5 h-3.5" /> },
              { id: "gantt", label: "甘特时间轴", icon: <GanttChartSquare className="w-3.5 h-3.5" /> },
            ].map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setLayout(v.id as ViewLayout)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition ${
                  layout === v.id
                    ? "bg-[var(--panel)] text-[var(--text)] font-medium shadow-xs"
                    : "text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                {v.icon}
                {v.label}
              </button>
            ))}
          </div>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => setSaveViewOpen(true)}
              className="studio-btn-secondary"
            >
              <BookmarkPlus className="w-3.5 h-3.5 text-[var(--accent)]" />
              存为视图
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="studio-btn-primary"
              title="快捷键 C"
            >
              <Plus className="w-3.5 h-3.5" />
              新建工作项 (C)
            </button>
          </>
        }
      />

      {/* Plane Multi-Filter & Group-By Bar */}
      <div className="px-6 py-2.5 border-b border-[var(--line)] bg-[var(--sidebar-bg)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--muted)] absolute left-2.5 top-2.5" />
            <input
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="搜索编号 / 标题 / 负责人..."
              className="studio-input !h-8 pl-8 w-48 !text-[12px]"
            />
          </div>

          <select
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value as GroupByMode)}
            className="studio-select !h-8 !text-[12px]"
          >
            <option value="status">分组：按状态</option>
            <option value="priority">分组：按优先级</option>
            <option value="assignee">分组：按负责人</option>
            <option value="cycle">分组：按迭代周期</option>
            <option value="module">分组：按模块</option>
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="studio-select !h-8 !text-[12px]"
          >
            <option value="all">全部类型</option>
            <option value="story">需求 Story</option>
            <option value="bug">缺陷 Bug</option>
            <option value="task">任务 Task</option>
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="studio-select !h-8 !text-[12px]"
          >
            <option value="all">全部优先级</option>
            <option value="P0">P0</option>
            <option value="P1">P1</option>
            <option value="P2">P2</option>
          </select>

          <select
            value={cycleFilter}
            onChange={(e) => setCycleFilter(e.target.value)}
            className="studio-select !h-8 !text-[12px]"
          >
            <option value="all">全部周期</option>
            <option value="">未排周期</option>
            {cycles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
            className="studio-select !h-8 !text-[12px]"
          >
            <option value="all">全部模块</option>
            {modules.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>

          <label className="inline-flex items-center gap-1.5 text-[var(--muted)] ml-1 cursor-pointer">
            <input
              type="checkbox"
              checked={includeSubItems}
              onChange={(e) => setIncludeSubItems(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            显示子任务
          </label>
        </div>

        {savedViews.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {savedViews.map((sv) => (
              <span
                key={sv.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--line)] bg-[var(--panel)]"
              >
                <button
                  type="button"
                  onClick={() => applyViewConfig(sv)}
                  className="hover:text-[var(--accent)] font-medium"
                >
                  {sv.name}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await apiClient.deleteSavedView(projectId, sv.id);
                    await qc.invalidateQueries({ queryKey: ["savedViews", projectId] });
                  }}
                  className="text-[var(--muted)] hover:text-rose-600"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Batch Multi-Select Bar */}
      {selectedIds.length > 0 && (
        <div className="px-6 py-2 bg-[var(--accent-soft)] border-b border-[var(--accent)]/25 flex flex-wrap items-center justify-between gap-2 text-[12px]">
          <span className="font-semibold text-[var(--accent)]">
            已选中 {selectedIds.length} 个工作项
          </span>
          <div className="flex items-center gap-2">
            <select
              defaultValue=""
              onChange={async (e) => {
                const st = e.target.value;
                if (!st) return;
                for (const id of selectedIds) {
                  const target = allItems.find((w) => w.id === id);
                  if (target) {
                    await apiClient.patchWorkItem(projectId, id, { ...target, status: st }, target.version);
                  }
                }
                setSelectedIds([]);
                await refresh();
              }}
              className="studio-select !h-7 !text-[12px]"
            >
              <option value="">批量更改状态...</option>
              <option value="todo">待办</option>
              <option value="in_progress">开发中</option>
              <option value="in_review">评审中</option>
              <option value="done">已完成</option>
            </select>

            <select
              defaultValue=""
              onChange={async (e) => {
                const cid = e.target.value;
                if (!cid) return;
                for (const id of selectedIds) {
                  const target = allItems.find((w) => w.id === id);
                  if (target) {
                    await apiClient.patchWorkItem(
                      projectId,
                      id,
                      { ...target, cycleId: cid === "__none__" ? null : cid },
                      target.version
                    );
                  }
                }
                setSelectedIds([]);
                await refresh();
              }}
              className="studio-select !h-7 !text-[12px]"
            >
              <option value="">批量移入周期...</option>
              <option value="__none__">移出周期</option>
              {cycles.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="studio-btn-ghost !h-7"
            >
              取消选择
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-auto p-6">
        {layout === "kanban" && (
          <DndContext
            sensors={sensors}
            onDragStart={handleDragStart}
            onDragCancel={() => setActiveDragId(null)}
            onDragEnd={handleDragEnd}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              {groups.map((col) => (
                <DroppableColumn
                  key={col.id}
                  id={col.id}
                  label={col.label}
                  dot={col.dot}
                  items={col.items}
                  subStatsMap={subStatsMap}
                  selectedSet={selectedSet}
                  onToggleSelect={toggleSelect}
                  onQuickAdd={quickCreateInGroup}
                  onOpen={handleOpenItem}
                />
              ))}
            </div>
            <DragOverlay dropAnimation={null}>
              {activeDragItem ? (
                <div className="p-3.5 rounded-xl border border-[var(--accent)] bg-[var(--panel)] shadow-2xl ring-2 ring-[var(--accent)]/40 space-y-2 w-[280px] pointer-events-none select-none will-change-transform cursor-grabbing">
                  <KanbanCardContent
                    item={activeDragItem}
                    selected={selectedSet.has(activeDragItem.id)}
                    subDone={subStatsMap.get(activeDragItem.id)?.done ?? 0}
                    subTotal={subStatsMap.get(activeDragItem.id)?.total ?? 0}
                  />
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>
        )}

        {layout === "list" && (
          <div className="space-y-4">
            {groups.map((col) => (
              <div
                key={col.id}
                className="rounded-xl border border-[var(--line)] bg-[var(--panel)] overflow-hidden"
              >
                <div className="px-4 py-2.5 bg-[var(--surface-subtle)] border-b border-[var(--line)] font-semibold flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${col.dot}`} />
                    {col.label}
                  </span>
                  <span className="text-[12px] text-[var(--muted)]">{col.items.length}</span>
                </div>
                <div className="divide-y divide-[var(--line)]">
                  {col.items.length === 0 ? (
                    <div className="px-4 py-4 text-[12px] text-[var(--muted)]">暂无工作项</div>
                  ) : (
                    col.items.map((wi) => (
                      <div
                        key={wi.id}
                        onClick={() => openDrawer({ type: "work_item", id: wi.id })}
                        className="px-4 py-3 hover:bg-[var(--surface-subtle)] flex items-center justify-between gap-4 cursor-pointer transition"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(wi.id)}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => toggleSelect(wi.id)}
                            className="accent-[var(--accent)]"
                          />
                          <span className="font-mono text-[11.5px] text-[var(--muted)] shrink-0">
                            {wi.id}
                          </span>
                          <PriorityBadge priority={wi.priority} />
                          <span className="font-medium text-[13px] truncate">{wi.title}</span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <StatusBadge status={wi.status} />
                          <span className="text-[12px] text-[var(--muted)]">{wi.assignee}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {layout === "table" && (
          <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                {table.getHeaderGroups().map((hg) => (
                  <tr
                    key={hg.id}
                    className="border-b border-[var(--line)] bg-[var(--surface-subtle)] text-[12px] text-[var(--muted)]"
                  >
                    {hg.headers.map((header) => (
                      <th
                        key={header.id}
                        onClick={header.column.getToggleSortingHandler()}
                        className="px-4 py-2.5 font-semibold cursor-pointer select-none"
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => openDrawer({ type: "work_item", id: row.original.id })}
                    className="hover:bg-[var(--surface-subtle)] cursor-pointer transition"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-3 text-[12.5px]">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {layout === "calendar" && (
          <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-4 gap-4">
            {Array.from(
              items.reduce((map, wi) => {
                const key = wi.dueDate ? wi.dueDate.slice(0, 10) : "未排截止日期";
                const list = map.get(key) ?? [];
                list.push(wi);
                map.set(key, list);
                return map;
              }, new Map<string, WorkItem[]>())
            ).map(([dateKey, group]) => (
              <div
                key={dateKey}
                className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-3.5 space-y-2.5"
              >
                <div className="font-semibold flex items-center justify-between border-b border-[var(--line)] pb-2">
                  <span>{dateKey}</span>
                  <span className="text-[11.5px] text-[var(--muted)]">{group.length} 项</span>
                </div>
                {group.map((wi) => (
                  <button
                    key={wi.id}
                    type="button"
                    onClick={() => openDrawer({ type: "work_item", id: wi.id })}
                    className="w-full text-left p-2.5 rounded-lg bg-[var(--surface-subtle)] hover:border-[var(--line-strong)] border border-transparent space-y-1"
                  >
                    <div className="font-medium text-[12.5px] truncate">{wi.title}</div>
                    <div className="flex items-center justify-between">
                      <StatusBadge status={wi.status} />
                      <span className="text-[11px] text-[var(--muted)]">{wi.assignee}</span>
                    </div>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}

        {layout === "gantt" && (
          <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] overflow-x-auto">
            <div className="min-w-[980px]">
              {/* Gantt Header Dates */}
              <div className="flex border-b border-[var(--line)] bg-[var(--surface-subtle)] text-[11px] text-[var(--muted)] font-semibold">
                <div className="w-64 shrink-0 px-4 py-2.5 border-r border-[var(--line)]">
                  工作项 / 负责人
                </div>
                <div
                  className="flex-1 grid"
                  style={{ gridTemplateColumns: `repeat(${ganttDays.length}, minmax(0, 1fr))` }}
                >
                  {ganttDays.map((d) => {
                    const isToday = d === new Date().toISOString().slice(0, 10);
                    return (
                      <div
                        key={d}
                        className={`py-2.5 text-center border-r border-[var(--line)] last:border-0 ${
                          isToday ? "bg-[var(--accent-soft)] text-[var(--accent)] font-bold" : ""
                        }`}
                      >
                        {d.slice(5)}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Gantt Bars */}
              <div className="divide-y divide-[var(--line)]">
                {items.map((wi) => {
                  const startStr = wi.createdAt.slice(0, 10);
                  const endStr = (wi.dueDate || wi.createdAt).slice(0, 10);
                  const first = ganttDays[0];
                  const last = ganttDays[ganttDays.length - 1];
                  const startIdx = Math.max(
                    0,
                    ganttDays.findIndex((d) => d >= startStr)
                  );
                  let endIdx = ganttDays.findIndex((d) => d >= endStr);
                  if (endIdx < 0) endIdx = endStr > last ? ganttDays.length - 1 : Math.min(startIdx + 3, ganttDays.length - 1);
                  if (endIdx < startIdx) endIdx = Math.min(startIdx + 2, ganttDays.length - 1);
                  const leftPct = (startIdx / ganttDays.length) * 100;
                  const widthPct = Math.max(
                    4.8,
                    ((endIdx - startIdx + 1) / ganttDays.length) * 100
                  );
                  const done = wi.status === "done" || wi.status === "closed";

                  return (
                    <div
                      key={wi.id}
                      onClick={() => openDrawer({ type: "work_item", id: wi.id })}
                      className="flex items-center hover:bg-[var(--surface-subtle)]/60 cursor-pointer"
                    >
                      <div className="w-64 shrink-0 px-4 py-3 border-r border-[var(--line)] min-w-0">
                        <div className="font-medium text-[12.5px] truncate">{wi.title}</div>
                        <div className="text-[11px] text-[var(--muted)] flex items-center gap-2 mt-0.5">
                          <span className="font-mono">{wi.id}</span>
                          <span>{wi.assignee}</span>
                        </div>
                      </div>
                      <div className="flex-1 relative h-11 flex items-center">
                        <div
                          className={`absolute h-6 rounded-lg px-2 flex items-center text-[11px] font-medium text-white truncate shadow-xs ${
                            done
                              ? "bg-emerald-600"
                              : wi.itemType === "bug"
                              ? "bg-rose-600"
                              : "bg-[var(--accent)]"
                          }`}
                          style={{
                            left: `${startStr < first ? 0 : leftPct}%`,
                            width: `${Math.min(100 - leftPct, widthPct)}%`,
                          }}
                          title={`${wi.title} (${startStr} → ${endStr})`}
                        >
                          {wi.estimateHours}h · {wi.title}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Create WorkItem Modal */}
      <ModalShell
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建研发工作项"
        icon={<KanbanSquare className="w-4 h-4" />}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newTitle.trim()) return;
            const now = new Date().toISOString();
            await apiClient.upsertWorkItem(projectId, {
              id: `${newType === "bug" ? "BUG" : "WI"}-${Date.now().toString(36).toUpperCase()}`,
              projectId,
              cycleId: newCycleId || null,
              moduleId: newModuleId || null,
              itemType: newType,
              title: newTitle.trim(),
              description: "",
              role: "fullstack",
              priority: newPriority,
              status: newType === "bug" ? "active" : "todo",
              assignee: "待认领",
              reporter: "当前成员",
              estimateHours: Number(newHours) || 4,
              dueDate: newDue || now.slice(0, 10),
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
            setNewTitle("");
            setCreateOpen(false);
            await refresh();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">标题 *</label>
            <input
              autoFocus
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="输入任务、需求或缺陷标题..."
              className="studio-input w-full"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">类型</label>
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as WorkItemType)}
                className="studio-select w-full"
              >
                <option value="story">需求 Story</option>
                <option value="bug">缺陷 Bug</option>
                <option value="task">任务 Task</option>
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
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">迭代周期 Cycle</label>
              <select
                value={newCycleId}
                onChange={(e) => setNewCycleId(e.target.value)}
                className="studio-select w-full"
              >
                <option value="">暂不排入周期</option>
                {cycles.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">功能模块 Module</label>
              <select
                value={newModuleId}
                onChange={(e) => setNewModuleId(e.target.value)}
                className="studio-select w-full"
              >
                <option value="">暂不归属模块</option>
                {modules.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">预估工时 (h)</label>
              <input
                type="number"
                min={0.5}
                step={0.5}
                value={newHours}
                onChange={(e) => setNewHours(e.target.value)}
                className="studio-input w-full"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--muted)] mb-1">截止日期</label>
              <input
                type="date"
                value={newDue}
                onChange={(e) => setNewDue(e.target.value)}
                className="studio-input w-full"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="studio-btn-secondary">
              取消
            </button>
            <button type="submit" className="studio-btn-primary">
              创建工单
            </button>
          </div>
        </form>
      </ModalShell>

      <ModalShell
        open={saveViewOpen}
        onClose={() => setSaveViewOpen(false)}
        title="保存当前视图配置"
        maxWidth="max-w-sm"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!viewName.trim()) return;
            const now = new Date().toISOString();
            await apiClient.upsertSavedView(projectId, {
              id: `VIEW-${Date.now().toString(36).toUpperCase()}`,
              projectId,
              name: viewName.trim(),
              layout,
              filtersJson: JSON.stringify({
                typeFilter,
                priorityFilter,
                cycleFilter,
                moduleFilter,
              }),
              groupBy,
              createdBy: "当前成员",
              createdAt: now,
              updatedAt: now,
            });
            setViewName("");
            setSaveViewOpen(false);
            await qc.invalidateQueries({ queryKey: ["savedViews", projectId] });
          }}
          className="space-y-3"
        >
          <input
            autoFocus
            required
            value={viewName}
            onChange={(e) => setViewName(e.target.value)}
            placeholder="视图名称..."
            className="studio-input w-full"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setSaveViewOpen(false)} className="studio-btn-secondary">
              取消
            </button>
            <button type="submit" className="studio-btn-primary">
              保存视图
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
}
