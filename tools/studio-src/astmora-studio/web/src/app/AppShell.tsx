import type { ReactNode } from "react";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Bell,
  Boxes,
  CalendarRange,
  CheckCircle2,
  Code2,
  Database,
  Download,
  FileText,
  FolderKanban,
  Inbox,
  KanbanSquare,
  Laptop,
  Layers,
  MapPin,
  PanelLeft,
  PanelLeftClose,
  Plug,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Undo2,
  X,
} from "lucide-react";
import { apiClient } from "@/lib/apiClient";
import { t } from "@/lib/i18n";
import { formatShortTime } from "@/lib/studioHelpers";
import { useWorkbenchStore } from "@/stores/workbenchStore";
import type { WorkbenchSection } from "@/types";
import { DetailDrawer } from "./DetailDrawer";

interface AppShellProps {
  sseConnected: boolean;
  children: ReactNode;
}

const SECTION_LABELS: Record<WorkbenchSection, string> = {
  hub: "项目总览",
  "my-work": "我的待办",
  "work-items": "工作项",
  cycles: "迭代周期",
  modules: "功能模块",
  intake: "需求收件箱",
  prd: "文档与 PRD",
  canvas: "交互画布",
  "api-specs": "API 集合与契约",
  qa: "自动化测试与用例",
};

export function AppShell({ sseConnected, children }: AppShellProps) {
  const qc = useQueryClient();
  const {
    locale,
    embedMode,
    navigatorOpen,
    toggleNavigator,
    widgetsTab,
    toggleWidgetsTab,
    setCommandPaletteOpen,
    setLocalDataModalOpen,
    setMcpModalOpen,
    setNewProjectOpen,
    openProjectSettings,
    projectFeatures,
    activeSection,
    setActiveSection,
    selectedProjectId,
    setSelectedProjectId,
    selectedEpicId,
    setSelectedEpicId,
  } = useWorkbenchStore();

  const [newEpicName, setNewEpicName] = useState("");
  const [addingEpic, setAddingEpic] = useState(false);

  const { data: projectsData } = useQuery({
    queryKey: ["projects"],
    queryFn: () => apiClient.listProjects(),
  });

  const { data: workspace } = useQuery({
    queryKey: ["workspace", selectedProjectId],
    queryFn: () => apiClient.getWorkspace(selectedProjectId),
    enabled: Boolean(selectedProjectId),
  });

  const { data: notifData } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => apiClient.listNotifications(),
  });

  const { data: activityData } = useQuery({
    queryKey: ["activity", selectedProjectId],
    queryFn: () => apiClient.listActivity(selectedProjectId, 40),
    enabled: Boolean(selectedProjectId && widgetsTab === "activity"),
  });

  const { data: cyclesNavData } = useQuery({
    queryKey: ["cycles", selectedProjectId],
    queryFn: () => apiClient.listCycles(selectedProjectId),
    enabled: Boolean(selectedProjectId),
  });

  const { data: modulesNavData } = useQuery({
    queryKey: ["modules", selectedProjectId],
    queryFn: () => apiClient.listModules(selectedProjectId),
    enabled: Boolean(selectedProjectId),
  });

  const projects = projectsData?.projects ?? [];
  const activeProject = projects.find((p) => p.id === selectedProjectId) ?? projects[0];
  const epics = workspace?.epics ?? [];
  const activeEpic =
    epics.find((e) => e.id === (selectedEpicId || workspace?.project.activeEpicId)) ?? epics[0];
  const unreadCount = (notifData?.notifications ?? []).filter((n) => !n.readAt).length;
  const featureMap = selectedProjectId ? projectFeatures[selectedProjectId] ?? {} : {};
  const isFeatureOn = (id: WorkbenchSection) => featureMap[id] !== false;

  const rawNavGroups: {
    title: string;
    items: {
      id: WorkbenchSection;
      label: string;
      icon: ReactNode;
      badge?: number;
      warn?: boolean;
      pulse?: boolean;
    }[];
  }[] = [
    {
      title: "核心研发",
      items: [
        {
          id: "work-items",
          label: t(locale, "workItems"),
          icon: <KanbanSquare className="w-4 h-4" />,
          badge: activeProject?.workItemCount,
        },
        {
          id: "cycles",
          label: t(locale, "cycles"),
          icon: <CalendarRange className="w-4 h-4" />,
          badge: cyclesNavData?.cycles?.length,
        },
        {
          id: "modules",
          label: t(locale, "modules"),
          icon: <Boxes className="w-4 h-4" />,
          badge: modulesNavData?.modules?.length,
        },
        { id: "intake", label: t(locale, "intake"), icon: <Inbox className="w-4 h-4" /> },
        {
          id: "prd",
          label: t(locale, "prd"),
          icon: <FileText className="w-4 h-4" />,
          badge: activeProject?.prdCount,
        },
      ],
    },
    {
      title: "设计与交付",
      items: [
        {
          id: "canvas",
          label: t(locale, "canvas"),
          icon: <Layers className="w-4 h-4" />,
          badge: activeProject?.screenCount,
          warn: (activeProject?.staleScreenCount ?? 0) > 0,
        },
        {
          id: "api-specs",
          label: t(locale, "apiSpecs"),
          icon: <Code2 className="w-4 h-4" />,
        },
        {
          id: "qa",
          label: t(locale, "qa"),
          icon: <ShieldCheck className="w-4 h-4" />,
          badge: activeProject?.openBugCount,
          warn: (activeProject?.openBugCount ?? 0) > 0,
        },
      ],
    },
  ];

  const navGroups = rawNavGroups
    .map((g) => ({
      ...g,
      items: g.items.filter((it) => isFeatureOn(it.id)),
    }))
    .filter((g) => g.items.length > 0);

  const renderNavBtn = (item: {
    id: WorkbenchSection;
    label: string;
    icon: ReactNode;
    badge?: number;
    warn?: boolean;
    pulse?: boolean;
  }) => {
    const active = activeSection === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => setActiveSection(item.id)}
        className={`w-full h-8 px-2.5 rounded-lg flex items-center justify-between gap-2 text-[13px] transition ${
          active
            ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
            : "text-[var(--text)]/80 hover:bg-black/5 hover:text-[var(--text)] font-medium"
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0 truncate">
          <span className={active ? "text-[var(--accent)]" : "text-[var(--muted)]"}>
            {item.icon}
          </span>
          <span className="truncate">{item.label}</span>
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {item.pulse && (
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          )}
          {item.badge !== undefined && item.badge > 0 && (
            <span
              className={`px-1.5 py-0.2 rounded-md text-[11px] tabular-nums ${
                item.warn
                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold"
                  : active
                  ? "bg-[var(--accent)]/15 text-[var(--accent)]"
                  : "text-[var(--muted)]"
              }`}
            >
              {item.badge}
            </span>
          )}
        </span>
      </button>
    );
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[var(--canvas-bg)] text-[var(--text)]">
      {/* Unified Left Sidebar (Plane + Linear Style, 244px) */}
      {navigatorOpen && (
        <aside className="w-[244px] shrink-0 border-r border-[var(--line)] bg-[var(--sidebar-bg)] flex flex-col justify-between select-none">
          <div className="flex-1 min-h-0 flex flex-col">
            {/* Local Workspace Header Row */}
            <div className="h-12 px-3 border-b border-[var(--line)] flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setLocalDataModalOpen(true)}
                className="flex items-center gap-2.5 min-w-0 flex-1 py-1 px-1.5 -ml-1.5 rounded-lg hover:bg-black/5 transition text-left"
              >
                <div className="relative w-7 h-7 rounded-lg bg-[var(--accent)] text-white font-bold text-[11px] flex items-center justify-center shrink-0">
                  AS
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[var(--sidebar-bg)] ${
                      sseConnected ? "bg-emerald-500" : "bg-amber-500"
                    }`}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold text-[var(--text)] truncate">
                    Astmora Studio
                  </div>
                  <div className="text-[11px] text-[var(--muted)] flex items-center gap-1 truncate">
                    <Laptop className="w-3 h-3 text-[var(--accent)] shrink-0" />
                    <span>本地工作台</span>
                  </div>
                </div>
              </button>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setCommandPaletteOpen(true)}
                  title="全局搜索 (⌘K)"
                  className="p-1.5 rounded-lg text-[var(--muted)] hover:bg-black/5 hover:text-[var(--text)]"
                >
                  <Search className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={toggleNavigator}
                  title="收起侧边栏"
                  className="p-1.5 rounded-lg text-[var(--muted)] hover:bg-black/5 hover:text-[var(--text)]"
                >
                  <PanelLeftClose className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Global Section */}
            <div className="px-2.5 pt-2.5 pb-2 space-y-0.5">
              {renderNavBtn({
                id: "hub",
                label: t(locale, "hub"),
                icon: <FolderKanban className="w-4 h-4" />,
                badge: projects.length,
              })}
              {renderNavBtn({
                id: "my-work",
                label: t(locale, "myWork"),
                icon: <Bell className="w-4 h-4" />,
                badge: unreadCount > 0 ? unreadCount : undefined,
                warn: unreadCount > 0,
              })}
            </div>

            {/* Active Project & Compact Epic Switcher */}
            <div className="mx-2.5 my-1 p-2.5 rounded-xl border border-[var(--line)] bg-[var(--panel)] space-y-2">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-semibold text-[var(--muted)]">当前项目</span>
                <div className="flex items-center gap-1">
                  {activeProject && (
                    <button
                      type="button"
                      onClick={() => openProjectSettings("general")}
                      title="项目设置与模块开关"
                      className="p-1 rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
                    >
                      <Settings className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setNewProjectOpen(true)}
                    title="新建项目"
                    className="p-1 rounded text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className="w-2.5 h-6 rounded-full shrink-0"
                  style={{ backgroundColor: activeProject?.brandColor || "#1f7a4c" }}
                />
                <select
                  value={activeProject?.id ?? ""}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="studio-select flex-1 min-w-0 !h-8 !text-[12.5px] font-semibold"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Compact Epic Selector directly nested */}
              {activeProject && (
                <div className="pt-1 border-t border-[var(--line)] space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <select
                      value={activeEpic?.id ?? ""}
                      onChange={(e) => setSelectedEpicId(e.target.value)}
                      className="studio-select flex-1 min-w-0 !h-7 !text-[12px] !bg-[var(--surface-subtle)]"
                    >
                      {epics.map((ep) => (
                        <option key={ep.id} value={ep.id}>
                          {ep.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setAddingEpic((v) => !v)}
                      title="新增 Epic 模块"
                      className="h-7 px-1.5 rounded-md border border-[var(--line)] text-[var(--muted)] hover:text-[var(--accent)] hover:border-[var(--accent)]/40 text-[11px]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {addingEpic && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!newEpicName.trim()) return;
                        const ws = await apiClient.createEpic(activeProject.id, {
                          name: newEpicName.trim(),
                        });
                        await qc.invalidateQueries({ queryKey: ["workspace", activeProject.id] });
                        setSelectedEpicId(ws.epics[ws.epics.length - 1]?.id ?? "");
                        setNewEpicName("");
                        setAddingEpic(false);
                      }}
                      className="flex gap-1"
                    >
                      <input
                        autoFocus
                        value={newEpicName}
                        onChange={(e) => setNewEpicName(e.target.value)}
                        placeholder="新 Epic 名称..."
                        className="studio-input flex-1 min-w-0 !h-7 !text-[12px]"
                      />
                      <button type="submit" className="studio-btn-primary !h-7 !px-2 !text-[11px]">
                        加
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>

            {/* Grouped Navigation */}
            <nav className="flex-1 overflow-y-auto px-2.5 py-2 space-y-4">
              {navGroups.map((group) => (
                <div key={group.title} className="space-y-0.5">
                  <div className="px-2.5 pb-1 text-[11px] font-semibold text-[var(--subtle)] tracking-wide">
                    {group.title}
                  </div>
                  {group.items.map(renderNavBtn)}
                </div>
              ))}
              {activeProject && (
                <div className="pt-1 border-t border-[var(--line)]">
                  <button
                    type="button"
                    onClick={() => openProjectSettings("features")}
                    className="w-full h-8 px-2.5 rounded-lg flex items-center gap-2 text-[12px] text-[var(--muted)] hover:bg-black/5 hover:text-[var(--text)] transition"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>配置项目模块...</span>
                  </button>
                </div>
              )}
            </nav>
          </div>

          {/* Sidebar Footer */}
          <div className="border-t border-[var(--line)] p-2.5 shrink-0">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setMcpModalOpen(true)}
                className="studio-btn-secondary !h-8 !px-2 !text-[12px]"
              >
                <Plug className="w-3.5 h-3.5 text-[var(--accent)]" />
                MCP 41
              </button>
              <button
                type="button"
                onClick={() => setLocalDataModalOpen(true)}
                className="studio-btn-secondary !h-8 !px-2 !text-[12px]"
              >
                <Database className="w-3.5 h-3.5 text-[var(--accent)]" />
                数据备份
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* Main Content Area (Full-Bleed Edge-to-Edge) */}
      <div className="flex-1 min-w-0 flex flex-col bg-[var(--canvas-bg)]">
        {/* Global Slim Breadcrumb + Utility Bar */}
        <header
          className={`${
            embedMode ? "h-10 px-3" : "h-12 px-5"
          } shrink-0 border-b border-[var(--line)] bg-[var(--canvas-bg)] flex items-center justify-between gap-2`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {!navigatorOpen && (
              <button
                type="button"
                onClick={toggleNavigator}
                title="展开侧边栏"
                className="p-1.5 rounded-lg border border-[var(--line)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text)] shrink-0"
              >
                <PanelLeft className="w-3.5 h-3.5" />
              </button>
            )}
            {embedMode ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <select
                  aria-label="切换项目"
                  value={activeProject?.id ?? ""}
                  onChange={(e) => {
                    if (e.target.value) setSelectedProjectId(e.target.value);
                  }}
                  className="h-7 max-w-[160px] rounded-md border border-[var(--line)] bg-[var(--panel)] px-2 text-[12px] font-medium text-[var(--text)] outline-none hover:border-[var(--line-strong)] truncate"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <span className="text-[var(--subtle)] text-xs">/</span>
                <select
                  aria-label="切换模块"
                  value={activeSection}
                  onChange={(e) => setActiveSection(e.target.value as WorkbenchSection)}
                  className="h-7 max-w-[128px] rounded-md border border-[var(--line)] bg-[var(--panel)] px-2 text-[12px] font-medium text-[var(--accent)] outline-none hover:border-[var(--line-strong)] truncate"
                >
                  {(Object.keys(SECTION_LABELS) as WorkbenchSection[]).map((sec) => (
                    <option key={sec} value={sec}>
                      {SECTION_LABELS[sec]}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-[13px] min-w-0 truncate">
                <span className="font-semibold text-[var(--text)] truncate">
                  {activeProject?.name ?? "工作台"}
                </span>
                {activeEpic && (
                  <>
                    <span className="text-[var(--subtle)]">/</span>
                    <span className="text-[var(--muted)] truncate">{activeEpic.name}</span>
                  </>
                )}
                <span className="text-[var(--subtle)]">/</span>
                <span className="text-[var(--accent)] font-medium truncate">
                  {SECTION_LABELS[activeSection]}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Search Pill */}
            {embedMode ? (
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                title="全局搜索 (⌘K)"
                className="p-1.5 rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text)] transition"
              >
                <Search className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                className="hidden sm:flex items-center justify-between gap-3 w-56 h-8 px-3 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] text-[12px] text-[var(--muted)] hover:border-[var(--line-strong)] transition"
              >
                <span className="flex items-center gap-1.5 truncate">
                  <Search className="w-3.5 h-3.5" />
                  全局搜索...
                </span>
                <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--panel)] border border-[var(--line)]">
                  ⌘K
                </kbd>
              </button>
            )}

            <button
              type="button"
              onClick={() => toggleWidgetsTab("pins")}
              title="批注与设计主题"
              className={`studio-btn-ghost ${embedMode ? "!h-7 !px-1.5" : "!h-8 !px-2.5"} ${
                widgetsTab === "pins" ? "!bg-[var(--accent-soft)] !text-[var(--accent)]" : ""
              }`}
            >
              <MapPin className="w-3.5 h-3.5" />
              {!embedMode && <span className="hidden lg:inline">批注/主题</span>}
            </button>

            <button
              type="button"
              onClick={() => toggleWidgetsTab("activity")}
              title="变更轨迹与撤销"
              className={`studio-btn-ghost ${embedMode ? "!h-7 !px-1.5" : "!h-8 !px-2.5"} ${
                widgetsTab === "activity" ? "!bg-[var(--accent-soft)] !text-[var(--accent)]" : ""
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              {!embedMode && <span className="hidden lg:inline">活动/撤销</span>}
            </button>

            {!embedMode && activeProject && (
              <a
                href={apiClient.downloadBundleUrl(activeProject.id)}
                title="导出本地归档包 (.gz)"
                className="studio-btn-secondary !h-8 !px-2.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">导出包</span>
              </a>
            )}
          </div>
        </header>

        <div className="flex-1 min-h-0 flex overflow-hidden">
          <main className="flex-1 min-w-0 min-h-0 overflow-auto bg-[var(--canvas-bg)]">
            {children}
          </main>

          {/* Optional Right Slide-Over Panel for Pins/Tokens or Activity Undo */}
          {widgetsTab && (
            <aside className="w-[340px] shrink-0 border-l border-[var(--line)] bg-[var(--panel)] flex flex-col text-xs z-20">
              <div className="h-[52px] px-4 border-b border-[var(--line)] flex items-center justify-between font-semibold text-[13px]">
                <span>
                  {widgetsTab === "pins" ? "设计令牌 & 未解决批注" : "Agent 变更轨迹 & 一键撤销"}
                </span>
                <button
                  type="button"
                  onClick={() => toggleWidgetsTab(widgetsTab)}
                  className="p-1.5 rounded-lg hover:bg-[var(--surface-subtle)] text-[var(--muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {widgetsTab === "pins" && workspace && (
                  <>
                    <div className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] space-y-3">
                      <div className="font-semibold text-[12.5px]">实时设计令牌 (Design Tokens)</div>
                      <div className="grid grid-cols-2 gap-3">
                        <label className="space-y-1">
                          <span className="text-[11px] text-[var(--muted)]">品牌主色</span>
                          <input
                            type="color"
                            value={workspace.project.tokens.brandColor}
                            onChange={async (e) => {
                              await apiClient.saveProject(workspace.project.id, {
                                ...workspace.project,
                                tokens: {
                                  ...workspace.project.tokens,
                                  brandColor: e.target.value,
                                },
                              });
                              await qc.invalidateQueries({
                                queryKey: ["workspace", workspace.project.id],
                              });
                            }}
                            className="w-full h-8 rounded-lg border border-[var(--line)] bg-[var(--panel)]"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[11px] text-[var(--muted)]">
                            全局圆角 ({workspace.project.tokens.radiusPx}px)
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={24}
                            value={workspace.project.tokens.radiusPx}
                            onChange={async (e) => {
                              await apiClient.saveProject(workspace.project.id, {
                                ...workspace.project,
                                tokens: {
                                  ...workspace.project.tokens,
                                  radiusPx: Number(e.target.value),
                                },
                              });
                              await qc.invalidateQueries({
                                queryKey: ["workspace", workspace.project.id],
                              });
                            }}
                            className="w-full mt-2"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="font-semibold text-[12.5px]">
                        待解决画布批注 ({(activeEpic?.pins ?? []).filter((p) => !p.resolved).length})
                      </div>
                      {(activeEpic?.pins ?? [])
                        .filter((p) => !p.resolved)
                        .map((pin) => (
                          <div
                            key={pin.id}
                            className="p-3 rounded-xl border border-[var(--line)] space-y-1.5"
                          >
                            <div className="font-medium text-[var(--text)]">{pin.content}</div>
                            <div className="flex justify-between text-[11px] text-[var(--muted)]">
                              <span>
                                {pin.authorName} · {pin.screenId}
                              </span>
                              {activeEpic && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiClient.resolvePin(
                                      workspace.project.id,
                                      activeEpic.id,
                                      pin.id,
                                      "已在侧栏确认解决"
                                    );
                                    await qc.invalidateQueries({
                                      queryKey: ["workspace", workspace.project.id],
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  解决
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                    </div>
                  </>
                )}

                {widgetsTab === "activity" && (
                  <div className="space-y-2">
                    {(activityData?.events ?? []).map((ev) => (
                      <div
                        key={ev.id}
                        className="p-3 rounded-xl border border-[var(--line)] space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-medium text-[var(--text)]">{ev.summary}</span>
                          <span className="text-[10px] text-[var(--muted)] shrink-0">
                            {formatShortTime(ev.createdAt)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                          <span>
                            {ev.actorName} · {ev.actorType}
                          </span>
                          {ev.agentRunId && ev.action !== "undo" && (
                            <button
                              type="button"
                              onClick={async () => {
                                if (!selectedProjectId) return;
                                await apiClient.undoAgentRun(selectedProjectId, ev.agentRunId!);
                                await qc.invalidateQueries({
                                  queryKey: ["workspace", selectedProjectId],
                                });
                                await qc.invalidateQueries({
                                  queryKey: ["activity", selectedProjectId],
                                });
                              }}
                              className="inline-flex items-center gap-1 text-amber-600 hover:underline font-medium"
                            >
                              <Undo2 className="w-3 h-3" />
                              撤销 Run
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          )}

          <DetailDrawer />
        </div>
      </div>
    </div>
  );
}
