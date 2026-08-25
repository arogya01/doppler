import { useRef, useState } from "react";
import type {
  ProjectWorkspace,
  WorkspaceCommand,
  WorkspaceProblem,
  WorkspaceView,
} from "../project-workspace/commands";
import {
  safeDiagnosticFromError,
  type SafeDiagnostic,
} from "./diagnostic";

export function useWorkspace(workspace: ProjectWorkspace | undefined) {
  const [view, setView] = useState<WorkspaceView | null>(null);
  const [problems, setProblems] = useState<readonly WorkspaceProblem[]>([]);
  const [pending, setPending] = useState(false);
  const [lastCommand, setLastCommand] = useState<WorkspaceCommand | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [fatal, setFatal] = useState<SafeDiagnostic | null>(null);
  const active = useRef(false);

  async function run(command: WorkspaceCommand) {
    if (active.current) return;
    active.current = true;
    setPending(true);
    setLastCommand(command);
    setProblems([]);
    try {
      if (!workspace) {
        setProblems([
          {
            kind: "persistence-problem",
            operation: "load",
            reason: "workspace-not-configured",
          },
        ]);
        setAnnouncement("The local workspace is not available.");
        return;
      }
      const result = await workspace.execute(command);
      if (result.ok) {
        setView(result.view);
        setProblems([]);
        setAnnouncement("Workspace updated.");
      } else {
        setProblems(result.problems);
        setAnnouncement("The action needs attention.");
      }
    } catch (error) {
      setFatal(safeDiagnosticFromError(error, command.kind));
      setAnnouncement("The workspace stopped unexpectedly.");
    } finally {
      active.current = false;
      setPending(false);
    }
  }

  return {
    view,
    problems,
    pending,
    announcement,
    fatal,
    run,
    resetView() {
      setView(null);
      setProblems([]);
      setAnnouncement("Choose how to start a project.");
    },
    retry: lastCommand ? () => run(lastCommand) : null,
  };
}
