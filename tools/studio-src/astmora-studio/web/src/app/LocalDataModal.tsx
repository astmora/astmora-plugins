import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Database,
  Download,
  HardDriveDownload,
  Laptop,
  Upload,
  X,
} from "lucide-react";
import { apiClient } from "@/lib/apiClient";
import { useWorkbenchStore } from "@/stores/workbenchStore";

export function LocalDataModal() {
  const qc = useQueryClient();
  const open = useWorkbenchStore((s) => s.localDataModalOpen);
  const setOpen = useWorkbenchStore((s) => s.setLocalDataModalOpen);
  const projectId = useWorkbenchStore((s) => s.selectedProjectId);
  const setSelectedProjectId = useWorkbenchStore((s) => s.setSelectedProjectId);

  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { data: runtime } = useQuery({
    queryKey: ["runtime"],
    queryFn: () => apiClient.runtime(),
    enabled: open,
  });

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-[var(--line)] bg-[var(--panel)] shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[var(--line)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Laptop className="w-4 h-4 text-[var(--accent)]" />
            <span className="font-bold text-sm">本地数据与备份</span>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
              纯本地插件 · {runtime?.dbBackend ?? "sqlite"}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1 rounded text-[var(--muted)] hover:text-[var(--text)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {msg && (
            <div className="px-3 py-2 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/25">
              {msg}
            </div>
          )}

          <div className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--canvas-bg)] space-y-1.5">
            <div className="font-semibold text-[var(--text)]">纯本地离线运行</div>
            <div className="text-[var(--muted)] leading-relaxed">
              所有项目、PRD、画布原型、工作项、API 集合与 QA 用例均存储在 Astmora 本地插件数据目录（SQLite WAL + FTS5），无任何云端依赖或账号登录。
            </div>
          </div>

          {projectId && (
            <div className="p-3.5 rounded-xl border border-[var(--line)] space-y-2.5">
              <div className="font-semibold">当前项目导入 / 导出 ({projectId})</div>
              <div className="flex flex-wrap gap-2">
                <a
                  href={apiClient.downloadBundleUrl(projectId)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--accent)] text-white font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  导出本地归档包 (.gz)
                </a>
                <a
                  href={apiClient.downloadReadableExportUrl(projectId)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--line)] font-medium hover:bg-black/5"
                >
                  <HardDriveDownload className="w-3.5 h-3.5" />
                  导出 Markdown 交付文档
                </a>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--line)] font-medium cursor-pointer hover:bg-black/5">
                  <Upload className="w-3.5 h-3.5" />
                  导入本地归档包
                  <input
                    type="file"
                    accept=".gz,.tar.gz,.tgz,.json"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setBusy(true);
                      try {
                        const res = await apiClient.importBundle(f);
                        await qc.invalidateQueries({ queryKey: ["projects"] });
                        setSelectedProjectId(res.project.id);
                        setMsg(`已成功导入项目: ${res.project.name} (${res.project.id})`);
                      } catch (err) {
                        setMsg(err instanceof Error ? err.message : String(err));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  />
                </label>
              </div>
            </div>
          )}

          <div className="p-3.5 rounded-xl border border-[var(--line)] flex items-center justify-between gap-3">
            <div>
              <div className="font-semibold">本地 SQLite 数据库热备份</div>
              <div className="text-[var(--muted)] mt-0.5">
                立即执行 WAL checkpoint 并将 studio.db 快照保存到本地 backups 目录
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await apiClient.systemBackup();
                  setMsg(`本地数据库备份完成: ${res.path}`);
                } catch (err) {
                  setMsg(err instanceof Error ? err.message : String(err));
                } finally {
                  setBusy(false);
                }
              }}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--line)] font-medium hover:bg-black/5"
            >
              <Database className="w-3.5 h-3.5 text-[var(--accent)]" />
              立即备份
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
