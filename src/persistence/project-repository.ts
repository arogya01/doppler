import type { WorkingBufferRecord } from "../project-workspace/working-buffer";
import type { BranchId, ProjectId } from "../semantic-engine";
import type { ProjectDocumentV1 } from "../project-workspace/project-document";

export interface ProjectSummary {
  readonly id: ProjectId;
  readonly name: string;
  readonly updatedAt: string;
}

export interface ProjectRepository {
  list(): Promise<readonly ProjectSummary[]>;
  load(id: ProjectId): Promise<ProjectDocumentV1 | null>;
  save(document: ProjectDocumentV1): Promise<void>;
  commitRevision(document: ProjectDocumentV1, branchId: BranchId): Promise<void>;
  loadWorkingBuffer(
    projectId: ProjectId,
    branchId: BranchId,
  ): Promise<WorkingBufferRecord | null>;
  saveWorkingBuffer(buffer: WorkingBufferRecord): Promise<void>;
  deleteWorkingBuffer(projectId: ProjectId, branchId: BranchId): Promise<void>;
}

export type RepositoryOperation =
  | "list"
  | "load"
  | "save"
  | "commit-revision"
  | "load-working-buffer"
  | "save-working-buffer"
  | "delete-working-buffer";

export class RepositoryFailure extends Error {
  readonly name = "RepositoryFailure";

  constructor(
    readonly operation: RepositoryOperation,
    readonly reason: string,
  ) {
    super(`${operation}: ${reason}`);
  }
}
