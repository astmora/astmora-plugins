import type {
  DesignTokens,
  GateMetrics,
  PrdBlock,
  ProjectWorkspaceData,
  ScreenNodeData,
  StudioEpic,
} from "@/types";

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val < 10 && idx > 0 ? val.toFixed(1) : Math.round(val)} ${units[idx]}`;
}

export function formatShortTime(iso?: string | null): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    return `${mm}-${dd} ${hh}:${min}`;
  } catch {
    return iso;
  }
}

export function computeEpicGateMetrics(epic: StudioEpic): GateMetrics {
  const prds = epic.prdBlocks ?? [];
  const stories = epic.stories ?? [];
  const cases = epic.testCases ?? [];
  const bugs = epic.bugs ?? [];

  const prdApproved = prds.filter((b) => b.status === "approved").length;
  const prdApprovedRatio = prds.length === 0 ? 100 : Math.round((prdApproved * 100) / prds.length);

  const storyDone = stories.filter((s) => s.status === "done").length;
  const storyDoneRatio = stories.length === 0 ? 100 : Math.round((storyDone * 100) / stories.length);

  const testPassed = cases.filter((t) => t.status === "passed").length;
  const testPassRatio = cases.length === 0 ? 100 : Math.round((testPassed * 100) / cases.length);

  const openBugs = bugs.filter((b) => b.status === "active" || b.status === "confirmed");
  const openBlockerBugs = openBugs.filter((b) => b.severity === "blocker").length;

  return {
    prdApprovedRatio,
    storyDoneRatio,
    testPassRatio,
    openBlockerBugs,
    openTotalBugs: openBugs.length,
  };
}

export function lintPrdBlocksClient(blocks: PrdBlock[]): { blockId: string; severity: string; message: string; suggestion: string }[] {
  const issues: { blockId: string; severity: string; message: string; suggestion: string }[] = [];
  const vagueWords = ["合适", "酌情", "尽量", "大约", "可能", "尽快"];
  for (const b of blocks) {
    if (b.kind === "feature" && b.screenIds.length === 0) {
      issues.push({
        blockId: b.id,
        severity: "high",
        message: "功能模块尚未关联画布界面 (screenIds 为空)",
        suggestion: "请在右侧选择对应页面节点建立双向追溯。",
      });
    }
    const text = `${b.title} ${b.content}`;
    for (const w of vagueWords) {
      if (text.includes(w)) {
        issues.push({
          blockId: b.id,
          severity: "medium",
          message: `存在模糊量化词「${w}」`,
          suggestion: "建议替换为可测试的精确阈值或毫秒/数量指标。",
        });
        break;
      }
    }
    if (b.content.trim().length < 15) {
      issues.push({
        blockId: b.id,
        severity: "low",
        message: "规格描述过短 (<15 字)",
        suggestion: "请补充触发条件、异常处理及预期状态变化。",
      });
    }
  }
  return issues;
}

export function buildFallbackLiveHtml(
  screen: Pick<ScreenNodeData, "id" | "title" | "route" | "summary" | "viewport" | "states" | "customSections">,
  tokens: DesignTokens
): string {
  const isDesktop = screen.viewport === "desktop";
  const sectionsHtml = (screen.customSections ?? [])
    .map(
      (sec) => `
      <div data-inspect="section-${sec.id}" style="background:${tokens.cardBg};border-radius:${tokens.radiusPx}px;padding:12px;margin-bottom:10px;border:1px solid #eceef2;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong style="font-size:13px;color:${tokens.textPrimary};">${sec.title}</strong>
          ${sec.badge ? `<span style="background:${tokens.brandColor}18;color:${tokens.brandColor};padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;">${sec.badge}</span>` : ""}
        </div>
        ${sec.subtitle ? `<p style="margin:0 0 6px;font-size:12px;color:${tokens.textMuted};">${sec.subtitle}</p>` : ""}
        ${
          sec.items?.length
            ? `<ul style="margin:0;padding-left:16px;font-size:12px;color:${tokens.textPrimary};">${sec.items.map((it) => `<li style="margin:3px 0;">${it}</li>`).join("")}</ul>`
            : ""
        }
      </div>`
    )
    .join("\n");

  return `<div data-inspect="screen-root" style="min-height:100vh;background:${tokens.surfaceBg};color:${tokens.textPrimary};font-family:system-ui,-apple-system,sans-serif;display:flex;flex-direction:column;">
  <header data-inspect="header" style="background:${tokens.cardBg};border-bottom:1px solid #e6e8ec;padding:${isDesktop ? "14px 20px" : "12px 14px"};display:flex;justify-content:space-between;align-items:center;">
    <div>
      <div style="font-size:14px;font-weight:700;">${screen.title}</div>
      <div style="font-size:11px;color:${tokens.textMuted};">${screen.route || "/"}</div>
    </div>
    <span style="background:${tokens.brandColor};color:#fff;font-size:11px;padding:4px 10px;border-radius:999px;">${isDesktop ? "Web Console" : "Mobile H5"}</span>
  </header>
  <main style="flex:1;padding:${isDesktop ? "18px 20px" : "12px"};">
    <div data-inspect="summary-card" style="background:${tokens.cardBg};border-radius:${tokens.radiusPx}px;padding:12px;margin-bottom:12px;border:1px solid #eceef2;">
      <div style="font-size:12px;font-weight:600;color:${tokens.brandColor};margin-bottom:4px;">页面设计摘要</div>
      <div style="font-size:12px;color:${tokens.textMuted};line-height:1.5;">${screen.summary || screen.states?.normal || "交互原型页面"}</div>
    </div>
    ${sectionsHtml}
  </main>
  <footer data-inspect="primary-cta" style="background:${tokens.cardBg};border-top:1px solid #e6e8ec;padding:10px 14px ${tokens.safeAreaBottom && !isDesktop ? "20px" : "10px"};">
    <button type="button" style="width:100%;border:none;background:${tokens.brandColor};color:#fff;font-weight:600;font-size:13px;padding:10px 14px;border-radius:${Math.min(tokens.radiusPx, 12)}px;cursor:pointer;">确认并提交</button>
  </footer>
</div>`;
}

export function exportEpicHandoffMarkdown(workspace: ProjectWorkspaceData, epic: StudioEpic): string {
  const { project } = workspace;
  const lines: string[] = [
    `# ${project.name} — ${epic.name} 研发交付单 (Handoff)`,
    "",
    `- Project ID: \`${project.id}\` | Epic ID: \`${epic.id}\``,
    `- 设计令牌: brand=${project.tokens.brandColor}, radius=${project.tokens.radiusPx}px, fontScale=${project.tokens.fontScale}`,
    "",
    "## 1. 受控 PRD 区块",
    ...epic.prdBlocks.map(
      (b) => `- [${b.status.toUpperCase()}] **${b.id}** (${b.priority} · ${b.kind}) ${b.title}\n  ${b.content}`
    ),
    "",
    "## 2. 画布页面与状态",
    ...epic.screens.map(
      (s) => `- **${s.title}** (\`${s.id}\`, ${s.route}) · linked=[${s.linkedBlockIds.join(", ")}]${s.stale ? " ⚠️STALE" : ""}`
    ),
    "",
    "## 3. 接口契约 (OpenAPI)",
    ...epic.apiSpecs.map((a) => `- \`${a.method} ${a.path}\`: ${a.summary}`),
    "",
    "## 4. 任务拆解 & 测试用例",
    ...epic.stories.map((st) => `- Story **${st.id}** [${st.status}] ${st.title} (${st.assignee}, ${st.estimateHours}h)`),
    ...epic.testCases.map((tc) => `- TC **${tc.id}** [${tc.status}] ${tc.title}`),
  ];
  return lines.join("\n");
}
