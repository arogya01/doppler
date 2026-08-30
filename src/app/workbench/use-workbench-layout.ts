import { useEffect, useMemo, useState } from "react";
import type { WorkbenchPaneLayout } from "../../project-workspace/working-buffer";

export const mobileTabs = ["explorer", "editor", "inspector"] as const;
export type MobileTab = (typeof mobileTabs)[number];

function layoutProfile(): WorkbenchPaneLayout["profile"] {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "desktop";
  }
  if (window.matchMedia("(min-width: 1180px)").matches) return "desktop";
  if (window.matchMedia("(min-width: 640px)").matches) return "tablet";
  return "mobile";
}

function useLayoutProfile(): WorkbenchPaneLayout["profile"] {
  const [profile, setProfile] =
    useState<WorkbenchPaneLayout["profile"]>(layoutProfile);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const desktop = window.matchMedia("(min-width: 1180px)");
    const tablet = window.matchMedia("(min-width: 640px)");
    const update = () => {
      setProfile(desktop.matches ? "desktop" : tablet.matches ? "tablet" : "mobile");
    };
    update();
    desktop.addEventListener("change", update);
    tablet.addEventListener("change", update);
    return () => {
      desktop.removeEventListener("change", update);
      tablet.removeEventListener("change", update);
    };
  }, []);
  return profile;
}

export function mobileTabLabel(tab: MobileTab): "Explorer" | "Editor" | "Inspector" {
  if (tab === "explorer") return "Explorer";
  if (tab === "editor") return "Editor";
  return "Inspector";
}

export function useWorkbenchLayout(storedLayout: WorkbenchPaneLayout | null) {
  const profile = useLayoutProfile();
  const [mobileTab, setMobileTab] = useState<MobileTab>(
    storedLayout?.mobileTab ?? "editor",
  );
  const [explorerOpen, setExplorerOpen] = useState(
    storedLayout ? !storedLayout.explorerCollapsed : false,
  );
  const [inspectorOpen, setInspectorOpen] = useState(
    storedLayout ? !storedLayout.inspectorCollapsed : false,
  );
  const [explorerWidthPx, setExplorerWidthPx] = useState(
    storedLayout?.explorerWidthPx ?? 240,
  );
  const [inspectorWidthPx, setInspectorWidthPx] = useState(
    storedLayout?.inspectorWidthPx ?? 320,
  );
  const [explorerCollapsed, setExplorerCollapsed] = useState(
    storedLayout?.explorerCollapsed ?? false,
  );
  const [inspectorCollapsed, setInspectorCollapsed] = useState(
    storedLayout?.inspectorCollapsed ?? false,
  );
  const paneLayout = useMemo<WorkbenchPaneLayout>(
    () => ({
      profile,
      explorerWidthPx,
      inspectorWidthPx,
      explorerCollapsed,
      inspectorCollapsed,
      mobileTab,
    }),
    [
      profile,
      explorerWidthPx,
      inspectorWidthPx,
      explorerCollapsed,
      inspectorCollapsed,
      mobileTab,
    ],
  );

  function selectMobileTab(tab: MobileTab) {
    setMobileTab(tab);
    setExplorerOpen(tab === "explorer");
    setInspectorOpen(tab === "inspector");
  }

  const desktopColumns =
    profile === "desktop"
      ? `${explorerCollapsed ? 0 : explorerWidthPx}px 4px minmax(0, 1fr) 4px ${inspectorCollapsed ? 0 : inspectorWidthPx}px`
      : undefined;

  return {
    profile,
    mobileTab,
    explorerOpen,
    inspectorOpen,
    explorerWidthPx,
    inspectorWidthPx,
    explorerCollapsed,
    inspectorCollapsed,
    paneLayout,
    desktopColumns,
    selectMobileTab,
    setExplorerOpen,
    setInspectorOpen,
    setExplorerWidthPx,
    setInspectorWidthPx,
    setExplorerCollapsed,
    setInspectorCollapsed,
  };
}
