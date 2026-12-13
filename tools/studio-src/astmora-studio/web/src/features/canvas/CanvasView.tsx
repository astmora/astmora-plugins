import { useCallback, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/apiClient";
import { buildFallbackLiveHtml } from "@/lib/studioHelpers";
import { useWorkbenchStore } from "@/stores/workbenchStore";
import type { ProjectWorkspaceData, ScreenNodeData } from "@/types";
import { getScreenCardMetrics, LanhuFlowCanvas } from "./LanhuFlowCanvas";
import {
  createInitialPrototypeRuntime,
  type PrototypeRuntimeState,
} from "./LiveScreenRenderer";
import { ScreenInspectorModal, type InspectorMode } from "./ScreenInspectorModal";

export function CanvasView() {
  const qc = useQueryClient();
  const projectId = useWorkbenchStore((s) => s.selectedProjectId);
  const epicId = useWorkbenchStore((s) => s.selectedEpicId);
  const highlightedScreenIds = useWorkbenchStore((s) => s.highlightedScreenIds);
  const inspectorState = useWorkbenchStore((s) => s.inspectorState);
  const openInspector = useWorkbenchStore((s) => s.openInspector);
  const closeInspector = useWorkbenchStore((s) => s.closeInspector);
  const openDrawer = useWorkbenchStore((s) => s.openDrawer);

  const [runtime, setRuntime] = useState<PrototypeRuntimeState>(createInitialPrototypeRuntime);
  const [focusRequest, setFocusRequest] = useState<{ screenIds: string[]; nonce: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const { data: workspace } = useQuery({
    queryKey: ["workspace", projectId],
    queryFn: () => apiClient.getWorkspace(projectId),
    enabled: Boolean(projectId),
  });

  const activeEpic =
    workspace?.epics.find((e) => e.id === (epicId || workspace.project.activeEpicId)) ??
    workspace?.epics[0];

  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const activeEpicRef = useRef(activeEpic);
  activeEpicRef.current = activeEpic;

  const refresh = useCallback(async () => {
    const pid = workspaceRef.current?.project.id;
    if (!pid) return;
    await qc.invalidateQueries({ queryKey: ["workspace", pid] });
    await qc.invalidateQueries({ queryKey: ["projects"] });
  }, [qc]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2400);
  }, []);

  const handleMoveScreen = useCallback(
    async (screenId: string, x: number, y: number) => {
      const ws = workspaceRef.current;
      const epic = activeEpicRef.current;
      if (!ws || !epic) return;
      const scr = epic.screens.find((s) => s.id === screenId);
      if (!scr) return;
      const pid = ws.project.id;
      const eid = epic.id;

      // Optimistic cache update immediately after drop so card never snaps back
      qc.setQueryData<ProjectWorkspaceData>(["workspace", pid], (old) => {
        if (!old) return old;
        return {
          ...old,
          epics: old.epics.map((ep) =>
            ep.id !== eid
              ? ep
              : {
                  ...ep,
                  screens: ep.screens.map((s) =>
                    s.id === screenId ? { ...s, x, y } : s
                  ),
                }
          ),
        };
      });

      try {
        const res = await apiClient.upsertScreen(pid, eid, { ...scr, x, y });
        qc.setQueryData<ProjectWorkspaceData>(["workspace", pid], (old) => {
          if (!old) return old;
          return {
            ...old,
            epics: old.epics.map((ep) =>
              ep.id !== eid
                ? ep
                : {
                    ...ep,
                    screens: ep.screens.map((s) =>
                      s.id === screenId ? { ...s, ...res.screen, x, y } : s
                    ),
                  }
            ),
          };
        });
      } catch {
        await qc.invalidateQueries({ queryKey: ["workspace", pid] });
      }
    },
    [qc]
  );

  const handleDeleteScreen = useCallback(
    async (screenId: string) => {
      const ws = workspaceRef.current;
      const epic = activeEpicRef.current;
      if (!ws || !epic) return;
      await apiClient.deleteScreen(ws.project.id, epic.id, screenId);
      await refresh();
      notify(`画面 ${screenId} 已移入回收站`);
    },
    [refresh, notify]
  );

  const handleQuickSyncScreen = useCallback(
    async (screenId: string) => {
      const ws = workspaceRef.current;
      const epic = activeEpicRef.current;
      if (!ws || !epic) return;
      const scr = epic.screens.find((s) => s.id === screenId);
      if (!scr) return;
      await apiClient.upsertScreen(
        ws.project.id,
        epic.id,
        { ...scr, stale: false, staleReason: null },
        "一键标记为已与 PRD 同步"
      );
      await refresh();
    },
    [refresh]
  );

  const handleOpenInspectorFromCanvas = useCallback(
    (sid: string, mode: InspectorMode) => {
      openInspector(sid, mode);
    },
    [openInspector]
  );

  if (!workspace || !activeEpic) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-[var(--muted)]">
        请选择或创建一个项目进入交互画布...
      </div>
    );
  }

  const nextScreenX = () => {
    if (activeEpic.screens.length === 0) return 80;
    let maxRightEdge = 0;
    for (const s of activeEpic.screens) {
      const { cardWidth } = getScreenCardMetrics(s.viewport);
      maxRightEdge = Math.max(maxRightEdge, s.x + cardWidth);
    }
    return maxRightEdge + 72;
  };

  const handleAddScreen = async (viewport: "mobile" | "desktop") => {
    const id = `SCR-${Date.now().toString(36).toUpperCase()}`;
    const baseScreen: ScreenNodeData = {
      id,
      projectId: workspace.project.id,
      epicId: activeEpic.id,
      title: viewport === "desktop" ? `新 Web 页面 ${activeEpic.screens.length + 1}` : `新手机屏 ${activeEpic.screens.length + 1}`,
      route: `/${id.toLowerCase()}`,
      viewport,
      template: "live-html",
      summary: "新建交互原型画板",
      x: nextScreenX(),
      y: 80,
      linkedBlockIds: [],
      stale: false,
      staleReason: null,
      htmlCode: "",
      states: {
        normal: "默认正常态",
        empty: "暂无数据占位",
        loading: "骨架屏加载态",
        error: "异常重试态",
      },
      revisions: [],
      version: 1,
    };
    baseScreen.htmlCode = buildFallbackLiveHtml(baseScreen, workspace.project.tokens);
    await apiClient.upsertScreen(workspace.project.id, activeEpic.id, baseScreen, "新建画面");
    await refresh();
    setFocusRequest({ screenIds: [id], nonce: Date.now() });
  };

  const handleUploadImageScreen = async (title: string, dataUrl: string) => {
    const id = `IMG-${Date.now().toString(36).toUpperCase()}`;
    await apiClient.upsertScreen(
      workspace.project.id,
      activeEpic.id,
      {
        id,
        projectId: workspace.project.id,
        epicId: activeEpic.id,
        title: title || "设计稿图片",
        route: `/design/${id.toLowerCase()}`,
        viewport: "mobile",
        template: "upload-image",
        summary: "上传设计稿图片",
        x: nextScreenX(),
        y: 80,
        linkedBlockIds: [],
        stale: false,
        imageDataUrl: dataUrl,
        states: {
          normal: "设计稿原图",
          empty: "",
          loading: "",
          error: "",
        },
        revisions: [],
        version: 1,
      },
      "上传设计图"
    );
    await refresh();
  };

  const handleToggleViewport = async (screenId: string, nextViewport: "mobile" | "desktop") => {
    const target = activeEpic.screens.find((s) => s.id === screenId);
    if (!target) return;
    await apiClient.upsertScreen(workspace.project.id, activeEpic.id, {
      ...target,
      viewport: nextViewport,
    });
    await refresh();
    notify(`已切换为${nextViewport === "desktop" ? "PC 屏" : "手机屏"}`);
  };

  const handleAddEdge = async (source: string, target: string, label: string) => {
    await apiClient.upsertEdge(workspace.project.id, activeEpic.id, {
      id: `EDGE-${Date.now().toString(36).toUpperCase()}`,
      projectId: workspace.project.id,
      epicId: activeEpic.id,
      source,
      target,
      label,
      condition: null,
    });
    await refresh();
  };

  const handleUpdateEdge = async (edgeId: string, label: string) => {
    const existing = activeEpic.edges.find((e) => e.id === edgeId);
    if (!existing) return;
    await apiClient.upsertEdge(workspace.project.id, activeEpic.id, { ...existing, label });
    await refresh();
  };

  const handleDeleteEdge = async (edgeId: string) => {
    const nextEpic = {
      ...activeEpic,
      edges: activeEpic.edges.filter((e) => e.id !== edgeId),
    };
    await apiClient.saveEpic(workspace.project.id, nextEpic);
    await refresh();
  };

  const handleAutoLayout = async () => {
    const cols = 3;
    const hGap = 72;
    const vGap = 76;
    const updatedScreens: ScreenNodeData[] = [];
    let cursorY = 80;

    for (let rowStart = 0; rowStart < activeEpic.screens.length; rowStart += cols) {
      const rowItems = activeEpic.screens.slice(rowStart, rowStart + cols);
      let cursorX = 80;
      let maxRowHeight = 0;
      for (const s of rowItems) {
        const { cardWidth, estimatedHeight } = getScreenCardMetrics(s.viewport);
        updatedScreens.push({ ...s, x: cursorX, y: cursorY });
        cursorX += cardWidth + hGap;
        maxRowHeight = Math.max(maxRowHeight, estimatedHeight);
      }
      cursorY += maxRowHeight + vGap;
    }

    await apiClient.saveEpic(workspace.project.id, { ...activeEpic, screens: updatedScreens });
    await refresh();
  };

  const inspectedScreen = inspectorState
    ? activeEpic.screens.find((s) => s.id === inspectorState.screenId) ?? null
    : null;

  return (
    <div className="relative h-full w-full overflow-hidden">
      <LanhuFlowCanvas
        screens={activeEpic.screens}
        edges={activeEpic.edges}
        tokens={workspace.project.tokens}
        pins={activeEpic.pins}
        runtime={runtime}
        highlightedScreenIds={highlightedScreenIds}
        focusRequest={focusRequest}
        onMoveScreen={handleMoveScreen}
        onAddScreen={handleAddScreen}
        onUploadImageScreen={handleUploadImageScreen}
        onDeleteScreen={handleDeleteScreen}
        onToggleViewport={(sid, nextVp) => void handleToggleViewport(sid, nextVp)}
        onInspectInDrawer={(sid) => openDrawer({ type: "screen", id: sid })}
        onCopyInfo={(text, label) => {
          void navigator.clipboard?.writeText(text);
          notify(`已复制${label}`);
        }}
        onAddEdge={handleAddEdge}
        onUpdateEdge={handleUpdateEdge}
        onDeleteEdge={handleDeleteEdge}
        onAutoLayout={handleAutoLayout}
        onQuickSyncScreen={handleQuickSyncScreen}
        onOpenInspector={handleOpenInspectorFromCanvas}
      />

      {inspectedScreen && (
        <ScreenInspectorModal
          projectId={workspace.project.id}
          epicId={activeEpic.id}
          screen={inspectedScreen}
          allScreens={activeEpic.screens}
          tokens={workspace.project.tokens}
          prdBlocks={activeEpic.prdBlocks}
          pins={activeEpic.pins}
          initialMode={inspectorState!.mode}
          runtime={runtime}
          onUpdateRuntime={(updater) => setRuntime((prev) => updater(prev))}
          onSelectScreen={(sid) => openInspector(sid, inspectorState!.mode)}
          onUpdateScreen={async (sid, patch) => {
            const target = activeEpic.screens.find((s) => s.id === sid);
            if (!target) return;
            await apiClient.upsertScreen(workspace.project.id, activeEpic.id, {
              ...target,
              ...patch,
            });
            await refresh();
          }}
          onAddPin={async (pinInput) => {
            await apiClient.upsertPin(workspace.project.id, activeEpic.id, {
              ...pinInput,
              id: `PIN-${Date.now().toString(36).toUpperCase()}`,
              projectId: workspace.project.id,
              epicId: activeEpic.id,
              createdAt: new Date().toISOString(),
            });
            await refresh();
          }}
          onResolvePin={async (pinId) => {
            await apiClient.resolvePin(
              workspace.project.id,
              activeEpic.id,
              pinId,
              "检验弹窗内已解决"
            );
            await refresh();
          }}
          onConvertPinToBug={async (pin) => {
            const now = new Date().toISOString();
            await apiClient.upsertWorkItem(workspace.project.id, {
              id: `BUG-${Date.now().toString(36).toUpperCase()}`,
              projectId: workspace.project.id,
              epicId: activeEpic.id,
              itemType: "bug",
              title: `[UI批注转缺陷] ${pin.content.slice(0, 48)}`,
              description: `来自画面 ${pin.screenId} (${pin.xPercent}%, ${pin.yPercent}%) 批注: ${pin.content}`,
              role: "frontend",
              priority: "P1",
              severity: "major",
              status: "active",
              assignee: "前端研发",
              reporter: pin.authorName,
              estimateHours: 2,
              labels: ["ui-pin"],
              linkedBlockIds: [],
              linkedScreenIds: [pin.screenId],
              linkedPinId: pin.id,
              stale: false,
              checklist: [],
              reproSteps: pin.content,
              version: 1,
              createdAt: now,
              updatedAt: now,
            });
            await qc.invalidateQueries({ queryKey: ["workItems", workspace.project.id] });
            await refresh();
            notify("已一键转化为 Bug 工单");
          }}
          onMarkScreenSynced={handleQuickSyncScreen}
          onCopyAgentTask={async (prompt) => {
            await navigator.clipboard.writeText(prompt);
            notify("已复制 Agent 任务提示词到剪贴板");
          }}
          onClose={closeInspector}
        />
      )}

      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-slate-900 text-white text-[12.5px] font-medium shadow-xl border border-white/10">
          {toast}
        </div>
      )}
    </div>
  );
}
