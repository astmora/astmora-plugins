import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import type { WorkbenchSection } from "@/types";
import { AppShell } from "@/app/AppShell";
import { CommandPalette } from "@/app/CommandPalette";
import { LocalDataModal } from "@/app/LocalDataModal";
import { McpModal } from "@/app/McpModal";
import { NewProjectModal } from "@/app/NewProjectModal";
import { ProjectSettingsModal } from "@/app/ProjectSettingsModal";
import { ApiSpecsView } from "@/features/api-specs/ApiSpecsView";
import { CanvasView } from "@/features/canvas/CanvasView";
import { CyclesView } from "@/features/cycles/CyclesView";
import { HubView } from "@/features/hub/HubView";
import { IntakeView } from "@/features/intake/IntakeView";
import { ModulesView } from "@/features/modules/ModulesView";
import { MyWorkView } from "@/features/my-work/MyWorkView";
import { PrdView } from "@/features/prd/PrdView";
import { QaView } from "@/features/qa/QaView";
import { WorkItemsView } from "@/features/work-items/WorkItemsView";
import { apiClient } from "@/lib/apiClient";
import { initAstmoraThemeSync } from "@/lib/astmoraTheme";
import { useSseSync } from "@/lib/sseSync";
import { useWorkbenchStore } from "@/stores/workbenchStore";

const VALID_SECTIONS: ReadonlySet<string> = new Set<WorkbenchSection>([
  "hub",
  "my-work",
  "work-items",
  "cycles",
  "modules",
  "intake",
  "prd",
  "canvas",
  "api-specs",
  "qa",
]);

function normalizeSectionParam(v: string | null | undefined): WorkbenchSection | null {
  if (v === "planning") return "cycles";
  if (v === "views") return "work-items";
  return v && VALID_SECTIONS.has(v) ? (v as WorkbenchSection) : null;
}

export function App() {
    const {
      theme,
      setTheme,
      activeSection,
      setActiveSection,
      selectedProjectId,
      setSelectedProjectId,
      setEmbedMode,
      openDrawer,
      setCommandPaletteOpen,
    } = useWorkbenchStore();

  const pendingHostProjectRef = useRef<string | null>(null);
  const { connected: sseConnected } = useSseSync();

  const { data: projectsData } = useQuery({
    queryKey: ["projects"],
    queryFn: () => apiClient.listProjects(),
    retry: 1,
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  useEffect(() => {
    return initAstmoraThemeSync((mode) => {
      setTheme(mode);
    });
  }, [setTheme]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const isEmbed = params.get("embed") === "1";
    if (isEmbed) {
      setEmbedMode(true);
    }
    const themeParam = params.get("theme");
    if (themeParam === "light" || themeParam === "dark") {
      setTheme(themeParam);
    }
    const sectionParam = normalizeSectionParam(params.get("section"));
    if (sectionParam) {
      setActiveSection(sectionParam);
    }
    const projectParam = params.get("astmoraProject") || params.get("project");
    if (projectParam && projectParam.trim()) {
      pendingHostProjectRef.current = projectParam.trim();
    }
    const drawerParam = params.get("drawer");
    if (drawerParam && drawerParam.includes(":")) {
      const [type, id] = drawerParam.split(":");
      if (id && (type === "work_item" || type === "prd_block" || type === "test_case" || type === "screen")) {
        openDrawer({ type, id });
      }
    }
    if (isEmbed && window.parent && window.parent !== window) {
      window.parent.postMessage({ type: "astmora-studio:ready", version: "2.0.0" }, "*");
    }
  }, [setEmbedMode, setTheme, setActiveSection, openDrawer]);

  useEffect(() => {
    const projects = projectsData?.projects;
    if (!projects?.length) return;
    const requested = pendingHostProjectRef.current;
    if (requested) {
      const matched = projects.find(
        (p) => p.astmoraProjectId === requested || p.id === requested
      );
      if (matched) {
        setSelectedProjectId(matched.id);
      }
      pendingHostProjectRef.current = null;
      return;
    }
    if (!selectedProjectId) {
      setSelectedProjectId(projects[0].id);
    }
  }, [selectedProjectId, projectsData?.projects, setSelectedProjectId]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== "object" || data.type !== "astmora:context") {
        return;
      }
      if (data.theme === "light" || data.theme === "dark") {
        setTheme(data.theme);
      }
      const msgSection = normalizeSectionParam(data.section);
      if (msgSection) {
        setActiveSection(msgSection);
      }
      const targetProj =
        typeof data.astmoraProjectId === "string" && data.astmoraProjectId.trim()
          ? data.astmoraProjectId.trim()
          : typeof data.projectId === "string" && data.projectId.trim()
            ? data.projectId.trim()
            : null;
      if (targetProj) {
        const projects = projectsData?.projects ?? [];
        const matched = projects.find(
          (p) => p.astmoraProjectId === targetProj || p.id === targetProj
        );
        if (matched) {
          setSelectedProjectId(matched.id);
        } else {
          pendingHostProjectRef.current = targetProj;
        }
      }
      if (typeof data.drawer === "string" && data.drawer.includes(":")) {
        const [type, id] = data.drawer.split(":");
        if (
          id &&
          (type === "work_item" ||
            type === "prd_block" ||
            type === "drive_node" ||
            type === "test_case" ||
            type === "screen")
        ) {
          openDrawer({ type, id });
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [projectsData?.projects, setTheme, setActiveSection, setSelectedProjectId, openDrawer]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen(true);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isEditable =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        Boolean((e.target as HTMLElement | null)?.isContentEditable);
      if (!isEditable && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        setActiveSection("work-items");
        setTimeout(() => window.dispatchEvent(new CustomEvent("studio:create-work-item")), 50);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setCommandPaletteOpen, setActiveSection]);

  return (
    <AppShell sseConnected={sseConnected}>
      {activeSection === "hub" && <HubView />}
      {activeSection === "my-work" && <MyWorkView />}
      {activeSection === "intake" && <IntakeView />}
      {activeSection === "prd" && <PrdView />}
      {activeSection === "canvas" && <CanvasView />}
      {activeSection === "work-items" && <WorkItemsView />}
      {activeSection === "cycles" && <CyclesView />}
      {activeSection === "modules" && <ModulesView />}
      {activeSection === "api-specs" && <ApiSpecsView />}
      {activeSection === "qa" && <QaView />}

      <CommandPalette />
      <LocalDataModal />
      <McpModal />
      <NewProjectModal />
      <ProjectSettingsModal />
    </AppShell>
  );
}

export default App;
