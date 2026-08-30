import { useRef, useState } from "react";
import type {
  ProjectWorkspace,
  WorkspaceCommand,
  WorkspaceProblem,
  WorkspaceResult,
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
  const inFlight = useRef<WorkspaceCommand | null>(null);
  const queued = useRef<WorkspaceCommand | null>(null);

  async function run(
    command: WorkspaceCommand,
  ): Promise<WorkspaceResult | undefined> {
    if (active.current) {
      const current = inFlight.current;
      if (
        command.kind === "save-working-buffer" &&
        (current?.kind === "create-revision" ||
          current?.kind === "discard-working-buffer" ||
          current?.kind === "branch-from-working-buffer")
      ) {
        return;
      }
      if (
        command.kind !== "save-working-buffer" &&
        current?.kind === command.kind
      ) {
        return;
      }
      queued.current = command;
      return;
    }
    active.current = true;
    inFlight.current = command;
    setPending(true);
    setLastCommand(command);
    setProblems([]);
    if (command.kind === "create-revision") {
      setAnnouncement("Creating revision.");
    } else if (command.kind === "finalize-merge") {
      setAnnouncement("Merging schema.");
    }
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
        if (command.kind === "create-revision") {
          setAnnouncement("Revision created.");
        } else if (command.kind === "finalize-merge") {
          setAnnouncement("Schema merged.");
        } else {
          setAnnouncement("Workspace updated.");
        }
      } else {
        setProblems(result.problems);
        setAnnouncement("The action needs attention.");
      }
      return result;
    } catch (error) {
      setFatal(safeDiagnosticFromError(error, command.kind));
      setAnnouncement("The workspace stopped unexpectedly.");
    } finally {
      active.current = false;
      inFlight.current = null;
      const next = queued.current;
      queued.current = null;
      if (next) {
        await run(next);
      } else {
        setPending(false);
      }
    }
  }

  return {
    view,
    problems,
    pending,
    lastCommand,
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
