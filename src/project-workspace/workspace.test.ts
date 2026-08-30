import { expect, test } from "vitest";
import {
  commerceIds,
  commerceProjectDocument,
  commerceProjectIds,
} from "../fixtures/commerce-project";
import {
  commerceProofProjectDocument,
  proofScenarios,
} from "../fixtures/proof-scenarios";
import type { ProjectRepository } from "../persistence/project-repository";
import type { WorkingBufferRecord } from "./working-buffer";
import { objectKindRegistry } from "../object-kinds/registry";
import { postgresSchema } from "../postgres-schema";
import {
  branchId,
  conflictId,
  createSemanticEngine,
  objectId,
  projectId,
  proposalId,
  revisionId,
  type BranchId,
  type ProjectId,
  type SchemaOperation,
  type SemanticEngine,
} from "../semantic-engine";
import { InMemoryProjectRepository } from "../persistence/in-memory";
import { consumerId } from "../consumer-impact/model";
import type { ProjectWorkspace } from "./commands";
import type { ProjectDocumentV1 } from "./project-document";
import { validateProjectDocumentIntegrity } from "./project-integrity";
import { createProjectWorkspace } from "./workspace";

class CountingRepository implements ProjectRepository {
  saveCount = 0;
  constructor(readonly inner = new InMemoryProjectRepository()) {}
  list() { return this.inner.list(); }
  load(id: ProjectId) { return this.inner.load(id); }
  save(document: ProjectDocumentV1) {
    this.saveCount += 1;
    return this.inner.save(document);
  }
  commitRevision(document: ProjectDocumentV1, branchId: BranchId) {
    this.saveCount += 1;
    return this.inner.commitRevision(document, branchId);
  }
  loadWorkingBuffer(projectId: ProjectId, branchId: BranchId) {
    return this.inner.loadWorkingBuffer(projectId, branchId);
  }
  saveWorkingBuffer(buffer: WorkingBufferRecord) {
    return this.inner.saveWorkingBuffer(buffer);
  }
  deleteWorkingBuffer(projectId: ProjectId, branchId: BranchId) {
    return this.inner.deleteWorkingBuffer(projectId, branchId);
  }
}

const commerceDemoConflict = {
  kind: "use-right",
  conflictId: conflictId("conflict|26:drop-versus-new-dependency|19:column_order_status|19:index_orders_status"),
} as const;

async function commitSchemaAction(
  workspace: ProjectWorkspace,
  input: {
    readonly projectId: ProjectId;
    readonly branchId: BranchId;
    readonly operation: SchemaOperation;
    readonly revisionId: ReturnType<typeof revisionId>;
    readonly message: string;
    readonly createdAt: string;
    readonly updatedAt: string;
  },
) {
  const applied = await workspace.execute({
    kind: "apply-schema-action",
    projectId: input.projectId,
    branchId: input.branchId,
    operation: input.operation,
    updatedAt: input.updatedAt,
  });
  if (!applied.ok) return applied;
  return workspace.execute({
    kind: "create-revision",
    projectId: input.projectId,
    branchId: input.branchId,
    revisionId: input.revisionId,
    message: input.message,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  });
}

async function resolveCommerceDemoConflict(
  workspace: ProjectWorkspace,
  proposal: ReturnType<typeof proposalId>,
  updatedAt: string,
) {
  return workspace.execute({
    kind: "resolve-conflict",
    projectId: commerceProjectIds.project,
    proposalId: proposal,
    resolution: commerceDemoConflict,
    updatedAt,
  });
}

test("open-merge-request stores a directional source into target proposal", async () => {
  const repository = new InMemoryProjectRepository({
    documents: [commerceProjectDocument],
  });
  const workspace = createProjectWorkspace({ repository });
  const opened = await workspace.execute({
    kind: "open-merge-request",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_demo"),
    sourceBranchId: commerceProjectIds.rightBranch,
    targetBranchId: commerceProjectIds.leftBranch,
    title: "reporting -> checkout",
    updatedAt: "2026-08-29T05:00:00.000Z",
  });
  expect(opened).toMatchObject({
    ok: true,
    view: {
      kind: "merge-request",
      sourceBranchName: "reporting",
      targetBranchName: "checkout",
      sourceRevisionId: commerceProjectIds.rightRevision,
      targetRevisionId: commerceProjectIds.leftRevision,
      baseRevisionId: commerceProjectIds.baseRevision,
      sourceHeadMessage: "Add orders_status_idx",
      targetHeadMessage: "Remove orders.status",
      targetToResultDiff: {
        changes: expect.arrayContaining([
          expect.objectContaining({
            kind: "added",
            objectId: commerceIds.orderStatus,
          }),
        ]),
      },
    },
  });
  expect(await repository.load(commerceProjectIds.project)).toMatchObject({
    proposals: {
      [proposalId("proposal_demo")]: {
        title: "reporting -> checkout",
        createdAt: "2026-08-29T05:00:00.000Z",
        sourceBranchId: commerceProjectIds.rightBranch,
        targetBranchId: commerceProjectIds.leftBranch,
        sourceRevisionId: commerceProjectIds.rightRevision,
        targetRevisionId: commerceProjectIds.leftRevision,
        status: "draft",
      },
    },
  });
});

test("open-proposal marks a merge request out of date when a pinned head moves", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  await workspace.execute({
    kind: "open-merge-request",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_stale_head"),
    sourceBranchId: commerceProjectIds.rightBranch,
    targetBranchId: commerceProjectIds.leftBranch,
    title: "reporting -> checkout",
    updatedAt: "2026-08-29T05:00:00.000Z",
  });
  const rendered = postgresSchema.renderSnapshot(
    commerceProjectDocument.revisions[commerceProjectIds.rightRevision]!.snapshot,
  );
  if (!rendered.ok) throw new Error("render");
  const sql = `${rendered.value}\nCREATE INDEX "orders_reporting_idx" ON "public"."orders" ("id");`;
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.rightBranch,
    sql,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T05:01:00.000Z",
  });
  await workspace.execute({
    kind: "create-revision",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.rightBranch,
    revisionId: revisionId("revision_reporting_moved"),
    message: "Index orders by id",
    createdAt: "2026-08-29T05:02:00.000Z",
    updatedAt: "2026-08-29T05:02:00.000Z",
  });
  expect(await workspace.execute({
    kind: "open-proposal",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_stale_head"),
  })).toMatchObject({
    ok: true,
    view: {
      kind: "merge-request",
      status: "out-of-date",
      ready: false,
      sourceRevisionId: commerceProjectIds.rightRevision,
    },
  });
});

test("refresh-proposal re-pins both heads and keeps the proposal id", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  await workspace.execute({
    kind: "open-merge-request",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_refresh"),
    sourceBranchId: commerceProjectIds.rightBranch,
    targetBranchId: commerceProjectIds.leftBranch,
    title: "reporting -> checkout",
    updatedAt: "2026-08-29T05:00:00.000Z",
  });
  const rendered = postgresSchema.renderSnapshot(
    commerceProjectDocument.revisions[commerceProjectIds.rightRevision]!.snapshot,
  );
  if (!rendered.ok) throw new Error("render");
  const sql = `${rendered.value}\nCREATE INDEX "orders_reporting_idx" ON "public"."orders" ("id");`;
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.rightBranch,
    sql,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T05:01:00.000Z",
  });
  await workspace.execute({
    kind: "create-revision",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.rightBranch,
    revisionId: revisionId("revision_reporting_refresh"),
    message: "Index orders by id",
    createdAt: "2026-08-29T05:02:00.000Z",
    updatedAt: "2026-08-29T05:02:00.000Z",
  });
  const refreshed = await workspace.execute({
    kind: "refresh-proposal",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_refresh"),
    updatedAt: "2026-08-29T05:03:00.000Z",
  });
  expect(refreshed).toMatchObject({
    ok: true,
    view: {
      kind: "merge-request",
      proposalId: proposalId("proposal_refresh"),
      sourceRevisionId: revisionId("revision_reporting_refresh"),
      targetRevisionId: commerceProjectIds.leftRevision,
      baseRevisionId: commerceProjectIds.baseRevision,
    },
  });
  if (!refreshed.ok || refreshed.view.kind !== "merge-request") {
    throw new Error("Expected refreshed merge request");
  }
  expect(refreshed.view.status).not.toBe("out-of-date");
  expect(refreshed.view.status).toBe("conflicts");
  const stored = await repository.load(commerceProjectIds.project);
  expect(stored!.proposals[proposalId("proposal_refresh")]).toMatchObject({
    id: proposalId("proposal_refresh"),
    sourceRevisionId: revisionId("revision_reporting_refresh"),
    targetRevisionId: commerceProjectIds.leftRevision,
  });
});

test("refresh-proposal clears stale resolutions and persists conflicts that can be reopened", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  const opened = await workspace.execute({
    kind: "open-merge-request",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_keep_resolutions"),
    sourceBranchId: commerceProjectIds.rightBranch,
    targetBranchId: commerceProjectIds.leftBranch,
    title: "reporting -> checkout",
    updatedAt: "2026-08-29T05:00:00.000Z",
  });
  if (!opened.ok || opened.view.kind !== "merge-request") {
    throw new Error("Expected opened merge request");
  }
  const initialConflictIds = opened.view.conflicts.map((conflict) => conflict.id);
  await resolveCommerceDemoConflict(
    workspace,
    proposalId("proposal_keep_resolutions"),
    "2026-08-29T05:00:30.000Z",
  );
  await commitSchemaAction(workspace, {
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.rightBranch,
    operation: {
      kind: "remove-object",
      objectId: objectId("index_orders_status"),
    },
    revisionId: revisionId("revision_reporting_drop_index"),
    message: "Remove orders_status_idx",
    createdAt: "2026-08-29T05:02:00.000Z",
    updatedAt: "2026-08-29T05:02:00.000Z",
  });
  await commitSchemaAction(workspace, {
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.rightBranch,
    operation: {
      kind: "add-index",
      tableId: commerceIds.orders,
      index: {
        id: objectId("index_orders_status_refreshed"),
        kind: "index",
        namespace: "public",
        name: "orders_status_refreshed_idx",
        parentId: commerceIds.orders,
        columnIds: [commerceIds.orderStatus],
        unique: false,
      },
    },
    revisionId: revisionId("revision_reporting_replacement_index"),
    message: "Add replacement orders status index",
    createdAt: "2026-08-29T05:02:30.000Z",
    updatedAt: "2026-08-29T05:02:30.000Z",
  });
  const refreshed = await workspace.execute({
    kind: "refresh-proposal",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_keep_resolutions"),
    updatedAt: "2026-08-29T05:03:00.000Z",
  });
  expect(refreshed).toMatchObject({
    ok: true,
    view: {
      kind: "merge-request",
      status: "conflicts",
      sourceRevisionId: revisionId("revision_reporting_replacement_index"),
    },
  });
  if (!refreshed.ok || refreshed.view.kind !== "merge-request") {
    throw new Error("Expected refreshed merge request");
  }
  const refreshedConflictIds = refreshed.view.conflicts.map(
    (conflict) => conflict.id,
  );
  expect(refreshedConflictIds).not.toEqual(initialConflictIds);
  expect(refreshedConflictIds).toHaveLength(1);
  const stored = await repository.load(commerceProjectIds.project);
  expect(
    stored!.proposals[proposalId("proposal_keep_resolutions")]?.resolutions,
  ).toEqual([]);

  const reopened = await workspace.execute({
    kind: "open-proposal",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_keep_resolutions"),
  });
  expect(reopened).toMatchObject({
    ok: true,
    view: { kind: "merge-request", status: "conflicts" },
  });
  if (!reopened.ok || reopened.view.kind !== "merge-request") {
    throw new Error("Expected reopened merge request");
  }
  expect(reopened.view.conflicts.map((conflict) => conflict.id)).toEqual(
    refreshedConflictIds,
  );
});

test("refresh-proposal preserves stored review state when semantic re-analysis fails", async () => {
  const engine = createSemanticEngine(objectKindRegistry);
  let failMergeAnalysis = false;
  const failingEngine: SemanticEngine = {
    applyOperation: engine.applyOperation,
    compareSnapshots: engine.compareSnapshots,
    analyzeMerge(input) {
      return failMergeAnalysis
        ? {
            ok: false,
            problems: [{ kind: "missing-object", objectId: commerceIds.orders }],
          }
        : engine.analyzeMerge(input);
    },
  };
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({
    repository,
    semanticEngine: failingEngine,
  });
  const id = proposalId("proposal_failed_refresh");
  await workspace.execute({
    kind: "open-merge-request",
    projectId: commerceProjectIds.project,
    proposalId: id,
    sourceBranchId: commerceProjectIds.rightBranch,
    targetBranchId: commerceProjectIds.leftBranch,
    title: "reporting -> checkout",
    updatedAt: "2026-08-29T05:10:00.000Z",
  });
  await resolveCommerceDemoConflict(
    workspace,
    id,
    "2026-08-29T05:10:30.000Z",
  );
  await commitSchemaAction(workspace, {
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.rightBranch,
    operation: {
      kind: "rename-object",
      objectId: commerceIds.orders,
      name: "purchase_orders",
    },
    revisionId: revisionId("revision_failed_refresh_head"),
    message: "Rename orders",
    createdAt: "2026-08-29T05:11:00.000Z",
    updatedAt: "2026-08-29T05:11:00.000Z",
  });
  const before = await repository.load(commerceProjectIds.project);
  if (!before) throw new Error("Expected stored project before refresh");
  const storedProposal = structuredClone(before.proposals[id]);
  const savesBeforeRefresh = repository.saveCount;
  failMergeAnalysis = true;

  expect(await workspace.execute({
    kind: "refresh-proposal",
    projectId: commerceProjectIds.project,
    proposalId: id,
    updatedAt: "2026-08-29T05:12:00.000Z",
  })).toMatchObject({
    ok: false,
    problems: [{ kind: "semantic-calculation-failed" }],
  });

  const after = await repository.load(commerceProjectIds.project);
  expect(after?.proposals[id]).toEqual(storedProposal);
  expect(after?.updatedAt).toBe(before.updatedAt);
  expect(repository.saveCount).toBe(savesBeforeRefresh);
});

test("finalize-merge rejects an out-of-date proposal without writing a revision", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  await workspace.execute({
    kind: "open-merge-request",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_outdated_finalize"),
    sourceBranchId: commerceProjectIds.rightBranch,
    targetBranchId: commerceProjectIds.leftBranch,
    title: "reporting -> checkout",
    updatedAt: "2026-08-29T05:00:00.000Z",
  });
  await resolveCommerceDemoConflict(
    workspace,
    proposalId("proposal_outdated_finalize"),
    "2026-08-29T05:00:30.000Z",
  );
  const savesBeforeMove = repository.saveCount;
  const rendered = postgresSchema.renderSnapshot(
    commerceProjectDocument.revisions[commerceProjectIds.rightRevision]!.snapshot,
  );
  if (!rendered.ok) throw new Error("render");
  const sql = `${rendered.value}\nCREATE INDEX "orders_reporting_idx" ON "public"."orders" ("id");`;
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.rightBranch,
    sql,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T05:01:00.000Z",
  });
  await workspace.execute({
    kind: "create-revision",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.rightBranch,
    revisionId: revisionId("revision_reporting_outdated"),
    message: "Index orders by id",
    createdAt: "2026-08-29T05:02:00.000Z",
    updatedAt: "2026-08-29T05:02:00.000Z",
  });
  const savesAfterMove = repository.saveCount;
  expect(await workspace.execute({
    kind: "finalize-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_outdated_finalize"),
    message: "Merge schema",
    revisionId: revisionId("revision_outdated"),
    createdAt: "2026-08-29T05:03:00.000Z",
    updatedAt: "2026-08-29T05:03:00.000Z",
  })).toEqual({
    ok: false,
    problems: [{
      kind: "proposal-out-of-date",
      proposalId: proposalId("proposal_outdated_finalize"),
    }],
  });
  expect(repository.saveCount).toBe(savesAfterMove);
  expect(savesAfterMove).toBeGreaterThan(savesBeforeMove);
  expect(
    (await repository.load(commerceProjectIds.project))!.revisions[
      revisionId("revision_outdated")
    ],
  ).toBeUndefined();
});

test("rejects opening a merge request into the same branch", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  expect(await workspace.execute({
    kind: "open-merge-request",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_same"),
    sourceBranchId: commerceProjectIds.leftBranch,
    targetBranchId: commerceProjectIds.leftBranch,
    title: "checkout -> checkout",
    updatedAt: "2026-08-29T05:00:00.000Z",
  })).toEqual({
    ok: false,
    problems: [{
      kind: "same-merge-input",
      branchId: commerceProjectIds.leftBranch,
    }],
  });
  expect(repository.saveCount).toBe(0);
});

test("exposes only matching declared consumer targets for the reviewed project", async () => {
  const repository = new InMemoryProjectRepository();
  const workspace = createProjectWorkspace({
    repository,
    demoProject: commerceProjectDocument,
    consumerInventory: {
      kind: "declared",
      coverage: "incomplete",
      consumers: [
        {
          id: consumerId("consumer_customer_portal"),
          projectId: commerceProjectIds.project,
          displayName: "Checkout API",
          targetObjectIds: [commerceIds.orderStatus, commerceIds.customerName],
          source: { kind: "service-manifest", label: "checkout-api/schema-manifest.yml" },
          lastVerifiedAt: "2026-08-28T00:00:00.000Z",
        },
        {
          id: consumerId("consumer_unrelated_project"),
          projectId: projectId("project_other"),
          displayName: "Unrelated project",
          targetObjectIds: [commerceIds.customerEmail],
          source: { kind: "owner-declaration", label: "Data platform" },
          lastVerifiedAt: "2026-08-28T00:00:00.000Z",
        },
      ],
    },
  });

  await workspace.execute({ kind: "reset-demo" });
  expect(await repository.load(commerceProjectIds.project)).toEqual(
    commerceProjectDocument,
  );
  const reviewed = await workspace.execute({
    kind: "open-merge-request",

    projectId: commerceProjectIds.project,

    proposalId: proposalId("proposal_consumer_impact"),

    sourceBranchId: commerceProjectIds.rightBranch,

    targetBranchId: commerceProjectIds.leftBranch,

    title: "reporting -> checkout",

    updatedAt: "2026-08-28T00:01:00.000Z",
  });

  expect(reviewed).toMatchObject({
    ok: true,
    view: {
      kind: "merge-request",
      ready: false,
      consumerEvidence: {
        kind: "declared",
        coverage: "incomplete",
        consumers: [
          {
            id: consumerId("consumer_customer_portal"),
            targetObjectIds: [commerceIds.orderStatus],
          },
        ],
      },
    },
  });
});

test("retains incomplete declared coverage when no consumer targets are affected", async () => {
  const repository = new InMemoryProjectRepository();
  const workspace = createProjectWorkspace({
    repository,
    demoProject: commerceProjectDocument,
    consumerInventory: {
      kind: "declared",
      coverage: "incomplete",
      consumers: [
        {
          id: consumerId("consumer_unaffected"),
          projectId: commerceProjectIds.project,
          displayName: "Billing service",
          targetObjectIds: [commerceIds.paymentReference],
          source: { kind: "owner-declaration", label: "Billing team" },
          lastVerifiedAt: "2026-08-28T00:00:00.000Z",
        },
      ],
    },
  });

  await workspace.execute({ kind: "reset-demo" });
  expect(await workspace.execute({
    kind: "open-merge-request",

    projectId: commerceProjectIds.project,

    proposalId: proposalId("proposal_no_consumer_impact"),

    sourceBranchId: commerceProjectIds.rightBranch,

    targetBranchId: commerceProjectIds.leftBranch,

    title: "reporting -> checkout",

    updatedAt: "2026-08-28T00:01:00.000Z",
  })).toMatchObject({
    ok: true,
    view: {
      kind: "merge-request",
      ready: false,
      consumerEvidence: {
        kind: "declared",
        coverage: "incomplete",
        consumers: [],
      },
    },
  });
});

test("finalizes a merge by advancing the target and leaving the source unchanged", async () => {
  const repository = new InMemoryProjectRepository();
  let migrationRenderCalls = 0;
  const workspace = createProjectWorkspace({
    repository,
    demoProject: commerceProjectDocument,
    postgresAdapter: {
      ...postgresSchema,
      renderMigration(diff) {
        migrationRenderCalls += 1;
        return postgresSchema.renderMigration(diff);
      },
    },
  });

  expect(await workspace.execute({ kind: "reset-demo" })).toMatchObject({
    ok: true,
    view: { kind: "project-home", projectId: commerceProjectIds.project },
  });
  const analyzed = await workspace.execute({
    kind: "open-merge-request",

    projectId: commerceProjectIds.project,

    proposalId: proposalId("proposal_demo"),

    sourceBranchId: commerceProjectIds.rightBranch,

    targetBranchId: commerceProjectIds.leftBranch,

    title: "reporting -> checkout",

    updatedAt: "2026-08-25T00:03:00.000Z",
  });
  expect(analyzed).toMatchObject({
    ok: true,
    view: {
      kind: "merge-request",
      ready: false,
      conflicts: [
        expect.objectContaining({
          rule: expect.objectContaining({ code: "drop-versus-new-dependency" }),
        }),
      ],
      consumerEvidence: { kind: "unavailable" },
    },
  });

  await workspace.execute({
    kind: "resolve-conflict",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_demo"),
    resolution: {
      kind: "use-right",
      conflictId: conflictId("conflict|26:drop-versus-new-dependency|19:column_order_status|19:index_orders_status"),
    },
    updatedAt: "2026-08-25T00:03:30.000Z",
  });

  const finalized = await workspace.execute({
    kind: "finalize-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_demo"),
    message: "Merge reporting into checkout",
    revisionId: revisionId("revision_merged"),
    createdAt: "2026-08-25T00:04:00.000Z",
    updatedAt: "2026-08-25T00:04:00.000Z",
  });

  expect(finalized).toMatchObject({
    ok: true,
    view: { kind: "merge-request", status: "merged", ready: false },
  });
  const stored = await repository.load(commerceProjectIds.project);
  expect(stored!.branches[commerceProjectIds.leftBranch]!.headRevisionId).toBe(
    revisionId("revision_merged"),
  );
  expect(stored!.branches[commerceProjectIds.rightBranch]!.headRevisionId).toBe(
    commerceProjectIds.rightRevision,
  );
  expect(stored!.branches[commerceProjectIds.mainBranch]!.headRevisionId).toBe(
    commerceProjectIds.baseRevision,
  );
  expect(stored!.branches[branchId("branch_merged")]).toBeUndefined();
  expect(stored!.revisions[revisionId("revision_merged")]).toMatchObject({
    parentIds: [commerceProjectIds.leftRevision, commerceProjectIds.rightRevision],
    message: "Merge reporting into checkout",
    evidence: {
      kind: "merge",
      leftRevisionId: commerceProjectIds.leftRevision,
      rightRevisionId: commerceProjectIds.rightRevision,
    },
  });
  expect(stored!.proposals[proposalId("proposal_demo")]).toMatchObject({
    status: "merged",
    finalizedRevisionId: revisionId("revision_merged"),
  });
  expect(await workspace.execute({
    kind: "open-project",
    projectId: commerceProjectIds.project,
  })).toMatchObject({
    ok: true,
    view: {
      kind: "project-home",
      mergeRequests: [expect.objectContaining({
        id: proposalId("proposal_demo"),
        status: "merged",
        sourceRevisionId: commerceProjectIds.rightRevision,
        targetRevisionId: commerceProjectIds.leftRevision,
        finalizedRevisionId: revisionId("revision_merged"),
      })],
    },
  });
  expect(migrationRenderCalls).toBe(3);

  const renderedSource = postgresSchema.renderSnapshot(
    stored!.revisions[commerceProjectIds.rightRevision]!.snapshot,
  );
  if (!renderedSource.ok) throw new Error("render");
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.rightBranch,
    sql: `${renderedSource.value}\nCREATE INDEX "orders_source_after_merge_idx" ON "public"."orders" ("id");`,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-25T00:05:00.000Z",
  });
  await workspace.execute({
    kind: "create-revision",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.rightBranch,
    revisionId: revisionId("revision_source_after_merge"),
    message: "Index orders after merge",
    createdAt: "2026-08-25T00:05:00.000Z",
    updatedAt: "2026-08-25T00:05:00.000Z",
  });
  const afterSource = await repository.load(commerceProjectIds.project);
  expect(afterSource!.branches[commerceProjectIds.leftBranch]!.headRevisionId).toBe(
    revisionId("revision_merged"),
  );
  expect(afterSource!.branches[commerceProjectIds.rightBranch]!.headRevisionId).toBe(
    revisionId("revision_source_after_merge"),
  );
});

test("pins proposal revisions even when an input branch later moves and saves each mutation once", async () => {
  const repository = new CountingRepository();
  const workspace = createProjectWorkspace({ repository, demoProject: commerceProjectDocument });
  await workspace.execute({ kind: "reset-demo" });
  await workspace.execute({
    kind: "open-merge-request",

    projectId: commerceProjectIds.project,

    proposalId: proposalId("proposal_pinned"),

    sourceBranchId: commerceProjectIds.rightBranch,

    targetBranchId: commerceProjectIds.leftBranch,

    title: "reporting -> checkout",

    updatedAt: "2026-08-25T00:03:00.000Z",
  });
  await commitSchemaAction(workspace, {
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    operation: { kind: "rename-object", objectId: commerceIds.customerName, name: "full_name" },
    revisionId: revisionId("revision_left_moved"),
    message: "Rename customer name to full_name",
    createdAt: "2026-08-25T00:04:00.000Z",
    updatedAt: "2026-08-25T00:04:00.000Z",
  });
  expect(await workspace.execute({
    kind: "open-proposal",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_pinned"),
  })).toMatchObject({
    ok: true,
    view: {
      kind: "merge-request",
      status: "out-of-date",
      ready: false,
      sourceBranchId: commerceProjectIds.rightBranch,
      sourceBranchName: "reporting",
      targetBranchId: commerceProjectIds.leftBranch,
      targetBranchName: "checkout",
      sourceRevisionId: commerceProjectIds.rightRevision,
      targetRevisionId: commerceProjectIds.leftRevision,
    },
  });
  expect(await workspace.execute({
    kind: "finalize-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_pinned"),
    message: "Merge reporting into checkout",
    revisionId: revisionId("revision_pinned_result"),
    createdAt: "2026-08-25T00:05:00.000Z",
    updatedAt: "2026-08-25T00:05:00.000Z",
  })).toEqual({
    ok: false,
    problems: [{
      kind: "proposal-out-of-date",
      proposalId: proposalId("proposal_pinned"),
    }],
  });
  expect(repository.saveCount).toBe(3);
  const stored = await repository.load(commerceProjectIds.project);
  expect(stored?.revisions[revisionId("revision_pinned_result")]).toBeUndefined();
  expect(stored?.branches[commerceProjectIds.leftBranch]?.headRevisionId).toBe(
    revisionId("revision_left_moved"),
  );
  expect(stored?.proposals[proposalId("proposal_pinned")]).toMatchObject({
    status: "draft",
    sourceRevisionId: commerceProjectIds.rightRevision,
    targetRevisionId: commerceProjectIds.leftRevision,
  });
});

test("project home branch rows do not share records with storage", async () => {
  const repository = new InMemoryProjectRepository({
    documents: [commerceProjectDocument],
  });
  const workspace = createProjectWorkspace({ repository });
  const opened = await workspace.execute({
    kind: "open-project",
    projectId: commerceProjectIds.project,
  });
  if (!opened.ok || opened.view.kind !== "project-home") {
    throw new Error("Expected project-home view");
  }
  const left = opened.view.branches.find(
    ({ id }) => id === commerceProjectIds.leftBranch,
  );
  expect(left).toMatchObject({
    id: commerceProjectIds.leftBranch,
    headRevisionId: commerceProjectIds.leftRevision,
    headMessage: "Remove orders.status",
  });
  (left as { headMessage: string }).headMessage = "mutated";

  const reopened = await workspace.execute({
    kind: "open-project",
    projectId: commerceProjectIds.project,
  });
  if (!reopened.ok || reopened.view.kind !== "project-home") {
    throw new Error("Expected reopened project-home view");
  }
  expect(reopened.view.branches.find(
    ({ id }) => id === commerceProjectIds.leftBranch,
  )?.headMessage).toBe("Remove orders.status");
});

test("reset demo views cannot corrupt the reusable canonical demo snapshot", async () => {
  const demoProject = structuredClone(commerceProjectDocument);
  const repository = new InMemoryProjectRepository();
  const workspace = createProjectWorkspace({ repository, demoProject });
  const first = await workspace.execute({ kind: "reset-demo" });
  if (!first.ok || first.view.kind !== "project-home") {
    throw new Error("Expected first demo reset");
  }
  const left = first.view.branches.find(
    ({ id }) => id === commerceProjectIds.leftBranch,
  );
  (left as { name: string }).name = "mutated";

  const second = await workspace.execute({ kind: "reset-demo" });
  expect(second).toMatchObject({ ok: true, view: { kind: "project-home" } });
  if (!second.ok || second.view.kind !== "project-home") {
    throw new Error("Expected second demo reset");
  }
  expect(second.view.branches.find(
    ({ id }) => id === commerceProjectIds.leftBranch,
  )?.name).toBe("checkout");
  const stored = await repository.load(commerceProjectIds.project);
  expect(stored).toEqual(commerceProjectDocument);
  expect(await validateProjectDocumentIntegrity(stored)).toMatchObject({ ok: true });
});

test("compares branch intent from the exact merge base after a branch head moves without saving", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  const movedRevisionId = revisionId("revision_compare_left_moved");
  await commitSchemaAction(workspace, {
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    operation: {
      kind: "rename-object",
      objectId: commerceIds.customerName,
      name: "full_name",
    },
    revisionId: movedRevisionId,
    message: "Rename customer name to full_name",
    createdAt: "2026-08-25T00:04:00.000Z",
    updatedAt: "2026-08-25T00:04:00.000Z",
  });
  expect(repository.saveCount).toBe(1);

  expect(await workspace.execute({
    kind: "compare-branches",
    projectId: commerceProjectIds.project,
    firstBranchId: commerceProjectIds.leftBranch,
    secondBranchId: commerceProjectIds.rightBranch,
  })).toMatchObject({
    ok: true,
    view: {
      kind: "branch-comparison",
      baseRevisionId: commerceProjectIds.baseRevision,
      comparisonBasis: "unique-shared-ancestor",
      first: {
        branchId: commerceProjectIds.leftBranch,
        branchName: "checkout",
        revisionId: movedRevisionId,
      },
      second: {
        branchId: commerceProjectIds.rightBranch,
        branchName: "reporting",
        revisionId: commerceProjectIds.rightRevision,
      },
      ancestorToFirstDiff: {
        changes: expect.arrayContaining([
          expect.objectContaining({ kind: "renamed", objectId: commerceIds.customerName }),
          expect.objectContaining({ kind: "removed", objectId: commerceIds.orderStatus }),
        ]),
      },
      ancestorToSecondDiff: {
        changes: [expect.objectContaining({ kind: "added" })],
      },
    },
  });
  expect(repository.saveCount).toBe(1);
});

test("returns structured no-write failures for invalid branch comparison inputs", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  expect(await workspace.execute({
    kind: "compare-branches",
    projectId: commerceProjectIds.project,
    firstBranchId: commerceProjectIds.leftBranch,
    secondBranchId: commerceProjectIds.leftBranch,
  })).toEqual({
    ok: false,
    problems: [{
      kind: "same-merge-input",
      branchId: commerceProjectIds.leftBranch,
    }],
  });
  expect(repository.saveCount).toBe(0);
});

test("a failed save leaves the durable project untouched", async () => {
  const repository = new InMemoryProjectRepository({
    documents: [commerceProjectDocument],
    failures: [{ operation: "save", call: 1, reason: "disk-full" }],
  });
  const workspace = createProjectWorkspace({ repository });
  const result = await workspace.execute({
    kind: "create-branch",
    projectId: commerceProjectIds.project,
    branchId: branchId("branch_will_not_persist"),
    branchName: "will-not-persist",
    fromRevisionId: commerceProjectIds.baseRevision,
    updatedAt: "2026-08-25T00:03:00.000Z",
  });

  expect(result).toEqual({
    ok: false,
    problems: [{ kind: "persistence-problem", operation: "save", reason: "disk-full" }],
  });
  const stored = await repository.load(commerceProjectIds.project);
  expect(stored).toEqual(commerceProjectDocument);
});

test("rejects duplicate branch names before saving", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  const result = await workspace.execute({
    kind: "create-branch",
    projectId: commerceProjectIds.project,
    branchId: branchId("branch_duplicate_name"),
    branchName: "main",
    fromRevisionId: commerceProjectIds.baseRevision,
    updatedAt: "2026-08-25T00:03:00.000Z",
  });

  expect(result).toEqual({
    ok: false,
    problems: [{ kind: "duplicate-branch-name", name: "main" }],
  });
  expect(repository.saveCount).toBe(0);
});

test("persists valid resolutions and rejects duplicate or stale ones without saving", async () => {
  const scenario = proofScenarios.find(
    (candidate) => candidate.kind === "merge" && candidate.name.startsWith("competing edits"),
  );
  if (!scenario || scenario.kind !== "merge" || !scenario.resolutions?.[0]) {
    throw new Error("Missing conflict fixture");
  }
  const repository = new CountingRepository();
  const workspace = createProjectWorkspace({
    repository,
    demoProject: commerceProofProjectDocument,
  });
  await workspace.execute({ kind: "reset-demo" });
  const analyzed = await workspace.execute({
    kind: "open-merge-request",

    projectId: commerceProjectIds.project,

    proposalId: proposalId("proposal_conflict"),

    sourceBranchId: scenario.pins.right.branchId,

    targetBranchId: scenario.pins.left.branchId,

    title: `${scenario.pins.right.branchName} -> ${scenario.pins.left.branchName}`,

    updatedAt: "2026-08-25T01:00:00.000Z",
  });
  expect(analyzed).toMatchObject({ ok: true, view: { kind: "merge-request", ready: false } });
  const home = await workspace.execute({
    kind: "open-project",
    projectId: commerceProjectIds.project,
  });
  expect(home).toMatchObject({
    ok: true,
    view: {
      kind: "project-home",
      mergeRequests: [{
        id: proposalId("proposal_conflict"),
        status: "conflicts",
        conflictCount: 1,
        sourceRevisionId: scenario.pins.right.revisionId,
        targetRevisionId: scenario.pins.left.revisionId,
      }],
    },
  });
  if (!home.ok || home.view.kind !== "project-home") {
    throw new Error("Expected project home");
  }
  expect(home.view.mergeRequests[0]).not.toHaveProperty("finalizedRevisionId");

  const resolved = await workspace.execute({
    kind: "resolve-conflict",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_conflict"),
    resolution: scenario.resolutions[0],
    updatedAt: "2026-08-25T01:01:00.000Z",
  });
  expect(resolved).toMatchObject({ ok: true, view: { kind: "merge-request", ready: true } });
  expect(
    (await repository.load(commerceProjectIds.project))?.proposals[
      proposalId("proposal_conflict")
    ]?.resolutions,
  ).toEqual(scenario.resolutions);
  const reloaded = createProjectWorkspace({ repository });
  expect(await reloaded.execute({
    kind: "open-proposal",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_conflict"),
  })).toMatchObject({
    ok: true,
    view: {
      kind: "merge-request",
      ready: true,
      proposal: { resolutions: scenario.resolutions },
    },
  });
  const duplicate = await workspace.execute({
    kind: "resolve-conflict",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_conflict"),
    resolution: scenario.resolutions[0],
    updatedAt: "2026-08-25T01:02:00.000Z",
  });
  expect(duplicate).toMatchObject({
    ok: false,
    problems: [{ kind: "stale-or-duplicate-resolution" }],
  });
  expect(repository.saveCount).toBe(3);
});

test("conflict resolution and finalization preserve pinned input snapshot bytes", async () => {
  const scenario = proofScenarios.find(
    (candidate) =>
      candidate.kind === "merge" &&
      candidate.name.startsWith("drop opposed by a new dependency"),
  );
  if (!scenario || scenario.kind !== "merge" || !scenario.resolutions?.[0]) {
    throw new Error("Missing finalizable conflict fixture");
  }
  const repository = new CountingRepository();
  const workspace = createProjectWorkspace({
    repository,
    demoProject: commerceProofProjectDocument,
  });
  await workspace.execute({ kind: "reset-demo" });
  const before = await repository.load(commerceProjectIds.project);
  if (!before) throw new Error("Missing conflict project before review");
  const inputRevisionIds = [
    scenario.pins.baseRevisionId,
    scenario.pins.left.revisionId,
    scenario.pins.right.revisionId,
  ] as const;
  const inputSnapshotBytes = Object.fromEntries(
    inputRevisionIds.map((id) => [
      id,
      JSON.stringify(before.revisions[id]!.snapshot),
    ]),
  );

  expect(await workspace.execute({
    kind: "open-merge-request",

    projectId: commerceProjectIds.project,

    proposalId: proposalId("proposal_immutable_conflict"),

    sourceBranchId: scenario.pins.right.branchId,

    targetBranchId: scenario.pins.left.branchId,

    title: `${scenario.pins.right.branchName} -> ${scenario.pins.left.branchName}`,

    updatedAt: "2026-08-25T01:10:00.000Z",
  })).toMatchObject({ ok: true, view: { kind: "merge-request", ready: false } });
  expect(await workspace.execute({
    kind: "resolve-conflict",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_immutable_conflict"),
    resolution: scenario.resolutions[0],
    updatedAt: "2026-08-25T01:11:00.000Z",
  })).toMatchObject({ ok: true, view: { kind: "merge-request", ready: true } });
  expect(await workspace.execute({
    kind: "finalize-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_immutable_conflict"),
    message: "Merge schema",
    revisionId: revisionId("revision_immutable_conflict"),
    createdAt: "2026-08-25T01:12:00.000Z",
    updatedAt: "2026-08-25T01:12:00.000Z",
  })).toMatchObject({ ok: true, view: { kind: "merge-request", status: "merged" } });

  const after = await repository.load(commerceProjectIds.project);
  expect(after?.branches[scenario.pins.left.branchId]?.headRevisionId).toBe(
    revisionId("revision_immutable_conflict"),
  );
  expect(after?.branches[scenario.pins.right.branchId]?.headRevisionId).toBe(
    scenario.pins.right.revisionId,
  );
  for (const id of inputRevisionIds) {
    expect(JSON.stringify(after?.revisions[id]?.snapshot)).toBe(
      inputSnapshotBytes[id],
    );
  }
});

test("blocks unresolved finalization without saving", async () => {
  const scenario = proofScenarios.find(
    (candidate) => candidate.kind === "merge" && candidate.name.startsWith("competing edits"),
  );
  if (!scenario || scenario.kind !== "merge") throw new Error("Missing conflict fixture");
  const repository = new CountingRepository();
  const workspace = createProjectWorkspace({ repository, demoProject: commerceProofProjectDocument });
  await workspace.execute({ kind: "reset-demo" });
  await workspace.execute({
    kind: "open-merge-request",

    projectId: commerceProjectIds.project,

    proposalId: proposalId("proposal_unresolved"),

    sourceBranchId: scenario.pins.right.branchId,

    targetBranchId: scenario.pins.left.branchId,

    title: `${scenario.pins.right.branchName} -> ${scenario.pins.left.branchName}`,

    updatedAt: "2026-08-25T01:00:00.000Z",
  });
  const result = await workspace.execute({
    kind: "finalize-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_unresolved"),
    message: "Merge schema",
    revisionId: revisionId("revision_blocked"),
    createdAt: "2026-08-25T01:01:00.000Z",
    updatedAt: "2026-08-25T01:01:00.000Z",
  });
  expect(result).toMatchObject({
    ok: false,
    problems: [{ kind: "unresolved-merge-conflicts" }],
  });
  expect(repository.saveCount).toBe(2);
});

test("exports canonical project JSON and imports it with identical history and identities", async () => {
  const first = createProjectWorkspace({
    repository: new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  });
  const exported = await first.execute({
    kind: "export-project-json",
    projectId: commerceProjectIds.project,
  });
  expect(exported).toMatchObject({ ok: true, view: { kind: "export", format: "project-json" } });
  if (!exported.ok || exported.view.kind !== "export") throw new Error("Expected export");
  expect(Object.keys(exported.view).sort()).toEqual([
    "format",
    "kind",
    "projectId",
    "value",
  ]);

  const secondRepository = new InMemoryProjectRepository();
  const second = createProjectWorkspace({ repository: secondRepository });
  expect(await second.execute({ kind: "import-project-json", json: exported.view.value })).toMatchObject({ ok: true });
  expect(await secondRepository.load(commerceProjectIds.project)).toEqual(
    commerceProjectDocument,
  );
});

test("resolve-identity-question records a pairing in the buffer without creating a revision", async () => {
  const repository = new InMemoryProjectRepository({
    documents: [commerceProjectDocument],
  });
  const workspace = createProjectWorkspace({ repository });
  const sql = (await checkoutWorkingSql()).replaceAll('"customers"', '"clients"');
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    sql,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T04:10:00.000Z",
  });
  const decision = {
    kind: "pair-as-rename" as const,
    establishedObjectId: commerceIds.customers,
    establishedAddress: ["public", "customers"],
    candidateAddress: ["public", "clients"],
    objectKind: "table" as const,
  };
  const resolved = await workspace.execute({
    kind: "resolve-identity-question",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    decision,
    updatedAt: "2026-08-29T04:10:01.000Z",
  });
  expect(resolved).toMatchObject({
    ok: true,
    view: {
      kind: "workbench",
      analysis: {
        state: "valid-working-changes",
        identityQuestions: [],
        workingChanges: {
          changes: expect.arrayContaining([
            expect.objectContaining({
              kind: "renamed",
              objectId: commerceIds.customers,
            }),
          ]),
        },
      },
    },
  });
  expect(
    Object.keys((await repository.load(commerceProjectIds.project))!.revisions),
  ).toEqual(Object.keys(commerceProjectDocument.revisions));
  expect(
    await repository.loadWorkingBuffer(
      commerceProjectIds.project,
      commerceProjectIds.leftBranch,
    ),
  ).toMatchObject({ sql, identityDecisions: [decision] });
});

test("runs the import, branch, operation, compare, merge, finalize, and SQL export journey", async () => {
  const repository = new CountingRepository();
  const workspace = createProjectWorkspace({ repository });
  const project = commerceProjectIds.project;
  const base = revisionId("journey_base");
  const main = branchId("journey_main");
  const imported = await workspace.execute({
    kind: "import-sql",
    projectId: project,
    projectName: "Journey",
    sql: 'CREATE TABLE public.items (id uuid PRIMARY KEY, name text NOT NULL);',
    objectIds: [
      objectId("journey_table_items"),
      objectId("journey_column_id"),
      objectId("journey_column_name"),
      objectId("journey_pk_items"),
    ],
    revisionId: base,
    branchId: main,
    branchName: "main",
    createdAt: "2026-08-25T02:00:00.000Z",
    updatedAt: "2026-08-25T02:00:00.000Z",
  });
  expect(imported).toMatchObject({ ok: true, view: { kind: "project-home" } });
  expect(await workspace.execute({ kind: "list-projects" })).toMatchObject({
    ok: true,
    view: { kind: "project-list", projects: [{ id: project, name: "Journey" }] },
  });
  expect(await workspace.execute({ kind: "open-project", projectId: project })).toMatchObject({
    ok: true,
    view: { kind: "project-home", projectId: project },
  });

  const leftBranch = branchId("journey_left");
  const rightBranch = branchId("journey_right");
  await workspace.execute({
    kind: "create-branch",
    projectId: project,
    branchId: leftBranch,
    branchName: "descriptive-names",
    fromRevisionId: base,
    updatedAt: "2026-08-25T02:01:00.000Z",
  });
  await workspace.execute({
    kind: "create-branch",
    projectId: project,
    branchId: rightBranch,
    branchName: "query-speed",
    fromRevisionId: base,
    updatedAt: "2026-08-25T02:02:00.000Z",
  });
  const leftRevision = revisionId("journey_left_revision");
  const rightRevision = revisionId("journey_right_revision");
  await commitSchemaAction(workspace, {
    projectId: project,
    branchId: leftBranch,
    operation: {
      kind: "rename-object",
      objectId: objectId("journey_column_name"),
      name: "display_name",
    },
    revisionId: leftRevision,
    message: "Rename items.name to display_name",
    createdAt: "2026-08-25T02:03:00.000Z",
    updatedAt: "2026-08-25T02:03:00.000Z",
  });
  await commitSchemaAction(workspace, {
    projectId: project,
    branchId: rightBranch,
    operation: {
      kind: "add-index",
      tableId: objectId("journey_table_items"),
      index: {
        id: objectId("journey_index_name"),
        kind: "index",
        namespace: "public",
        name: "items_name_idx",
        parentId: objectId("journey_table_items"),
        columnIds: [objectId("journey_column_name")],
        unique: false,
      },
    },
    revisionId: rightRevision,
    message: "Add items_name_idx",
    createdAt: "2026-08-25T02:04:00.000Z",
    updatedAt: "2026-08-25T02:04:00.000Z",
  });
  expect(await workspace.execute({
    kind: "compare",
    projectId: project,
    baseRevisionId: base,
    targetRevisionId: leftRevision,
  })).toMatchObject({ ok: true, view: { kind: "compare", diff: { changes: [{ kind: "renamed" }] } } });

  await workspace.execute({
    kind: "open-merge-request",

    projectId: project,

    proposalId: proposalId("journey_proposal"),

    sourceBranchId: rightBranch,

    targetBranchId: leftBranch,

    title: "query-speed -> descriptive-names",

    updatedAt: "2026-08-25T02:05:00.000Z",
  });
  const mergedRevision = revisionId("journey_merged_revision");
  expect(await workspace.execute({
    kind: "finalize-merge",
    projectId: project,
    proposalId: proposalId("journey_proposal"),
    message: "Merge query-speed into descriptive-names",
    revisionId: mergedRevision,
    createdAt: "2026-08-25T02:06:00.000Z",
    updatedAt: "2026-08-25T02:06:00.000Z",
  })).toMatchObject({ ok: true, view: { kind: "merge-request", status: "merged" } });
  expect(await workspace.execute({
    kind: "prepare-migration-export",
    projectId: project,
    fromRevisionId: leftRevision,
    toRevisionId: mergedRevision,
  })).toMatchObject({
    ok: true,
    view: {
      kind: "export",
      format: "migration-sql",
      fromRevisionId: leftRevision,
      toRevisionId: mergedRevision,
      sourceBranchId: leftBranch,
      sourceBranchName: "descriptive-names",
      targetBranchId: leftBranch,
      targetBranchName: "descriptive-names",
    },
  });
  expect(repository.saveCount).toBe(7);
});

test("rejects malformed portable JSON without writing", async () => {
  const repository = new CountingRepository();
  const workspace = createProjectWorkspace({ repository });
  const result = await workspace.execute({
    kind: "import-project-json",
    json: '{"formatVersion":1,"name":"missing everything else"}',
  });
  expect(result).toMatchObject({
    ok: false,
    problems: [{ kind: "project-import-failed" }],
  });
  expect(repository.saveCount).toBe(0);
});

test("rejects forged operation evidence without replacing the stored project", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  const forged = structuredClone(commerceProjectDocument);
  const operationRevision = forged.revisions[commerceProjectIds.leftRevision]!;
  if (operationRevision.evidence.kind !== "operation") {
    throw new Error("Expected operation revision fixture");
  }
  (operationRevision.evidence as any).operation = {
    kind: "rename-object",
    objectId: commerceIds.customerEmail,
    name: "forged_email_address",
  };

  expect(await workspace.execute({
    kind: "import-project-json",
    json: JSON.stringify(forged),
  })).toMatchObject({
    ok: false,
    problems: [{
      kind: "project-import-failed",
      problems: [{
        kind: "invalid-stored-operation-revision",
        revisionId: commerceProjectIds.leftRevision,
        reason: "snapshot-mismatch",
      }],
    }],
  });
  expect(repository.saveCount).toBe(0);
  expect(await repository.load(commerceProjectIds.project)).toEqual(
    commerceProjectDocument,
  );
});

test("rejects forged finalized provenance during project import without writing", async () => {
  const sourceRepository = new InMemoryProjectRepository();
  const source = createProjectWorkspace({
    repository: sourceRepository,
    demoProject: commerceProjectDocument,
  });
  await source.execute({ kind: "reset-demo" });
  await source.execute({
    kind: "open-merge-request",

    projectId: commerceProjectIds.project,

    proposalId: proposalId("proposal_forged"),

    sourceBranchId: commerceProjectIds.rightBranch,

    targetBranchId: commerceProjectIds.leftBranch,

    title: "reporting -> checkout",

    updatedAt: "2026-08-25T02:10:00.000Z",
  });
  await resolveCommerceDemoConflict(
    source,
    proposalId("proposal_forged"),
    "2026-08-25T02:10:30.000Z",
  );
  const finalizedRevisionId = revisionId("revision_forged");
  await source.execute({
    kind: "finalize-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_forged"),
    message: "Merge schema",
    revisionId: finalizedRevisionId,
    createdAt: "2026-08-25T02:11:00.000Z",
    updatedAt: "2026-08-25T02:11:00.000Z",
  });
  const forged = await sourceRepository.load(commerceProjectIds.project);
  if (!forged) throw new Error("Expected finalized source project");
  (forged.revisions[finalizedRevisionId] as any).snapshot = structuredClone(
    forged.revisions[commerceProjectIds.leftRevision]!.snapshot,
  );

  const targetRepository = new CountingRepository();
  const target = createProjectWorkspace({ repository: targetRepository });
  expect(await target.execute({
    kind: "import-project-json",
    json: JSON.stringify(forged),
  })).toMatchObject({
    ok: false,
    problems: [{
      kind: "project-import-failed",
      problems: [{
        kind: "invalid-stored-proposal",
        proposalId: proposalId("proposal_forged"),
        reason: "finalized-snapshot-mismatch",
      }],
    }],
  });
  expect(targetRepository.saveCount).toBe(0);
  expect(await targetRepository.list()).toEqual([]);
});

test("rejects unused object IDs during SQL import without writing", async () => {
  const repository = new CountingRepository();
  const workspace = createProjectWorkspace({ repository });
  expect(await workspace.execute({
    kind: "import-sql",
    projectId: commerceProjectIds.project,
    projectName: "Unused IDs",
    sql: "CREATE TABLE public.items (id uuid PRIMARY KEY);",
    objectIds: [
      objectId("unused_ids_table"),
      objectId("unused_ids_column"),
      objectId("unused_ids_primary_key"),
      objectId("unused_ids_extra"),
    ],
    revisionId: revisionId("unused_ids_revision"),
    branchId: branchId("unused_ids_branch"),
    branchName: "main",
    createdAt: "2026-08-25T02:12:00.000Z",
    updatedAt: "2026-08-25T02:12:00.000Z",
  })).toEqual({
    ok: false,
    problems: [{ kind: "unused-object-ids", supplied: 4, used: 3 }],
  });
  expect(repository.saveCount).toBe(0);
  expect(await repository.list()).toEqual([]);
});

test("unsupported SQL creates no project document or saved project entry", async () => {
  const repository = new CountingRepository();
  const workspace = createProjectWorkspace({ repository });

  expect(await workspace.execute({
    kind: "import-sql",
    projectId: projectId("unsupported_sql_project"),
    projectName: "Unsupported SQL",
    sql: "CREATE VIEW public.active_items AS SELECT 1;",
    objectIds: [],
    revisionId: revisionId("unsupported_sql_revision"),
    branchId: branchId("unsupported_sql_branch"),
    branchName: "main",
    createdAt: "2026-08-25T02:12:30.000Z",
    updatedAt: "2026-08-25T02:12:30.000Z",
  })).toMatchObject({
    ok: false,
    problems: [{
      kind: "sql-import-failed",
      problems: [{
        kind: "unsupported-construct",
        construct: "ViewStmt",
      }],
    }],
  });
  expect(repository.saveCount).toBe(0);
  expect(await repository.list()).toEqual([]);
  expect(await workspace.execute({ kind: "list-projects" })).toEqual({
    ok: true,
    view: { kind: "project-list", projects: [] },
  });
});

test("imports supported SQL with an injected object ID factory", async () => {
  const repository = new CountingRepository();
  let calls = 0;
  const workspace = createProjectWorkspace({
    repository,
    nextObjectId: () => objectId(`factory_object_${++calls}`),
  });
  const project = projectId("factory_import_project");
  const revision = revisionId("factory_import_revision");

  expect(await workspace.execute({
    kind: "import-sql",
    projectId: project,
    projectName: "Factory import",
    sql: "CREATE TABLE public.items (id uuid PRIMARY KEY);",
    revisionId: revision,
    branchId: branchId("factory_import_branch"),
    branchName: "main",
    createdAt: "2026-08-25T02:13:00.000Z",
    updatedAt: "2026-08-25T02:13:00.000Z",
  })).toMatchObject({ ok: true, view: { kind: "project-home", projectId: project } });
  expect(calls).toBe(3);
  expect(Object.keys((await repository.load(project))!.revisions[revision]!
    .snapshot.objects)).toEqual([
      "factory_object_1",
      "factory_object_2",
      "factory_object_3",
    ]);
  expect(repository.saveCount).toBe(1);
});

test("rejects duplicate IDs from the injected factory without writing", async () => {
  const repository = new CountingRepository();
  const duplicate = objectId("factory_duplicate");
  const workspace = createProjectWorkspace({
    repository,
    nextObjectId: () => duplicate,
  });

  expect(await workspace.execute({
    kind: "import-sql",
    projectId: projectId("factory_duplicate_project"),
    projectName: "Duplicate factory",
    sql: "CREATE TABLE public.items (id uuid PRIMARY KEY);",
    revisionId: revisionId("factory_duplicate_revision"),
    branchId: branchId("factory_duplicate_branch"),
    branchName: "main",
    createdAt: "2026-08-25T02:14:00.000Z",
    updatedAt: "2026-08-25T02:14:00.000Z",
  })).toMatchObject({
    ok: false,
    problems: [{
      kind: "sql-import-failed",
      problems: [{
        kind: "invalid-imported-schema",
        problems: [{ kind: "duplicate-object-identity", objectId: duplicate }],
      }],
    }],
  });
  expect(repository.saveCount).toBe(0);
});

test("returns structured no-write failures for a missing or throwing object ID factory", async () => {
  const command = {
    kind: "import-sql",
    projectId: projectId("factory_missing_project"),
    projectName: "Missing factory",
    sql: "CREATE TABLE public.items (id uuid PRIMARY KEY);",
    revisionId: revisionId("factory_missing_revision"),
    branchId: branchId("factory_missing_branch"),
    branchName: "main",
    createdAt: "2026-08-25T02:15:00.000Z",
    updatedAt: "2026-08-25T02:15:00.000Z",
  } as const;
  const missingRepository = new CountingRepository();
  const missing = createProjectWorkspace({ repository: missingRepository });
  expect(await missing.execute(command)).toEqual({
    ok: false,
    problems: [{ kind: "object-id-factory-unavailable" }],
  });
  expect(missingRepository.saveCount).toBe(0);

  const throwingRepository = new CountingRepository();
  const throwing = createProjectWorkspace({
    repository: throwingRepository,
    nextObjectId() {
      throw new Error("entropy unavailable");
    },
  });
  await expect(throwing.execute({
    ...command,
    projectId: projectId("factory_throwing_project"),
  })).resolves.toEqual({
    ok: false,
    problems: [{ kind: "object-id-factory-failed" }],
  });
  expect(throwingRepository.saveCount).toBe(0);
});

test("resumes a persisted draft from exact pins and stored resolutions after reload", async () => {
  const repository = new CountingRepository();
  const first = createProjectWorkspace({ repository, demoProject: commerceProjectDocument });
  await first.execute({ kind: "reset-demo" });
  await first.execute({
    kind: "open-merge-request",

    projectId: commerceProjectIds.project,

    proposalId: proposalId("proposal_resumable"),

    sourceBranchId: commerceProjectIds.rightBranch,

    targetBranchId: commerceProjectIds.leftBranch,

    title: "reporting -> checkout",

    updatedAt: "2026-08-25T03:00:00.000Z",
  });

  const reloaded = createProjectWorkspace({ repository });
  expect(await reloaded.execute({
    kind: "open-proposal",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_resumable"),
  })).toMatchObject({
    ok: true,
    view: {
      kind: "merge-request",
      baseRevisionId: commerceProjectIds.baseRevision,
      sourceRevisionId: commerceProjectIds.rightRevision,
      targetRevisionId: commerceProjectIds.leftRevision,
      sourceBranchId: commerceProjectIds.rightBranch,
      sourceBranchName: "reporting",
      targetBranchId: commerceProjectIds.leftBranch,
      targetBranchName: "checkout",
      conflicts: [expect.objectContaining({ rule: expect.objectContaining({ code: "drop-versus-new-dependency" }) })],
      ready: false,
    },
  });
  expect(await reloaded.execute({
    kind: "open-project",
    projectId: commerceProjectIds.project,
  })).toMatchObject({
    ok: true,
    view: {
      kind: "project-home",
      mergeRequests: [{
        id: proposalId("proposal_resumable"),
        status: "conflicts",
        conflictCount: 1,
        sourceBranchName: "reporting",
        targetBranchName: "checkout",
        title: "reporting -> checkout",
      }],
    },
  });
  const exported = await first.execute({
    kind: "export-project-json",
    projectId: commerceProjectIds.project,
  });
  if (!exported.ok || exported.view.kind !== "export") {
    throw new Error("Expected portable project export");
  }
  const importedRepository = new InMemoryProjectRepository();
  const imported = createProjectWorkspace({ repository: importedRepository });
  expect(await imported.execute({
    kind: "import-project-json",
    json: exported.view.value,
  })).toMatchObject({ ok: true });
  expect(await imported.execute({
    kind: "open-proposal",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_resumable"),
  })).toMatchObject({
    ok: true,
    view: {
      sourceBranchId: commerceProjectIds.rightBranch,
      sourceBranchName: "reporting",
      targetBranchId: commerceProjectIds.leftBranch,
      targetBranchName: "checkout",
    },
  });
  expect(repository.saveCount).toBe(2);
});

test("restricts SQL exports to finalized provenance and pinned parent paths", async () => {
  const repository = new CountingRepository();
  const workspace = createProjectWorkspace({ repository, demoProject: commerceProjectDocument });
  await workspace.execute({ kind: "reset-demo" });
  expect(await workspace.execute({
    kind: "prepare-schema-export",
    projectId: commerceProjectIds.project,
    revisionId: commerceProjectIds.leftRevision,
  })).toMatchObject({
    ok: true,
    view: {
      kind: "export",
      format: "schema-sql",
      revisionId: commerceProjectIds.leftRevision,
      branchId: commerceProjectIds.leftBranch,
      branchName: "checkout",
    },
  });
  await workspace.execute({
    kind: "open-merge-request",

    projectId: commerceProjectIds.project,

    proposalId: proposalId("proposal_export_provenance"),

    sourceBranchId: commerceProjectIds.rightBranch,

    targetBranchId: commerceProjectIds.leftBranch,

    title: "reporting -> checkout",

    updatedAt: "2026-08-25T03:00:00.000Z",
  });
  await resolveCommerceDemoConflict(
    workspace,
    proposalId("proposal_export_provenance"),
    "2026-08-25T03:00:30.000Z",
  );
  const resultRevisionId = revisionId("revision_export_provenance");
  await workspace.execute({
    kind: "finalize-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_export_provenance"),
    message: "Merge schema",
    revisionId: resultRevisionId,
    createdAt: "2026-08-25T03:01:00.000Z",
    updatedAt: "2026-08-25T03:01:00.000Z",
  });
  await workspace.execute({
    kind: "create-branch",
    projectId: commerceProjectIds.project,
    branchId: branchId("branch_export_alias"),
    branchName: "ambiguous-alias",
    fromRevisionId: resultRevisionId,
    updatedAt: "2026-08-25T03:02:00.000Z",
  });
  expect(await workspace.execute({
    kind: "prepare-schema-export",
    projectId: commerceProjectIds.project,
    revisionId: resultRevisionId,
  })).toMatchObject({
    ok: true,
    view: {
      kind: "export",
      format: "schema-sql",
      revisionId: resultRevisionId,
      branchId: commerceProjectIds.leftBranch,
      branchName: "checkout",
    },
  });
  expect(await workspace.execute({
    kind: "prepare-migration-export",
    projectId: commerceProjectIds.project,
    fromRevisionId: commerceProjectIds.rightRevision,
    toRevisionId: resultRevisionId,
  })).toMatchObject({
    ok: true,
    view: {
      kind: "export",
      format: "migration-sql",
      fromRevisionId: commerceProjectIds.rightRevision,
      toRevisionId: resultRevisionId,
      sourceBranchId: commerceProjectIds.rightBranch,
      sourceBranchName: "reporting",
      targetBranchId: commerceProjectIds.leftBranch,
      targetBranchName: "checkout",
    },
  });
  expect(await workspace.execute({
    kind: "prepare-migration-export",
    projectId: commerceProjectIds.project,
    fromRevisionId: commerceProjectIds.baseRevision,
    toRevisionId: resultRevisionId,
  })).toEqual({
    ok: false,
    problems: [{
      kind: "migration-source-not-pinned-parent",
      fromRevisionId: commerceProjectIds.baseRevision,
      toRevisionId: resultRevisionId,
      allowedRevisionIds: [
        commerceProjectIds.leftRevision,
        commerceProjectIds.rightRevision,
      ],
    }],
  });
  expect(repository.saveCount).toBe(5);
});

test("duplicate result branch names and genuinely stale resolutions never save", async () => {
  const autoRepository = new CountingRepository();
  const auto = createProjectWorkspace({
    repository: autoRepository,
    demoProject: commerceProjectDocument,
  });
  await auto.execute({ kind: "reset-demo" });
  await auto.execute({
    kind: "open-merge-request",

    projectId: commerceProjectIds.project,

    proposalId: proposalId("proposal_duplicate_result"),

    sourceBranchId: commerceProjectIds.rightBranch,

    targetBranchId: commerceProjectIds.leftBranch,

    title: "reporting -> checkout",

    updatedAt: "2026-08-25T03:00:00.000Z",
  });
  expect(await auto.execute({
    kind: "finalize-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_duplicate_result"),
    message: "Merge schema",
    revisionId: revisionId("revision_duplicate_result"),
    createdAt: "2026-08-25T03:01:00.000Z",
    updatedAt: "2026-08-25T03:01:00.000Z",
  })).toMatchObject({
    ok: false,
    problems: [{ kind: "unresolved-merge-conflicts" }],
  });
  expect(autoRepository.saveCount).toBe(2);

  const scenario = proofScenarios.find(
    (candidate) => candidate.kind === "merge" && candidate.name.startsWith("competing edits"),
  );
  if (!scenario || scenario.kind !== "merge") throw new Error("Missing conflict fixture");
  const conflictRepository = new CountingRepository();
  const conflicting = createProjectWorkspace({
    repository: conflictRepository,
    demoProject: commerceProofProjectDocument,
  });
  await conflicting.execute({ kind: "reset-demo" });
  await conflicting.execute({
    kind: "open-merge-request",

    projectId: commerceProjectIds.project,

    proposalId: proposalId("proposal_stale"),

    sourceBranchId: scenario.pins.right.branchId,

    targetBranchId: scenario.pins.left.branchId,

    title: `${scenario.pins.right.branchName} -> ${scenario.pins.left.branchName}`,

    updatedAt: "2026-08-25T03:00:00.000Z",
  });
  expect(await conflicting.execute({
    kind: "resolve-conflict",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_stale"),
    resolution: { kind: "keep-base", conflictId: conflictId("genuinely_stale") },
    updatedAt: "2026-08-25T03:01:00.000Z",
  })).toMatchObject({
    ok: false,
    problems: [{ kind: "stale-or-duplicate-resolution" }],
  });
  expect(conflictRepository.saveCount).toBe(2);
});

test.each([
  {
    name: "semantic validation",
    expectedProblem: "invalid-merge-result",
    requiresResolution: false,
    expectedSaveCount: 2,
    createOverrides(): Partial<Parameters<typeof createProjectWorkspace>[0]> {
      const base = createSemanticEngine(objectKindRegistry);
      const semanticEngine: SemanticEngine = {
        ...base,
        analyzeMerge(input) {
          const analyzed = base.analyzeMerge(input);
          if (!analyzed.ok) return analyzed;
          return {
            ok: true,
            value: {
              ...analyzed.value,
              conflicts: [],
              validation: [{
                code: "proposed-snapshot-invalid",
                ok: false,
                problems: [{
                  kind: "missing-object",
                  objectId: commerceIds.customerEmail,
                }],
              }],
            },
          };
        },
      };
      return { semanticEngine };
    },
  },
  {
    name: "schema rendering",
    expectedProblem: "schema-rendering-failed",
    requiresResolution: true,
    expectedSaveCount: 3,
    createOverrides(): Partial<Parameters<typeof createProjectWorkspace>[0]> {
      return {
        postgresAdapter: {
          ...postgresSchema,
          renderSnapshot: () => ({
            ok: false,
            problems: [{
              kind: "unsupported-rendering",
              reason: "injected-schema-render-failure",
              objectIds: [],
            }],
          }),
        },
      };
    },
  },
  {
    name: "migration rendering",
    expectedProblem: "migration-rendering-failed",
    requiresResolution: true,
    expectedSaveCount: 3,
    createOverrides(): Partial<Parameters<typeof createProjectWorkspace>[0]> {
      return {
        postgresAdapter: {
          ...postgresSchema,
          renderMigration: () => ({
            ok: false,
            problems: [{
              kind: "unsupported-rendering",
              reason: "injected-migration-render-failure",
              objectIds: [],
            }],
          }),
        },
      };
    },
  },
])("$name failure leaves finalization at zero saves", async ({
  expectedProblem,
  expectedSaveCount,
  createOverrides,
  requiresResolution,
}) => {
  const repository = new CountingRepository();
  const workspace = createProjectWorkspace({
    repository,
    demoProject: commerceProjectDocument,
    ...createOverrides(),
  });
  await workspace.execute({ kind: "reset-demo" });
  await workspace.execute({
    kind: "open-merge-request",
    projectId: commerceProjectIds.project,
    proposalId: proposalId(`proposal_gate_${expectedProblem}`),
    sourceBranchId: commerceProjectIds.rightBranch,
    targetBranchId: commerceProjectIds.leftBranch,
    title: "reporting -> checkout",
    updatedAt: "2026-08-25T04:00:00.000Z",
  });
  if (requiresResolution) {
    await resolveCommerceDemoConflict(
      workspace,
      proposalId(`proposal_gate_${expectedProblem}`),
      "2026-08-25T04:00:30.000Z",
    );
  }
  const result = await workspace.execute({
    kind: "finalize-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId(`proposal_gate_${expectedProblem}`),
    message: "Merge schema",
    revisionId: revisionId(`revision_gate_${expectedProblem}`),
    createdAt: "2026-08-25T04:01:00.000Z",
    updatedAt: "2026-08-25T04:01:00.000Z",
  });
  expect(result).toMatchObject({
    ok: false,
    problems: [{ kind: expectedProblem }],
  });
  expect(repository.saveCount).toBe(expectedSaveCount);
});

test("save-working-buffer stores invalid SQL and does not add a revision", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  const saved = await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    sql: "CREATE TABLE public.broken (;",
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T03:00:00.000Z",
  });
  expect(saved).toMatchObject({
    ok: true,
    view: {
      kind: "workbench",
      analysis: { state: "invalid-sql", candidateSnapshot: null },
    },
  });
  const document = await repository.load(commerceProjectIds.project);
  expect(Object.keys(document!.revisions)).toEqual(
    Object.keys(commerceProjectDocument.revisions),
  );
  expect(
    await repository.loadWorkingBuffer(
      commerceProjectIds.project,
      commerceProjectIds.leftBranch,
    ),
  ).toMatchObject({ sql: "CREATE TABLE public.broken (;" });
});

test("open-workbench restores invalid SQL after reload", async () => {
  const repository = new InMemoryProjectRepository({ documents: [commerceProjectDocument] });
  const workspace = createProjectWorkspace({ repository });
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    sql: "not sql",
    identityDecisions: [],
    editorSelection: { from: 0, to: 7, scrollTop: 0 },
    paneLayout: null,
    updatedAt: "2026-08-29T03:01:00.000Z",
  });
  const reopened = createProjectWorkspace({ repository });
  const view = await reopened.execute({
    kind: "open-workbench",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
  });
  expect(view).toMatchObject({
    ok: true,
    view: {
      kind: "workbench",
      analysis: {
        state: "invalid-sql",
        buffer: {
          sql: "not sql",
          editorSelection: { from: 0, to: 7, scrollTop: 0 },
        },
      },
    },
  });
});

async function checkoutWorkingSql(): Promise<string> {
  const rendered = postgresSchema.renderSnapshot(
    commerceProjectDocument.revisions[commerceProjectIds.leftRevision]!.snapshot,
  );
  if (!rendered.ok) throw new Error("Expected checkout snapshot to render");
  return rendered.value;
}

test("create-revision advances only the source branch and clears the buffer", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({
    repository,
    nextObjectId: (() => { let n = 0; return () => objectId(`rev_${++n}`); })(),
  });
  const sql = `${await checkoutWorkingSql()}\nCREATE INDEX "orders_checkout_idx" ON "public"."orders" ("id");`;
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    sql,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T04:00:00.000Z",
  });
  const created = await workspace.execute({
    kind: "create-revision",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    revisionId: revisionId("revision_checkout_index"),
    message: "Index orders by id",
    createdAt: "2026-08-29T04:01:00.000Z",
    updatedAt: "2026-08-29T04:01:00.000Z",
  });
  expect(created).toMatchObject({
    ok: true,
    view: {
      kind: "workbench",
      analysis: { state: "clean", changeCount: 0 },
    },
  });
  const document = await repository.load(commerceProjectIds.project);
  const revision = document!.revisions[revisionId("revision_checkout_index")];
  expect(revision).toMatchObject({
    parentIds: [commerceProjectIds.leftRevision],
    message: "Index orders by id",
    evidence: { kind: "sql", sql },
  });
  expect(document!.branches[commerceProjectIds.leftBranch]!.headRevisionId).toBe(
    revisionId("revision_checkout_index"),
  );
  expect(document!.branches[commerceProjectIds.mainBranch]!.headRevisionId).toBe(
    commerceProjectIds.baseRevision,
  );
  expect(document!.branches[commerceProjectIds.rightBranch]!.headRevisionId).toBe(
    commerceProjectIds.rightRevision,
  );
  expect(
    await repository.loadWorkingBuffer(
      commerceProjectIds.project,
      commerceProjectIds.leftBranch,
    ),
  ).toBeNull();
});

test("create-revision preserves branch history and the buffer when the atomic transition fails", async () => {
  const repository = new InMemoryProjectRepository({
    documents: [commerceProjectDocument],
    failures: [
      { operation: "commit-revision", call: 1, reason: "disk-full" },
    ],
  });
  const workspace = createProjectWorkspace({ repository });
  const sql = `${await checkoutWorkingSql()}\nCREATE INDEX "orders_checkout_idx" ON "public"."orders" ("id");`;
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    sql,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T04:01:30.000Z",
  });

  expect(await workspace.execute({
    kind: "create-revision",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    revisionId: revisionId("revision_atomic_failure"),
    message: "Index orders by id",
    createdAt: "2026-08-29T04:02:00.000Z",
    updatedAt: "2026-08-29T04:02:00.000Z",
  })).toEqual({
    ok: false,
    problems: [{
      kind: "persistence-problem",
      operation: "commit-revision",
      reason: "disk-full",
    }],
  });
  expect(await repository.load(commerceProjectIds.project)).toEqual(
    commerceProjectDocument,
  );
  expect(
    await repository.loadWorkingBuffer(
      commerceProjectIds.project,
      commerceProjectIds.leftBranch,
    ),
  ).toMatchObject({ sql, baseRevisionId: commerceProjectIds.leftRevision });
});

test("create-revision is blocked by invalid SQL and leaves the buffer untouched", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  const sql = "CREATE TABLE public.broken (;";
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    sql,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T04:02:00.000Z",
  });
  const saveCount = repository.saveCount;
  expect(await workspace.execute({
    kind: "create-revision",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    revisionId: revisionId("revision_blocked_invalid_sql"),
    message: "Index orders",
    createdAt: "2026-08-29T04:02:01.000Z",
    updatedAt: "2026-08-29T04:02:01.000Z",
  })).toEqual({
    ok: false,
    problems: [{
      kind: "revision-blocked",
      blockers: [{ kind: "sql-parse-failed" }],
    }],
  });
  expect(repository.saveCount).toBe(saveCount);
  const document = await repository.load(commerceProjectIds.project);
  expect(Object.keys(document!.revisions)).toEqual(
    Object.keys(commerceProjectDocument.revisions),
  );
  expect(
    await repository.loadWorkingBuffer(
      commerceProjectIds.project,
      commerceProjectIds.leftBranch,
    ),
  ).toMatchObject({ sql });
});

test("create-revision is blocked by an unresolved identity question", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  const sql = (await checkoutWorkingSql()).replaceAll('"customers"', '"clients"');
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    sql,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T04:03:00.000Z",
  });
  const saveCount = repository.saveCount;
  expect(await workspace.execute({
    kind: "create-revision",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    revisionId: revisionId("revision_blocked_identity"),
    message: "Index orders",
    createdAt: "2026-08-29T04:03:01.000Z",
    updatedAt: "2026-08-29T04:03:01.000Z",
  })).toMatchObject({
    ok: false,
    problems: [{
      kind: "revision-blocked",
      blockers: expect.arrayContaining([{ kind: "unresolved-identity-question" }]),
    }],
  });
  expect(repository.saveCount).toBe(saveCount);
  expect(
    Object.keys((await repository.load(commerceProjectIds.project))!.revisions),
  ).toEqual(Object.keys(commerceProjectDocument.revisions));
  expect(
    await repository.loadWorkingBuffer(
      commerceProjectIds.project,
      commerceProjectIds.leftBranch,
    ),
  ).toMatchObject({ sql });
});

test("create-revision is blocked by an empty revision message", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  const sql = `${await checkoutWorkingSql()}\nCREATE INDEX "orders_checkout_idx" ON "public"."orders" ("id");`;
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    sql,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T04:04:00.000Z",
  });
  const saveCount = repository.saveCount;
  expect(await workspace.execute({
    kind: "create-revision",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    revisionId: revisionId("revision_blocked_empty_message"),
    message: "   ",
    createdAt: "2026-08-29T04:04:01.000Z",
    updatedAt: "2026-08-29T04:04:01.000Z",
  })).toEqual({
    ok: false,
    problems: [{
      kind: "revision-blocked",
      blockers: [{ kind: "empty-revision-message" }],
    }],
  });
  expect(repository.saveCount).toBe(saveCount);
  expect(
    await repository.loadWorkingBuffer(
      commerceProjectIds.project,
      commerceProjectIds.leftBranch,
    ),
  ).toMatchObject({ sql });
});

test("create-revision is blocked when the working buffer is clean", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  const saveCount = repository.saveCount;
  expect(await workspace.execute({
    kind: "create-revision",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    revisionId: revisionId("revision_blocked_clean"),
    message: "Index orders",
    createdAt: "2026-08-29T04:05:00.000Z",
    updatedAt: "2026-08-29T04:05:00.000Z",
  })).toEqual({
    ok: false,
    problems: [{
      kind: "revision-blocked",
      blockers: [{ kind: "no-working-changes" }],
    }],
  });
  expect(repository.saveCount).toBe(saveCount);
  expect(
    Object.keys((await repository.load(commerceProjectIds.project))!.revisions),
  ).toEqual(Object.keys(commerceProjectDocument.revisions));
});

test("create-revision is blocked when the working buffer is out of date", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  const sql = `${await checkoutWorkingSql()}\nCREATE INDEX "orders_checkout_idx" ON "public"."orders" ("id");`;
  await repository.saveWorkingBuffer({
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    baseRevisionId: commerceProjectIds.baseRevision,
    sql,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T04:06:00.000Z",
  });
  const saveCount = repository.saveCount;
  expect(await workspace.execute({
    kind: "create-revision",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    revisionId: revisionId("revision_blocked_out_of_date"),
    message: "Index orders",
    createdAt: "2026-08-29T04:06:01.000Z",
    updatedAt: "2026-08-29T04:06:01.000Z",
  })).toMatchObject({
    ok: false,
    problems: [{
      kind: "revision-blocked",
      blockers: expect.arrayContaining([{ kind: "out-of-date" }]),
    }],
  });
  expect(repository.saveCount).toBe(saveCount);
  expect(
    Object.keys((await repository.load(commerceProjectIds.project))!.revisions),
  ).toEqual(Object.keys(commerceProjectDocument.revisions));
  expect(
    await repository.loadWorkingBuffer(
      commerceProjectIds.project,
      commerceProjectIds.leftBranch,
    ),
  ).toMatchObject({ sql, baseRevisionId: commerceProjectIds.baseRevision });
});

test("apply-schema-action edits working SQL and retains identity without creating a revision", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  const applied = await workspace.execute({
    kind: "apply-schema-action",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    operation: {
      kind: "rename-object",
      objectId: commerceIds.customers,
      name: "clients",
    },
    updatedAt: "2026-08-29T04:20:00.000Z",
  });
  expect(applied).toMatchObject({
    ok: true,
    view: {
      kind: "workbench",
      analysis: {
        state: "valid-working-changes",
        workingChanges: {
          changes: expect.arrayContaining([
            expect.objectContaining({
              kind: "renamed",
              objectId: commerceIds.customers,
            }),
          ]),
        },
      },
    },
  });
  if (!applied.ok || applied.view.kind !== "workbench") {
    throw new Error("Expected workbench view");
  }
  expect(applied.view.analysis.buffer.sql).toContain('"clients"');
  expect(applied.view.analysis.buffer.sql).not.toContain('"customers"');
  expect(repository.saveCount).toBe(0);
  expect(
    Object.keys((await repository.load(commerceProjectIds.project))!.revisions),
  ).toEqual(Object.keys(commerceProjectDocument.revisions));
});

test("apply-schema-action is blocked when working SQL cannot be parsed", async () => {
  const repository = new CountingRepository(
    new InMemoryProjectRepository({ documents: [commerceProjectDocument] }),
  );
  const workspace = createProjectWorkspace({ repository });
  const sql = "CREATE TABLE public.broken (;";
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    sql,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T04:21:00.000Z",
  });
  expect(await workspace.execute({
    kind: "apply-schema-action",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    operation: {
      kind: "rename-object",
      objectId: commerceIds.customers,
      name: "clients",
    },
    updatedAt: "2026-08-29T04:21:01.000Z",
  })).toEqual({
    ok: false,
    problems: [{
      kind: "revision-blocked",
      blockers: [{ kind: "sql-parse-failed" }],
    }],
  });
  expect(
    await repository.loadWorkingBuffer(
      commerceProjectIds.project,
      commerceProjectIds.leftBranch,
    ),
  ).toMatchObject({ sql });
  expect(
    Object.keys((await repository.load(commerceProjectIds.project))!.revisions),
  ).toEqual(Object.keys(commerceProjectDocument.revisions));
});

test("open-project lands on project home with continue-working for the latest branch head", async () => {
  const workspace = createProjectWorkspace({
    repository: new InMemoryProjectRepository({
      documents: [commerceProjectDocument],
    }),
  });
  const opened = await workspace.execute({
    kind: "open-project",
    projectId: commerceProjectIds.project,
  });
  expect(opened).toMatchObject({
    ok: true,
    view: {
      kind: "project-home",
      projectId: commerceProjectIds.project,
      name: "Doppler Commerce Demo",
      defaultTargetBranchId: commerceProjectIds.mainBranch,
      defaultTargetBranchName: "main",
      saveState: "saved",
      continueWorking: {
        kind: "recent-branch",
        branchId: commerceProjectIds.rightBranch,
        branchName: "reporting",
      },
      branches: [
        expect.objectContaining({
          id: commerceProjectIds.leftBranch,
          name: "checkout",
          headRevisionId: commerceProjectIds.leftRevision,
          headMessage: "Remove orders.status",
          aheadCount: 1,
          behindCount: 0,
          workingChangeCount: 0,
          nextAction: "open-workbench",
        }),
        expect.objectContaining({
          id: commerceProjectIds.mainBranch,
          name: "main",
          headMessage: "Import PostgreSQL schema",
          aheadCount: 0,
          behindCount: 0,
          nextAction: "open-workbench",
        }),
        expect.objectContaining({
          id: commerceProjectIds.rightBranch,
          name: "reporting",
          headMessage: "Add orders_status_idx",
          aheadCount: 1,
          behindCount: 0,
          nextAction: "open-workbench",
        }),
      ],
      mergeRequests: [],
      recentRevisions: [
        expect.objectContaining({
          id: commerceProjectIds.rightRevision,
          message: "Add orders_status_idx",
          branchName: "reporting",
          authorLabel: "Local user",
          parentCount: 1,
          abbreviatedId: commerceProjectIds.rightRevision.slice(-12),
        }),
        expect.objectContaining({
          id: commerceProjectIds.leftRevision,
          message: "Remove orders.status",
          branchName: "checkout",
          authorLabel: "Local user",
          parentCount: 1,
          abbreviatedId: commerceProjectIds.leftRevision.slice(-12),
        }),
        expect.objectContaining({
          id: commerceProjectIds.baseRevision,
          message: "Import PostgreSQL schema",
          branchName: "main",
          authorLabel: "Local user",
          parentCount: 0,
          abbreviatedId: commerceProjectIds.baseRevision.slice(-12),
        }),
      ],
    },
  });
  if (!opened.ok || opened.view.kind !== "project-home") {
    throw new Error("Expected project-home");
  }
  expect(opened.view.continueWorking).not.toBeNull();
});

test("open-project surfaces invalid working SQL on the continue-working card", async () => {
  const repository = new InMemoryProjectRepository({
    documents: [commerceProjectDocument],
  });
  const workspace = createProjectWorkspace({ repository });
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    sql: "CREATE TABLE public.broken (;",
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T05:00:00.000Z",
  });
  expect(
    await workspace.execute({
      kind: "open-project",
      projectId: commerceProjectIds.project,
    }),
  ).toMatchObject({
    ok: true,
    view: {
      kind: "project-home",
      continueWorking: {
        kind: "working-changes",
        branchId: commerceProjectIds.leftBranch,
        branchName: "checkout",
        state: "invalid-sql",
      },
      branches: expect.arrayContaining([
        expect.objectContaining({
          id: commerceProjectIds.leftBranch,
          name: "checkout",
          nextAction: "continue-working",
        }),
      ]),
    },
  });
});

test("reset-demo continue-working is never null and prefers reporting", async () => {
  const workspace = createProjectWorkspace({
    repository: new InMemoryProjectRepository(),
    demoProject: commerceProjectDocument,
  });
  expect(await workspace.execute({ kind: "reset-demo" })).toMatchObject({
    ok: true,
    view: {
      kind: "project-home",
      continueWorking: {
        kind: "recent-branch",
        branchName: "reporting",
      },
    },
  });
});

test("imported project with only main continues on that branch", async () => {
  const workspace = createProjectWorkspace({
    repository: new CountingRepository(),
  });
  const imported = await workspace.execute({
    kind: "import-sql",
    projectId: projectId("project_home_import"),
    projectName: "One table",
    sql: "CREATE TABLE public.items (id uuid PRIMARY KEY);",
    objectIds: [
      objectId("home_table_items"),
      objectId("home_column_id"),
      objectId("home_pk_items"),
    ],
    revisionId: revisionId("home_import_revision"),
    branchId: branchId("home_import_main"),
    branchName: "main",
    createdAt: "2026-08-29T06:00:00.000Z",
    updatedAt: "2026-08-29T06:00:00.000Z",
  });
  expect(imported).toMatchObject({
    ok: true,
    view: {
      kind: "project-home",
      name: "One table",
      defaultTargetBranchName: "main",
      continueWorking: {
        kind: "recent-branch",
        branchName: "main",
      },
      branches: [
        expect.objectContaining({
          name: "main",
          headMessage: "Import PostgreSQL schema",
          nextAction: "open-workbench",
        }),
      ],
      mergeRequests: [],
    },
  });
});

test("open-project lists directional merge requests with ui status", async () => {
  const repository = new InMemoryProjectRepository();
  const workspace = createProjectWorkspace({
    repository,
    demoProject: commerceProjectDocument,
    now: () => "2026-08-25T01:03:00.000Z",
  });
  await workspace.execute({ kind: "reset-demo" });
  await workspace.execute({
    kind: "open-merge-request",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_home_list"),
    sourceBranchId: commerceProjectIds.rightBranch,
    targetBranchId: commerceProjectIds.leftBranch,
    title: "reporting -> checkout",
    updatedAt: "2026-08-25T00:03:00.000Z",
  });
  expect(
    await workspace.execute({
      kind: "open-project",
      projectId: commerceProjectIds.project,
    }),
  ).toMatchObject({
    ok: true,
    view: {
      kind: "project-home",
      mergeRequests: [
        {
          id: proposalId("proposal_home_list"),
          title: "reporting -> checkout",
          sourceBranchName: "reporting",
          targetBranchName: "checkout",
          status: "conflicts",
          conflictCount: 1,
          ageKind: "known",
          createdAt: "2026-08-25T00:03:00.000Z",
          ageLabel: "1 hour ago",
        },
      ],
      recentRevisions: expect.arrayContaining([
        expect.objectContaining({
          id: commerceProjectIds.rightRevision,
          createdAt: "2026-08-25T00:02:00.000Z",
          relativeTimeLabel: "1 hour ago",
        }),
      ]),
    },
  });
});

test("legacy merge requests keep their age explicitly unavailable", async () => {
  const id = proposalId("proposal_legacy_age");
  const legacyProject: ProjectDocumentV1 = {
    ...commerceProjectDocument,
    proposals: {
      [id]: {
        id,
        title: "reporting -> checkout",
        baseRevisionId: commerceProjectIds.baseRevision,
        sourceBranchId: commerceProjectIds.rightBranch,
        targetBranchId: commerceProjectIds.leftBranch,
        sourceRevisionId: commerceProjectIds.rightRevision,
        targetRevisionId: commerceProjectIds.leftRevision,
        resolutions: [],
        status: "draft",
      },
    },
  };
  const workspace = createProjectWorkspace({
    repository: new InMemoryProjectRepository({ documents: [legacyProject] }),
    now: () => "2026-08-25T01:03:00.000Z",
  });

  expect(
    await workspace.execute({
      kind: "open-project",
      projectId: commerceProjectIds.project,
    }),
  ).toMatchObject({
    ok: true,
    view: {
      mergeRequests: [
        {
          id,
          ageKind: "unavailable",
          createdAt: null,
          ageLabel: "Age unavailable",
        },
      ],
    },
  });
});

test("discard-working-buffer deletes the buffer and reloads the branch head", async () => {
  const repository = new InMemoryProjectRepository({
    documents: [commerceProjectDocument],
  });
  const workspace = createProjectWorkspace({ repository });
  const sql = `${await checkoutWorkingSql()}\nCREATE INDEX "orders_checkout_idx" ON "public"."orders" ("id");`;
  await workspace.execute({
    kind: "save-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    sql,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T07:00:00.000Z",
  });
  const discarded = await workspace.execute({
    kind: "discard-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
  });
  expect(discarded).toMatchObject({
    ok: true,
    view: {
      kind: "workbench",
      analysis: { state: "clean", changeCount: 0 },
    },
  });
  expect(
    await repository.loadWorkingBuffer(
      commerceProjectIds.project,
      commerceProjectIds.leftBranch,
    ),
  ).toBeNull();
  expect(discarded.ok && discarded.view.kind === "workbench" ? discarded.view.analysis.buffer.sql : "").toBe(
    await checkoutWorkingSql(),
  );
});

test("branch-from-working-buffer moves the buffer onto a new branch at the original base", async () => {
  const repository = new InMemoryProjectRepository({
    documents: [commerceProjectDocument],
  });
  const workspace = createProjectWorkspace({ repository });
  const sql = `${await checkoutWorkingSql()}\nCREATE INDEX "orders_buffer_idx" ON "public"."orders" ("id");`;
  await repository.saveWorkingBuffer({
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    baseRevisionId: commerceProjectIds.baseRevision,
    sql,
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T07:01:00.000Z",
  });
  const opened = await workspace.execute({
    kind: "open-workbench",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
  });
  expect(opened).toMatchObject({
    ok: true,
    view: { kind: "workbench", analysis: { state: "out-of-date" } },
  });

  const moved = await workspace.execute({
    kind: "branch-from-working-buffer",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    newBranchId: branchId("branch_from_buffer"),
    newBranchName: "from-buffer",
    updatedAt: "2026-08-29T07:02:00.000Z",
  });
  expect(moved).toMatchObject({
    ok: true,
    view: {
      kind: "workbench",
      branchId: branchId("branch_from_buffer"),
      branchName: "from-buffer",
      analysis: {
        buffer: {
          sql,
          baseRevisionId: commerceProjectIds.baseRevision,
        },
      },
    },
  });
  const document = await repository.load(commerceProjectIds.project);
  expect(document!.branches[branchId("branch_from_buffer")]!.headRevisionId).toBe(
    commerceProjectIds.baseRevision,
  );
  expect(document!.branches[commerceProjectIds.leftBranch]!.headRevisionId).toBe(
    commerceProjectIds.leftRevision,
  );
  expect(
    await repository.loadWorkingBuffer(
      commerceProjectIds.project,
      commerceProjectIds.leftBranch,
    ),
  ).toBeNull();
  expect(
    await repository.loadWorkingBuffer(
      commerceProjectIds.project,
      branchId("branch_from_buffer"),
    ),
  ).toMatchObject({
    sql,
    baseRevisionId: commerceProjectIds.baseRevision,
  });
});
