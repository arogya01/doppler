import type { ProjectDocumentV1 } from "../project-workspace/project-document";
import {
  validateProjectDocumentIntegrity,
  validateProjectDocumentIntegritySync,
} from "../project-workspace/project-integrity";
import {
  parseWorkingBuffer,
  workingBufferKey,
  type WorkingBufferRecord,
} from "../project-workspace/working-buffer";
import type { BranchId, ProjectId } from "../semantic-engine";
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

function cloneBuffer(buffer: WorkingBufferRecord): WorkingBufferRecord {
  return structuredClone(buffer);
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
  readonly #buffers = new Map<string, WorkingBufferRecord>();
  readonly #failures: readonly InMemoryFailure[];
  readonly #calls: Record<RepositoryOperation, number> = {
    list: 0,
    load: 0,
    save: 0,
    "commit-revision": 0,
    "load-working-buffer": 0,
    "save-working-buffer": 0,
    "delete-working-buffer": 0,
  };

  constructor(options: InMemoryProjectRepositoryOptions = {}) {
    this.#failures = [...(options.failures ?? [])];
    for (const document of options.documents ?? []) {
      const parsed = validateProjectDocumentIntegritySync(document);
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
    const parsed = await validateProjectDocumentIntegrity(document);
    if (!parsed.ok) {
      throw new RepositoryFailure("save", "invalid-project-document");
    }
    this.#documents.set(document.id, cloneDocument(parsed.value));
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
    this.#before("commit-revision");
    const nextDocument = cloneDocument(parsed.value);
    const bufferKey = workingBufferKey(parsed.value.id, branchId);
    this.#documents.set(parsed.value.id, nextDocument);
    this.#buffers.delete(bufferKey);
  }

  async loadWorkingBuffer(
    projectId: ProjectId,
    branchId: BranchId,
  ): Promise<WorkingBufferRecord | null> {
    this.#before("load-working-buffer");
    const buffer = this.#buffers.get(workingBufferKey(projectId, branchId));
    return buffer ? cloneBuffer(buffer) : null;
  }

  async saveWorkingBuffer(buffer: WorkingBufferRecord): Promise<void> {
    this.#before("save-working-buffer");
    const parsed = parseWorkingBuffer(buffer);
    if (!parsed.ok) {
      throw new RepositoryFailure("save-working-buffer", "invalid-working-buffer");
    }
    this.#buffers.set(
      workingBufferKey(parsed.value.projectId, parsed.value.branchId),
      cloneBuffer(parsed.value),
    );
  }

  async deleteWorkingBuffer(
    projectId: ProjectId,
    branchId: BranchId,
  ): Promise<void> {
    this.#before("delete-working-buffer");
    this.#buffers.delete(workingBufferKey(projectId, branchId));
  }
}
