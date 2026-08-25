import { expect, test } from "vitest";
import {
  commerceProjectDocument,
  commerceProjectIds,
} from "../fixtures/commerce-project";
import {
  branchId,
  conflictId,
  proposalId,
  revisionId,
} from "../semantic-engine";
import type { ProjectDocumentV1 } from "./project-document";
import { validateProjectDocumentIntegrity } from "./project-integrity";

function forgedFinalizedDocument(): ProjectDocumentV1 {
  const id = proposalId("proposal_forged");
  const mergeRevisionId = revisionId("revision_forged_merge");
  const resultBranchId = branchId("branch_forged_result");
  return {
    ...structuredClone(commerceProjectDocument),
    revisions: {
      ...structuredClone(commerceProjectDocument.revisions),
      [mergeRevisionId]: {
        id: mergeRevisionId,
        parentIds: [
          commerceProjectIds.leftRevision,
          commerceProjectIds.rightRevision,
        ],
        // Structurally valid and reciprocally linked, but not the replayed merge.
        snapshot:
          commerceProjectDocument.revisions[commerceProjectIds.leftRevision]!
            .snapshot,
        evidence: {
          kind: "merge",
          proposalId: id,
          baseRevisionId: commerceProjectIds.baseRevision,
          leftRevisionId: commerceProjectIds.leftRevision,
          rightRevisionId: commerceProjectIds.rightRevision,
        },
        createdAt: "2026-08-25T05:00:00.000Z",
      },
    },
    branches: {
      ...structuredClone(commerceProjectDocument.branches),
      [resultBranchId]: {
        id: resultBranchId,
        name: "forged-result",
        headRevisionId: mergeRevisionId,
      },
    },
    proposals: {
      [id]: {
        id,
        baseRevisionId: commerceProjectIds.baseRevision,
        leftRevisionId: commerceProjectIds.leftRevision,
        rightRevisionId: commerceProjectIds.rightRevision,
        leftBranchId: commerceProjectIds.leftBranch,
        rightBranchId: commerceProjectIds.rightBranch,
        resultBranchId,
        resolutions: [],
        status: "finalized",
        finalizedRevisionId: mergeRevisionId,
      },
    },
  };
}

test("rejects forged finalized provenance even when reciprocal IDs are valid", () => {
  expect(validateProjectDocumentIntegrity(forgedFinalizedDocument())).toEqual({
    ok: false,
    problems: [{
      kind: "invalid-stored-proposal",
      proposalId: proposalId("proposal_forged"),
      reason: "finalized-snapshot-mismatch",
    }],
  });
});

test("rejects stale stored resolutions during semantic replay", () => {
  const document = forgedFinalizedDocument();
  const id = proposalId("proposal_forged");
  const draft: ProjectDocumentV1 = {
    ...document,
    revisions: commerceProjectDocument.revisions,
    branches: commerceProjectDocument.branches,
    proposals: {
      [id]: {
        id,
        baseRevisionId: commerceProjectIds.baseRevision,
        leftRevisionId: commerceProjectIds.leftRevision,
        rightRevisionId: commerceProjectIds.rightRevision,
        leftBranchId: commerceProjectIds.leftBranch,
        rightBranchId: commerceProjectIds.rightBranch,
        resolutions: [{
          kind: "keep-base",
          conflictId: conflictId("stale_conflict"),
        }],
        status: "draft",
      },
    },
  };

  expect(validateProjectDocumentIntegrity(draft)).toMatchObject({
    ok: false,
    problems: [{
      kind: "invalid-stored-proposal",
      proposalId: id,
      reason: "analysis-failed",
      problems: [{
        kind: "invalid-conflict-resolution",
        reason: "stale-conflict",
      }],
    }],
  });
});
