import React, { useMemo, useRef, useState } from "react";
import type { AnnotationPin, DesignTokens, PrdBlock, ScreenNodeData } from "@/types";
import {
  LiveScreenRenderer,
  type PrototypeRuntimeState,
} from "@/features/canvas/LiveScreenRenderer";
import type { SandboxRedlineMeasure } from "@/features/canvas/LiveHtmlSandbox";
import {
  AlertTriangle,
  Bug,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Hand,
  MapPin,
  Monitor,
  Plug,
  RefreshCw,
  Ruler,
  Smartphone,
  X,
} from "lucide-react";

export type InspectorMode = "interact" | "pin" | "redline";

type RedlineMeasurement = SandboxRedlineMeasure;

interface RelativeGuideLine {
  orientation: "h" | "v";
  x: number;
  y: number;
  length: number;
  label: string;
}

function computeRelativeGuides(
  a: RedlineMeasurement,
  b: RedlineMeasurement
): RelativeGuideLine[] {
  const lines: RelativeGuideLine[] = [];
  const aRight = a.left + a.width;
  const aBottom = a.top + a.height;
  const bRight = b.left + b.width;
  const bBottom = b.top + b.height;

  const aCenterX = Math.round(a.left + a.width / 2);
  const aCenterY = Math.round(a.top + a.height / 2);
  const bCenterX = Math.round(b.left + b.width / 2);
  const bCenterY = Math.round(b.top + b.height / 2);

  // Check containment (nested parent/child padding measurement)
  const bInsideA =
    b.left >= a.left && bRight <= aRight && b.top >= a.top && bBottom <= aBottom;
  const aInsideB =
    a.left >= b.left && aRight <= bRight && a.top >= b.top && aBottom <= bBottom;

  if (bInsideA || aInsideB) {
    const outer = bInsideA ? a : b;
    const inner = bInsideA ? b : a;
    const outerRight = outer.left + outer.width;
    const outerBottom = outer.top + outer.height;
    const innerRight = inner.left + inner.width;
    const innerBottom = inner.top + inner.height;
    const midX = Math.round(inner.left + inner.width / 2);
    const midY = Math.round(inner.top + inner.height / 2);

    const topGap = inner.top - outer.top;
    const bottomGap = outerBottom - innerBottom;
    const leftGap = inner.left - outer.left;
    const rightGap = outerRight - innerRight;

    if (topGap > 0) lines.push({ orientation: "v", x: midX, y: outer.top, length: topGap, label: `${topGap}` });
    if (bottomGap > 0) lines.push({ orientation: "v", x: midX, y: innerBottom, length: bottomGap, label: `${bottomGap}` });
    if (leftGap > 0) lines.push({ orientation: "h", x: outer.left, y: midY, length: leftGap, label: `${leftGap}` });
    if (rightGap > 0) lines.push({ orientation: "h", x: innerRight, y: midY, length: rightGap, label: `${rightGap}` });
    return lines;
  }

  // Vertical separation
  if (b.top >= aBottom) {
    const gap = b.top - aBottom;
    if (gap > 0) {
      lines.push({ orientation: "v", x: bCenterX, y: aBottom, length: gap, label: `${gap}` });
    }
  } else if (a.top >= bBottom) {
    const gap = a.top - bBottom;
    if (gap > 0) {
      lines.push({ orientation: "v", x: bCenterX, y: bBottom, length: gap, label: `${gap}` });
    }
  } else {
    // Vertically overlapping: show top alignment offset if non-zero
    const diff = Math.abs(b.top - a.top);
    if (diff > 0) {
      lines.push({
        orientation: "v",
        x: Math.min(aCenterX, bCenterX),
        y: Math.min(a.top, b.top),
        length: diff,
        label: `Δy ${diff}`,
      });
    }
  }

  // Horizontal separation
  if (b.left >= aRight) {
    const gap = b.left - aRight;
    if (gap > 0) {
      lines.push({ orientation: "h", x: aRight, y: bCenterY, length: gap, label: `${gap}` });
    }
  } else if (a.left >= bRight) {
    const gap = a.left - bRight;
    if (gap > 0) {
      lines.push({ orientation: "h", x: bRight, y: bCenterY, length: gap, label: `${gap}` });
    }
  } else {
    const diff = Math.abs(b.left - a.left);
    if (diff > 0) {
      lines.push({
        orientation: "h",
        x: Math.min(a.left, b.left),
        y: Math.min(aCenterY, bCenterY),
        length: diff,
        label: `Δx ${diff}`,
      });
    }
  }

  return lines;
}

function rgbToHex(rgb: string): string {
  const m = rgb.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return rgb;
  const toHex = (v: string) => Number(v).toString(16).padStart(2, "0");
  return `#${toHex(m[1])}${toHex(m[2])}${toHex(m[3])}`.toUpperCase();
}

function generateReactCodeExport(screen: ScreenNodeData, tokens: DesignTokens): string {
  if (screen.template === "live-html" && screen.htmlCode) {
    return `// Auto-exported Live HTML Prototype from Astmora Studio (${screen.title} · ${screen.route})\n// Viewport: ${screen.viewport} | Brand: ${tokens.brandColor}\n\n${screen.htmlCode}`;
  }
  return `// Auto-exported from Astmora Studio (${screen.title} · ${screen.route})
// Design Tokens: brand=${tokens.brandColor}, radius=${tokens.radiusPx}px, safeAreaBottom=${tokens.safeAreaBottom}

export function ${screen.id.replace(/[^a-zA-Z0-9]/g, "")}Screen() {
  return (
    <main
      className="min-h-screen flex flex-col"
      style={{
        backgroundColor: "${tokens.surfaceBg}",
        color: "${tokens.textPrimary}",
      }}
    >
      {/* Linked PRD Blocks: ${screen.linkedBlockIds.join(", ") || "None"} */}
      <section className="flex-1 p-3 space-y-2.5">
        <div
          className="p-3 shadow-xs"
          style={{
            backgroundColor: "${tokens.cardBg}",
            borderRadius: "${tokens.radiusPx}px",
          }}
        >
          <h1 className="font-bold text-base">${screen.title}</h1>
          <p className="text-xs mt-1" style={{ color: "${tokens.textMuted}" }}>
            ${screen.summary}
          </p>
        </div>
      </section>
      <footer className="bg-white border-t px-3 pt-2 ${tokens.safeAreaBottom ? "pb-4" : "pb-2"}">
        <button
          className="w-full py-2.5 text-white font-semibold rounded-full"
          style={{ backgroundColor: "${tokens.brandColor}" }}
        >
          主操作按钮
        </button>
      </footer>
    </main>
  );
}
`;
}

interface ScreenInspectorModalProps {
  projectId: string;
  epicId: string;
  screen: ScreenNodeData;
  allScreens: ScreenNodeData[];
  tokens: DesignTokens;
  prdBlocks: PrdBlock[];
  pins: AnnotationPin[];
  initialMode: InspectorMode;
  runtime: PrototypeRuntimeState;
  onUpdateRuntime: (updater: (prev: PrototypeRuntimeState) => PrototypeRuntimeState) => void;
  onSelectScreen: (screenId: string) => void;
  onUpdateScreen: (screenId: string, patch: Partial<ScreenNodeData>) => void;
  onAddPin: (pin: Omit<AnnotationPin, "id" | "projectId" | "epicId" | "createdAt">) => void;
  onResolvePin: (pinId: string) => void;
  onConvertPinToBug?: (pin: AnnotationPin) => void;
  onMarkScreenSynced: (screenId: string) => void;
  onCopyAgentTask: (prompt: string) => void;
  onClose: () => void;
}

export function ScreenInspectorModal({
  projectId,
  epicId,
  screen,
  allScreens,
  tokens,
  prdBlocks,
  pins,
  initialMode,
  runtime,
  onUpdateRuntime,
  onSelectScreen,
  onUpdateScreen,
  onAddPin,
  onResolvePin,
  onConvertPinToBug,
  onMarkScreenSynced,
  onCopyAgentTask,
  onClose,
}: ScreenInspectorModalProps) {
  const [mode, setMode] = useState<InspectorMode>(initialMode);
  const [rightTab, setRightTab] = useState<"inspect" | "code" | "states">("inspect");
  const [hoveredMeasure, setHoveredMeasure] = useState<RedlineMeasurement | null>(null);
  const [lockedMeasure, setLockedMeasure] = useState<RedlineMeasurement | null>(null);
  const [draftPinPos, setDraftPinPos] = useState<{ x: number; y: number } | null>(null);
  const [draftPinText, setDraftPinText] = useState("");
  const [draftAuthorRole, setDraftAuthorRole] = useState<"pm" | "ui" | "dev" | "qa">("pm");
  const [agentTaskNote, setAgentTaskNote] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const isIframeSandbox = screen.template === "live-html" && Boolean(screen.htmlCode);
  const isDesktop = screen.viewport === "desktop";

  const screenPins = useMemo(
    () => pins.filter((p) => p.screenId === screen.id),
    [pins, screen.id]
  );

  const linkedPrdBlocks = useMemo(
    () =>
      prdBlocks.filter(
        (b) => b.screenIds.includes(screen.id) || screen.linkedBlockIds.includes(b.id)
      ),
    [prdBlocks, screen.id, screen.linkedBlockIds]
  );

  const activeMeasure = hoveredMeasure ?? lockedMeasure;
  const showingRelative =
    mode === "redline" &&
    lockedMeasure !== null &&
    hoveredMeasure !== null &&
    (lockedMeasure.left !== hoveredMeasure.left ||
      lockedMeasure.top !== hoveredMeasure.top ||
      lockedMeasure.width !== hoveredMeasure.width ||
      lockedMeasure.height !== hoveredMeasure.height);

  const relativeGuides = useMemo(() => {
    if (!showingRelative || !lockedMeasure || !hoveredMeasure) return [];
    return computeRelativeGuides(lockedMeasure, hoveredMeasure);
  }, [showingRelative, lockedMeasure, hoveredMeasure]);

  const measureDomElement = (target: HTMLElement): RedlineMeasurement | null => {
    const stage = stageRef.current;
    if (!stage || target === stage) return null;
    const inspectNode = (target.closest("[data-inspect]") as HTMLElement | null) ?? target;
    if (!stage.contains(inspectNode) || inspectNode === stage) return null;

    const stageRect = stage.getBoundingClientRect();
    const elRect = inspectNode.getBoundingClientRect();
    const cs = window.getComputedStyle(inspectNode);

    const left = Math.max(0, Math.round(elRect.left - stageRect.left));
    const top = Math.max(0, Math.round(elRect.top - stageRect.top));
    const width = Math.round(elRect.width);
    const height = Math.round(elRect.height);
    const rightGap = Math.max(0, Math.round(stageRect.right - elRect.right));
    const bottomGap = Math.max(0, Math.round(stageRect.bottom - elRect.bottom));

    const hexColor = rgbToHex(cs.color);
    const hexBg =
      cs.backgroundColor === "rgba(0, 0, 0, 0)" ? "transparent" : rgbToHex(cs.backgroundColor);

    const cssSnippet = [
      `width: ${width}px;`,
      `height: ${height}px;`,
      `font-size: ${cs.fontSize};`,
      `font-weight: ${cs.fontWeight};`,
      `color: ${hexColor};`,
      `background: ${hexBg};`,
      `border-radius: ${cs.borderRadius};`,
      `padding: ${cs.padding};`,
    ].join("\n");

    const tailwindHint = `w-[${width}px] h-[${height}px] text-[${cs.fontSize}] rounded-[${cs.borderRadius}] text-[${hexColor}]`;

    return {
      tag: inspectNode.tagName.toLowerCase(),
      inspectKey: inspectNode.getAttribute("data-inspect") ?? inspectNode.tagName.toLowerCase(),
      left,
      top,
      width,
      height,
      rightGap,
      bottomGap,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      color: hexColor,
      backgroundColor: hexBg,
      borderRadius: cs.borderRadius,
      padding: cs.padding,
      cssSnippet,
      tailwindHint,
    };
  };

  const handleStageMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (mode !== "redline" || isIframeSandbox) return;
    const m = measureDomElement(e.target as HTMLElement);
    if (m) setHoveredMeasure(m);
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const stage = stageRef.current;
    if (!stage) return;

    if (mode === "redline" && !isIframeSandbox) {
      e.preventDefault();
      e.stopPropagation();
      const m = measureDomElement(e.target as HTMLElement);
      if (m) setLockedMeasure(m);
      return;
    }

    if (mode === "pin") {
      e.preventDefault();
      e.stopPropagation();
      const rect = stage.getBoundingClientRect();
      const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
      const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
      setDraftPinPos({ x: Math.max(4, Math.min(96, x)), y: Math.max(4, Math.min(96, y)) });
      setDraftPinText("");
    }
  };

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const submitPin = () => {
    if (!draftPinPos || !draftPinText.trim()) return;
    const roleLabelMap = { pm: "产品经理", ui: "UI 设计师", dev: "研发工程师", qa: "测试工程师" };
    onAddPin({
      screenId: screen.id,
      xPercent: draftPinPos.x,
      yPercent: draftPinPos.y,
      authorRole: draftAuthorRole,
      authorName: roleLabelMap[draftAuthorRole],
      content: draftPinText.trim(),
      resolved: false,
    });
    setDraftPinPos(null);
    setDraftPinText("");
  };

  const dispatchToAstmora = (instruction: string) => {
    const linked = linkedPrdBlocks.map((b) => b.id).join(", ") || "无";
    const fullPrompt = `请调用 astmora-studio MCP 工具改造项目 ${projectId} 迭代 ${epicId} 的页面「${screen.title}」(screenId=${screen.id}, route=${screen.route}, viewport=${screen.viewport}, 关联 PRD=${linked})。\n修改要求：${instruction}\n完成后请用 studio_upsert_screen 写回完整 htmlCode（使用 --studio-brand / --studio-radius CSS 变量并带 data-inspect 属性），画布会自动实时刷新。`;
    onCopyAgentTask(fullPrompt);
    setAgentTaskNote("");
  };

  const latestVersion = screen.revisions[screen.revisions.length - 1]?.version ?? 1;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-[var(--card)] text-[var(--text)] w-full max-w-[1260px] h-[92vh] rounded-2xl shadow-2xl border border-[var(--line-strong)] flex flex-col overflow-hidden">
        {/* Top bar */}
        <div className="px-4 py-3 border-b border-[var(--line)] bg-[var(--panel)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <select
              value={screen.id}
              onChange={(e) => {
                setLockedMeasure(null);
                setHoveredMeasure(null);
                onSelectScreen(e.target.value);
              }}
              className="studio-select !h-8 text-sm font-semibold"
            >
              {allScreens.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} ({s.route})
                </option>
              ))}
            </select>

            <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-medium shrink-0">
              v{latestVersion}
            </span>

            {/* Viewport switcher: Mobile 375 vs Desktop */}
            <div className="flex items-center bg-[var(--surface-subtle)] border border-[var(--line)] rounded-lg p-0.5 text-[11px] shrink-0">
              <button
                type="button"
                onClick={() => {
                  setLockedMeasure(null);
                  setHoveredMeasure(null);
                  onUpdateScreen(screen.id, { viewport: "mobile" });
                }}
                className={`px-2 py-1 rounded flex items-center gap-1 transition-colors ${
                  !isDesktop
                    ? "bg-[var(--accent)] text-white font-medium"
                    : "text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                <Smartphone className="w-3 h-3" />
                手机
              </button>
              <button
                type="button"
                onClick={() => {
                  setLockedMeasure(null);
                  setHoveredMeasure(null);
                  onUpdateScreen(screen.id, { viewport: "desktop" });
                }}
                className={`px-2 py-1 rounded flex items-center gap-1 transition-colors ${
                  isDesktop
                    ? "bg-[var(--accent)] text-white font-medium"
                    : "text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                <Monitor className="w-3 h-3" />
                PC 桌面
              </button>
            </div>
          </div>

          {/* 3-mode switcher */}
          <div className="flex items-center bg-[var(--surface-subtle)] border border-[var(--line)] rounded-xl p-1 gap-1">
            <button
              type="button"
              onClick={() => {
                setMode("interact");
                setDraftPinPos(null);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
                mode === "interact"
                  ? "bg-[var(--accent)] text-white"
                  : "text-[var(--muted)] hover:bg-[var(--panel)] hover:text-[var(--text)]"
              }`}
            >
              <Hand className="w-3.5 h-3.5" />
              交互体验
            </button>
            <button
              type="button"
              onClick={() => setMode("pin")}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
                mode === "pin"
                  ? "bg-[var(--accent)] text-white"
                  : "text-[var(--muted)] hover:bg-[var(--panel)] hover:text-[var(--text)]"
              }`}
            >
              <MapPin className="w-3.5 h-3.5" />
              图钉批注 ({screenPins.filter((p) => !p.resolved).length})
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("redline");
                setRightTab("inspect");
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
                mode === "redline"
                  ? "bg-[#dc2626] text-white"
                  : "text-[var(--muted)] hover:bg-[var(--panel)] hover:text-[var(--text)]"
              }`}
            >
              <Ruler className="w-3.5 h-3.5" />
              蓝湖红线 (A↔B)
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[var(--surface-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Stale warning banner */}
        {screen.stale && (
          <div className="px-4 py-2 bg-amber-500/12 border-b border-amber-500/25 flex items-center justify-between text-xs text-amber-700 dark:text-amber-300 shrink-0">
            <span className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              上游变更提醒：{screen.staleReason || "关联的 PRD 规则已更新，当前页面需要同步"}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  dispatchToAstmora(
                    `上游 PRD 已更新（${screen.staleReason || "请读取关联 PRD 最新规则"}），请按最新 PRD 同步更新本页 htmlCode。`
                  )
                }
                className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold flex items-center gap-1"
              >
                <Copy className="w-3 h-3" />
                复制同步指令给 Astmora
              </button>
              <button
                type="button"
                onClick={() => onMarkScreenSynced(screen.id)}
                className="px-2.5 py-1 rounded-lg border border-amber-500/35 bg-[var(--panel)] text-amber-700 dark:text-amber-300 font-medium flex items-center gap-1 hover:bg-amber-500/10"
              >
                <RefreshCw className="w-3 h-3" />
                标为已同步
              </button>
            </div>
          </div>
        )}

        {/* Main body */}
        <div className="flex-1 flex min-h-0">
          {/* Center preview stage */}
          <div className="flex-1 bg-[var(--canvas-bg)] flex flex-col items-center justify-center p-4 overflow-auto relative">
            <div className="mb-2 text-xs text-[var(--muted)] flex items-center gap-2">
              {mode === "interact" &&
                "提示：真实活原型可直接交互操作；底部可生成精准指令交给 Astmora 里的智能体改本页。"}
              {mode === "pin" &&
                "提示：点击画面任意位置扎编号图钉留言，右侧可一键复制任务给 Astmora 智能体处理。"}
              {mode === "redline" &&
                (lockedMeasure
                  ? "已锁定基准元素 A（蓝框）· 移动鼠标悬停元素 B（红框）查看 A↔B 精确相对像素间距！"
                  : "提示：移动鼠标查看四边红线，单击锁定元素 A（蓝框）后再悬停元素 B 即可测量相对间距！")}
            </div>

            {/* Device / Browser Frame */}
            <div
              className={
                isDesktop
                  ? "rounded-2xl bg-[#1a1a1e] p-2 shadow-2xl border border-black/20"
                  : "rounded-[34px] bg-[#1a1a1e] p-2.5 shadow-2xl border border-black/20"
              }
            >
              {isDesktop && (
                <div className="flex items-center gap-1.5 px-2 pb-1.5 text-[10px] text-neutral-400">
                  <span className="w-2.5 h-2.5 rounded-full bg-red-400" />
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                  <span className="ml-2 font-mono opacity-80">{screen.route}</span>
                </div>
              )}
              <div
                ref={stageRef}
                onMouseMove={handleStageMouseMove}
                onMouseLeave={() => mode === "redline" && setHoveredMeasure(null)}
                onClickCapture={handleStageClick}
                className={`relative overflow-hidden bg-white ${
                  isDesktop
                    ? "w-[740px] h-[540px] rounded-xl"
                    : "w-[360px] h-[630px] rounded-[26px]"
                } ${
                  mode === "pin"
                    ? "cursor-crosshair"
                    : mode === "redline"
                    ? "cursor-pointer"
                    : ""
                }`}
              >
                <LiveScreenRenderer
                  screen={screen}
                  tokens={tokens}
                  interactive={mode === "interact"}
                  redlineEnabled={mode === "redline"}
                  onSandboxRedlineHover={(m) => setHoveredMeasure(m)}
                  onSandboxRedlineLock={(m) => setLockedMeasure(m)}
                  runtime={runtime}
                  onUpdateRuntime={onUpdateRuntime}
                  onNavigate={(targetId) => onSelectScreen(targetId)}
                />

                {/* Transparent pin catcher over iframe so pin click always lands accurately */}
                {mode === "pin" && isIframeSandbox && (
                  <div className="absolute inset-0 z-20 cursor-crosshair bg-transparent" />
                )}

                {/* Redline overlay: supports Single-element & A↔B relative measurement */}
                {mode === "redline" && (
                  <div className="pointer-events-none absolute inset-0 z-30">
                    {/* Locked Element A (Blue solid box) */}
                    {lockedMeasure && (
                      <div
                        className="absolute border-2 border-[#2563eb] bg-[#2563eb]/10"
                        style={{
                          left: lockedMeasure.left,
                          top: lockedMeasure.top,
                          width: lockedMeasure.width,
                          height: lockedMeasure.height,
                        }}
                      >
                        <span className="absolute -top-5 left-0 bg-[#2563eb] text-white text-[10px] font-mono px-1.5 py-0.5 rounded whitespace-nowrap shadow-xs">
                          A: {lockedMeasure.width}×{lockedMeasure.height}
                        </span>
                      </div>
                    )}

                    {/* Hovered Element B (Red box) */}
                    {hoveredMeasure && (
                      <div
                        className="absolute border-[1.5px] border-[#ef4444] bg-[#ef4444]/10"
                        style={{
                          left: hoveredMeasure.left,
                          top: hoveredMeasure.top,
                          width: hoveredMeasure.width,
                          height: hoveredMeasure.height,
                        }}
                      >
                        <span className="absolute -top-5 right-0 bg-[#ef4444] text-white text-[10px] font-mono px-1.5 py-0.5 rounded whitespace-nowrap shadow-xs">
                          {showingRelative ? "B: " : ""}
                          {hoveredMeasure.width}×{hoveredMeasure.height}
                        </span>
                      </div>
                    )}

                    {/* A ↔ B Relative redline guides */}
                    {showingRelative &&
                      relativeGuides.map((g, idx) =>
                        g.orientation === "v" ? (
                          <div
                            key={idx}
                            className="absolute border-l-[1.5px] border-[#ef4444]"
                            style={{ left: g.x, top: g.y, height: g.length }}
                          >
                            <span className="absolute top-1/2 left-1.5 -translate-y-1/2 bg-[#ef4444] text-white text-[9px] font-mono px-1 rounded shadow-xs whitespace-nowrap">
                              {g.label}px
                            </span>
                          </div>
                        ) : (
                          <div
                            key={idx}
                            className="absolute border-t-[1.5px] border-[#ef4444]"
                            style={{ left: g.x, top: g.y, width: g.length }}
                          >
                            <span className="absolute left-1/2 -top-4 -translate-x-1/2 bg-[#ef4444] text-white text-[9px] font-mono px-1 rounded shadow-xs whitespace-nowrap">
                              {g.label}px
                            </span>
                          </div>
                        )
                      )}

                    {/* Edge-to-screen redline guides when only 1 element is active */}
                    {!showingRelative && activeMeasure && (
                      <>
                        {activeMeasure.top > 0 && (
                          <div
                            className="absolute border-l border-dashed border-[#ef4444]"
                            style={{
                              left: activeMeasure.left + activeMeasure.width / 2,
                              top: 0,
                              height: activeMeasure.top,
                            }}
                          >
                            <span className="absolute top-1/2 left-1 -translate-y-1/2 bg-[#ef4444] text-white text-[9px] font-mono px-1 rounded">
                              {activeMeasure.top}
                            </span>
                          </div>
                        )}
                        {activeMeasure.left > 0 && (
                          <div
                            className="absolute border-t border-dashed border-[#ef4444]"
                            style={{
                              left: 0,
                              top: activeMeasure.top + activeMeasure.height / 2,
                              width: activeMeasure.left,
                            }}
                          >
                            <span className="absolute left-1/2 -top-4 -translate-x-1/2 bg-[#ef4444] text-white text-[9px] font-mono px-1 rounded">
                              {activeMeasure.left}
                            </span>
                          </div>
                        )}
                        {activeMeasure.rightGap > 0 && (
                          <div
                            className="absolute border-t border-dashed border-[#ef4444]"
                            style={{
                              left: activeMeasure.left + activeMeasure.width,
                              top: activeMeasure.top + activeMeasure.height / 2,
                              width: activeMeasure.rightGap,
                            }}
                          >
                            <span className="absolute left-1/2 -top-4 -translate-x-1/2 bg-[#ef4444] text-white text-[9px] font-mono px-1 rounded">
                              {activeMeasure.rightGap}
                            </span>
                          </div>
                        )}
                        {activeMeasure.bottomGap > 0 && (
                          <div
                            className="absolute border-l border-dashed border-[#ef4444]"
                            style={{
                              left: activeMeasure.left + activeMeasure.width / 2,
                              top: activeMeasure.top + activeMeasure.height,
                              height: activeMeasure.bottomGap,
                            }}
                          >
                            <span className="absolute top-1/2 left-1 -translate-y-1/2 bg-[#ef4444] text-white text-[9px] font-mono px-1 rounded">
                              {activeMeasure.bottomGap}
                            </span>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* Existing pins overlay */}
                {mode !== "redline" &&
                  screenPins.map((pin, idx) => (
                    <div
                      key={pin.id}
                      title={`${pin.authorName}: ${pin.content}`}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 z-30 w-6 h-6 rounded-full text-[11px] font-bold flex items-center justify-center shadow-md border-2 border-white ${
                        pin.resolved ? "bg-emerald-600 text-white" : "bg-[#ef4444] text-white"
                      }`}
                      style={{ left: `${pin.xPercent}%`, top: `${pin.yPercent}%` }}
                    >
                      {idx + 1}
                    </div>
                  ))}

                {/* Draft pin popover */}
                {draftPinPos && mode === "pin" && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute z-40 left-3 right-3 bottom-4 bg-[var(--card)] text-[var(--text)] rounded-xl shadow-2xl border border-[var(--line-strong)] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold">
                        新增图钉批注 ({draftPinPos.x}%, {draftPinPos.y}%)
                      </span>
                      <select
                        value={draftAuthorRole}
                        onChange={(e) =>
                          setDraftAuthorRole(e.target.value as "pm" | "ui" | "dev" | "qa")
                        }
                        className="studio-select !h-7 !text-[11px]"
                      >
                        <option value="pm">产品经理</option>
                        <option value="ui">UI 设计师</option>
                        <option value="dev">研发工程师</option>
                        <option value="qa">测试工程师</option>
                      </select>
                    </div>
                    <textarea
                      rows={2}
                      value={draftPinText}
                      onChange={(e) => setDraftPinText(e.target.value)}
                      placeholder="例如：底部按钮加安全区留白 / 圆角改柔和一点 / 提交按钮需带幂等键..."
                      className="studio-textarea text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setDraftPinPos(null)}
                        className="studio-btn-secondary !h-7 !text-xs"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={submitPin}
                        className="studio-btn-primary !h-7 !text-xs"
                      >
                        保存图钉
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Astmora Agent dispatch bar for this screen */}
            <div className="mt-3 w-full max-w-[680px] flex items-center gap-2 bg-[var(--panel)] border border-[var(--line-strong)] rounded-xl px-3 py-1.5 shadow-xs">
              <Plug className="w-4 h-4 text-[var(--accent)] shrink-0" />
              <input
                type="text"
                value={agentTaskNote}
                onChange={(e) => setAgentTaskNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && agentTaskNote.trim()) {
                    dispatchToAstmora(agentTaskNote.trim());
                  }
                }}
                placeholder="输入改造要求，一键复制附带 screenId/PRD 上下文的 MCP 指令发给 Astmora..."
                className="flex-1 text-xs outline-none bg-transparent text-[var(--text)]"
              />
              <button
                type="button"
                disabled={!agentTaskNote.trim()}
                onClick={() => dispatchToAstmora(agentTaskNote.trim())}
                className="studio-btn-primary !h-7 !text-xs shrink-0"
              >
                <Copy className="w-3 h-3" />
                发给 Astmora
              </button>
            </div>
          </div>

          {/* Right detail panel */}
          <div className="w-[410px] border-l border-[var(--line)] bg-[var(--panel)] flex flex-col min-h-0 shrink-0">
            <div className="flex border-b border-[var(--line)] px-3 pt-2 gap-1 text-xs shrink-0">
              <button
                type="button"
                onClick={() => setRightTab("inspect")}
                className={`px-3 py-2 font-medium border-b-2 transition ${
                  rightTab === "inspect"
                    ? "border-[var(--accent)] text-[var(--accent)]"
                    : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                {mode === "redline" ? "红线参数 (A↔B)" : `图钉与规则 (${screenPins.length})`}
              </button>
              <button
                type="button"
                onClick={() => setRightTab("code")}
                className={`px-3 py-2 font-medium border-b-2 transition flex items-center gap-1 ${
                  rightTab === "code"
                    ? "border-[var(--accent)] text-[var(--accent)]"
                    : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                活代码 / 导出
              </button>
              <button
                type="button"
                onClick={() => setRightTab("states")}
                className={`px-3 py-2 font-medium border-b-2 transition ${
                  rightTab === "states"
                    ? "border-[var(--accent)] text-[var(--accent)]"
                    : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                4 态 & 版本
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {rightTab === "inspect" && mode === "redline" && (
                <>
                  {!activeMeasure ? (
                    <div className="rounded-xl bg-[#f7f7f8] border border-dashed border-[#d7d8df] p-6 text-center text-xs text-[#6c6d76] space-y-2">
                      <div>将鼠标悬停在左侧画面任意元素上实时查看四边距离与样式。</div>
                      <div className="text-[#2563eb] font-medium">
                        进阶：单击锁定元素 A（蓝框），再悬停元素 B（红框），直接测 A↔B 间距！
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="text-xs font-mono font-semibold text-[#1a1a1e]">
                            {activeMeasure.inspectKey}
                          </div>
                          <div className="text-[11px] text-[#6c6d76]">
                            &lt;{activeMeasure.tag}&gt; ·{" "}
                            {showingRelative
                              ? `A(${lockedMeasure?.inspectKey}) ↔ B(${hoveredMeasure?.inspectKey})`
                              : lockedMeasure
                              ? "已锁定基准元素 A（悬停其他元素测距）"
                              : "单击锁定为基准元素 A"}
                          </div>
                        </div>
                        {lockedMeasure && (
                          <button
                            type="button"
                            onClick={() => setLockedMeasure(null)}
                            className="text-[11px] text-[#2563eb] hover:underline shrink-0"
                          >
                            清除锁定 A
                          </button>
                        )}
                      </div>

                      {showingRelative && relativeGuides.length > 0 && (
                        <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs space-y-1">
                          <div className="font-semibold text-red-700">元素 A ↔ 元素 B 相对间距</div>
                          <div className="flex flex-wrap gap-2 font-mono text-[11px] text-red-900">
                            {relativeGuides.map((g, i) => (
                              <span key={i} className="px-2 py-0.5 rounded bg-white border border-red-200">
                                {g.orientation === "v" ? "垂直" : "水平"}：{g.label}px
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="p-2.5 rounded-lg bg-[#f7f7f8] border border-[#e8e9ed]">
                          <div className="text-[10px] text-[#6c6d76]">尺寸 (W × H)</div>
                          <div className="font-mono font-semibold mt-0.5">
                            {activeMeasure.width}px × {activeMeasure.height}px
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#f7f7f8] border border-[#e8e9ed]">
                          <div className="text-[10px] text-[#6c6d76]">距画布四边 (T/R/B/L)</div>
                          <div className="font-mono font-semibold mt-0.5">
                            {activeMeasure.top} / {activeMeasure.rightGap} / {activeMeasure.bottomGap} /{" "}
                            {activeMeasure.left}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#f7f7f8] border border-[#e8e9ed] flex items-center gap-2">
                          <span
                            className="w-4 h-4 rounded border border-black/15 shrink-0"
                            style={{ backgroundColor: activeMeasure.color }}
                          />
                          <div className="min-w-0">
                            <div className="text-[10px] text-[#6c6d76]">文字颜色 / 字号</div>
                            <div className="font-mono text-[11px] truncate">
                              {activeMeasure.color} · {activeMeasure.fontSize}
                            </div>
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#f7f7f8] border border-[#e8e9ed] flex items-center gap-2">
                          <span
                            className="w-4 h-4 rounded border border-black/15 shrink-0"
                            style={{ backgroundColor: activeMeasure.backgroundColor }}
                          />
                          <div className="min-w-0">
                            <div className="text-[10px] text-[#6c6d76]">背景 / 圆角</div>
                            <div className="font-mono text-[11px] truncate">
                              {activeMeasure.backgroundColor} · {activeMeasure.borderRadius}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium">CSS 标注代码</span>
                          <button
                            type="button"
                            onClick={() => copyText("css", activeMeasure.cssSnippet)}
                            className="text-[11px] text-[#20744a] flex items-center gap-1"
                          >
                            {copiedKey === "css" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            {copiedKey === "css" ? "已复制" : "复制 CSS"}
                          </button>
                        </div>
                        <pre className="p-3 rounded-xl bg-[#18181b] text-[#e4e4e7] text-[11px] font-mono overflow-x-auto leading-relaxed">
                          {activeMeasure.cssSnippet}
                        </pre>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium">Tailwind 建议类</span>
                          <button
                            type="button"
                            onClick={() => copyText("tw", activeMeasure.tailwindHint)}
                            className="text-[11px] text-[#20744a] flex items-center gap-1"
                          >
                            {copiedKey === "tw" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            {copiedKey === "tw" ? "已复制" : "复制"}
                          </button>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#f7f7f8] border border-[#e8e9ed] font-mono text-[11px] break-all">
                          {activeMeasure.tailwindHint}
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}

              {rightTab === "inspect" && mode !== "redline" && (
                <>
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-[#1a1a1e]">本页评审图钉 ({screenPins.length})</div>
                    {screenPins.length === 0 ? (
                      <div className="p-4 rounded-xl bg-[#f7f7f8] text-xs text-[#6c6d76] text-center">
                        暂无图钉。切换到顶部「图钉批注」即可在页面任意位置打点留言。
                      </div>
                    ) : (
                      screenPins.map((pin, i) => (
                        <div
                          key={pin.id}
                          className="p-3 rounded-xl border border-[#e8e9ed] bg-[#fbfbfc] space-y-2"
                        >
                          <div className="flex items-center justify-between text-xs gap-1.5">
                            <span className="flex items-center gap-1.5 font-medium min-w-0">
                              <span
                                className={`w-5 h-5 rounded-full text-[10px] text-white flex items-center justify-center font-bold shrink-0 ${
                                  pin.resolved ? "bg-emerald-600" : "bg-[#ef4444]"
                                }`}
                              >
                                {i + 1}
                              </span>
                              <span className="truncate">{pin.authorName}</span>
                              {pin.linkedBugId && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-600 text-white font-mono font-semibold flex items-center gap-0.5 shrink-0">
                                  <Bug className="w-2.5 h-2.5" />
                                  {pin.linkedBugId}
                                </span>
                              )}
                            </span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
                                pin.resolved
                                  ? "bg-emerald-50 text-emerald-700"
                                  : "bg-red-50 text-red-700"
                              }`}
                            >
                              {pin.resolved ? "已解决" : "待处理"}
                            </span>
                          </div>
                          <p className="text-xs text-[#1a1a1e] leading-relaxed">{pin.content}</p>
                          {pin.aiAppliedNote && (
                            <div className="text-[11px] bg-[#eaf5ef] text-[#20744a] p-2 rounded-lg flex items-start gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                              <span>{pin.aiAppliedNote}</span>
                            </div>
                          )}
                          {!pin.resolved && (
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  onCopyAgentTask(
                                    `请调用 astmora-studio MCP 处理项目 ${projectId} 迭代 ${epicId} 页面 ${screen.id} 的评审图钉 ${pin.id}：「${pin.content}」。修改页面后请用 studio_upsert_screen 写回并调用 studio_resolve_pin 关闭该图钉。`
                                  )
                                }
                                className="flex-1 py-1.5 px-2 rounded-lg bg-[#20744a] hover:bg-[#1a5f3c] text-white text-xs font-medium flex items-center justify-center gap-1"
                              >
                                <Copy className="w-3 h-3" />
                                发给 Astmora
                              </button>
                              {!pin.linkedBugId && onConvertPinToBug && (
                                <button
                                  type="button"
                                  onClick={() => onConvertPinToBug(pin)}
                                  className="px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-medium flex items-center gap-1"
                                >
                                  <Bug className="w-3 h-3" />
                                  转 Bug 单
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onResolvePin(pin.id)}
                                className="px-2.5 py-1.5 rounded-lg border border-[#d7d8df] bg-white text-xs text-[#1a1a1e] flex items-center gap-1"
                              >
                                <Check className="w-3.5 h-3.5 text-[#20744a]" />
                                已解决
                              </button>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>

                  <div className="space-y-2 pt-2 border-t border-[#e8e9ed]">
                    <div className="text-xs font-semibold text-[#1a1a1e]">
                      绑定到本页的 PRD 规则 ({linkedPrdBlocks.length})
                    </div>
                    {linkedPrdBlocks.map((b) => (
                      <div key={b.id} className="p-2.5 rounded-lg bg-[#f7f7f8] border border-[#e8e9ed] space-y-1">
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <span className="font-mono font-semibold text-[#20744a]">{b.id}</span>
                          <span className="font-medium text-[#1a1a1e]">{b.title}</span>
                        </div>
                        <p className="text-[11px] text-[#6c6d76] leading-relaxed">{b.content}</p>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {rightTab === "code" && (
                <div className="space-y-3">
                  {screen.template === "live-html" ? (
                    <>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium">实时编辑本页 HTML 活代码（改完即时生效）</span>
                        <button
                          type="button"
                          onClick={() => copyText("html", screen.htmlCode ?? "")}
                          className="text-[11px] text-[#20744a] flex items-center gap-1"
                        >
                          {copiedKey === "html" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          {copiedKey === "html" ? "已复制" : "复制 HTML"}
                        </button>
                      </div>
                      <textarea
                        rows={20}
                        value={screen.htmlCode ?? ""}
                        onChange={(e) => onUpdateScreen(screen.id, { htmlCode: e.target.value })}
                        className="w-full p-3 rounded-xl bg-[#18181b] text-[#e4e4e7] text-[11px] font-mono outline-none leading-relaxed"
                      />
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium">本页 React + Tailwind 组件代码</span>
                        <button
                          type="button"
                          onClick={() => copyText("react", generateReactCodeExport(screen, tokens))}
                          className="text-[11px] text-[#20744a] flex items-center gap-1"
                        >
                          {copiedKey === "react" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          {copiedKey === "react" ? "已复制" : "复制组件代码"}
                        </button>
                      </div>
                      <pre className="p-3 rounded-xl bg-[#18181b] text-[#e4e4e7] text-[11px] font-mono overflow-x-auto leading-relaxed">
                        {generateReactCodeExport(screen, tokens)}
                      </pre>
                    </>
                  )}
                </div>
              )}

              {rightTab === "states" && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="text-xs font-semibold">页面 4 态规范（防遗漏）</div>
                    {(
                      [
                        ["正常态 (Normal)", screen.states.normal],
                        ["空状态 (Empty)", screen.states.empty],
                        ["加载态 (Loading)", screen.states.loading],
                        ["异常态 (Error)", screen.states.error],
                      ] as const
                    ).map(([label, desc]) => (
                      <div key={label} className="p-2.5 rounded-lg bg-[#f7f7f8] border border-[#e8e9ed]">
                        <div className="text-[11px] font-semibold text-[#1a1a1e]">{label}</div>
                        <div className="text-[11px] text-[#6c6d76] mt-0.5">{desc}</div>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-semibold">修订版本历史</div>
                    {screen.revisions.map((rev) => (
                      <div key={rev.version} className="p-2.5 rounded-lg border border-[#e8e9ed] text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-[#20744a]">v{rev.version}</span>
                          <span className="text-[10px] text-[#6c6d76]">
                            {rev.at.slice(0, 16).replace("T", " ")}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#1a1a1e] mt-1">{rev.note}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
