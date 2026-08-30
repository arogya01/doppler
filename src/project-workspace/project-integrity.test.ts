import { expect, test } from "vitest";
import {
  commerceIds,
  commerceProjectDocument,
  commerceProjectIds,
  commerceValidatedSnapshot,
} from "../fixtures/commerce-project";
import { postgresSchema } from "../postgres-schema";
import {
  branchId,
  conflictId,
  objectId,
  proposalId,
  revisionId,
  type SchemaRevision,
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
        message: "Merge schema",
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
        title: "reporting -> checkout",
        sourceBranchId: commerceProjectIds.rightBranch,
        targetBranchId: commerceProjectIds.leftBranch,
        sourceRevisionId: commerceProjectIds.rightRevision,
        targetRevisionId: commerceProjectIds.leftRevision,
        resolutions: [{
          kind: "use-right",
          conflictId: conflictId("conflict|26:drop-versus-new-dependency|19:column_order_status|19:index_orders_status"),
        }],
        status: "merged",
        finalizedRevisionId: mergeRevisionId,
      },
    },
  };
}

test("rejects forged finalized provenance even when reciprocal IDs are valid", async () => {
  expect(await validateProjectDocumentIntegrity(forgedFinalizedDocument())).toEqual({
    ok: false,
    problems: [{
      kind: "invalid-stored-proposal",
      proposalId: proposalId("proposal_forged"),
      reason: "finalized-snapshot-mismatch",
    }],
  });
});

test("rejects stale stored resolutions during semantic replay", async () => {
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
        title: "reporting -> checkout",
        sourceBranchId: commerceProjectIds.rightBranch,
        targetBranchId: commerceProjectIds.leftBranch,
        sourceRevisionId: commerceProjectIds.rightRevision,
        targetRevisionId: commerceProjectIds.leftRevision,
        resolutions: [{
          kind: "keep-base",
          conflictId: conflictId("stale_conflict"),
        }],
        status: "draft",
      },
    },
  };

  expect(await validateProjectDocumentIntegrity(draft)).toMatchObject({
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

test("rejects operation evidence that does not reproduce its stored snapshot", async () => {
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

  expect(await validateProjectDocumentIntegrity(forged)).toEqual({
    ok: false,
    problems: [{
      kind: "invalid-stored-operation-revision",
      revisionId: commerceProjectIds.leftRevision,
      reason: "snapshot-mismatch",
    }],
  });
});

test("rejects stored operations that cannot be applied to their parent", async () => {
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

  expect(await validateProjectDocumentIntegrity(forged)).toEqual({
    ok: false,
    problems: [{
      kind: "invalid-stored-operation-revision",
      revisionId: commerceProjectIds.leftRevision,
      reason: "apply-failed",
      problems: [{ kind: "missing-object", objectId: objectId("missing_object") }],
    }],
  });
});

async function sqlRevisionDocument(
  evidenceSql: string,
  snapshot: SchemaRevision["snapshot"],
): Promise<ProjectDocumentV1> {
  const sqlRevisionId = revisionId("revision_sql_integrity");
  const document = structuredClone(commerceProjectDocument);
  return {
    ...document,
    revisions: {
      ...document.revisions,
      [sqlRevisionId]: {
        id: sqlRevisionId,
        parentIds: [commerceProjectIds.baseRevision],
        snapshot,
        evidence: {
          kind: "sql",
          sql: evidenceSql,
          identityDecisions: [],
        },
        message: "Add checkout index",
        createdAt: "2026-08-29T06:00:00.000Z",
      },
    },
    branches: {
      ...document.branches,
      [commerceProjectIds.mainBranch]: {
        ...document.branches[commerceProjectIds.mainBranch]!,
        headRevisionId: sqlRevisionId,
      },
    },
  };
}

test("rejects stored sql evidence that cannot be analyzed", async () => {
  const document = await sqlRevisionDocument(
    "CREATE TABLE public.broken (;",
    commerceValidatedSnapshot,
  );
  expect(await validateProjectDocumentIntegrity(document)).toEqual({
    ok: false,
    problems: [{
      kind: "invalid-stored-sql-revision",
      revisionId: revisionId("revision_sql_integrity"),
      reason: "analyze-failed",
    }],
  });
});

test("rejects stored sql evidence with an empty diff", async () => {
  const rendered = postgresSchema.renderSnapshot(commerceValidatedSnapshot);
  if (!rendered.ok) throw new Error("Expected commerce snapshot to render");
  const document = await sqlRevisionDocument(
    rendered.value,
    commerceValidatedSnapshot,
  );
  expect(await validateProjectDocumentIntegrity(document)).toEqual({
    ok: false,
    problems: [{
      kind: "invalid-stored-sql-revision",
      revisionId: revisionId("revision_sql_integrity"),
      reason: "empty-diff",
    }],
  });
});

test("rejects stored sql evidence that does not reproduce its snapshot", async () => {
  const rendered = postgresSchema.renderSnapshot(commerceValidatedSnapshot);
  if (!rendered.ok) throw new Error("Expected commerce snapshot to render");
  const sql = `${rendered.value}\nCREATE INDEX "orders_checkout_idx" ON "public"."orders" ("id");`;
  const document = await sqlRevisionDocument(
    sql,
    commerceProjectDocument.revisions[commerceProjectIds.leftRevision]!.snapshot,
  );
  expect(await validateProjectDocumentIntegrity(document)).toEqual({
    ok: false,
    problems: [{
      kind: "invalid-stored-sql-revision",
      revisionId: revisionId("revision_sql_integrity"),
      reason: "snapshot-mismatch",
    }],
  });
});
