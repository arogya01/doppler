import { useState } from "react";
import type {
  ProjectWorkspace,
  WorkspaceCommand,
  WorkspaceProblem,
  WorkspaceView,
} from "../project-workspace/commands";

export function useWorkspace(workspace: ProjectWorkspace | undefined) {
  const [view, setView] = useState<WorkspaceView | null>(null);
  const [problems, setProblems] = useState<readonly WorkspaceProblem[]>([]);
  const [pending, setPending] = useState(false);
  const [lastCommand, setLastCommand] = useState<WorkspaceCommand | null>(null);
  const [announcement, setAnnouncement] = useState("");

  async function run(command: WorkspaceCommand) {
    setPending(true);
    setLastCommand(command);
    setProblems([]);
    if (!workspace) {
      setPending(false);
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
    setPending(false);
    if (result.ok) {
      setView(result.view);
      setProblems([]);
      setAnnouncement("Workspace updated.");
    } else {
      setProblems(result.problems);
      setAnnouncement("The action needs attention.");
    }
  }

  return {
    view,
    problems,
    pending,
    announcement,
    run,
    retry: lastCommand ? () => run(lastCommand) : null,
  };
}
