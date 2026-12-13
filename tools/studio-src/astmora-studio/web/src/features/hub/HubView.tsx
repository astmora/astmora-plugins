import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Bug,
  CheckCircle2,
  FileText,
  FolderKanban,
  FolderPlus,
  KanbanSquare,
  Layers,
  Upload,
} from "lucide-react";
import { PageHeader, PriorityBadge } from "@/components/ui";
import { apiClient } from "@/lib/apiClient";
import { formatShortTime } from "@/lib/studioHelpers";
import { useWorkbenchStore } from "@/stores/workbenchStore";

export function HubView() {
  const qc = useQueryClient();
  const {
    setSelectedProjectId,
    setActiveSection,
    setNewProjectOpen,
    setLocalDataModalOpen,
  } = useWorkbenchStore();

  const [msg, setMsg] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["projects"],
    queryFn: () => apiClient.listProjects(),
  });

  const projects = data?.projects ?? [];

  const totals = projects.reduce(
    (acc, p) => ({
      prd: acc.prd + p.prdCount,
      screens: acc.screens + p.screenCount,
      bugs: acc.bugs + p.openBugCount,
      workItems: acc.workItems + p.workItemCount,
    }),
    { prd: 0, screens: 0, bugs: 0, workItems: 0 }
  );

  return (
    <div className="h-full flex flex-col">
      <PageHeader
        icon={<FolderKanban className="w-4 h-4" />}
        title="项目空间总览"
        count={projects.length}
        subtitle="纯本地产研一体化工作台（SQLite WAL + FTS5）"
        actions={
          <>
            <label className="studio-btn-secondary cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-[var(--accent)]" />
              导入离线包
              <input
                type="file"
                accept=".gz,.tar.gz,.tgz,.json"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const res = await apiClient.importBundle(f);
                  await qc.invalidateQueries({ queryKey: ["projects"] });
                  setSelectedProjectId(res.project.id);
                  setMsg(`已导入项目: ${res.project.name}`);
                }}
              />
            </label>

            <button
              type="button"
              onClick={() => setLocalDataModalOpen(true)}
              className="studio-btn-secondary"
            >
              本地备份/导出
            </button>

            <button
              type="button"
              onClick={() => setNewProjectOpen(true)}
              className="studio-btn-primary"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              新建项目
            </button>
          </>
        }
      />

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {msg && (
          <div className="px-4 py-2.5 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/25 text-[12.5px]">
            {msg}
          </div>
        )}

        {/* Workspace Summary KPI Strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { label: "受控 PRD 规格块", value: totals.prd, icon: <FileText className="w-4 h-4 text-[var(--accent)]" /> },
            { label: "交互画布画面数", value: totals.screens, icon: <Layers className="w-4 h-4 text-sky-600" /> },
            { label: "全部研发工作项", value: totals.workItems, icon: <KanbanSquare className="w-4 h-4 text-emerald-600" /> },
            { label: "待解决缺陷工单", value: totals.bugs, icon: <Bug className="w-4 h-4 text-rose-500" /> },
          ].map((stat) => (
            <div
              key={stat.label}
              className="p-4 rounded-xl border border-[var(--line)] bg-[var(--panel)] flex items-center justify-between"
            >
              <div>
                <div className="text-[12px] text-[var(--muted)]">{stat.label}</div>
                <div className="text-xl font-bold mt-1 tabular-nums">{stat.value}</div>
              </div>
              <div className="w-9 h-9 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)] flex items-center justify-center">
                {stat.icon}
              </div>
            </div>
          ))}
        </div>

        {/* Project Cards Grid */}
        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-52 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {projects.map((p) => {
              const prdPct = p.prdCount ? Math.round((p.approvedPrdCount * 100) / p.prdCount) : 100;
              const qaPct = p.testCaseCount
                ? Math.round((p.testPassedCount * 100) / p.testCaseCount)
                : 100;
              return (
                <div
                  key={p.id}
                  className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5 flex flex-col justify-between gap-4 hover:border-[var(--line-strong)] transition"
                >
                  <div className="space-y-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="w-2.5 h-9 rounded-full shrink-0"
                          style={{ backgroundColor: p.brandColor || "#1f7a4c" }}
                        />
                        <div className="min-w-0">
                          <h3 className="font-semibold text-[14.5px] truncate">{p.name}</h3>
                          <div className="text-[12px] text-[var(--muted)] truncate mt-0.5">
                            {p.tagline || "全链路需求与原型协同空间"}
                          </div>
                        </div>
                      </div>
                      <PriorityBadge priority={p.platform} />
                    </div>

                    <div className="grid grid-cols-2 gap-3 text-[12px]">
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[var(--muted)]">
                          <span>PRD 批准率</span>
                          <span className="font-medium text-[var(--text)] tabular-nums">{prdPct}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[var(--surface-subtle)] overflow-hidden">
                          <div
                            className="h-full bg-[var(--accent)] rounded-full"
                            style={{ width: `${prdPct}%` }}
                          />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[var(--muted)]">
                          <span>测试通过率</span>
                          <span className="font-medium text-[var(--text)] tabular-nums">{qaPct}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[var(--surface-subtle)] overflow-hidden">
                          <div
                            className="h-full bg-emerald-500 rounded-full"
                            style={{ width: `${qaPct}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--muted)] pt-1">
                      <span className="inline-flex items-center gap-1">
                        <Layers className="w-3.5 h-3.5" />
                        {p.screenCount} 画面
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {p.storyDoneCount}/{p.storyTotalCount} 任务
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Bug className="w-3.5 h-3.5 text-rose-500" />
                        {p.openBugCount} 缺陷
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-[var(--line)]">
                    <span className="text-[11.5px] text-[var(--muted)]">
                      更新于 {formatShortTime(p.updatedAt)}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedProjectId(p.id);
                          setActiveSection("canvas");
                        }}
                        className="studio-btn-secondary !h-7 !px-2.5 !text-[12px]"
                      >
                        交互画布
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedProjectId(p.id);
                          setActiveSection("prd");
                        }}
                        className="studio-btn-primary !h-7 !px-3 !text-[12px]"
                      >
                        进入工作台 <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
