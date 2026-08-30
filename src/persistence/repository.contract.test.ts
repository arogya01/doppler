import Dexie, { type Dexie as DexieDatabase } from "dexie";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, describe, expect, test } from "vitest";
import {
  commerceIds,
  commerceProjectDocument,
  commerceProjectIds,
} from "../fixtures/commerce-project";
import type { ProjectDocumentV1 } from "../project-workspace/project-document";
import { createProjectWorkspace } from "../project-workspace/workspace";
import {
  conflictId,
  createSemanticEngine,
  projectId,
  proposalId,
  revisionId,
} from "../semantic-engine";
import { objectKindRegistry } from "../object-kinds/registry";
import { InMemoryProjectRepository } from "./in-memory";
import {
  IndexedDbProjectRepository,
  type IndexedDbDependencies,
} from "./indexeddb";
import type { ProjectRepository } from "./project-repository";
import type { WorkingBufferRecord } from "../project-workspace/working-buffer";

interface RepositoryHarness {
  readonly repository: ProjectRepository;
  cleanup(): Promise<void>;
}

let databaseSequence = 0;

function uniqueDatabaseName(): string {
  databaseSequence += 1;
  return `doppler-repository-${Date.now()}-${databaseSequence}`;
}

function deleteDatabase(
  name: string,
  dependencies: IndexedDbDependencies,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = dependencies.indexedDB.deleteDatabase(name);
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error(`Database deletion blocked: ${name}`));
    request.onsuccess = () => resolve();
  });
}

function memoryHarness(): RepositoryHarness {
  return {
    repository: new InMemoryProjectRepository(),
    async cleanup() {},
  };
}

function indexedDbHarness(): RepositoryHarness {
  const name = uniqueDatabaseName();
  const dependencies = {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  } satisfies IndexedDbDependencies;

  return {
    repository: new IndexedDbProjectRepository(name, dependencies),
    cleanup: () => deleteDatabase(name, dependencies),
  };
}

const harnesses = new Set<RepositoryHarness>();

function track(harness: RepositoryHarness): ProjectRepository {
  harnesses.add(harness);
  return harness.repository;
}

afterEach(async () => {
  const pending = [...harnesses];
  harnesses.clear();
  await Promise.all(pending.map((harness) => harness.cleanup()));
});

function project(
  id: string,
  name: string,
  updatedAt: string,
): ProjectDocumentV1 {
  return {
    ...structuredClone(commerceProjectDocument),
    id: projectId(id),
    name,
    updatedAt,
  };
}

async function finalizedProject(
  repository: ProjectRepository,
): Promise<ProjectDocumentV1> {
  const workspace = createProjectWorkspace({
    repository,
    demoProject: commerceProjectDocument,
  });
  await workspace.execute({ kind: "reset-demo" });
  await workspace.execute({
    kind: "open-merge-request",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_repository_integrity"),
    sourceBranchId: commerceProjectIds.rightBranch,
    targetBranchId: commerceProjectIds.leftBranch,
    title: "reporting -> checkout",
    updatedAt: "2026-08-25T05:00:00.000Z",
  });
  await workspace.execute({
    kind: "resolve-conflict",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_repository_integrity"),
    resolution: {
      kind: "use-right",
      conflictId: conflictId("conflict|26:drop-versus-new-dependency|19:column_order_status|19:index_orders_status"),
    },
    updatedAt: "2026-08-25T05:00:30.000Z",
  });
  await workspace.execute({
    kind: "finalize-merge",
    projectId: commerceProjectIds.project,
    proposalId: proposalId("proposal_repository_integrity"),
    revisionId: revisionId("revision_repository_integrity"),
    message: "Merge reporting into checkout",
    createdAt: "2026-08-25T05:01:00.000Z",
    updatedAt: "2026-08-25T05:01:00.000Z",
  });
  const document = await repository.load(commerceProjectIds.project);
  if (!document) throw new Error("Expected finalized project");
  return document;
}

function forgeFinalizedSnapshot(document: ProjectDocumentV1): ProjectDocumentV1 {
  const forged = structuredClone(document);
  (forged.revisions[revisionId("revision_repository_integrity")] as any).snapshot =
    structuredClone(forged.revisions[commerceProjectIds.leftRevision]!.snapshot);
  return forged;
}

function forgeOperationEvidence(document: ProjectDocumentV1): ProjectDocumentV1 {
  const forged = structuredClone(document);
  const revision = forged.revisions[commerceProjectIds.leftRevision]!;
  if (revision.evidence.kind !== "operation") {
    throw new Error("Expected operation revision fixture");
  }
  (revision.evidence as any).operation = {
    kind: "rename-object",
    objectId: commerceIds.customerEmail,
    name: "forged_email_address",
  };
  return forged;
}

function revisionDocument(): ProjectDocumentV1 {
  const operation = {
    kind: "rename-object",
    objectId: commerceIds.customerName,
    name: "full_name",
  } as const;
  const parent = commerceProjectDocument.revisions[commerceProjectIds.leftRevision]!;
  const applied = createSemanticEngine(objectKindRegistry).applyOperation({
    snapshot: parent.snapshot,
    operation,
  });
  if (!applied.ok) throw new Error("Expected revision fixture operation to apply");
  const nextRevisionId = revisionId("revision_atomic_repository");
  return {
    ...structuredClone(commerceProjectDocument),
    updatedAt: "2026-08-29T00:01:00.000Z",
    revisions: {
      ...structuredClone(commerceProjectDocument.revisions),
      [nextRevisionId]: {
        id: nextRevisionId,
        parentIds: [commerceProjectIds.leftRevision],
        snapshot: applied.value.snapshot,
        evidence: { kind: "operation", operation },
        message: "Rename customer name",
        createdAt: "2026-08-29T00:01:00.000Z",
      },
    },
    branches: {
      ...structuredClone(commerceProjectDocument.branches),
      [commerceProjectIds.leftBranch]: {
        ...structuredClone(
          commerceProjectDocument.branches[commerceProjectIds.leftBranch]!,
        ),
        headRevisionId: nextRevisionId,
      },
    },
  };
}

function workingBuffer(): WorkingBufferRecord {
  return {
    projectId: commerceProjectIds.project,
    branchId: commerceProjectIds.leftBranch,
    baseRevisionId: commerceProjectIds.leftRevision,
    sql: "CREATE TABLE public.broken (;",
    identityDecisions: [],
    editorSelection: null,
    paneLayout: null,
    updatedAt: "2026-08-29T00:00:00.000Z",
  };
}

describe.each([
  ["memory", memoryHarness],
  ["indexeddb", indexedDbHarness],
] as const)("%s repository", (label, createHarness) => {
  test("saves and loads an isolated validated document", async () => {
    const repository = track(createHarness());
    const input = structuredClone(commerceProjectDocument);

    await repository.save(input);
    (input as { name: string }).name = "mutated input";

    const loaded = await repository.load(commerceProjectIds.project);
    expect(loaded).toEqual(commerceProjectDocument);
    expect(loaded).not.toBe(input);

    (loaded as { name: string }).name = "mutated output";
    expect(await repository.load(commerceProjectIds.project)).toEqual(
      commerceProjectDocument,
    );
  });

  test("replaces the complete stored document", async () => {
    const repository = track(createHarness());
    await repository.save(commerceProjectDocument);
    const replacement = {
      ...structuredClone(commerceProjectDocument),
      name: "Replacement",
      proposals: Object.create(null) as ProjectDocumentV1["proposals"],
    };

    await repository.save(replacement);

    expect(await repository.load(commerceProjectIds.project)).toEqual(
      replacement,
    );
  });

  test("preserves the previous document when a replacement is invalid", async () => {
    const repository = track(createHarness());
    await repository.save(commerceProjectDocument);
    const invalidReplacement = {
      ...structuredClone(commerceProjectDocument),
      name: "",
    };

    await expect(
      repository.save(invalidReplacement as ProjectDocumentV1),
    ).rejects.toMatchObject({
      name: "RepositoryFailure",
      operation: "save",
      reason: "invalid-project-document",
    });
    expect(await repository.load(commerceProjectIds.project)).toEqual(
      commerceProjectDocument,
    );
  });

  test("rejects forged finalized provenance and preserves the valid document", async () => {
    const repository = track(createHarness());
    const valid = await finalizedProject(repository);

    await expect(repository.save(forgeFinalizedSnapshot(valid))).rejects.toMatchObject({
      name: "RepositoryFailure",
      operation: "save",
      reason: "invalid-project-document",
    });
    expect(await repository.load(commerceProjectIds.project)).toEqual(valid);
  });

  test("rejects forged operation evidence and preserves the valid document", async () => {
    const repository = track(createHarness());
    await repository.save(commerceProjectDocument);

    await expect(
      repository.save(forgeOperationEvidence(commerceProjectDocument)),
    ).rejects.toMatchObject({
      name: "RepositoryFailure",
      operation: "save",
      reason: "invalid-project-document",
    });
    expect(await repository.load(commerceProjectIds.project)).toEqual(
      commerceProjectDocument,
    );
  });

  test("returns null for a missing project", async () => {
    const repository = track(createHarness());

    await expect(repository.load(projectId("missing"))).resolves.toBeNull();
  });

  test(`${label} round-trips invalid working SQL without writing a revision`, async () => {
    const repository = track(createHarness());
    await repository.save(commerceProjectDocument);
    const buffer: WorkingBufferRecord = {
      projectId: commerceProjectIds.project,
      branchId: commerceProjectIds.leftBranch,
      baseRevisionId: commerceProjectIds.leftRevision,
      sql: "CREATE TABLE public.broken (;",
      identityDecisions: [],
      editorSelection: { from: 3, to: 9, scrollTop: 40 },
      paneLayout: {
        profile: "desktop",
        explorerWidthPx: 240,
        inspectorWidthPx: 320,
        explorerCollapsed: false,
        inspectorCollapsed: false,
        mobileTab: "editor",
      },
      updatedAt: "2026-08-29T00:00:00.000Z",
    };
    await repository.saveWorkingBuffer(buffer);
    expect(await repository.loadWorkingBuffer(
      commerceProjectIds.project,
      commerceProjectIds.leftBranch,
    )).toEqual(buffer);
    const reloaded = await repository.load(commerceProjectIds.project);
    expect(Object.keys(reloaded!.revisions)).toEqual(
      Object.keys(commerceProjectDocument.revisions),
    );
  });

  test("commits a revision document and removes its branch buffer as one transition", async () => {
    const repository = track(createHarness());
    const buffer = workingBuffer();
    const next = revisionDocument();
    await repository.save(commerceProjectDocument);
    await repository.saveWorkingBuffer(buffer);

    await repository.commitRevision(next, commerceProjectIds.leftBranch);

    await expect(repository.load(commerceProjectIds.project)).resolves.toEqual(next);
    await expect(
      repository.loadWorkingBuffer(
        commerceProjectIds.project,
        commerceProjectIds.leftBranch,
      ),
    ).resolves.toBeNull();
  });

  test("preserves both history and the branch buffer when a revision transition fails", async () => {
    const repository = track(createHarness());
    const buffer = workingBuffer();
    const invalid = { ...revisionDocument(), name: "" };
    await repository.save(commerceProjectDocument);
    await repository.saveWorkingBuffer(buffer);

    await expect(
      repository.commitRevision(invalid, commerceProjectIds.leftBranch),
    ).rejects.toMatchObject({
      name: "RepositoryFailure",
      operation: "commit-revision",
      reason: "invalid-project-document",
    });

    await expect(repository.load(commerceProjectIds.project)).resolves.toEqual(
      commerceProjectDocument,
    );
    await expect(
      repository.loadWorkingBuffer(
        commerceProjectIds.project,
        commerceProjectIds.leftBranch,
      ),
    ).resolves.toEqual(buffer);
  });

  test("lists updated projects first and breaks ties by code-unit id order", async () => {
    const repository = track(createHarness());
    await repository.save(
      project("project_z", "Zulu", "2026-08-24T08:00:00.000Z"),
    );
    await repository.save(
      project("project_a", "Alpha", "2026-08-24T08:00:00.000Z"),
    );
    await repository.save(
      project("project_m", "Middle", "2026-08-23T08:00:00.000Z"),
    );

    await expect(repository.list()).resolves.toEqual([
      {
        id: projectId("project_a"),
        name: "Alpha",
        updatedAt: "2026-08-24T08:00:00.000Z",
      },
      {
        id: projectId("project_z"),
        name: "Zulu",
        updatedAt: "2026-08-24T08:00:00.000Z",
      },
      {
        id: projectId("project_m"),
        name: "Middle",
        updatedAt: "2026-08-23T08:00:00.000Z",
      },
    ]);
  });
});

test("indexeddb rolls back the project put when branch-buffer deletion fails", async () => {
  const name = uniqueDatabaseName();
  const dependencies = {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
    beforeCommitRevisionBufferDelete() {
      throw new Error("injected buffer deletion failure");
    },
  } satisfies IndexedDbDependencies;
  const repository = track({
    repository: new IndexedDbProjectRepository(name, dependencies),
    cleanup: () => deleteDatabase(name, dependencies),
  });
  const buffer = workingBuffer();
  await repository.save(commerceProjectDocument);
  await repository.saveWorkingBuffer(buffer);

  await expect(
    repository.commitRevision(
      revisionDocument(),
      commerceProjectIds.leftBranch,
    ),
  ).rejects.toMatchObject({
    name: "RepositoryFailure",
    operation: "commit-revision",
    reason: "indexeddb-failure",
  });

  await expect(repository.load(commerceProjectIds.project)).resolves.toEqual(
    commerceProjectDocument,
  );
  await expect(
    repository.loadWorkingBuffer(
      commerceProjectIds.project,
      commerceProjectIds.leftBranch,
    ),
  ).resolves.toEqual(buffer);
});

interface RawProjectRow {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: string;
  readonly document: unknown;
}

async function writeRawRow(
  name: string,
  dependencies: IndexedDbDependencies,
  row: RawProjectRow,
): Promise<void> {
  const database = new Dexie(name, {
    indexedDB: dependencies.indexedDB,
    IDBKeyRange: dependencies.IDBKeyRange,
  });
  database.version(1).stores({ projects: "&id,name,updatedAt" });
  try {
    await database.table<RawProjectRow>("projects").put(row);
  } finally {
    database.close();
  }
}

function corruptIndexedDbHarness(): {
  readonly name: string;
  readonly dependencies: IndexedDbDependencies;
  readonly repository: IndexedDbProjectRepository;
  cleanup(): Promise<void>;
} {
  const name = uniqueDatabaseName();
  const dependencies = {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  } satisfies IndexedDbDependencies;
  const harness = {
    name,
    dependencies,
    repository: new IndexedDbProjectRepository(name, dependencies),
    cleanup: () => deleteDatabase(name, dependencies),
  };
  harnesses.add(harness);
  return harness;
}

describe("indexeddb corruption boundary", () => {
  test("rejects a corrupt stored project from load and list", async () => {
    const harness = corruptIndexedDbHarness();
    await writeRawRow(harness.name, harness.dependencies, {
      id: commerceProjectIds.project,
      name: commerceProjectDocument.name,
      updatedAt: commerceProjectDocument.updatedAt,
      document: { ...structuredClone(commerceProjectDocument), name: "" },
    });

    await expect(
      harness.repository.load(commerceProjectIds.project),
    ).rejects.toMatchObject({
      operation: "load",
      reason: "invalid-stored-project-document",
    });
    await expect(harness.repository.list()).rejects.toMatchObject({
      operation: "list",
      reason: "invalid-stored-project-document",
    });
  });

  test("rejects forged finalized provenance loaded from raw storage", async () => {
    const source = new InMemoryProjectRepository();
    const forged = forgeFinalizedSnapshot(await finalizedProject(source));
    const harness = corruptIndexedDbHarness();
    await writeRawRow(harness.name, harness.dependencies, {
      id: forged.id,
      name: forged.name,
      updatedAt: forged.updatedAt,
      document: forged,
    });

    await expect(harness.repository.load(forged.id)).rejects.toMatchObject({
      operation: "load",
      reason: "invalid-stored-project-document",
    });
    await expect(harness.repository.list()).rejects.toMatchObject({
      operation: "list",
      reason: "invalid-stored-project-document",
    });
  });

  test("rejects forged operation evidence loaded from raw storage", async () => {
    const forged = forgeOperationEvidence(commerceProjectDocument);
    const harness = corruptIndexedDbHarness();
    await writeRawRow(harness.name, harness.dependencies, {
      id: forged.id,
      name: forged.name,
      updatedAt: forged.updatedAt,
      document: forged,
    });

    await expect(harness.repository.load(forged.id)).rejects.toMatchObject({
      operation: "load",
      reason: "invalid-stored-project-document",
    });
    await expect(harness.repository.list()).rejects.toMatchObject({
      operation: "list",
      reason: "invalid-stored-project-document",
    });
  });

  test("rejects indexed summary fields that disagree with the document", async () => {
    const harness = corruptIndexedDbHarness();
    await writeRawRow(harness.name, harness.dependencies, {
      id: commerceProjectIds.project,
      name: "Wrong summary name",
      updatedAt: commerceProjectDocument.updatedAt,
      document: structuredClone(commerceProjectDocument),
    });

    await expect(
      harness.repository.load(commerceProjectIds.project),
    ).rejects.toMatchObject({
      operation: "load",
      reason: "stored-row-mismatch",
    });
    await expect(harness.repository.list()).rejects.toMatchObject({
      operation: "list",
      reason: "stored-row-mismatch",
    });
  });
});

function faultingDependencies(error: Error): IndexedDbDependencies {
  let openCount = 0;
  return {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
    addons: [
      (database: DexieDatabase) => {
        database.on("ready", () => {
          openCount += 1;
          if (openCount === 2) {
            throw error;
          }
        });
      },
    ],
  };
}

describe("indexeddb runtime failures", () => {
  test.each([
    [
      "quota exhaustion",
      new DOMException("Storage quota exhausted", "QuotaExceededError"),
      "quota-exceeded",
    ],
    [
      "transaction abort",
      new DOMException("Transaction aborted", "AbortError"),
      "transaction-failed",
    ],
    [
      "inactive transaction",
      new DOMException("Transaction inactive", "TransactionInactiveError"),
      "transaction-failed",
    ],
    [
      "generic storage failure",
      new Error("storage unavailable"),
      "indexeddb-failure",
    ],
  ])(
    "maps %s and preserves the previous project",
    async (_case, error, reason) => {
      const name = uniqueDatabaseName();
      const dependencies = faultingDependencies(error);
      const harness = {
        repository: new IndexedDbProjectRepository(name, dependencies),
        cleanup: () => deleteDatabase(name, dependencies),
      };
      const repository = track(harness);
      await repository.save(commerceProjectDocument);

      await expect(
        repository.save({ ...commerceProjectDocument, name: "Replacement" }),
      ).rejects.toMatchObject({
        name: "RepositoryFailure",
        operation: "save",
        reason,
      });
      await expect(
        repository.load(commerceProjectIds.project),
      ).resolves.toEqual(commerceProjectDocument);
    },
  );
});

test("isolates database names and deletes both databases exactly", async () => {
  const dependencies = {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  } satisfies IndexedDbDependencies;
  const firstName = uniqueDatabaseName();
  const secondName = uniqueDatabaseName();
  const first = new IndexedDbProjectRepository(firstName, dependencies);
  const second = new IndexedDbProjectRepository(secondName, dependencies);

  try {
    await first.save({ ...commerceProjectDocument, name: "First database" });
    await second.save({ ...commerceProjectDocument, name: "Second database" });

    await expect(first.load(commerceProjectIds.project)).resolves.toMatchObject({
      name: "First database",
    });
    await expect(second.load(commerceProjectIds.project)).resolves.toMatchObject({
      name: "Second database",
    });
    await expect(dependencies.indexedDB.databases()).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: firstName }),
        expect.objectContaining({ name: secondName }),
      ]),
    );
  } finally {
    await deleteDatabase(firstName, dependencies);
    await deleteDatabase(secondName, dependencies);
  }

  const remainingNames = (await dependencies.indexedDB.databases()).map(
    ({ name }) => name,
  );
  expect(remainingNames).not.toContain(firstName);
  expect(remainingNames).not.toContain(secondName);
});
