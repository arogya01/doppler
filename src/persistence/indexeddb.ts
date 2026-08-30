import Dexie, { type DexieOptions, type Table } from "dexie";
import type { ProjectDocumentV1 } from "../project-workspace/project-document";
import { validateProjectDocumentIntegrity } from "../project-workspace/project-integrity";
import {
  parseWorkingBuffer,
  type WorkingBufferRecord,
} from "../project-workspace/working-buffer";
import type { BranchId, ProjectId } from "../semantic-engine";
import {
  RepositoryFailure,
  type ProjectRepository,
  type ProjectSummary,
  type RepositoryOperation,
} from "./project-repository";

export interface IndexedDbDependencies {
  readonly indexedDB: IDBFactory;
  readonly IDBKeyRange: typeof IDBKeyRange;
  readonly addons?: DexieOptions["addons"];
  readonly beforeCommitRevisionBufferDelete?: () => void | Promise<void>;
}

interface StoredProjectRow {
  readonly id: ProjectId;
  readonly name: string;
  readonly updatedAt: string;
  readonly document: ProjectDocumentV1;
}

const projectStore = "projects";
const workingBufferStore = "workingBuffers";

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareSummaries(left: ProjectSummary, right: ProjectSummary): number {
  return (
    compareCodeUnits(right.updatedAt, left.updatedAt) ||
    compareCodeUnits(left.id, right.id)
  );
}

function errorNames(error: unknown): readonly string[] {
  const names: string[] = [];
  const seen = new Set<object>();
  let candidate = error;

  while (candidate !== null && typeof candidate === "object") {
    if (seen.has(candidate)) {
      break;
    }
    seen.add(candidate);
    if ("name" in candidate) {
      names.push(String(candidate.name));
    }
    candidate = "inner" in candidate ? candidate.inner : undefined;
  }
  return names;
}

function failureReason(error: unknown): string {
  const names = errorNames(error);

  if (names.includes("QuotaExceededError")) {
    return "quota-exceeded";
  }
  if (
    names.includes("AbortError") ||
    names.includes("TransactionInactiveError") ||
    names.includes("InvalidStateError")
  ) {
    return "transaction-failed";
  }
  return "indexeddb-failure";
}

function dexieOptions(
  dependencies: IndexedDbDependencies,
): DexieOptions {
  const options: DexieOptions = {
    indexedDB: dependencies.indexedDB,
    IDBKeyRange: dependencies.IDBKeyRange,
  };
  return dependencies.addons === undefined
    ? options
    : { ...options, addons: dependencies.addons };
}

async function validatedRow(
  row: unknown,
  operation: "list" | "load",
): Promise<StoredProjectRow> {
  const candidate =
    row !== null && typeof row === "object"
      ? (row as Partial<StoredProjectRow>)
      : undefined;
  const parsed = await validateProjectDocumentIntegrity(candidate?.document);
  if (!parsed.ok) {
    throw new RepositoryFailure(operation, "invalid-stored-project-document");
  }

  if (
    candidate?.id !== parsed.value.id ||
    candidate.name !== parsed.value.name ||
    candidate.updatedAt !== parsed.value.updatedAt
  ) {
    throw new RepositoryFailure(operation, "stored-row-mismatch");
  }

  return {
    id: parsed.value.id,
    name: parsed.value.name,
    updatedAt: parsed.value.updatedAt,
    document: parsed.value,
  };
}

function parsedWorkingBuffer(
  row: unknown,
  operation: Extract<
    RepositoryOperation,
    "load-working-buffer" | "save-working-buffer"
  >,
): WorkingBufferRecord {
  const parsed = parseWorkingBuffer(row);
  if (!parsed.ok) {
    throw new RepositoryFailure(operation, "invalid-working-buffer");
  }
  return parsed.value;
}

export class IndexedDbProjectRepository implements ProjectRepository {
  constructor(
    readonly databaseName: string,
    readonly dependencies: IndexedDbDependencies = {
      indexedDB: globalThis.indexedDB,
      IDBKeyRange: globalThis.IDBKeyRange,
    },
  ) {}

  async #withDatabase<T>(
    operation: RepositoryOperation,
    action: (
      database: Dexie,
      tables: {
        readonly projects: Table<StoredProjectRow, ProjectId>;
        readonly workingBuffers: Table<
          WorkingBufferRecord,
          [ProjectId, BranchId]
        >;
      },
    ) => Promise<T>,
  ): Promise<T> {
    const database = new Dexie(
      this.databaseName,
      dexieOptions(this.dependencies),
    );
    database.version(1).stores({ [projectStore]: "&id,name,updatedAt" });
    database.version(2).stores({
      [projectStore]: "&id,name,updatedAt",
      [workingBufferStore]: "&[projectId+branchId],projectId,updatedAt",
    });

    try {
      return await action(database, {
        projects: database.table<StoredProjectRow, ProjectId>(projectStore),
        workingBuffers: database.table<WorkingBufferRecord, [ProjectId, BranchId]>(
          workingBufferStore,
        ),
      });
    } catch (error) {
      if (error instanceof RepositoryFailure) {
        throw error;
      }
      throw new RepositoryFailure(operation, failureReason(error));
    } finally {
      database.close();
    }
  }

  async list(): Promise<readonly ProjectSummary[]> {
    return this.#withDatabase("list", async (_database, tables) => {
      const rows = await tables.projects.toArray();
      const summaries = await Promise.all(
        rows.map(async (row) => {
          const validated = await validatedRow(row, "list");
          return {
            id: validated.id,
            name: validated.name,
            updatedAt: validated.updatedAt,
          };
        }),
      );
      return summaries
        .sort(compareSummaries)
        .map((summary) => structuredClone(summary));
    });
  }

  async load(id: ProjectId): Promise<ProjectDocumentV1 | null> {
    return this.#withDatabase("load", async (_database, tables) => {
      const row = await tables.projects.get(id);
      if (row === undefined) {
        return null;
      }
      return structuredClone((await validatedRow(row, "load")).document);
    });
  }

  async save(document: ProjectDocumentV1): Promise<void> {
    const parsed = await validateProjectDocumentIntegrity(document);
    if (!parsed.ok) {
      throw new RepositoryFailure("save", "invalid-project-document");
    }

    const row: StoredProjectRow = {
      id: parsed.value.id,
      name: parsed.value.name,
      updatedAt: parsed.value.updatedAt,
      document: structuredClone(parsed.value),
    };

    await this.#withDatabase("save", async (database, tables) => {
      await database.transaction("rw", tables.projects, () =>
        tables.projects.put(row),
      );
    });
  }

  async commitRevision(
    document: ProjectDocumentV1,
    branchId: BranchId,
  ): Promise<void> {
    const parsed = await validateProjectDocumentIntegrity(document);
    if (!parsed.ok) {
      throw new RepositoryFailure(
        "commit-revision",
        "invalid-project-document",
      );
    }
    const row: StoredProjectRow = {
      id: parsed.value.id,
      name: parsed.value.name,
      updatedAt: parsed.value.updatedAt,
      document: structuredClone(parsed.value),
    };

    await this.#withDatabase("commit-revision", async (database, tables) => {
      await database.transaction(
        "rw",
        tables.projects,
        tables.workingBuffers,
        async () => {
          await tables.projects.put(row);
          await this.dependencies.beforeCommitRevisionBufferDelete?.();
          await tables.workingBuffers.delete([parsed.value.id, branchId]);
        },
      );
    });
  }

  async loadWorkingBuffer(
    projectId: ProjectId,
    branchId: BranchId,
  ): Promise<WorkingBufferRecord | null> {
    return this.#withDatabase(
      "load-working-buffer",
      async (_database, tables) => {
        const row = await tables.workingBuffers.get([projectId, branchId]);
        if (row === undefined) {
          return null;
        }
        return structuredClone(
          parsedWorkingBuffer(row, "load-working-buffer"),
        );
      },
    );
  }

  async saveWorkingBuffer(buffer: WorkingBufferRecord): Promise<void> {
    const parsed = parsedWorkingBuffer(buffer, "save-working-buffer");
    await this.#withDatabase("save-working-buffer", async (database, tables) => {
      await database.transaction("rw", tables.workingBuffers, () =>
        tables.workingBuffers.put(structuredClone(parsed)),
      );
    });
  }

  async deleteWorkingBuffer(
    projectId: ProjectId,
    branchId: BranchId,
  ): Promise<void> {
    await this.#withDatabase(
      "delete-working-buffer",
      async (database, tables) => {
        await database.transaction("rw", tables.workingBuffers, () =>
          tables.workingBuffers.delete([projectId, branchId]),
        );
      },
    );
  }
}
