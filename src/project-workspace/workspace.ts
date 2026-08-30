import {
  objectKindRegistry,
} from "../object-kinds/registry";
import {
  postgresSchema,
  type ImportSqlResult,
} from "../postgres-schema";
import {
  RepositoryFailure,
  type ProjectRepository,
  type RepositoryOperation,
} from "../persistence/project-repository";
import {
  analyzeHistory,
  createSemanticEngine,
  objectAddress,
  objectId,
  type Branch,
  type BranchId,
  type MergeProposalContent,
  type ObjectId,
  type ProjectId,
  type RevisionId,
  type SchemaRevision,
  type SemanticEngine,
  type ValidatedSchemaSnapshot,
} from "../semantic-engine";
import { analyzeWorkingBuffer } from "./analyze-working-buffer";
import { branchRelation } from "./branch-relation";
import {
  mergeRequestUiStatus,
  type MergeRequestUiStatus,
} from "./merge-request-status";
import type { IdentityDecision } from "../semantic-engine/identity-decision";
import type {
  RevisionBlocker,
  WorkingBufferAnalysis,
  WorkingBufferRecord,
} from "./working-buffer";
import type { ConsumerEvidence, DeclaredConsumer } from "../consumer-impact/model";
import {
  serializeProjectDocument,
  type ProjectDocumentV1,
  type StoredMergeProposalV1,
} from "./project-document";
import { validateProjectDocumentIntegrity } from "./project-integrity";
import {
  type ProjectWorkspace,
  type WorkspaceCommand,
  type WorkspaceProblem,
  type WorkspaceResult,
  type WorkspaceView,
} from "./commands";
import {
  assembleProjectHomeView,
  formatAge,
  isDirtyWorkingBuffer,
  type DirtyWorkingBuffer,
  type ProjectHomeMergeRequestAge,
} from "./project-home";

export interface CreateProjectWorkspaceInput {
  readonly repository: ProjectRepository;
  readonly demoProject?: ProjectDocumentV1;
  readonly semanticEngine?: SemanticEngine;
  readonly postgresAdapter?: typeof postgresSchema;
  readonly nextObjectId?: () => ObjectId;
  readonly consumerInventory?: ConsumerEvidence;
  readonly now?: () => string;
}

const defaultEngine = createSemanticEngine(objectKindRegistry);
type WorkspaceFailure = Extract<WorkspaceResult, { readonly ok: false }>;

function ownValue<Value>(
  record: Readonly<Record<string, Value>>,
  key: string,
): Value | undefined {
  return Object.prototype.hasOwnProperty.call(record, key)
    ? record[key]
    : undefined;
}

function failure(...problems: readonly WorkspaceProblem[]): WorkspaceFailure {
  return { ok: false, problems };
}

function persistenceFailure(
  error: unknown,
  fallbackOperation: RepositoryOperation,
): WorkspaceFailure {
  return error instanceof RepositoryFailure
    ? failure({
        kind: "persistence-problem",
        operation: error.operation,
        reason: error.reason,
      })
    : failure({
        kind: "persistence-problem",
        operation: fallbackOperation,
        reason: "unexpected-repository-failure",
      });
}

function branchById(
  document: ProjectDocumentV1,
  id: BranchId,
): Branch | WorkspaceFailure {
  return ownValue(document.branches, id) ??
    failure({ kind: "branch-not-found", branchId: id });
}

function revisionById(
  document: ProjectDocumentV1,
  id: RevisionId,
): SchemaRevision | WorkspaceFailure {
  return ownValue(document.revisions, id) ??
    failure({ kind: "revision-not-found", revisionId: id });
}

function isFailure(value: unknown): value is WorkspaceFailure {
  return (
    typeof value === "object" &&
    value !== null &&
    "ok" in value &&
    (value as { readonly ok: unknown }).ok === false
  );
}

function conflictResolutionFailure(
  analysis: WorkspaceFailure,
  proposalId: StoredMergeProposalV1["id"],
): {
  readonly failure: WorkspaceFailure;
  readonly staleOnly: boolean;
} | null {
  const semantic = analysis.problems.find(
    (problem) => problem.kind === "semantic-calculation-failed",
  );
  if (
    semantic?.kind !== "semantic-calculation-failed" ||
    semantic.problems.length === 0 ||
    !semantic.problems.every(
      (problem) =>
        problem.kind === "invalid-conflict-resolution" &&
        (problem.reason === "stale-conflict" ||
          problem.reason === "duplicate-resolution"),
    )
  ) {
    return null;
  }
  return {
    failure: failure({
      kind: "stale-or-duplicate-resolution",
      proposalId,
      problems: semantic.problems,
    }),
    staleOnly: semantic.problems.every(
      (problem) =>
        problem.kind === "invalid-conflict-resolution" &&
        problem.reason === "stale-conflict",
    ),
  };
}

function isProposalOutOfDate(
  document: ProjectDocumentV1,
  proposal: StoredMergeProposalV1,
): boolean {
  const sourceHead = document.branches[proposal.sourceBranchId]?.headRevisionId;
  const targetHead = document.branches[proposal.targetBranchId]?.headRevisionId;
  return (
    sourceHead !== proposal.sourceRevisionId ||
    targetHead !== proposal.targetRevisionId
  );
}

function migrationForProposal(
  semanticEngine: SemanticEngine,
  postgresAdapter: typeof postgresSchema,
  document: ProjectDocumentV1,
  proposal: StoredMergeProposalV1,
  analysis: MergeProposalContent,
): { readonly sql: string | null; readonly blocker: string | null } {
  if (analysis.conflicts.length > 0) return { sql: null, blocker: null };
  if (analysis.validation.some((entry) => !entry.ok)) return { sql: null, blocker: null };
  const target = ownValue(document.revisions, proposal.targetRevisionId);
  if (!target) {
    return { sql: null, blocker: "The pinned target revision is missing." };
  }
  const compared = semanticEngine.compareSnapshots({
    base: target.snapshot,
    target: analysis.proposedSnapshot as ValidatedSchemaSnapshot,
  });
  if (!compared.ok) {
    return { sql: null, blocker: "The proposed snapshot could not be compared." };
  }
  const rendered = postgresAdapter.renderMigration(compared.value);
  if (rendered.ok) return { sql: rendered.value, blocker: null };
  return {
    sql: null,
    blocker: rendered.problems
      .map((problem) =>
        "reason" in problem && typeof problem.reason === "string"
          ? problem.reason
          : problem.kind,
      )
      .join("; "),
  };
}

function reviewPresentation(
  semanticEngine: SemanticEngine,
  postgresAdapter: typeof postgresSchema,
  document: ProjectDocumentV1,
  proposal: StoredMergeProposalV1,
  analysis: MergeProposalContent,
): {
  readonly status: MergeRequestUiStatus;
  readonly ready: boolean;
  readonly migrationBlocker: string | null;
  readonly migrationSql: string | null;
} {
  const sourceHead =
    document.branches[proposal.sourceBranchId]?.headRevisionId ??
    proposal.sourceRevisionId;
  const targetHead =
    document.branches[proposal.targetBranchId]?.headRevisionId ??
    proposal.targetRevisionId;
  let status = mergeRequestUiStatus({
    proposal,
    sourceHeadRevisionId: sourceHead,
    targetHeadRevisionId: targetHead,
    analysis,
    pending: false,
  });
  const migration = migrationForProposal(
    semanticEngine,
    postgresAdapter,
    document,
    proposal,
    analysis,
  );
  if (status === "ready" && migration.blocker !== null) {
    status = "invalid-proposed-schema";
  }
  return {
    status,
    ready: status === "ready",
    migrationBlocker: migration.blocker,
    migrationSql: migration.sql,
  };
}

function reviewView(
  semanticEngine: SemanticEngine,
  postgresAdapter: typeof postgresSchema,
  document: ProjectDocumentV1,
  proposal: StoredMergeProposalV1,
  analysis: MergeProposalContent,
  consumerInventory: ConsumerEvidence,
): Extract<WorkspaceView, { kind: "merge-request" }> {
  const sourceBranch = document.branches[proposal.sourceBranchId]!;
  const targetBranch = document.branches[proposal.targetBranchId]!;
  const sourceRevision = ownValue(document.revisions, proposal.sourceRevisionId);
  const targetRevision = ownValue(document.revisions, proposal.targetRevisionId);
  const presentation = reviewPresentation(
    semanticEngine,
    postgresAdapter,
    document,
    proposal,
    analysis,
  );
  const compared = targetRevision
    ? semanticEngine.compareSnapshots({
        base: targetRevision.snapshot,
        target: analysis.proposedSnapshot,
      })
    : null;
  return {
    kind: "merge-request",
    projectId: document.id,
    proposalId: proposal.id,
    title: proposal.title,
    baseRevisionId: proposal.baseRevisionId,
    sourceRevisionId: proposal.sourceRevisionId,
    targetRevisionId: proposal.targetRevisionId,
    sourceBranchId: sourceBranch.id,
    sourceBranchName: sourceBranch.name,
    targetBranchId: targetBranch.id,
    targetBranchName: targetBranch.name,
    sourceHeadMessage: sourceRevision?.message ?? "",
    targetHeadMessage: targetRevision?.message ?? "",
    proposal: analysis,
    conflicts: analysis.conflicts,
    status: presentation.status,
    ready: presentation.ready,
    migrationBlocker: presentation.migrationBlocker,
    migrationSql: presentation.migrationSql,
    targetToResultDiff: compared?.ok ? compared.value : null,
    finalizedRevisionId:
      proposal.status === "merged" ? proposal.finalizedRevisionId : null,
    consumerEvidence: consumerEvidenceForReview(
      consumerInventory,
      document.id,
      analysis,
    ),
  };
}

function consumerEvidenceForReview(
  inventory: ConsumerEvidence,
  projectId: ProjectId,
  analysis: MergeProposalContent,
): ConsumerEvidence {
  if (inventory.kind === "unavailable") return inventory;

  const affectedObjectIds = new Set(
    analysis.proofs.flatMap((proof) => proof.objectIds),
  );
  const consumers: DeclaredConsumer[] = [];
  for (const consumer of inventory.consumers) {
    if (consumer.projectId !== projectId) continue;
    const targetObjectIds = consumer.targetObjectIds.filter((objectId) =>
      affectedObjectIds.has(objectId),
    );
    if (targetObjectIds.length > 0) {
      consumers.push({ ...consumer, targetObjectIds });
    }
  }
  return {
    kind: "declared",
    coverage: inventory.coverage,
    consumers,
  };
}

function analyzeStoredProposal(
  semanticEngine: SemanticEngine,
  document: ProjectDocumentV1,
  proposal: StoredMergeProposalV1,
):
  | { readonly ok: true; readonly value: MergeProposalContent }
  | WorkspaceFailure {
  const base = revisionById(document, proposal.baseRevisionId);
  const target = revisionById(document, proposal.targetRevisionId);
  const source = revisionById(document, proposal.sourceRevisionId);
  if (isFailure(base)) return base;
  if (isFailure(target)) return target;
  if (isFailure(source)) return source;
  const analyzed = semanticEngine.analyzeMerge({
    base: base.snapshot,
    left: target.snapshot,
    right: source.snapshot,
    resolutions: proposal.resolutions,
  });
  return analyzed.ok
    ? analyzed
    : failure({
        kind: "semantic-calculation-failed",
        problems: analyzed.problems,
      });
}

function homeMergeRequests(
  semanticEngine: SemanticEngine,
  document: ProjectDocumentV1,
  viewedAt: string,
): Extract<WorkspaceView, { kind: "project-home" }>["mergeRequests"] {
  return Object.values(document.proposals).map((proposal) => {
    const source = document.branches[proposal.sourceBranchId];
    const target = document.branches[proposal.targetBranchId];
    const analysis = analyzeStoredProposal(semanticEngine, document, proposal);
    const age: ProjectHomeMergeRequestAge =
      proposal.createdAt === undefined
        ? {
            ageKind: "unavailable",
            createdAt: null,
            ageLabel: "Age unavailable",
          }
        : {
            ageKind: "known",
            createdAt: proposal.createdAt,
            ageLabel: formatAge(proposal.createdAt, viewedAt),
          };
    const baseRow = {
      id: proposal.id,
      title: proposal.title,
      sourceBranchName: source?.name ?? "",
      targetBranchName: target?.name ?? "",
      conflictCount: analysis.ok ? analysis.value.conflicts.length : 0,
      ...age,
      sourceRevisionId: proposal.sourceRevisionId,
      targetRevisionId: proposal.targetRevisionId,
    };
    if (proposal.status === "merged") {
      return {
        ...baseRow,
        status: "merged",
        finalizedRevisionId: proposal.finalizedRevisionId,
      };
    }
    return {
      ...baseRow,
      status: mergeRequestUiStatus({
        proposal,
        sourceHeadRevisionId: source?.headRevisionId ?? proposal.sourceRevisionId,
        targetHeadRevisionId: target?.headRevisionId ?? proposal.targetRevisionId,
        analysis: analysis.ok ? analysis.value : null,
        pending: false,
      }),
    };
  });
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function workbenchBranches(
  document: ProjectDocumentV1,
): readonly { readonly id: BranchId; readonly name: string }[] {
  return Object.values(document.branches)
    .map((branch) => ({ id: branch.id, name: branch.name }))
    .sort(
      (left, right) =>
        compareCodeUnits(left.name, right.name) ||
        compareCodeUnits(left.id, right.id),
    );
}

function renderSql(
  postgresAdapter: typeof postgresSchema,
  snapshot: ValidatedSchemaSnapshot,
): string {
  const rendered = postgresAdapter.renderSnapshot(snapshot);
  return rendered.ok ? rendered.value : "";
}

function recentRevisionsForBranch(
  document: ProjectDocumentV1,
  headRevisionId: RevisionId,
  semanticEngine: SemanticEngine,
  postgresAdapter: typeof postgresSchema,
): Extract<WorkspaceView, { kind: "workbench" }>["recentRevisions"] {
  const seen = new Set<RevisionId>();
  const pending: RevisionId[] = [headRevisionId];
  const revisions: SchemaRevision[] = [];
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const revision = ownValue(document.revisions, id);
    if (!revision) continue;
    revisions.push(revision);
    pending.push(...revision.parentIds);
  }
  return revisions
    .sort(
      (left, right) =>
        compareCodeUnits(right.createdAt, left.createdAt) ||
        compareCodeUnits(right.id, left.id),
    )
    .map((revision) => {
      const parentRevisionId = revision.parentIds[0] ?? null;
      const parent = parentRevisionId
        ? ownValue(document.revisions, parentRevisionId)
        : undefined;
      const compared =
        parent === undefined
          ? null
          : semanticEngine.compareSnapshots({
              base: parent.snapshot,
              target: revision.snapshot,
            });
      return {
        id: revision.id,
        message: revision.message,
        createdAt: revision.createdAt,
        parentCount: revision.parentIds.length,
        evidenceKind: revision.evidence.kind,
        sql: renderSql(postgresAdapter, revision.snapshot),
        parentRevisionId,
        parentDiff: compared?.ok ? compared.value : null,
        snapshot: revision.snapshot,
      };
    });
}

function workbenchView(
  document: ProjectDocumentV1,
  branch: Branch,
  analysis: WorkingBufferAnalysis,
  semanticEngine: SemanticEngine,
  postgresAdapter: typeof postgresSchema,
): Extract<WorkspaceView, { kind: "workbench" }> {
  const defaultTarget = ownValue(
    document.branches,
    document.defaultTargetBranchId,
  );
  const relation = defaultTarget
    ? branchRelation(
        branch.headRevisionId,
        defaultTarget.headRevisionId,
        document.revisions,
      )
    : null;
  const baseRevision = ownValue(document.revisions, analysis.buffer.baseRevisionId);
  const headRevision = ownValue(document.revisions, branch.headRevisionId);
  return {
    kind: "workbench",
    projectId: document.id,
    projectName: document.name,
    branchId: branch.id,
    branchName: branch.name,
    defaultTargetBranchId: defaultTarget?.id ?? null,
    defaultTargetBranchName: defaultTarget?.name ?? null,
    aheadCount: relation?.ahead ?? null,
    behindCount: relation?.behind ?? null,
    analysis,
    branches: workbenchBranches(document),
    validationLabel:
      analysis.state === "clean" || analysis.state === "valid-working-changes"
        ? "Schema valid"
        : "Needs attention",
    headSnapshot: headRevision?.snapshot ?? analysis.candidateSnapshot ?? {
      formatVersion: 1,
      objects: {},
    } as ValidatedSchemaSnapshot,
    baseSql: baseRevision ? renderSql(postgresAdapter, baseRevision.snapshot) : "",
    branchHeadSql: headRevision
      ? renderSql(postgresAdapter, headRevision.snapshot)
      : "",
    headToBufferDiff:
      headRevision && analysis.candidateSnapshot
        ? (() => {
            const compared = semanticEngine.compareSnapshots({
              base: headRevision.snapshot,
              target: analysis.candidateSnapshot,
            });
            return compared.ok ? compared.value : null;
          })()
        : null,
    recentRevisions: recentRevisionsForBranch(
      document,
      branch.headRevisionId,
      semanticEngine,
      postgresAdapter,
    ),
  };
}

function finalizedProposalForRevision(
  document: ProjectDocumentV1,
  revisionId: RevisionId,
): Extract<StoredMergeProposalV1, { readonly status: "merged" }> | undefined {
  return Object.values(document.proposals).find(
    (
      proposal,
    ): proposal is Extract<
      StoredMergeProposalV1,
      { readonly status: "merged" }
    > =>
      proposal.status === "merged" &&
      proposal.finalizedRevisionId === revisionId,
  );
}

async function validatedSave(
  repository: ProjectRepository,
  candidate: ProjectDocumentV1,
  viewForDocument: (
    savedDocument: ProjectDocumentV1,
  ) => WorkspaceView | Promise<WorkspaceView>,
): Promise<WorkspaceResult> {
  const parsed = await validateProjectDocumentIntegrity(candidate);
  if (!parsed.ok) {
    return failure({
      kind: "invalid-project-transition",
      problems: parsed.problems,
    });
  }
  try {
    await repository.save(parsed.value);
  } catch (error) {
    return persistenceFailure(error, "save");
  }
  return { ok: true, view: await viewForDocument(parsed.value) };
}

function withRevision(
  document: ProjectDocumentV1,
  branch: Branch,
  revision: SchemaRevision,
  updatedAt: string,
): ProjectDocumentV1 {
  return {
    ...document,
    updatedAt,
    revisions: { ...document.revisions, [revision.id]: revision },
    branches: {
      ...document.branches,
      [branch.id]: { ...branch, headRevisionId: revision.id },
    },
  };
}

function duplicateRevision(
  document: ProjectDocumentV1,
  id: RevisionId,
): WorkspaceResult | undefined {
  return ownValue(document.revisions, id)
    ? failure({ kind: "duplicate-revision-id", revisionId: id })
    : undefined;
}

async function importSqlProject(
  command: Extract<WorkspaceCommand, { kind: "import-sql" }>,
  postgresAdapter: typeof postgresSchema,
  nextObjectId: (() => ObjectId) | undefined,
): Promise<
  | { readonly ok: true; readonly document: ProjectDocumentV1 }
  | WorkspaceFailure
> {
  if (command.projectName.trim().length === 0) {
    return failure({ kind: "blank-name", field: "project" });
  }
  if (command.branchName.trim().length === 0) {
    return failure({ kind: "blank-name", field: "branch" });
  }
  const explicitObjectIds = command.objectIds;
  if (explicitObjectIds === undefined && nextObjectId === undefined) {
    return failure({ kind: "object-id-factory-unavailable" });
  }
  let cursor = 0;
  const exhausted = Symbol("object-id-input-exhausted");
  const factoryFailed = Symbol("object-id-factory-failed");
  let imported: ImportSqlResult;
  try {
    imported = await postgresAdapter.importSql({
      sql: command.sql,
      nextId: () => {
        if (explicitObjectIds !== undefined) {
          const id = explicitObjectIds[cursor++];
          if (id === undefined) throw exhausted;
          return id;
        }
        try {
          return nextObjectId!();
        } catch {
          throw factoryFailed;
        }
      },
    });
  } catch (error) {
    if (error === exhausted) {
      return failure({
        kind: "object-id-input-exhausted",
        supplied: explicitObjectIds!.length,
      });
    }
    if (error === factoryFailed) {
      return failure({ kind: "object-id-factory-failed" });
    }
    throw error;
  }
  if (!imported.ok) {
    return failure({ kind: "sql-import-failed", problems: imported.problems });
  }
  if (
    explicitObjectIds !== undefined &&
    cursor !== explicitObjectIds.length
  ) {
    return failure({
      kind: "unused-object-ids",
      supplied: explicitObjectIds.length,
      used: cursor,
    });
  }
  const revision: SchemaRevision = {
    id: command.revisionId,
    parentIds: [],
    snapshot: imported.value.snapshot,
    evidence: { kind: "import" },
    message: "Import PostgreSQL schema",
    createdAt: command.createdAt,
  };
  const branch: Branch = {
    id: command.branchId,
    name: command.branchName,
    headRevisionId: command.revisionId,
  };
  return {
    ok: true,
    document: {
      formatVersion: 1,
      id: command.projectId,
      name: command.projectName,
      createdAt: command.createdAt,
      updatedAt: command.updatedAt,
      defaultTargetBranchId: branch.id,
      revisions: { [revision.id]: revision },
      branches: { [branch.id]: branch },
      proposals: {},
    },
  };
}

export function createProjectWorkspace(
  input: CreateProjectWorkspaceInput,
): ProjectWorkspace {
  const {
    repository,
    demoProject,
    semanticEngine = defaultEngine,
    postgresAdapter = postgresSchema,
    nextObjectId,
    consumerInventory = { kind: "unavailable" },
    now = () => new Date().toISOString(),
  } = input;
  let workingObjectSequence = 0;
  const objectIdFactory =
    nextObjectId ??
    (() => objectId(`working_${++workingObjectSequence}`));

  async function loadProject(
    projectId: ProjectId,
  ): Promise<ProjectDocumentV1 | WorkspaceFailure> {
    try {
      const document = await repository.load(projectId);
      if (!document) return failure({ kind: "project-not-found", projectId });
      const validated = await validateProjectDocumentIntegrity(document);
      return validated.ok
        ? validated.value
        : failure({
            kind: "invalid-project-transition",
            problems: validated.problems,
          });
    } catch (error) {
      return persistenceFailure(error, "load");
    }
  }

  async function execute(command: WorkspaceCommand): Promise<WorkspaceResult> {
    if (command.kind === "list-projects") {
      try {
        return {
          ok: true,
          view: { kind: "project-list", projects: await repository.list() },
        };
      } catch (error) {
        return persistenceFailure(error, "list");
      }
    }

    async function projectHomeViewFor(
      currentDocument: ProjectDocumentV1,
    ): Promise<Extract<WorkspaceView, { kind: "project-home" }> | WorkspaceFailure> {
      const viewedAt = now();
      const dirtyBuffers: Record<string, DirtyWorkingBuffer> = {};
      for (const branch of Object.values(currentDocument.branches)) {
        let stored: WorkingBufferRecord | null;
        try {
          stored = await repository.loadWorkingBuffer(
            currentDocument.id,
            branch.id,
          );
        } catch (error) {
          return persistenceFailure(error, "load-working-buffer");
        }
        if (!stored) continue;
        const head = revisionById(currentDocument, branch.headRevisionId);
        if (isFailure(head)) return head;
        const rendered = postgresAdapter.renderSnapshot(head.snapshot);
        const headSql = rendered.ok ? rendered.value : "";
        if (!isDirtyWorkingBuffer(stored, headSql)) continue;
        const baseRevision = revisionById(currentDocument, stored.baseRevisionId);
        if (isFailure(baseRevision)) return baseRevision;
        const analysis = await analyzeWorkingBuffer({
          buffer: stored,
          branchHeadRevisionId: branch.headRevisionId,
          baseSnapshot: baseRevision.snapshot,
          importSql: postgresAdapter.importSql,
          nextObjectId: objectIdFactory,
          compareSnapshots: semanticEngine.compareSnapshots,
        });
        dirtyBuffers[branch.id] = { buffer: stored, analysis };
      }
      const defaultTarget = ownValue(
        currentDocument.branches,
        currentDocument.defaultTargetBranchId,
      );
      const relations: Record<string, { ahead: number; behind: number }> = {};
      for (const branch of Object.values(currentDocument.branches)) {
        relations[branch.id] = defaultTarget
          ? branchRelation(
              branch.headRevisionId,
              defaultTarget.headRevisionId,
              currentDocument.revisions,
            )
          : { ahead: 0, behind: 0 };
      }
      return assembleProjectHomeView({
        document: currentDocument,
        relations,
        dirtyBuffers,
        mergeRequests: homeMergeRequests(semanticEngine, currentDocument, viewedAt),
        viewedAt,
      });
    }

    async function projectHomeResult(
      currentDocument: ProjectDocumentV1,
    ): Promise<WorkspaceResult> {
      const view = await projectHomeViewFor(currentDocument);
      return isFailure(view) ? view : { ok: true, view };
    }

    async function persistThenHome(
      candidate: ProjectDocumentV1,
    ): Promise<WorkspaceResult> {
      const parsed = await validateProjectDocumentIntegrity(candidate);
      if (!parsed.ok) {
        return failure({
          kind: "invalid-project-transition",
          problems: parsed.problems,
        });
      }
      try {
        await repository.save(parsed.value);
      } catch (error) {
        return persistenceFailure(error, "save");
      }
      return projectHomeResult(parsed.value);
    }

    if (command.kind === "reset-demo") {
      if (!demoProject) return failure({ kind: "demo-project-unavailable" });
      return persistThenHome(demoProject);
    }

    if (command.kind === "import-project-json") {
      const parsed = await validateProjectDocumentIntegrity(command.json);
      if (!parsed.ok) {
        return failure({
          kind: "project-import-failed",
          problems: parsed.problems,
        });
      }
      return persistThenHome(parsed.value);
    }

    if (command.kind === "import-sql") {
      try {
        const existing = await repository.load(command.projectId);
        if (existing) {
          return failure({
            kind: "duplicate-project",
            projectId: command.projectId,
          });
        }
      } catch (error) {
        return persistenceFailure(error, "load");
      }
      const imported = await importSqlProject(
        command,
        postgresAdapter,
        nextObjectId,
      );
      if (!imported.ok) return imported;
      return persistThenHome(imported.document);
    }

    const document = await loadProject(command.projectId);
    if (isFailure(document)) return document;

    if (command.kind === "open-project") {
      return projectHomeResult(document);
    }

    if (command.kind === "open-proposal") {
      const proposal = ownValue(document.proposals, command.proposalId);
      if (!proposal) {
        return failure({
          kind: "proposal-not-found",
          proposalId: command.proposalId,
        });
      }
      const analysis = analyzeStoredProposal(
        semanticEngine,
        document,
        proposal,
      );
      return analysis.ok
        ? {
            ok: true,
            view: reviewView(
              semanticEngine,
              postgresAdapter,
              document,
              proposal,
              analysis.value,
              consumerInventory,
            ),
          }
        : analysis;
    }

    if (command.kind === "export-project-json") {
      return {
        ok: true,
        view: {
          kind: "export",
          projectId: document.id,
          format: "project-json",
          value: serializeProjectDocument(document),
        },
      };
    }

    if (command.kind === "create-branch") {
      if (command.branchName.trim().length === 0) {
        return failure({ kind: "blank-name", field: "branch" });
      }
      if (ownValue(document.branches, command.branchId)) {
        return failure({
          kind: "duplicate-branch-id",
          branchId: command.branchId,
        });
      }
      if (
        Object.values(document.branches).some(
          (branch) => branch.name === command.branchName,
        )
      ) {
        return failure({
          kind: "duplicate-branch-name",
          name: command.branchName,
        });
      }
      const revision = revisionById(document, command.fromRevisionId);
      if (isFailure(revision)) return revision;
      const branch: Branch = {
        id: command.branchId,
        name: command.branchName,
        headRevisionId: revision.id,
      };
      const next = {
        ...document,
        updatedAt: command.updatedAt,
        branches: { ...document.branches, [branch.id]: branch },
      };
      return persistThenHome(next);
    }

    if (command.kind === "apply-schema-action") {
      const branch = branchById(document, command.branchId);
      if (isFailure(branch)) return branch;
      const loaded = await loadOrSynthesizeBuffer(document, branch);
      if (isFailure(loaded)) return loaded;
      const analysis = await analyzeBuffer(document, branch, loaded.buffer);
      if (isFailure(analysis)) return analysis;
      if (analysis.candidateSnapshot === null) {
        return failure({
          kind: "revision-blocked",
          blockers: analysis.revisionBlockers,
        });
      }
      const applied = semanticEngine.applyOperation({
        snapshot: analysis.candidateSnapshot,
        operation: command.operation,
      });
      if (!applied.ok) {
        return failure({
          kind: "semantic-calculation-failed",
          problems: applied.problems,
        });
      }
      const rendered = postgresAdapter.renderSnapshot(applied.value.snapshot);
      if (!rendered.ok) {
        return failure({
          kind: "schema-rendering-failed",
          problems: rendered.problems,
        });
      }
      let identityDecisions = loaded.buffer.identityDecisions;
      if (command.operation.kind === "rename-object") {
        const establishedAddress = objectAddress(
          analysis.candidateSnapshot,
          command.operation.objectId,
        );
        const candidateAddress = objectAddress(
          applied.value.snapshot,
          command.operation.objectId,
        );
        const renamed = ownValue(
          applied.value.snapshot.objects,
          command.operation.objectId,
        );
        if (establishedAddress.ok && candidateAddress.ok && renamed) {
          const decision: IdentityDecision = {
            kind: "pair-as-rename",
            establishedObjectId: command.operation.objectId,
            establishedAddress: establishedAddress.value,
            candidateAddress: candidateAddress.value,
            objectKind: renamed.kind,
          };
          identityDecisions = [
            ...identityDecisions.filter(
              (existing) =>
                existing.establishedObjectId !== decision.establishedObjectId ||
                existing.candidateAddress.length !==
                  decision.candidateAddress.length ||
                existing.candidateAddress.some(
                  (part, index) => part !== decision.candidateAddress[index],
                ),
            ),
            decision,
          ];
        }
      }
      const buffer: WorkingBufferRecord = {
        ...loaded.buffer,
        sql: rendered.value,
        identityDecisions,
        updatedAt: command.updatedAt,
      };
      try {
        await repository.saveWorkingBuffer(buffer);
      } catch (error) {
        return persistenceFailure(error, "save-working-buffer");
      }
      const nextAnalysis = await analyzeBuffer(document, branch, buffer);
      if (isFailure(nextAnalysis)) return nextAnalysis;
      return {
        ok: true,
        view: workbenchView(
          document,
          branch,
          nextAnalysis,
          semanticEngine,
          postgresAdapter,
        ),
      };
    }

    if (command.kind === "compare") {
      const base = revisionById(document, command.baseRevisionId);
      const target = revisionById(document, command.targetRevisionId);
      if (isFailure(base)) return base;
      if (isFailure(target)) return target;
      const compared = semanticEngine.compareSnapshots({
        base: base.snapshot,
        target: target.snapshot,
      });
      return compared.ok
        ? {
            ok: true,
            view: {
              kind: "compare",
              projectId: document.id,
              baseRevisionId: base.id,
              targetRevisionId: target.id,
              diff: compared.value,
            },
          }
        : failure({
            kind: "semantic-calculation-failed",
            problems: compared.problems,
          });
    }

    if (command.kind === "compare-branches") {
      if (command.firstBranchId === command.secondBranchId) {
        return failure({
          kind: "same-merge-input",
          branchId: command.firstBranchId,
        });
      }
      const firstBranch = branchById(document, command.firstBranchId);
      const secondBranch = branchById(document, command.secondBranchId);
      if (isFailure(firstBranch)) return firstBranch;
      if (isFailure(secondBranch)) return secondBranch;
      const history = analyzeHistory(document.revisions, document.branches);
      if (!history.ok) {
        return failure({
          kind: "history-calculation-failed",
          problems: history.problems,
        });
      }
      const baseId = history.value.findMergeBase(
        firstBranch.headRevisionId,
        secondBranch.headRevisionId,
      );
      if (!baseId.ok) {
        return failure({
          kind: "history-calculation-failed",
          problems: baseId.problems,
        });
      }
      const base = document.revisions[baseId.value]!;
      const first = document.revisions[firstBranch.headRevisionId]!;
      const second = document.revisions[secondBranch.headRevisionId]!;
      const ancestorToFirst = semanticEngine.compareSnapshots({
        base: base.snapshot,
        target: first.snapshot,
      });
      if (!ancestorToFirst.ok) {
        return failure({
          kind: "semantic-calculation-failed",
          problems: ancestorToFirst.problems,
        });
      }
      const ancestorToSecond = semanticEngine.compareSnapshots({
        base: base.snapshot,
        target: second.snapshot,
      });
      if (!ancestorToSecond.ok) {
        return failure({
          kind: "semantic-calculation-failed",
          problems: ancestorToSecond.problems,
        });
      }
      return {
        ok: true,
        view: {
          kind: "branch-comparison",
          projectId: document.id,
          baseRevisionId: base.id,
          first: {
            branchId: firstBranch.id,
            branchName: firstBranch.name,
            revisionId: first.id,
            revisionMessage: first.message,
          },
          second: {
            branchId: secondBranch.id,
            branchName: secondBranch.name,
            revisionId: second.id,
            revisionMessage: second.message,
          },
          branches: workbenchBranches(document),
          comparisonBasis: "unique-shared-ancestor",
          ancestorToFirstDiff: ancestorToFirst.value,
          ancestorToSecondDiff: ancestorToSecond.value,
        },
      };
    }

    if (command.kind === "open-merge-request") {
      if (ownValue(document.proposals, command.proposalId)) {
        return failure({
          kind: "duplicate-proposal-id",
          proposalId: command.proposalId,
        });
      }
      if (command.sourceBranchId === command.targetBranchId) {
        return failure({
          kind: "same-merge-input",
          branchId: command.sourceBranchId,
        });
      }
      const sourceBranch = branchById(document, command.sourceBranchId);
      const targetBranch = branchById(document, command.targetBranchId);
      if (isFailure(sourceBranch)) return sourceBranch;
      if (isFailure(targetBranch)) return targetBranch;
      const history = analyzeHistory(document.revisions, document.branches);
      if (!history.ok) {
        return failure({
          kind: "history-calculation-failed",
          problems: history.problems,
        });
      }
      const base = history.value.findMergeBase(
        targetBranch.headRevisionId,
        sourceBranch.headRevisionId,
      );
      if (!base.ok) {
        return failure({
          kind: "history-calculation-failed",
          problems: base.problems,
        });
      }
      const proposal: StoredMergeProposalV1 = {
        id: command.proposalId,
        title: command.title,
        baseRevisionId: base.value,
        sourceBranchId: sourceBranch.id,
        targetBranchId: targetBranch.id,
        sourceRevisionId: sourceBranch.headRevisionId,
        targetRevisionId: targetBranch.headRevisionId,
        createdAt: command.updatedAt,
        resolutions: [],
        status: "draft",
      };
      const analysis = analyzeStoredProposal(
        semanticEngine,
        document,
        proposal,
      );
      if (!analysis.ok) return analysis;
      const next = {
        ...document,
        updatedAt: command.updatedAt,
        proposals: { ...document.proposals, [proposal.id]: proposal },
      };
      return validatedSave(
        repository,
        next,
        (saved) => reviewView(
          semanticEngine,
          postgresAdapter,
          saved,
          saved.proposals[proposal.id]!,
          analysis.value,
          consumerInventory,
        ),
      );
    }

    if (command.kind === "refresh-proposal") {
      const proposal = ownValue(document.proposals, command.proposalId);
      if (!proposal) {
        return failure({
          kind: "proposal-not-found",
          proposalId: command.proposalId,
        });
      }
      if (proposal.status !== "draft") {
        return failure({
          kind: "proposal-not-draft",
          proposalId: proposal.id,
        });
      }
      const sourceBranch = branchById(document, proposal.sourceBranchId);
      const targetBranch = branchById(document, proposal.targetBranchId);
      if (isFailure(sourceBranch)) return sourceBranch;
      if (isFailure(targetBranch)) return targetBranch;
      const history = analyzeHistory(document.revisions, document.branches);
      if (!history.ok) {
        return failure({
          kind: "history-calculation-failed",
          problems: history.problems,
        });
      }
      const base = history.value.findMergeBase(
        targetBranch.headRevisionId,
        sourceBranch.headRevisionId,
      );
      if (!base.ok) {
        return failure({
          kind: "history-calculation-failed",
          problems: base.problems,
        });
      }
      const refreshed: StoredMergeProposalV1 = {
        ...proposal,
        baseRevisionId: base.value,
        sourceRevisionId: sourceBranch.headRevisionId,
        targetRevisionId: targetBranch.headRevisionId,
        resolutions: [],
      };
      const next = {
        ...document,
        updatedAt: command.updatedAt,
        proposals: { ...document.proposals, [refreshed.id]: refreshed },
      };
      const analysis = analyzeStoredProposal(
        semanticEngine,
        next,
        refreshed,
      );
      if (!analysis.ok) return analysis;
      return validatedSave(
        repository,
        next,
        (saved) => reviewView(
          semanticEngine,
          postgresAdapter,
          saved,
          saved.proposals[refreshed.id]!,
          analysis.value,
          consumerInventory,
        ),
      );
    }

    if (command.kind === "resolve-identity-question") {
      const branch = branchById(document, command.branchId);
      if (isFailure(branch)) return branch;
      const loaded = await loadOrSynthesizeBuffer(document, branch);
      if (isFailure(loaded)) return loaded;
      const identityDecisions = [
        ...loaded.buffer.identityDecisions.filter(
          (decision) =>
            decision.establishedObjectId !== command.decision.establishedObjectId ||
            decision.candidateAddress.length !==
              command.decision.candidateAddress.length ||
            decision.candidateAddress.some(
              (part, index) => part !== command.decision.candidateAddress[index],
            ),
        ),
        command.decision,
      ];
      const buffer: WorkingBufferRecord = {
        ...loaded.buffer,
        identityDecisions,
        updatedAt: command.updatedAt,
      };
      try {
        await repository.saveWorkingBuffer(buffer);
      } catch (error) {
        return persistenceFailure(error, "save-working-buffer");
      }
      const analysis = await analyzeBuffer(document, branch, buffer);
      if (isFailure(analysis)) return analysis;
      return {
        ok: true,
        view: workbenchView(
          document,
          branch,
          analysis,
          semanticEngine,
          postgresAdapter,
        ),
      };
    }

    if (command.kind === "resolve-conflict") {
      const proposal = ownValue(document.proposals, command.proposalId);
      if (!proposal) {
        return failure({
          kind: "proposal-not-found",
          proposalId: command.proposalId,
        });
      }
      if (proposal.status !== "draft") {
        return failure({
          kind: "proposal-not-draft",
          proposalId: proposal.id,
        });
      }
      const appended: StoredMergeProposalV1 = {
        ...proposal,
        resolutions: [...proposal.resolutions, command.resolution],
      };
      let nextProposal = appended;
      let analysis = analyzeStoredProposal(
        semanticEngine,
        document,
        nextProposal,
      );
      if (!analysis.ok) {
        const resolutionFailure = conflictResolutionFailure(
          analysis,
          proposal.id,
        );
        if (
          resolutionFailure?.staleOnly &&
          proposal.resolutions.length > 0
        ) {
          nextProposal = { ...proposal, resolutions: [command.resolution] };
          analysis = analyzeStoredProposal(
            semanticEngine,
            document,
            nextProposal,
          );
        }
        if (!analysis.ok) {
          return conflictResolutionFailure(analysis, proposal.id)?.failure ??
            analysis;
        }
      }
      const next = {
        ...document,
        updatedAt: command.updatedAt,
        proposals: {
          ...document.proposals,
          [proposal.id]: nextProposal,
        },
      };
      return validatedSave(
        repository,
        next,
        (saved) => reviewView(
          semanticEngine,
          postgresAdapter,
          saved,
          saved.proposals[nextProposal.id]!,
          analysis.value,
          consumerInventory,
        ),
      );
    }

    if (command.kind === "finalize-merge") {
      const proposal = ownValue(document.proposals, command.proposalId);
      if (!proposal) {
        return failure({
          kind: "proposal-not-found",
          proposalId: command.proposalId,
        });
      }
      if (proposal.status !== "draft") {
        return failure({
          kind: "proposal-not-draft",
          proposalId: proposal.id,
        });
      }
      if (isProposalOutOfDate(document, proposal)) {
        return failure({
          kind: "proposal-out-of-date",
          proposalId: proposal.id,
        });
      }
      const duplicate = duplicateRevision(document, command.revisionId);
      if (duplicate) return duplicate;
      const analysis = analyzeStoredProposal(
        semanticEngine,
        document,
        proposal,
      );
      if (!analysis.ok) return analysis;
      if (analysis.value.conflicts.length > 0) {
        return failure({
          kind: "unresolved-merge-conflicts",
          proposalId: proposal.id,
          conflictIds: analysis.value.conflicts.map(({ id }) => id),
        });
      }
      const invalidValidation = analysis.value.validation.flatMap((entry) =>
        entry.ok ? [] : entry.problems,
      );
      if (analysis.value.validation.some((entry) => !entry.ok)) {
        return failure({
          kind: "invalid-merge-result",
          proposalId: proposal.id,
          problems: invalidValidation,
        });
      }
      const validated = analysis.value.proposedSnapshot as ValidatedSchemaSnapshot;
      const rendered = postgresAdapter.renderSnapshot(validated);
      if (!rendered.ok) {
        return failure({
          kind: "schema-rendering-failed",
          problems: rendered.problems,
        });
      }
      const target = revisionById(document, proposal.targetRevisionId);
      const source = revisionById(document, proposal.sourceRevisionId);
      if (isFailure(target)) return target;
      if (isFailure(source)) return source;
      const diff = semanticEngine.compareSnapshots({
        base: target.snapshot,
        target: validated,
      });
      if (!diff.ok) {
        return failure({
          kind: "semantic-calculation-failed",
          problems: diff.problems,
        });
      }
      const migration = postgresAdapter.renderMigration(diff.value);
      if (!migration.ok) {
        return failure({
          kind: "migration-rendering-failed",
          problems: migration.problems,
        });
      }
      const targetBranch = branchById(document, proposal.targetBranchId);
      if (isFailure(targetBranch)) return targetBranch;
      const revision: SchemaRevision = {
        id: command.revisionId,
        parentIds: [proposal.targetRevisionId, proposal.sourceRevisionId],
        snapshot: validated,
        evidence: {
          kind: "merge",
          proposalId: proposal.id,
          baseRevisionId: proposal.baseRevisionId,
          leftRevisionId: proposal.targetRevisionId,
          rightRevisionId: proposal.sourceRevisionId,
        },
        message: command.message.trim() || "Merge schema",
        createdAt: command.createdAt,
      };
      const finalizedProposal: StoredMergeProposalV1 = {
        ...proposal,
        status: "merged",
        finalizedRevisionId: revision.id,
      };
      const next: ProjectDocumentV1 = {
        ...document,
        updatedAt: command.updatedAt,
        revisions: { ...document.revisions, [revision.id]: revision },
        branches: {
          ...document.branches,
          [targetBranch.id]: {
            ...targetBranch,
            headRevisionId: revision.id,
          },
        },
        proposals: {
          ...document.proposals,
          [proposal.id]: finalizedProposal,
        },
      };
      return validatedSave(
        repository,
        next,
        (saved) => reviewView(
          semanticEngine,
          postgresAdapter,
          saved,
          saved.proposals[finalizedProposal.id]!,
          analysis.value,
          consumerInventory,
        ),
      );
    }

    if (command.kind === "prepare-schema-export") {
      const revision = revisionById(document, command.revisionId);
      if (isFailure(revision)) return revision;
      const mergedProposal = finalizedProposalForRevision(
        document,
        revision.id,
      );
      const branchHead = Object.values(document.branches).find(
        (candidate) => candidate.headRevisionId === revision.id,
      );
      if (!mergedProposal && !branchHead) {
        return failure({
          kind: "export-requires-finalized-revision",
          revisionId: revision.id,
        });
      }
      const rendered = postgresAdapter.renderSnapshot(revision.snapshot);
      if (!rendered.ok) {
        return failure({
          kind: "schema-rendering-failed",
          problems: rendered.problems,
        });
      }
      const namedBranch = mergedProposal
        ? document.branches[mergedProposal.targetBranchId] ?? branchHead
        : branchHead;
      return {
        ok: true,
        view: {
          kind: "export",
          projectId: document.id,
          format: "schema-sql",
          value: rendered.value,
          revisionId: revision.id,
          branchId: namedBranch?.id ?? null,
          branchName: namedBranch?.name ?? null,
        },
      };
    }

    if (command.kind === "prepare-migration-export") {
      const from = revisionById(document, command.fromRevisionId);
      const to = revisionById(document, command.toRevisionId);
      if (isFailure(from)) return from;
      if (isFailure(to)) return to;
      const proposal = finalizedProposalForRevision(document, to.id);
      if (!proposal) {
        return failure({
          kind: "export-requires-finalized-revision",
          revisionId: to.id,
        });
      }
      const allowedRevisionIds = [
        proposal.targetRevisionId,
        proposal.sourceRevisionId,
      ] as const;
      if (!allowedRevisionIds.includes(from.id)) {
        return failure({
          kind: "migration-source-not-pinned-parent",
          fromRevisionId: from.id,
          toRevisionId: to.id,
          allowedRevisionIds,
        });
      }
      const fromBranchId = from.id === proposal.targetRevisionId
        ? proposal.targetBranchId
        : proposal.sourceBranchId;
      const sourceBranch = document.branches[fromBranchId]!;
      const targetBranch = document.branches[proposal.targetBranchId]!;
      const compared = semanticEngine.compareSnapshots({
        base: from.snapshot,
        target: to.snapshot,
      });
      if (!compared.ok) {
        return failure({
          kind: "semantic-calculation-failed",
          problems: compared.problems,
        });
      }
      const rendered = postgresAdapter.renderMigration(compared.value);
      return rendered.ok
        ? {
            ok: true,
            view: {
              kind: "export",
              projectId: document.id,
              format: "migration-sql",
              value: rendered.value,
              fromRevisionId: from.id,
              toRevisionId: to.id,
              sourceBranchId: sourceBranch.id,
              sourceBranchName: sourceBranch.name,
              targetBranchId: targetBranch.id,
              targetBranchName: targetBranch.name,
            },
          }
        : failure({
            kind: "migration-rendering-failed",
            problems: rendered.problems,
          });
    }

    async function synthesizeCleanBuffer(
      currentDocument: ProjectDocumentV1,
      branch: Branch,
    ): Promise<WorkingBufferRecord | WorkspaceFailure> {
      const head = revisionById(currentDocument, branch.headRevisionId);
      if (isFailure(head)) return head;
      const rendered = postgresAdapter.renderSnapshot(head.snapshot);
      if (!rendered.ok) {
        return failure({
          kind: "schema-rendering-failed",
          problems: rendered.problems,
        });
      }
      return {
        projectId: currentDocument.id,
        branchId: branch.id,
        baseRevisionId: head.id,
        sql: rendered.value,
        identityDecisions: [],
        editorSelection: null,
        paneLayout: null,
        updatedAt: currentDocument.updatedAt,
      };
    }

    async function loadOrSynthesizeBuffer(
      currentDocument: ProjectDocumentV1,
      branch: Branch,
    ): Promise<
      | { readonly buffer: WorkingBufferRecord; readonly stored: boolean }
      | WorkspaceFailure
    > {
      let stored: WorkingBufferRecord | null;
      try {
        stored = await repository.loadWorkingBuffer(
          currentDocument.id,
          branch.id,
        );
      } catch (error) {
        return persistenceFailure(error, "load-working-buffer");
      }
      if (stored) return { buffer: stored, stored: true };
      const synthesized = await synthesizeCleanBuffer(currentDocument, branch);
      if (isFailure(synthesized)) return synthesized;
      return { buffer: synthesized, stored: false };
    }

    async function analyzeBuffer(
      currentDocument: ProjectDocumentV1,
      branch: Branch,
      buffer: WorkingBufferRecord,
    ): Promise<WorkingBufferAnalysis | WorkspaceFailure> {
      const baseRevision = revisionById(currentDocument, buffer.baseRevisionId);
      if (isFailure(baseRevision)) return baseRevision;
      return analyzeWorkingBuffer({
        buffer,
        branchHeadRevisionId: branch.headRevisionId,
        baseSnapshot: baseRevision.snapshot,
        importSql: postgresAdapter.importSql,
        nextObjectId: objectIdFactory,
        compareSnapshots: semanticEngine.compareSnapshots,
      });
    }

    if (command.kind === "create-revision") {
      const duplicate = duplicateRevision(document, command.revisionId);
      if (duplicate) return duplicate;
      const branch = branchById(document, command.branchId);
      if (isFailure(branch)) return branch;
      const loaded = await loadOrSynthesizeBuffer(document, branch);
      if (isFailure(loaded)) return loaded;
      const analysis = await analyzeBuffer(document, branch, loaded.buffer);
      if (isFailure(analysis)) return analysis;
      const blockers: RevisionBlocker[] = [...analysis.revisionBlockers];
      if (command.message.trim().length === 0) {
        blockers.push({ kind: "empty-revision-message" });
      }
      if (blockers.length > 0 || analysis.candidateSnapshot === null) {
        return failure({
          kind: "revision-blocked",
          blockers:
            blockers.length > 0
              ? blockers
              : analysis.revisionBlockers,
        });
      }
      const revision: SchemaRevision = {
        id: command.revisionId,
        parentIds: [branch.headRevisionId],
        snapshot: analysis.candidateSnapshot,
        evidence: {
          kind: "sql",
          sql: loaded.buffer.sql,
          identityDecisions: loaded.buffer.identityDecisions,
        },
        message: command.message.trim(),
        createdAt: command.createdAt,
      };
      const next = withRevision(document, branch, revision, command.updatedAt);
      const parsed = await validateProjectDocumentIntegrity(next);
      if (!parsed.ok) {
        return failure({
          kind: "invalid-project-transition",
          problems: parsed.problems,
        });
      }
      try {
        await repository.commitRevision(parsed.value, branch.id);
      } catch (error) {
        return persistenceFailure(error, "commit-revision");
      }
      const savedBranch = parsed.value.branches[branch.id]!;
      const cleanBuffer = await synthesizeCleanBuffer(parsed.value, savedBranch);
      if (isFailure(cleanBuffer)) return cleanBuffer;
      const cleanAnalysis = await analyzeBuffer(
        parsed.value,
        savedBranch,
        cleanBuffer,
      );
      if (isFailure(cleanAnalysis)) return cleanAnalysis;
      return {
        ok: true,
        view: workbenchView(
          parsed.value,
          savedBranch,
          cleanAnalysis,
          semanticEngine,
          postgresAdapter,
        ),
      };
    }

    if (command.kind === "save-working-buffer" || command.kind === "open-workbench") {
      const branch = branchById(document, command.branchId);
      if (isFailure(branch)) return branch;
      let buffer: WorkingBufferRecord;
      if (command.kind === "save-working-buffer") {
        let stored: WorkingBufferRecord | null;
        try {
          stored = await repository.loadWorkingBuffer(document.id, branch.id);
        } catch (error) {
          return persistenceFailure(error, "load-working-buffer");
        }
        buffer = {
          projectId: document.id,
          branchId: branch.id,
          baseRevisionId: stored?.baseRevisionId ?? branch.headRevisionId,
          sql: command.sql,
          identityDecisions: command.identityDecisions,
          editorSelection: command.editorSelection,
          paneLayout: command.paneLayout,
          updatedAt: command.updatedAt,
        };
        try {
          await repository.saveWorkingBuffer(buffer);
        } catch (error) {
          return persistenceFailure(error, "save-working-buffer");
        }
      } else {
        const loaded = await loadOrSynthesizeBuffer(document, branch);
        if (isFailure(loaded)) return loaded;
        buffer = loaded.buffer;
      }

      const analysis = await analyzeBuffer(document, branch, buffer);
      if (isFailure(analysis)) return analysis;
      return {
        ok: true,
        view: workbenchView(
          document,
          branch,
          analysis,
          semanticEngine,
          postgresAdapter,
        ),
      };
    }

    if (command.kind === "discard-working-buffer") {
      const branch = branchById(document, command.branchId);
      if (isFailure(branch)) return branch;
      try {
        await repository.deleteWorkingBuffer(document.id, branch.id);
      } catch (error) {
        return persistenceFailure(error, "delete-working-buffer");
      }
      const clean = await synthesizeCleanBuffer(document, branch);
      if (isFailure(clean)) return clean;
      const analysis = await analyzeBuffer(document, branch, clean);
      if (isFailure(analysis)) return analysis;
      return {
        ok: true,
        view: workbenchView(
          document,
          branch,
          analysis,
          semanticEngine,
          postgresAdapter,
        ),
      };
    }

    if (command.kind === "branch-from-working-buffer") {
      if (command.newBranchName.trim().length === 0) {
        return failure({ kind: "blank-name", field: "branch" });
      }
      const source = branchById(document, command.branchId);
      if (isFailure(source)) return source;
      if (ownValue(document.branches, command.newBranchId)) {
        return failure({
          kind: "duplicate-branch-id",
          branchId: command.newBranchId,
        });
      }
      if (
        Object.values(document.branches).some(
          (branch) => branch.name === command.newBranchName,
        )
      ) {
        return failure({
          kind: "duplicate-branch-name",
          name: command.newBranchName,
        });
      }
      const loaded = await loadOrSynthesizeBuffer(document, source);
      if (isFailure(loaded)) return loaded;
      if (!loaded.stored) {
        return failure({
          kind: "revision-blocked",
          blockers: [{ kind: "no-working-changes" }],
        });
      }
      const baseRevision = revisionById(document, loaded.buffer.baseRevisionId);
      if (isFailure(baseRevision)) return baseRevision;
      const newBranch: Branch = {
        id: command.newBranchId,
        name: command.newBranchName,
        headRevisionId: loaded.buffer.baseRevisionId,
      };
      const next = {
        ...document,
        updatedAt: command.updatedAt,
        branches: { ...document.branches, [newBranch.id]: newBranch },
      };
      const parsed = await validateProjectDocumentIntegrity(next);
      if (!parsed.ok) {
        return failure({
          kind: "invalid-project-transition",
          problems: parsed.problems,
        });
      }
      try {
        await repository.save(parsed.value);
      } catch (error) {
        return persistenceFailure(error, "save");
      }
      const moved: WorkingBufferRecord = {
        ...loaded.buffer,
        branchId: newBranch.id,
        updatedAt: command.updatedAt,
      };
      try {
        await repository.saveWorkingBuffer(moved);
        await repository.deleteWorkingBuffer(parsed.value.id, source.id);
      } catch (error) {
        return persistenceFailure(error, "save-working-buffer");
      }
      const analysis = await analyzeBuffer(parsed.value, newBranch, moved);
      if (isFailure(analysis)) return analysis;
      return {
        ok: true,
        view: workbenchView(
          parsed.value,
          newBranch,
          analysis,
          semanticEngine,
          postgresAdapter,
        ),
      };
    }

    return command satisfies never;
  }

  return { execute };
}
