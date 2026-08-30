import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { WorkspaceView } from "../../project-workspace/commands";
import {
  branchId,
  projectId,
  proposalId,
  revisionId,
} from "../../semantic-engine";
import { ProjectHomeView } from "./ProjectHomeView";

type ProjectHome = Extract<WorkspaceView, { readonly kind: "project-home" }>;

const knownProposalCreatedAt = "2026-08-30T10:00:00.000Z";
const revisionCreatedAt = "2026-08-30T11:00:00.000Z";

function projectHomeView(): ProjectHome {
  const mainBranchId = branchId("branch_project_home_main");
  const mainRevisionId = revisionId("revision_project_home_main");
  return {
    kind: "project-home",
    projectId: projectId("project_home_time_test"),
    name: "Checkout schema",
    defaultTargetBranchId: mainBranchId,
    defaultTargetBranchName: "main",
    saveState: "saved",
    continueWorking: {
      kind: "recent-branch",
      branchId: mainBranchId,
      branchName: "main",
    },
    branches: [
      {
        id: mainBranchId,
        name: "main",
        headRevisionId: mainRevisionId,
        headMessage: "Import schema",
        aheadCount: 0,
        behindCount: 0,
        workingChangeCount: 0,
        nextAction: "open-workbench",
      },
    ],
    mergeRequests: [
      {
        id: proposalId("proposal_known_age"),
        title: "reporting -> main",
        sourceBranchName: "reporting",
        targetBranchName: "main",
        status: "ready",
        conflictCount: 0,
        ageKind: "known",
        createdAt: knownProposalCreatedAt,
        ageLabel: "2 hours ago",
        sourceRevisionId: revisionId("revision_source"),
        targetRevisionId: mainRevisionId,
      },
      {
        id: proposalId("proposal_unknown_age"),
        title: "legacy -> main",
        sourceBranchName: "legacy",
        targetBranchName: "main",
        status: "conflicts",
        conflictCount: 1,
        ageKind: "unavailable",
        createdAt: null,
        ageLabel: "Age unavailable",
        sourceRevisionId: revisionId("revision_legacy_source"),
        targetRevisionId: mainRevisionId,
      },
    ],
    recentRevisions: [
      {
        id: mainRevisionId,
        message: "Import schema",
        branchName: "main",
        authorLabel: "Local user",
        createdAt: revisionCreatedAt,
        relativeTimeLabel: "1 hour ago",
        parentCount: 0,
        abbreviatedId: "home_main",
      },
    ],
  };
}

test("renders honest relative times while keeping exact known timestamps", () => {
  render(
    <ProjectHomeView
      view={projectHomeView()}
      pending={false}
      onOpenWorkbench={vi.fn()}
      onCreateBranch={vi.fn()}
      onCompareBranches={vi.fn()}
      onOpenMergeRequest={vi.fn()}
      onExportProject={vi.fn()}
      onExportSchema={vi.fn()}
      onExportMigration={vi.fn()}
    />,
  );

  const knownAge = screen.getByText("2 hours ago");
  expect(knownAge.tagName).toBe("TIME");
  expect(knownAge).toHaveAttribute("datetime", knownProposalCreatedAt);
  expect(knownAge).toHaveAttribute("title", knownProposalCreatedAt);

  const unknownAge = screen.getByText("Age unavailable");
  expect(unknownAge.tagName).not.toBe("TIME");
  expect(unknownAge).not.toHaveAttribute("datetime");

  const revisionAge = screen.getByText("1 hour ago");
  expect(revisionAge.tagName).toBe("TIME");
  expect(revisionAge).toHaveAttribute("datetime", revisionCreatedAt);
  expect(revisionAge).toHaveAttribute("title", revisionCreatedAt);
});
