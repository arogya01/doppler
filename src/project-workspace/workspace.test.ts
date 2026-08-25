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
import {
  branchId,
  objectId,
  proposalId,
  revisionId,
  type ProjectId,
  type SchemaRevision,
} from "../semantic-engine";
import { InMemoryProjectRepository } from "../persistence/in-memory";
import type { ProjectDocumentV1 } from "./project-document";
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
}

test("finalizes a pinned proposal into a new branch without moving inputs", async () => {
  const repository = new InMemoryProjectRepository();
  const workspace = createProjectWorkspace({
    repository,
    demoProject: commerceProjectDocument,
  });

  expect(await workspace.execute({ kind: "reset-demo" })).toMatchObject({
    ok: true,
    view: { kind: "project", projectId: commerceProjectIds.project },
  });
  const analyzed = await workspace.execute({
    kind: "analyze-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_demo"),
    leftBranchId: commerceProjectIds.leftBranch,
    rightBranchId: commerceProjectIds.rightBranch,
    updatedAt: "2026-08-25T00:03:00.000Z",
  });
  expect(analyzed).toMatchObject({
    ok: true,
    view: { kind: "review", conflicts: [] },
  });

  const finalized = await workspace.execute({
    kind: "finalize-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_demo"),
    resultBranchId: branchId("branch_merged"),
    resultBranchName: "commerce-merged",
    revisionId: revisionId("revision_merged"),
    createdAt: "2026-08-25T00:04:00.000Z",
    updatedAt: "2026-08-25T00:04:00.000Z",
  });

  expect(finalized).toMatchObject({
    ok: true,
    view: {
      kind: "export",
      format: "schema-sql",
      branchName: "commerce-merged",
    },
  });
  const stored = await repository.load(commerceProjectIds.project);
  expect(stored?.branches[commerceProjectIds.leftBranch]?.headRevisionId).toBe(
    commerceProjectIds.leftRevision,
  );
  expect(stored?.branches[commerceProjectIds.rightBranch]?.headRevisionId).toBe(
    commerceProjectIds.rightRevision,
  );
  expect(stored?.branches[branchId("branch_merged")]?.headRevisionId).toBe(
    revisionId("revision_merged"),
  );
  expect(stored?.revisions[revisionId("revision_merged")]?.parentIds).toEqual([
    commerceProjectIds.leftRevision,
    commerceProjectIds.rightRevision,
  ]);
});

test("pins proposal revisions even when an input branch later moves and saves each mutation once", async () => {
  const repository = new CountingRepository();
  const workspace = createProjectWorkspace({ repository, demoProject: commerceProjectDocument });
  await workspace.execute({ kind: "reset-demo" });
  await workspace.execute({
    kind: "analyze-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_pinned"),
    leftBranchId: commerceProjectIds.leftBranch,
    rightBranchId: commerceProjectIds.rightBranch,
    updatedAt: "2026-08-25T00:03:00.000Z",
  });
  await workspace.execute({
    kind: "apply-operation",
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    operation: { kind: "rename-object", objectId: commerceIds.customerName, name: "full_name" },
    revisionId: revisionId("revision_left_moved"),
    createdAt: "2026-08-25T00:04:00.000Z",
    updatedAt: "2026-08-25T00:04:00.000Z",
  });
  const finalized = await workspace.execute({
    kind: "finalize-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_pinned"),
    resultBranchId: branchId("branch_pinned_result"),
    resultBranchName: "pinned-result",
    revisionId: revisionId("revision_pinned_result"),
    createdAt: "2026-08-25T00:05:00.000Z",
    updatedAt: "2026-08-25T00:05:00.000Z",
  });

  expect(finalized.ok).toBe(true);
  expect(repository.saveCount).toBe(4);
  const stored = await repository.load(commerceProjectIds.project);
  expect(stored?.revisions[revisionId("revision_pinned_result")]?.parentIds).toEqual([
    commerceProjectIds.leftRevision,
    commerceProjectIds.rightRevision,
  ]);
  expect(stored?.branches[commerceProjectIds.leftBranch]?.headRevisionId).toBe(
    revisionId("revision_left_moved"),
  );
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
    kind: "analyze-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_conflict"),
    leftBranchId: scenario.pins.left.branchId,
    rightBranchId: scenario.pins.right.branchId,
    updatedAt: "2026-08-25T01:00:00.000Z",
  });
  expect(analyzed).toMatchObject({ ok: true, view: { kind: "review", ready: false } });

  const resolved = await workspace.execute({
    kind: "resolve-conflict",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_conflict"),
    resolution: scenario.resolutions[0],
    updatedAt: "2026-08-25T01:01:00.000Z",
  });
  expect(resolved).toMatchObject({ ok: true, view: { kind: "review", ready: true } });
  expect(
    (await repository.load(commerceProjectIds.project))?.proposals[
      proposalId("proposal_conflict")
    ]?.resolutions,
  ).toEqual(scenario.resolutions);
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

test("blocks unresolved finalization without saving", async () => {
  const scenario = proofScenarios.find(
    (candidate) => candidate.kind === "merge" && candidate.name.startsWith("competing edits"),
  );
  if (!scenario || scenario.kind !== "merge") throw new Error("Missing conflict fixture");
  const repository = new CountingRepository();
  const workspace = createProjectWorkspace({ repository, demoProject: commerceProofProjectDocument });
  await workspace.execute({ kind: "reset-demo" });
  await workspace.execute({
    kind: "analyze-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_unresolved"),
    leftBranchId: scenario.pins.left.branchId,
    rightBranchId: scenario.pins.right.branchId,
    updatedAt: "2026-08-25T01:00:00.000Z",
  });
  const result = await workspace.execute({
    kind: "finalize-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_unresolved"),
    resultBranchId: branchId("branch_blocked"),
    resultBranchName: "blocked",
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

  const secondRepository = new InMemoryProjectRepository();
  const second = createProjectWorkspace({ repository: secondRepository });
  expect(await second.execute({ kind: "import-project-json", json: exported.view.value })).toMatchObject({ ok: true });
  expect(await secondRepository.load(commerceProjectIds.project)).toEqual(
    commerceProjectDocument,
  );
});

test("explicit identity pairing remaps the object, owners, and dependents and records evidence", async () => {
  const candidateId = objectId("column_customer_contact_name");
  const candidateObjects = structuredClone(
    commerceProjectDocument.revisions[commerceProjectIds.baseRevision]!.snapshot.objects,
  ) as Record<string, any>;
  candidateObjects[candidateId] = {
    ...candidateObjects[commerceIds.customerName],
    id: candidateId,
    name: "contact_name",
  };
  delete candidateObjects[commerceIds.customerName];
  candidateObjects[commerceIds.customers].columnIds = candidateObjects[
    commerceIds.customers
  ].columnIds.map((id: string) => id === commerceIds.customerName ? candidateId : id);
  candidateObjects[commerceIds.customersNameIndex].columnIds = [candidateId];
  const candidateRevisionId = revisionId("revision_candidate_identity");
  const candidateBranchId = branchId("branch_candidate_identity");
  const candidateRevision: SchemaRevision = {
    id: candidateRevisionId,
    parentIds: [commerceProjectIds.baseRevision],
    snapshot: { formatVersion: 1, objects: candidateObjects } as any,
    evidence: { kind: "operation", operation: { kind: "remove-object", objectId: commerceIds.customerName } },
    createdAt: "2026-08-25T00:03:00.000Z",
  };
  const identityProject: ProjectDocumentV1 = {
    ...commerceProjectDocument,
    revisions: { ...commerceProjectDocument.revisions, [candidateRevisionId]: candidateRevision },
    branches: {
      ...commerceProjectDocument.branches,
      [candidateBranchId]: {
        id: candidateBranchId,
        name: "candidate-identity",
        headRevisionId: candidateRevisionId,
      },
    },
  };
  const repository = new InMemoryProjectRepository({ documents: [identityProject] });
  const workspace = createProjectWorkspace({ repository });
  const pairedRevisionId = revisionId("revision_paired_identity");
  expect(await workspace.execute({
    kind: "pair-identity",
    projectId: commerceProjectIds.project,
    branchId: candidateBranchId,
    baseRevisionId: commerceProjectIds.baseRevision,
    candidateObjectId: candidateId,
    establishedObjectId: commerceIds.customerName,
    revisionId: pairedRevisionId,
    createdAt: "2026-08-25T00:04:00.000Z",
    updatedAt: "2026-08-25T00:04:00.000Z",
  })).toMatchObject({ ok: true });
  const stored = await repository.load(commerceProjectIds.project);
  expect(stored?.revisions[pairedRevisionId]?.evidence).toEqual({
    kind: "identity-pairing",
    candidateObjectId: candidateId,
    establishedObjectId: commerceIds.customerName,
    baseRevisionId: commerceProjectIds.baseRevision,
  });
  expect(stored?.revisions[pairedRevisionId]?.snapshot.objects[candidateId]).toBeUndefined();
  expect(stored?.revisions[pairedRevisionId]?.snapshot.objects[commerceIds.customersNameIndex]).toMatchObject({
    columnIds: [commerceIds.customerName],
  });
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
  expect(imported).toMatchObject({ ok: true, view: { kind: "project" } });
  expect(await workspace.execute({ kind: "list-projects" })).toMatchObject({
    ok: true,
    view: { kind: "project-list", projects: [{ id: project, name: "Journey" }] },
  });
  expect(await workspace.execute({ kind: "open-project", projectId: project })).toMatchObject({
    ok: true,
    view: { kind: "project", projectId: project },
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
  await workspace.execute({
    kind: "apply-operation",
    projectId: project,
    branchId: leftBranch,
    operation: {
      kind: "rename-object",
      objectId: objectId("journey_column_name"),
      name: "display_name",
    },
    revisionId: leftRevision,
    createdAt: "2026-08-25T02:03:00.000Z",
    updatedAt: "2026-08-25T02:03:00.000Z",
  });
  await workspace.execute({
    kind: "apply-operation",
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
    kind: "analyze-merge",
    projectId: project,
    proposalId: proposalId("journey_proposal"),
    leftBranchId: leftBranch,
    rightBranchId: rightBranch,
    updatedAt: "2026-08-25T02:05:00.000Z",
  });
  const mergedRevision = revisionId("journey_merged_revision");
  expect(await workspace.execute({
    kind: "finalize-merge",
    projectId: project,
    proposalId: proposalId("journey_proposal"),
    resultBranchId: branchId("journey_merged"),
    resultBranchName: "merged",
    revisionId: mergedRevision,
    createdAt: "2026-08-25T02:06:00.000Z",
    updatedAt: "2026-08-25T02:06:00.000Z",
  })).toMatchObject({ ok: true, view: { kind: "export", value: expect.stringContaining("CREATE TABLE") } });
  expect(await workspace.execute({
    kind: "prepare-migration-export",
    projectId: project,
    fromRevisionId: leftRevision,
    toRevisionId: mergedRevision,
  })).toMatchObject({ ok: true, view: { kind: "export", format: "migration-sql" } });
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
