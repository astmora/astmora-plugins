import { useState } from "react";
import { Check, Copy, Plug, X } from "lucide-react";
import { resolveApiUrl } from "@/lib/apiClient";
import { useWorkbenchStore } from "@/stores/workbenchStore";

const TOOL_GROUPS = [
  {
    name: "1. 项目 / 迭代 / PRD / 活原型画布工具 (26 个)",
    tools:
      "studio_list_projects, studio_create_project, studio_get_project, studio_list_epics, studio_create_epic, studio_list_prd_blocks, studio_upsert_prd_block, studio_delete_prd_block, studio_audit_prd, studio_list_screens, studio_upsert_screen, studio_upsert_edge, studio_update_tokens, studio_add_pin, studio_resolve_pin, studio_upsert_story, studio_upsert_api_spec, studio_list_stale_items, studio_create_snapshot, studio_export_handoff_markdown, studio_list_test_cases, studio_upsert_test_case, studio_generate_test_cases_from_prd, studio_list_bugs, studio_upsert_bug, studio_create_release",
  },
  {
    name: "2. 敏捷研发（WorkItems / Cycles / Modules / Intake / QA）工具 (13 个)",
    tools:
      "studio_list_work_items, studio_upsert_work_item, studio_link_work_items, studio_list_intake, studio_create_intake, studio_triage_intake, studio_list_cycles, studio_upsert_cycle, studio_list_modules, studio_upsert_module, studio_list_test_suites, studio_create_test_run, studio_record_test_result",
  },
  {
    name: "3. 全库 FTS5 检索 & AI 变更撤销工具 (2 个)",
    tools: "studio_search, studio_undo_agent_run",
  },
];

export function McpModal() {
  const open = useWorkbenchStore((s) => s.mcpModalOpen);
  const setOpen = useWorkbenchStore((s) => s.setMcpModalOpen);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const resolvedMcp = resolveApiUrl("/api/mcp");
  const mcpEndpoint = resolvedMcp.startsWith("http")
    ? resolvedMcp
    : `${window.location.origin}${resolvedMcp}`;
  const configObj = {
    mcpServers: {
      "astmora-studio": {
        type: "http",
        url: mcpEndpoint,
      },
    },
  };
  const snippet = JSON.stringify(configObj, null, 2);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-[var(--line)] bg-[var(--panel)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[var(--line)] flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm">
            <Plug className="w-4 h-4 text-[var(--accent)]" />
            MCP Server 接入配置 (41 个本地研发工具，Astmora 已自动挂载)
          </div>
          <button type="button" onClick={() => setOpen(false)} className="p-1 text-[var(--muted)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Claude Code / Cursor / Windsurf / Antigravity 配置</span>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(snippet);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--accent)] text-white"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? "已复制" : "复制 JSON"}
              </button>
            </div>
            <pre className="p-3 rounded-xl bg-slate-950 text-slate-100 font-mono text-[11px] overflow-x-auto">
              {snippet}
            </pre>
          </div>

          <div className="space-y-2">
            {TOOL_GROUPS.map((g) => (
              <div
                key={g.name}
                className="p-3 rounded-xl border border-[var(--line)] bg-[var(--canvas-bg)]"
              >
                <div className="font-semibold text-[var(--text)] mb-1">{g.name}</div>
                <div className="font-mono text-[11px] text-[var(--muted)] leading-relaxed">
                  {g.tools}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
