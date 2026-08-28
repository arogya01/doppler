import { expect, test } from "vitest";
import {
  commerceIds,
  commerceProjectDocument,
  commerceProjectIds,
} from "../fixtures/commerce-project";
import {
  branchId,
  conflictId,
  objectId,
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
        resolutions: [{
          kind: "use-right",
          conflictId: conflictId("conflict|26:drop-versus-new-dependency|19:column_order_status|19:index_orders_status"),
        }],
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

test("rejects operation evidence that does not reproduce its stored snapshot", () => {
  const forged = structuredClone(commerceProjectDocument);
  const revision = forged.revisions[commerceProjectIds.leftRevision]!;
  if (revision.evidence.kind !== "operation") {
    throw new Error("Expected operation revision fixture");
  }
  (revision.evidence as any).operation = {
    kind: "rename-object",
    objectId: commerceIds.customerEmail,
    name: "forged_email_address",
  };

  expect(validateProjectDocumentIntegrity(forged)).toEqual({
    ok: false,
    problems: [{
      kind: "invalid-stored-operation-revision",
      revisionId: commerceProjectIds.leftRevision,
      reason: "snapshot-mismatch",
    }],
  });
});

test("rejects stored operations that cannot be applied to their parent", () => {
  const forged = structuredClone(commerceProjectDocument);
  const revision = forged.revisions[commerceProjectIds.leftRevision]!;
  if (revision.evidence.kind !== "operation") {
    throw new Error("Expected operation revision fixture");
  }
  (revision.evidence as any).operation = {
    kind: "rename-object",
    objectId: objectId("missing_object"),
    name: "unreachable",
  };

  expect(validateProjectDocumentIntegrity(forged)).toEqual({
    ok: false,
    problems: [{
      kind: "invalid-stored-operation-revision",
      revisionId: commerceProjectIds.leftRevision,
      reason: "apply-failed",
      problems: [{ kind: "missing-object", objectId: objectId("missing_object") }],
    }],
  });
});
