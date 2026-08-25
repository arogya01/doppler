import type { ProjectDocumentV1 } from "../project-workspace/project-document";
import type { ProjectId } from "../semantic-engine";

export interface ProjectSummary {
  readonly id: ProjectId;
  readonly name: string;
  readonly updatedAt: string;
}

export interface ProjectRepository {
  list(): Promise<readonly ProjectSummary[]>;
  load(id: ProjectId): Promise<ProjectDocumentV1 | null>;
  save(document: ProjectDocumentV1): Promise<void>;
}

export type RepositoryOperation = "list" | "load" | "save";

export class RepositoryFailure extends Error {
  readonly name = "RepositoryFailure";

  constructor(
    readonly operation: RepositoryOperation,
    readonly reason: string,
  ) {
    super(`${operation}: ${reason}`);
  }
}
