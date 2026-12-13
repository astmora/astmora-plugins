import React, { useEffect, useMemo, useRef } from "react";
import type { DesignTokens } from "@/types";

export interface SandboxRedlineMeasure {
  tag: string;
  inspectKey: string;
  left: number;
  top: number;
  width: number;
  height: number;
  rightGap: number;
  bottomGap: number;
  fontSize: string;
  fontWeight: string;
  color: string;
  backgroundColor: string;
  borderRadius: string;
  padding: string;
  cssSnippet: string;
  tailwindHint: string;
}

interface LiveHtmlSandboxProps {
  screenId: string;
  htmlCode: string;
  tokens: DesignTokens;
  interactive: boolean;
  redlineEnabled?: boolean;
  onRedlineHover?: (measure: SandboxRedlineMeasure | null) => void;
  onRedlineLock?: (measure: SandboxRedlineMeasure) => void;
}

function buildSandboxedDocument(
  screenId: string,
  htmlCode: string,
  tokens: DesignTokens,
  interactive: boolean
): string {
  const safeBottom = tokens.safeAreaBottom ? "18px" : "8px";
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  :root {
    --studio-brand: ${tokens.brandColor};
    --studio-brand-2: ${tokens.brandSecondary};
    --studio-surface: ${tokens.surfaceBg};
    --studio-card: ${tokens.cardBg};
    --studio-text: ${tokens.textPrimary};
    --studio-muted: ${tokens.textMuted};
    --studio-radius: ${tokens.radiusPx}px;
    --studio-font-scale: ${tokens.fontScale};
    --studio-safe-bottom: ${safeBottom};
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow-x: hidden;
    ${interactive ? "" : "overflow: hidden;"}
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
    background: var(--studio-surface);
    color: var(--studio-text);
  }
</style>
</head>
<body>
${htmlCode}
<script>
(function() {
  var SCREEN_ID = ${JSON.stringify(screenId)};
  var redlineOn = false;
  document.addEventListener('contextmenu', function(e) {
    if (!e.target || !(e.target.closest && e.target.closest('input, textarea, [contenteditable="true"]'))) {
      e.preventDefault();
    }
  });

  function rgbToHex(rgb) {
    var m = /^rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/.exec(rgb || '');
    if (!m) return rgb || 'transparent';
    var h = function(n){ return Number(n).toString(16).padStart(2, '0'); };
    return ('#' + h(m[1]) + h(m[2]) + h(m[3])).toUpperCase();
  }

  function measure(el) {
    if (!el || el === document.body || el === document.documentElement) return null;
    var node = el.closest ? (el.closest('[data-inspect]') || el) : el;
    if (!node || node === document.body || node === document.documentElement) return null;
    var r = node.getBoundingClientRect();
    var cs = window.getComputedStyle(node);
    var left = Math.max(0, Math.round(r.left));
    var top = Math.max(0, Math.round(r.top));
    var width = Math.round(r.width);
    var height = Math.round(r.height);
    var rightGap = Math.max(0, Math.round(window.innerWidth - r.right));
    var bottomGap = Math.max(0, Math.round(window.innerHeight - r.bottom));
    var color = rgbToHex(cs.color);
    var bg = cs.backgroundColor === 'rgba(0, 0, 0, 0)' ? 'transparent' : rgbToHex(cs.backgroundColor);
    return {
      tag: node.tagName.toLowerCase(),
      inspectKey: node.getAttribute('data-inspect') || node.tagName.toLowerCase(),
      left: left,
      top: top,
      width: width,
      height: height,
      rightGap: rightGap,
      bottomGap: bottomGap,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      color: color,
      backgroundColor: bg,
      borderRadius: cs.borderRadius,
      padding: cs.padding,
      cssSnippet: [
        'width: ' + width + 'px;',
        'height: ' + height + 'px;',
        'font-size: ' + cs.fontSize + ';',
        'font-weight: ' + cs.fontWeight + ';',
        'color: ' + color + ';',
        'background: ' + bg + ';',
        'border-radius: ' + cs.borderRadius + ';',
        'padding: ' + cs.padding + ';'
      ].join('\\n'),
      tailwindHint: 'w-[' + width + 'px] h-[' + height + 'px] text-[' + cs.fontSize + '] rounded-[' + cs.borderRadius + '] text-[' + color + ']'
    };
  }

  window.addEventListener('message', function(ev) {
    var d = ev.data || {};
    if (d.screenId !== SCREEN_ID) return;
    if (d.type === 'STUDIO_SET_REDLINE') {
      redlineOn = !!d.enabled;
      document.body.style.cursor = redlineOn ? 'pointer' : '';
    } else if (d.type === 'STUDIO_SET_TOKENS' && d.tokens) {
      var t = d.tokens;
      var root = document.documentElement.style;
      root.setProperty('--studio-brand', t.brandColor);
      root.setProperty('--studio-brand-2', t.brandSecondary);
      root.setProperty('--studio-surface', t.surfaceBg);
      root.setProperty('--studio-card', t.cardBg);
      root.setProperty('--studio-text', t.textPrimary);
      root.setProperty('--studio-muted', t.textMuted);
      root.setProperty('--studio-radius', t.radiusPx + 'px');
      root.setProperty('--studio-font-scale', String(t.fontScale));
      root.setProperty('--studio-safe-bottom', t.safeAreaBottom ? '18px' : '8px');
    }
  });

  document.addEventListener('mousemove', function(e) {
    if (!redlineOn) return;
    var m = measure(e.target);
    if (m) window.parent.postMessage({ type: 'STUDIO_REDLINE_HOVER', screenId: SCREEN_ID, measure: m }, '*');
  }, true);

  document.addEventListener('mouseleave', function() {
    if (!redlineOn) return;
    window.parent.postMessage({ type: 'STUDIO_REDLINE_HOVER', screenId: SCREEN_ID, measure: null }, '*');
  });

  document.addEventListener('click', function(e) {
    if (!redlineOn) return;
    e.preventDefault();
    e.stopPropagation();
    var m = measure(e.target);
    if (m) window.parent.postMessage({ type: 'STUDIO_REDLINE_LOCK', screenId: SCREEN_ID, measure: m }, '*');
  }, true);
})();
</script>
</body>
</html>`;
}

export const LiveHtmlSandbox = React.memo(function LiveHtmlSandbox({
  screenId,
  htmlCode,
  tokens,
  interactive,
  redlineEnabled = false,
  onRedlineHover,
  onRedlineLock,
}: LiveHtmlSandboxProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // Only rebuild srcDoc when htmlCode or screenId changes (tokens update via postMessage at 60fps)
  const initialTokensRef = useRef(tokens);
  const srcDoc = useMemo(
    () => buildSandboxedDocument(screenId, htmlCode, initialTokensRef.current, interactive),
    [screenId, htmlCode, interactive]
  );

  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage({ type: "STUDIO_SET_TOKENS", screenId, tokens }, "*");
  }, [screenId, tokens]);

  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage({ type: "STUDIO_SET_REDLINE", screenId, enabled: redlineEnabled }, "*");
  }, [screenId, redlineEnabled]);

  useEffect(() => {
    if (!redlineEnabled) return;
    const handler = (ev: MessageEvent) => {
      const data = ev.data as
        | { type?: string; screenId?: string; measure?: SandboxRedlineMeasure | null }
        | undefined;
      if (!data || data.screenId !== screenId) return;
      if (data.type === "STUDIO_REDLINE_HOVER") {
        onRedlineHover?.(data.measure ?? null);
      } else if (data.type === "STUDIO_REDLINE_LOCK" && data.measure) {
        onRedlineLock?.(data.measure);
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [screenId, redlineEnabled, onRedlineHover, onRedlineLock]);

  const handleLoad = () => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage({ type: "STUDIO_SET_TOKENS", screenId, tokens }, "*");
    win.postMessage({ type: "STUDIO_SET_REDLINE", screenId, enabled: redlineEnabled }, "*");
  };

  return (
    <iframe
      ref={iframeRef}
      title={`live-sandbox-${screenId}`}
      srcDoc={srcDoc}
      sandbox="allow-scripts"
      onLoad={handleLoad}
      className={`w-full h-full border-0 block ${
        interactive || redlineEnabled ? "pointer-events-auto" : "pointer-events-none"
      }`}
      style={{ backgroundColor: tokens.surfaceBg }}
    />
  );
});
