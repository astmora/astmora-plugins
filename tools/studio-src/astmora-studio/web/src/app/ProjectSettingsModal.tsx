import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Boxes,
  CalendarRange,
  Code2,
  FileText,
  Inbox,
  Layers,
  Save,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { apiClient } from "@/lib/apiClient";
import { useWorkbenchStore } from "@/stores/workbenchStore";
import type { ProjectMeta, WorkbenchSection } from "@/types";

const FEATURE_MODULES: {
  key: WorkbenchSection;
  title: string;
  desc: string;
  icon: React.ReactNode;
}[] = [
  {
    key: "cycles",
    title: "迭代周期",
    desc: "冲刺周期排期、实时燃尽图追踪与未完成项结转",
    icon: <CalendarRange className="w-4 h-4 text-emerald-600" />,
  },
  {
    key: "modules",
    title: "功能模块",
    desc: "按产品领域聚合需求任务与多段进度统计",
    icon: <Boxes className="w-4 h-4 text-sky-600" />,
  },
  {
    key: "intake",
    title: "需求收件箱",
    desc: "待分拣需求线索、缺陷反馈与 Agent 提交提案",
    icon: <Inbox className="w-4 h-4 text-amber-600" />,
  },
  {
    key: "prd",
    title: "文档与 PRD",
    desc: "分屏 Markdown 规格编辑、审批流、基线快照 Diff 与体检",
    icon: <FileText className="w-4 h-4 text-emerald-700" />,
  },
  {
    key: "canvas",
    title: "交互画布",
    desc: "可拖拽流程图画布、高保真活原型与视觉红线标注",
    icon: <Layers className="w-4 h-4 text-teal-600" />,
  },
  {
    key: "api-specs",
    title: "API 集合与 Mock",
    desc: "接口集合树、在线调试断言、Mock 网关与 Git 仓库状态",
    icon: <Code2 className="w-4 h-4 text-slate-600" />,
  },
  {
    key: "qa",
    title: "自动化测试与用例",
    desc: "API 自动化场景、用例库、测试计划、回归批次与发布门禁",
    icon: <ShieldCheck className="w-4 h-4 text-emerald-600" />,
  },
];

export function ProjectSettingsModal() {
  const qc = useQueryClient();
  const open = useWorkbenchStore((s) => s.projectSettingsOpen);
  const tab = useWorkbenchStore((s) => s.projectSettingsTab);
  const openProjectSettings = useWorkbenchStore((s) => s.openProjectSettings);
  const setOpen = useWorkbenchStore((s) => s.setProjectSettingsOpen);
  const projectId = useWorkbenchStore((s) => s.selectedProjectId);
  const setSelectedProjectId = useWorkbenchStore((s) => s.setSelectedProjectId);
  const setActiveSection = useWorkbenchStore((s) => s.setActiveSection);
  const projectFeatures = useWorkbenchStore((s) => s.projectFeatures);
  const setProjectFeature = useWorkbenchStore((s) => s.setProjectFeature);

  const { data: workspace } = useQuery({
    queryKey: ["workspace", projectId],
    queryFn: () => apiClient.getWorkspace(projectId),
    enabled: open && Boolean(projectId),
  });

  const [draft, setDraft] = useState<ProjectMeta | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (workspace?.project) {
      setDraft(workspace.project);
      setMsg(null);
    }
  }, [workspace?.project, open]);

  if (!open || !draft) return null;

  const featureMap = projectFeatures[draft.id] ?? {};

  const save = async () => {
    try {
      const res = await apiClient.patchProject(draft.id, draft, draft.version);
      setDraft(res.project);
      await qc.invalidateQueries({ queryKey: ["projects"] });
      await qc.invalidateQueries({ queryKey: ["workspace", draft.id] });
      setMsg("已保存项目配置（含乐观锁版本校验）");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
      onClick={() => setOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-2xl border border-[var(--line)] bg-[var(--panel)] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--line)] flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm">
            <Settings2 className="w-4 h-4 text-[var(--accent)]" />
            项目设置 · {draft.name} (v{draft.version})
          </div>
          <button type="button" onClick={() => setOpen(false)} className="p-1 text-[var(--muted)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Plane Tabs */}
        <div className="px-5 pt-2.5 border-b border-[var(--line)] bg-[var(--sidebar-bg)] flex items-center gap-2 text-[12.5px]">
          <button
            type="button"
            onClick={() => openProjectSettings("general")}
            className={`px-3 py-2 border-b-2 font-semibold transition inline-flex items-center gap-1.5 ${
              tab === "general"
                ? "border-[var(--accent)] text-[var(--accent)]"
                : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            基本信息 (General)
          </button>
          <button
            type="button"
            onClick={() => openProjectSettings("features")}
            className={`px-3 py-2 border-b-2 font-semibold transition inline-flex items-center gap-1.5 ${
              tab === "features"
                ? "border-[var(--accent)] text-[var(--accent)]"
                : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            项目模块开关 (Features)
          </button>
        </div>

        {tab === "general" ? (
          <>
            <div className="p-5 space-y-3 text-xs max-h-[66vh] overflow-y-auto">
              {msg && (
                <div className="p-2.5 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                  {msg}
                </div>
              )}
              <div>
                <label className="block font-medium mb-1">项目名称</label>
                <input
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  className="studio-input w-full"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">项目描述</label>
                <input
                  value={draft.tagline}
                  onChange={(e) => setDraft({ ...draft, tagline: e.target.value })}
                  className="studio-input w-full"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">终端形态</label>
                  <select
                    value={draft.platform}
                    onChange={(e) => setDraft({ ...draft, platform: e.target.value })}
                    className="studio-select w-full"
                  >
                    <option value="mobile-h5">mobile-h5</option>
                    <option value="web-saas">web-saas</option>
                    <option value="miniapp">miniapp</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">主题主色 Brand Color</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={draft.tokens.brandColor}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          tokens: { ...draft.tokens, brandColor: e.target.value },
                        })
                      }
                      className="h-8 w-10 rounded border border-[var(--line)]"
                    />
                    <input
                      value={draft.tokens.brandColor}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          tokens: { ...draft.tokens, brandColor: e.target.value },
                        })
                      }
                      className="studio-input flex-1 font-mono"
                    />
                  </div>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">关联本地 Git 仓库路径</label>
                <input
                  value={draft.repoPath}
                  onChange={(e) => setDraft({ ...draft, repoPath: e.target.value })}
                  className="studio-input w-full font-mono"
                />
              </div>
            </div>

            <div className="px-5 py-3 border-t border-[var(--line)] flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={async () => {
                  if (!confirm(`确认将项目 ${draft.name} 移入软删回收/删除？`)) return;
                  const res = await apiClient.deleteProject(draft.id);
                  await qc.invalidateQueries({ queryKey: ["projects"] });
                  setSelectedProjectId(res.projects[0]?.id ?? "");
                  setActiveSection("hub");
                  setOpen(false);
                }}
                className="inline-flex items-center gap-1 text-red-600 hover:underline"
              >
                <Trash2 className="w-3.5 h-3.5" />
                删除此项目
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="studio-btn-secondary"
                >
                  关闭
                </button>
                <button type="button" onClick={save} className="studio-btn-primary">
                  <Save className="w-3.5 h-3.5" />
                  保存设置
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="p-5 space-y-3 max-h-[66vh] overflow-y-auto">
              <p className="text-[12px] text-[var(--muted)]">
                参考 Plane Project Features 设计：按当前项目自由启用或隐藏侧边栏功能模块（关闭仅隐藏导航入口，不会删除后端业务数据）。
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {FEATURE_MODULES.map((feat) => {
                  const enabled = featureMap[feat.key] !== false;
                  return (
                    <label
                      key={feat.key}
                      className={`p-3 rounded-xl border flex items-start justify-between gap-3 cursor-pointer transition ${
                        enabled
                          ? "border-[var(--accent)]/40 bg-[var(--panel)]"
                          : "border-[var(--line)] bg-[var(--surface-subtle)] opacity-75"
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)] flex items-center justify-center shrink-0 mt-0.5">
                          {feat.icon}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-[12.5px]">{feat.title}</div>
                          <div className="text-[11px] text-[var(--muted)] leading-snug mt-0.5">
                            {feat.desc}
                          </div>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={() => setProjectFeature(draft.id, feat.key, !enabled)}
                        className="mt-1 h-4 w-4 accent-[var(--accent)] shrink-0 cursor-pointer"
                      />
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="px-5 py-3 border-t border-[var(--line)] flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => {
                  for (const feat of FEATURE_MODULES) {
                    setProjectFeature(draft.id, feat.key, true);
                  }
                }}
                className="text-[var(--accent)] hover:underline font-medium"
              >
                全部恢复启用
              </button>
              <button type="button" onClick={() => setOpen(false)} className="studio-btn-primary">
                完成
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
