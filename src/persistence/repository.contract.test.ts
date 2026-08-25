import Dexie, { type Dexie as DexieDatabase } from "dexie";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, describe, expect, test } from "vitest";
import {
  commerceProjectDocument,
  commerceProjectIds,
} from "../fixtures/commerce-project";
import type { ProjectDocumentV1 } from "../project-workspace/project-document";
import { projectId } from "../semantic-engine";
import { InMemoryProjectRepository } from "./in-memory";
import {
  IndexedDbProjectRepository,
  type IndexedDbDependencies,
} from "./indexeddb";
import type { ProjectRepository } from "./project-repository";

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

describe.each([
  ["memory", memoryHarness],
  ["indexeddb", indexedDbHarness],
] as const)("%s repository", (_name, createHarness) => {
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

  test("returns null for a missing project", async () => {
    const repository = track(createHarness());

    await expect(repository.load(projectId("missing"))).resolves.toBeNull();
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
  const database = new Dexie(name, dependencies);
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
