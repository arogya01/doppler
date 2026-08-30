import type { WorkspaceView } from "../../project-workspace/commands";

export type ProductSurface =
  | "landing"
  | "home"
  | "workbench"
  | "merge-request"
  | "supporting";

export function surfaceForView(view: WorkspaceView | null): ProductSurface {
  if (view === null) return "landing";
  if (view.kind === "project-home") return "home";
  if (view.kind === "workbench") return "workbench";
  if (view.kind === "merge-request") return "merge-request";
  return "supporting";
}
