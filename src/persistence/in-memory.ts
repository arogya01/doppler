import type { ProjectDocumentV1 } from "../project-workspace/project-document";
import { validateProjectDocumentIntegrity } from "../project-workspace/project-integrity";
import type { ProjectId } from "../semantic-engine";
import {
  RepositoryFailure,
  type ProjectRepository,
  type ProjectSummary,
  type RepositoryOperation,
} from "./project-repository";

export interface InMemoryFailure {
  readonly operation: RepositoryOperation;
  readonly call: number;
  readonly reason?: string;
}

export interface InMemoryProjectRepositoryOptions {
  readonly documents?: readonly ProjectDocumentV1[];
  readonly failures?: readonly InMemoryFailure[];
}

function cloneDocument(document: ProjectDocumentV1): ProjectDocumentV1 {
  return structuredClone(document);
}

function compareSummaries(left: ProjectSummary, right: ProjectSummary): number {
  return (
    compareCodeUnits(right.updatedAt, left.updatedAt) ||
    compareCodeUnits(left.id, right.id)
  );
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export class InMemoryProjectRepository implements ProjectRepository {
  readonly #documents = new Map<ProjectId, ProjectDocumentV1>();
  readonly #failures: readonly InMemoryFailure[];
  readonly #calls: Record<RepositoryOperation, number> = {
    list: 0,
    load: 0,
    save: 0,
  };

  constructor(options: InMemoryProjectRepositoryOptions = {}) {
    this.#failures = [...(options.failures ?? [])];
    for (const document of options.documents ?? []) {
      const parsed = validateProjectDocumentIntegrity(document);
      if (!parsed.ok) {
        throw new RepositoryFailure("save", "invalid-initial-document");
      }
      this.#documents.set(document.id, cloneDocument(parsed.value));
    }
  }

  #before(operation: RepositoryOperation): void {
    const call = ++this.#calls[operation];
    const failure = this.#failures.find(
      (candidate) => candidate.operation === operation && candidate.call === call,
    );
    if (failure) {
      throw new RepositoryFailure(operation, failure.reason ?? "injected-failure");
    }
  }

  async list(): Promise<readonly ProjectSummary[]> {
    this.#before("list");
    return [...this.#documents.values()]
      .map(({ id, name, updatedAt }) => ({ id, name, updatedAt }))
      .sort(compareSummaries)
      .map((summary) => structuredClone(summary));
  }

  async load(id: ProjectId): Promise<ProjectDocumentV1 | null> {
    this.#before("load");
    const document = this.#documents.get(id);
    return document ? cloneDocument(document) : null;
  }

  async save(document: ProjectDocumentV1): Promise<void> {
    this.#before("save");
    const parsed = validateProjectDocumentIntegrity(document);
    if (!parsed.ok) {
      throw new RepositoryFailure("save", "invalid-project-document");
    }
    this.#documents.set(document.id, cloneDocument(parsed.value));
  }
}
