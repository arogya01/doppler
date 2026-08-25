import {
  branchId,
  projectId,
  proposalId,
  revisionId,
} from "../semantic-engine/ids";

export interface WorkspaceRuntime {
  readonly now: () => string;
  readonly proposalId: () => ReturnType<typeof proposalId>;
  readonly resultBranchId: () => ReturnType<typeof branchId>;
  readonly resultRevisionId: () => ReturnType<typeof revisionId>;
  readonly importProjectId: () => ReturnType<typeof projectId>;
  readonly importRevisionId: () => ReturnType<typeof revisionId>;
  readonly importBranchId: () => ReturnType<typeof branchId>;
  readonly branchId: () => ReturnType<typeof branchId>;
  readonly revisionId: () => ReturnType<typeof revisionId>;
}

type NextUuid = () => string;

export function createBrowserRuntime(
  nextUuid: NextUuid = () => globalThis.crypto.randomUUID(),
  now: () => string = () => new Date().toISOString(),
): WorkspaceRuntime {
  return {
    now,
    proposalId: () => proposalId(`proposal_${nextUuid()}`),
    resultBranchId: () => branchId(`branch_${nextUuid()}`),
    resultRevisionId: () => revisionId(`revision_${nextUuid()}`),
    importProjectId: () => projectId(`project_${nextUuid()}`),
    importRevisionId: () => revisionId(`revision_${nextUuid()}`),
    importBranchId: () => branchId(`branch_${nextUuid()}`),
    branchId: () => branchId(`branch_${nextUuid()}`),
    revisionId: () => revisionId(`revision_${nextUuid()}`),
  };
}
