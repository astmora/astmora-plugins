import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, MessageSquare, Send, User } from "lucide-react";
import { apiClient } from "@/lib/apiClient";
import { formatShortTime } from "@/lib/studioHelpers";
import { MarkdownView } from "./MarkdownView";

export function CommentsPanel({
  projectId,
  entityType,
  entityId,
}: {
  projectId: string;
  entityType: string;
  entityId: string;
}) {
  const qc = useQueryClient();
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const { data } = useQuery({
    queryKey: ["comments", projectId, entityType, entityId],
    queryFn: () => apiClient.listComments(projectId, entityType, entityId),
    enabled: Boolean(projectId && entityType && entityId),
  });

  const comments = data?.comments ?? [];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim() || submitting) return;
    setSubmitting(true);
    try {
      await apiClient.createComment(projectId, {
        entityType,
        entityId,
        body: body.trim(),
      });
      setBody("");
      await qc.invalidateQueries({ queryKey: ["comments", projectId, entityType, entityId] });
      await qc.invalidateQueries({ queryKey: ["activity", projectId] });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-[12.5px] font-semibold">
        <span className="flex items-center gap-1.5">
          <MessageSquare className="w-3.5 h-3.5 text-[var(--accent)]" />
          协作评论讨论 ({comments.length})
        </span>
      </div>

      {comments.length === 0 ? (
        <div className="py-5 px-3 rounded-xl border border-dashed border-[var(--line)] text-center text-[12px] text-[var(--muted)]">
          暂无评论，发送一条评审意见或输入 <code className="font-mono">#编号</code> 关联上下文。
        </div>
      ) : (
        <div className="space-y-2.5">
          {comments.map((c) => (
            <div
              key={c.id}
              className="p-3 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] space-y-1.5"
            >
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="font-semibold flex items-center gap-1.5 text-[var(--text)]">
                  {c.authorType === "agent" ? (
                    <Bot className="w-3.5 h-3.5 text-[var(--accent)]" />
                  ) : (
                    <User className="w-3.5 h-3.5 text-[var(--muted)]" />
                  )}
                  {c.authorName}
                </span>
                <span className="text-[var(--muted)]">{formatShortTime(c.createdAt)}</span>
              </div>
              <MarkdownView content={c.body} />
            </div>
          ))}
        </div>
      )}

      <form onSubmit={submit} className="space-y-2 pt-1">
        <textarea
          rows={2}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              void submit(e);
            }
          }}
          placeholder="写下讨论意见、决策或 @引用 (支持 Markdown / ⌘+Enter 发送)..."
          className="studio-textarea text-[12.5px]"
        />
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={!body.trim() || submitting}
            className="studio-btn-primary !h-8"
          >
            <Send className="w-3 h-3" />
            发布评论
          </button>
        </div>
      </form>
    </div>
  );
}
