import { useWorkbenchStore } from "@/stores/workbenchStore";

interface MarkdownViewProps {
  content: string;
  onToggleCheckbox?: (lineIndex: number, checked: boolean) => void;
  className?: string;
}

function renderInline(
  text: string,
  onRefClick: (refId: string) => void
): React.ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*|#[A-Z]+-[A-Za-z0-9-]+)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
      return (
        <code
          key={i}
          className="px-1.5 py-0.5 rounded bg-[var(--surface-subtle)] border border-[var(--line)] font-mono text-[11.5px] text-[var(--text)]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
      return (
        <strong key={i} className="font-semibold text-[var(--text)]">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (/^#[A-Z]+-[A-Za-z0-9-]+$/.test(tok)) {
      const refId = tok.slice(1);
      return (
        <button
          key={i}
          type="button"
          onClick={() => onRefClick(refId)}
          className="inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-mono text-[11.5px] font-medium hover:underline"
        >
          {tok}
        </button>
      );
    }
    return tok;
  });
}

export function MarkdownView({
  content,
  onToggleCheckbox,
  className = "",
}: MarkdownViewProps) {
  const openDrawer = useWorkbenchStore((s) => s.openDrawer);

  const handleRefClick = (refId: string) => {
    if (refId.startsWith("PRD") || refId.startsWith("FEAT") || refId.startsWith("AC") || refId.startsWith("RULE")) {
      openDrawer({ type: "prd_block", id: refId });
    } else if (refId.startsWith("SCR") || refId.startsWith("IMG") || refId.startsWith("scr-")) {
      openDrawer({ type: "screen", id: refId });
    } else {
      openDrawer({ type: "work_item", id: refId });
    }
  };

  const lines = (content || "").split(/\r?\n/);
  const nodes: React.ReactNode[] = [];
  let inCode = false;
  let codeLines: string[] = [];

  lines.forEach((line, idx) => {
    if (line.trim().startsWith("```")) {
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        nodes.push(
          <pre
            key={`code-${idx}`}
            className="p-3 rounded-xl bg-slate-950 text-slate-100 font-mono text-[12px] overflow-x-auto my-2"
          >
            {codeLines.join("\n")}
          </pre>
        );
        inCode = false;
      }
      return;
    }

    if (inCode) {
      codeLines.push(line);
      return;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      nodes.push(<div key={`sp-${idx}`} className="h-2" />);
      return;
    }

    if (trimmed.startsWith("### ")) {
      nodes.push(
        <h4 key={idx} className="text-[13.5px] font-semibold text-[var(--text)] mt-2.5 mb-1">
          {renderInline(trimmed.slice(4), handleRefClick)}
        </h4>
      );
      return;
    }
    if (trimmed.startsWith("## ")) {
      nodes.push(
        <h3 key={idx} className="text-[14.5px] font-bold text-[var(--text)] mt-3 mb-1.5 pb-1 border-b border-[var(--line)]">
          {renderInline(trimmed.slice(3), handleRefClick)}
        </h3>
      );
      return;
    }
    if (trimmed.startsWith("# ")) {
      nodes.push(
        <h2 key={idx} className="text-[16px] font-bold text-[var(--text)] mt-2 mb-2">
          {renderInline(trimmed.slice(2), handleRefClick)}
        </h2>
      );
      return;
    }

    if (trimmed.startsWith("> ")) {
      nodes.push(
        <blockquote
          key={idx}
          className="pl-3 border-l-2 border-[var(--accent)] text-[var(--muted)] my-1.5 italic"
        >
          {renderInline(trimmed.slice(2), handleRefClick)}
        </blockquote>
      );
      return;
    }

    const checkMatch = line.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/);
    if (checkMatch) {
      const checked = checkMatch[1].toLowerCase() === "x";
      nodes.push(
        <label key={idx} className="flex items-start gap-2 my-1 cursor-pointer">
          <input
            type="checkbox"
            checked={checked}
            disabled={!onToggleCheckbox}
            onChange={(e) => onToggleCheckbox?.(idx, e.target.checked)}
            className="mt-0.5 accent-[var(--accent)]"
          />
          <span className={checked ? "line-through text-[var(--muted)]" : "text-[var(--text)]"}>
            {renderInline(checkMatch[2], handleRefClick)}
          </span>
        </label>
      );
      return;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const body = line.replace(/^\s*[-*]\s+/, "");
      nodes.push(
        <div key={idx} className="flex items-start gap-2 pl-2 my-0.5">
          <span className="text-[var(--accent)] font-bold">•</span>
          <span>{renderInline(body, handleRefClick)}</span>
        </div>
      );
      return;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const m = line.match(/^\s*(\d+\.)\s+(.*)$/);
      if (m) {
        nodes.push(
          <div key={idx} className="flex items-start gap-2 pl-2 my-0.5">
            <span className="font-mono text-[11.5px] text-[var(--muted)] shrink-0 mt-0.5">
              {m[1]}
            </span>
            <span>{renderInline(m[2], handleRefClick)}</span>
          </div>
        );
        return;
      }
    }

    nodes.push(
      <p key={idx} className="text-[13px] leading-relaxed text-[var(--text)]">
        {renderInline(line, handleRefClick)}
      </p>
    );
  });

  return <div className={`space-y-0.5 ${className}`}>{nodes}</div>;
}
