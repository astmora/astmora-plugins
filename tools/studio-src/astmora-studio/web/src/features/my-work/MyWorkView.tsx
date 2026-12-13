import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, FileText, KanbanSquare, Undo2 } from "lucide-react";
import { PageHeader, PriorityBadge, StatusBadge } from "@/components/ui";
import { apiClient } from "@/lib/apiClient";
import { formatShortTime } from "@/lib/studioHelpers";
import { useWorkbenchStore } from "@/stores/workbenchStore";

export function MyWorkView() {
  const qc = useQueryClient();
  const { setSelectedProjectId, setActiveSection, openDrawer } = useWorkbenchStore();

  const { data, isLoading } = useQuery({
    queryKey: ["myWork"],
    queryFn: () => apiClient.myWork(),
  });

  return (
    <div className="h-full flex flex-col">
      <PageHeader
        icon={<Bell className="w-4 h-4" />}
        title="我的待办与消息中心"
        subtitle="跨项目聚合待处理工作项、待评审 PRD、最新通知与 AI Agent 操作轨迹"
        actions={
          <button
            type="button"
            onClick={async () => {
              await apiClient.markNotificationsRead();
              await qc.invalidateQueries({ queryKey: ["myWork"] });
              await qc.invalidateQueries({ queryKey: ["notifications"] });
            }}
            className="studio-btn-secondary"
          >
            <CheckCheck className="w-3.5 h-3.5 text-[var(--accent)]" />
            全部标为已读
          </button>
        }
      />

      {isLoading || !data ? (
        <div className="p-6 text-[var(--muted)]">正在汇总跨项目待办与消息...</div>
      ) : (
        <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Open WorkItems */}
          <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--line)] bg-[var(--surface-subtle)] flex items-center justify-between">
              <span className="font-semibold text-[13px] flex items-center gap-2">
                <KanbanSquare className="w-4 h-4 text-[var(--accent)]" />
                未关闭工作项 & 缺陷
              </span>
              <span className="text-[11.5px] text-[var(--muted)]">{data.openWorkItems.length} 项</span>
            </div>
            <div className="divide-y divide-[var(--line)] max-h-80 overflow-y-auto">
              {data.openWorkItems.length === 0 ? (
                <div className="py-10 text-center text-[var(--muted)]">暂无未关闭工作项</div>
              ) : (
                data.openWorkItems.map((wi) => (
                  <button
                    key={wi.id}
                    type="button"
                    onClick={() => {
                      setSelectedProjectId(wi.projectId);
                      setActiveSection("work-items");
                      openDrawer({ type: "work_item", id: wi.id });
                    }}
                    className="w-full text-left px-4 py-3 hover:bg-[var(--surface-subtle)] flex items-center justify-between gap-3 transition"
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate text-[var(--text)]">{wi.title}</div>
                      <div className="text-[11.5px] text-[var(--muted)] flex items-center gap-2 mt-0.5">
                        <span>{wi.projectId}</span>
                        <span>· {wi.assignee}</span>
                        <PriorityBadge priority={wi.priority} />
                      </div>
                    </div>
                    <StatusBadge status={wi.status} />
                  </button>
                ))
              )}
            </div>
          </section>

          {/* Pending PRD Reviews */}
          <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--line)] bg-[var(--surface-subtle)] flex items-center justify-between">
              <span className="font-semibold text-[13px] flex items-center gap-2">
                <FileText className="w-4 h-4 text-amber-600" />
                待审批 / 需同步 PRD 区块
              </span>
              <span className="text-[11.5px] text-[var(--muted)]">{data.pendingPrds.length} 项</span>
            </div>
            <div className="divide-y divide-[var(--line)] max-h-80 overflow-y-auto">
              {data.pendingPrds.length === 0 ? (
                <div className="py-10 text-center text-[var(--muted)]">所有受控 PRD 均已审批</div>
              ) : (
                data.pendingPrds.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      setSelectedProjectId(b.projectId);
                      setActiveSection("prd");
                      openDrawer({ type: "prd_block", id: b.id });
                    }}
                    className="w-full text-left px-4 py-3 hover:bg-[var(--surface-subtle)] flex items-center justify-between gap-3 transition"
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate text-[var(--text)]">{b.title}</div>
                      <div className="text-[11.5px] text-[var(--muted)] mt-0.5">
                        {b.projectId} · <span className="font-mono">{b.id}</span>
                      </div>
                    </div>
                    <StatusBadge status={b.status} />
                  </button>
                ))
              )}
            </div>
          </section>

          {/* Notifications */}
          <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--line)] bg-[var(--surface-subtle)] flex items-center justify-between">
              <span className="font-semibold text-[13px] flex items-center gap-2">
                <Bell className="w-4 h-4 text-[var(--accent)]" />
                通知提醒
              </span>
              <span className="text-[11.5px] text-[var(--muted)]">
                {data.notifications.filter((n) => !n.readAt).length} 未读
              </span>
            </div>
            <div className="divide-y divide-[var(--line)] max-h-72 overflow-y-auto">
              {data.notifications.length === 0 ? (
                <div className="py-10 text-center text-[var(--muted)]">暂无消息</div>
              ) : (
                data.notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`px-4 py-3 ${n.readAt ? "opacity-75" : "bg-[var(--accent-soft)]/50"}`}
                  >
                    <div className="flex justify-between gap-2">
                      <span className="font-medium text-[var(--text)]">{n.title}</span>
                      <span className="text-[11px] text-[var(--muted)]">
                        {formatShortTime(n.createdAt)}
                      </span>
                    </div>
                    <div className="text-[12px] text-[var(--muted)] mt-0.5">{n.body}</div>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Agent Activity + Undo */}
          <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--line)] bg-[var(--surface-subtle)] flex items-center justify-between">
              <span className="font-semibold text-[13px] flex items-center gap-2">
                <Undo2 className="w-4 h-4 text-amber-600" />
                最近 AI Agent 变更轨迹
              </span>
              <span className="text-[11.5px] text-[var(--muted)]">
                {data.recentAgentActivity.length} 条
              </span>
            </div>
            <div className="divide-y divide-[var(--line)] max-h-72 overflow-y-auto">
              {data.recentAgentActivity.map((ev) => (
                <div
                  key={ev.id}
                  className="px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">{ev.summary}</div>
                    <div className="text-[11.5px] text-[var(--muted)] mt-0.5">
                      {ev.projectId} · {ev.actorName} · {formatShortTime(ev.createdAt)}
                    </div>
                  </div>
                  {ev.agentRunId && ev.action !== "undo" && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiClient.undoAgentRun(ev.projectId, ev.agentRunId!);
                        await qc.invalidateQueries({ queryKey: ["myWork"] });
                      }}
                      className="studio-btn-secondary !h-7 !px-2.5 text-amber-700 shrink-0"
                    >
                      撤销 Run
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
