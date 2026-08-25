import Dexie, { type DexieOptions, type Table } from "dexie";
import type { ProjectDocumentV1 } from "../project-workspace/project-document";
import { validateProjectDocumentIntegrity } from "../project-workspace/project-integrity";
import type { ProjectId } from "../semantic-engine";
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
}

interface StoredProjectRow {
  readonly id: ProjectId;
  readonly name: string;
  readonly updatedAt: string;
  readonly document: ProjectDocumentV1;
}

const projectStore = "projects";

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

function validatedRow(
  row: unknown,
  operation: "list" | "load",
): StoredProjectRow {
  const candidate =
    row !== null && typeof row === "object"
      ? (row as Partial<StoredProjectRow>)
      : undefined;
  const parsed = validateProjectDocumentIntegrity(candidate?.document);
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
      projects: Table<StoredProjectRow, ProjectId>,
    ) => Promise<T>,
  ): Promise<T> {
    const database = new Dexie(
      this.databaseName,
      dexieOptions(this.dependencies),
    );
    database.version(1).stores({ [projectStore]: "&id,name,updatedAt" });

    try {
      return await action(
        database,
        database.table<StoredProjectRow, ProjectId>(projectStore),
      );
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
    return this.#withDatabase("list", async (_database, projects) => {
      const rows = await projects.toArray();
      return rows
        .map((row) => {
          const validated = validatedRow(row, "list");
          return {
            id: validated.id,
            name: validated.name,
            updatedAt: validated.updatedAt,
          };
        })
        .sort(compareSummaries)
        .map((summary) => structuredClone(summary));
    });
  }

  async load(id: ProjectId): Promise<ProjectDocumentV1 | null> {
    return this.#withDatabase("load", async (_database, projects) => {
      const row = await projects.get(id);
      if (row === undefined) {
        return null;
      }
      return structuredClone(validatedRow(row, "load").document);
    });
  }

  async save(document: ProjectDocumentV1): Promise<void> {
    const parsed = validateProjectDocumentIntegrity(document);
    if (!parsed.ok) {
      throw new RepositoryFailure("save", "invalid-project-document");
    }

    const row: StoredProjectRow = {
      id: parsed.value.id,
      name: parsed.value.name,
      updatedAt: parsed.value.updatedAt,
      document: structuredClone(parsed.value),
    };

    await this.#withDatabase("save", async (database, projects) => {
      await database.transaction("rw", projects, () => projects.put(row));
    });
  }
}
