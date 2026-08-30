import type {
  BranchId,
  ConflictResolution,
  MergeProposalContent,
  ObjectId,
  ProjectId,
  ProposalId,
  RevisionEvidence,
  RevisionId,
  HistoryProblem,
  SchemaOperation,
  SemanticDiff,
  SemanticProblem,
  ValidatedSchemaSnapshot,
} from "../semantic-engine";
import type { IdentityDecision } from "../semantic-engine/identity-decision";
import type {
  EditorSelection,
  RevisionBlocker,
  WorkbenchPaneLayout,
  WorkingBufferAnalysis,
} from "./working-buffer";
import type { ConsumerEvidence } from "../consumer-impact/model";
import type {
  ImportSqlProblem,
  MigrationRenderingProblem,
  RenderSnapshotProblem,
} from "../postgres-schema";
import type { ProjectSummary, RepositoryOperation } from "../persistence/project-repository";
import type { ProjectIntegrityProblem } from "./project-integrity";
import type { MergeRequestUiStatus } from "./merge-request-status";
import type {
  ContinueWorkingCard,
  ProjectHomeBranchRow,
  ProjectHomeMergeRequestRow,
  ProjectHomeRevisionRow,
} from "./project-home";

export type {
  ContinueWorkingCard,
  HomeBranchNextAction,
  ProjectHomeActiveMergeRequestRow,
  ProjectHomeBranchRow,
  ProjectHomeMergedMergeRequestRow,
  ProjectHomeMergeRequestRow,
  ProjectHomeRevisionRow,
} from "./project-home";

interface ProjectCommand {
  readonly projectId: ProjectId;
}

export type WorkspaceCommand =
  | { readonly kind: "list-projects" }
  | (ProjectCommand & { readonly kind: "open-project" })
  | (ProjectCommand & {
      readonly kind: "open-proposal";
      readonly proposalId: ProposalId;
    })
  | {
      readonly kind: "import-sql";
      readonly projectId: ProjectId;
      readonly projectName: string;
      readonly sql: string;
      readonly objectIds?: readonly ObjectId[];
      readonly revisionId: RevisionId;
      readonly branchId: BranchId;
      readonly branchName: string;
      readonly createdAt: string;
      readonly updatedAt: string;
    }
  | { readonly kind: "reset-demo" }
  | (ProjectCommand & {
      readonly kind: "create-branch";
      readonly branchId: BranchId;
      readonly branchName: string;
      readonly fromRevisionId: RevisionId;
      readonly updatedAt: string;
    })
  | (ProjectCommand & {
      readonly kind: "apply-schema-action";
      readonly branchId: BranchId;
      readonly operation: SchemaOperation;
      readonly updatedAt: string;
    })
  | (ProjectCommand & {
      readonly kind: "resolve-identity-question";
      readonly branchId: BranchId;
      readonly decision: IdentityDecision;
      readonly updatedAt: string;
    })
  | (ProjectCommand & {
      readonly kind: "compare";
      readonly baseRevisionId: RevisionId;
      readonly targetRevisionId: RevisionId;
    })
  | (ProjectCommand & {
      readonly kind: "compare-branches";
      readonly firstBranchId: BranchId;
      readonly secondBranchId: BranchId;
    })
  | (ProjectCommand & {
      readonly kind: "open-merge-request";
      readonly proposalId: ProposalId;
      readonly sourceBranchId: BranchId;
      readonly targetBranchId: BranchId;
      readonly title: string;
      readonly updatedAt: string;
    })
  | (ProjectCommand & {
      readonly kind: "refresh-proposal";
      readonly proposalId: ProposalId;
      readonly updatedAt: string;
    })

  | (ProjectCommand & {
      readonly kind: "resolve-conflict";
      readonly proposalId: ProposalId;
      readonly resolution: ConflictResolution;
      readonly updatedAt: string;
    })
  | (ProjectCommand & {
      readonly kind: "finalize-merge";
      readonly proposalId: ProposalId;
      readonly revisionId: RevisionId;
      readonly message: string;
      readonly createdAt: string;
      readonly updatedAt: string;
    })
  | { readonly kind: "import-project-json"; readonly json: string }
  | (ProjectCommand & { readonly kind: "export-project-json" })
  | (ProjectCommand & {
      readonly kind: "prepare-schema-export";
      readonly revisionId: RevisionId;
    })
  | (ProjectCommand & {
      readonly kind: "prepare-migration-export";
      readonly fromRevisionId: RevisionId;
      readonly toRevisionId: RevisionId;
    })
  | (ProjectCommand & {
      readonly kind: "save-working-buffer";
      readonly branchId: BranchId;
      readonly sql: string;
      readonly identityDecisions: readonly IdentityDecision[];
      readonly editorSelection: EditorSelection | null;
      readonly paneLayout: WorkbenchPaneLayout | null;
      readonly updatedAt: string;
    })
  | (ProjectCommand & {
      readonly kind: "open-workbench";
      readonly branchId: BranchId;
    })
  | (ProjectCommand & {
      readonly kind: "create-revision";
      readonly branchId: BranchId;
      readonly revisionId: RevisionId;
      readonly message: string;
      readonly createdAt: string;
      readonly updatedAt: string;
    })
  | (ProjectCommand & {
      readonly kind: "discard-working-buffer";
      readonly branchId: BranchId;
    })
  | (ProjectCommand & {
      readonly kind: "branch-from-working-buffer";
      readonly branchId: BranchId;
      readonly newBranchId: BranchId;
      readonly newBranchName: string;
      readonly updatedAt: string;
    });

export type WorkspaceView =
  | { readonly kind: "project-list"; readonly projects: readonly ProjectSummary[] }
  | {
      readonly kind: "project-home";
      readonly projectId: ProjectId;
      readonly name: string;
      readonly defaultTargetBranchId: BranchId;
      readonly defaultTargetBranchName: string;
      readonly saveState: "saved";
      readonly continueWorking: ContinueWorkingCard;
      readonly branches: readonly ProjectHomeBranchRow[];
      readonly mergeRequests: readonly ProjectHomeMergeRequestRow[];
      readonly recentRevisions: readonly ProjectHomeRevisionRow[];
    }
  | {
      readonly kind: "compare";
      readonly projectId: ProjectId;
      readonly baseRevisionId: RevisionId;
      readonly targetRevisionId: RevisionId;
      readonly diff: SemanticDiff;
    }
  | {
      readonly kind: "branch-comparison";
      readonly projectId: ProjectId;
      readonly baseRevisionId: RevisionId;
      readonly first: {
        readonly branchId: BranchId;
        readonly branchName: string;
        readonly revisionId: RevisionId;
        readonly revisionMessage: string;
      };
      readonly second: {
        readonly branchId: BranchId;
        readonly branchName: string;
        readonly revisionId: RevisionId;
        readonly revisionMessage: string;
      };
      readonly branches: readonly { readonly id: BranchId; readonly name: string }[];
      readonly comparisonBasis: "unique-shared-ancestor";
      readonly ancestorToFirstDiff: SemanticDiff;
      readonly ancestorToSecondDiff: SemanticDiff;
    }
  | {
      readonly kind: "merge-request";
      readonly projectId: ProjectId;
      readonly proposalId: ProposalId;
      readonly title: string;
      readonly baseRevisionId: RevisionId;
      readonly sourceRevisionId: RevisionId;
      readonly targetRevisionId: RevisionId;
      readonly sourceBranchId: BranchId;
      readonly sourceBranchName: string;
      readonly targetBranchId: BranchId;
      readonly targetBranchName: string;
      readonly sourceHeadMessage: string;
      readonly targetHeadMessage: string;
      readonly proposal: MergeProposalContent;
      readonly conflicts: MergeProposalContent["conflicts"];
      readonly status: MergeRequestUiStatus;
      readonly ready: boolean;
      readonly migrationBlocker: string | null;
      readonly migrationSql: string | null;
      readonly targetToResultDiff: SemanticDiff | null;
      readonly finalizedRevisionId: RevisionId | null;
      readonly consumerEvidence: ConsumerEvidence;
    }
  | {
      readonly kind: "workbench";
      readonly projectId: ProjectId;
      readonly projectName: string;
      readonly branchId: BranchId;
      readonly branchName: string;
      readonly defaultTargetBranchId: BranchId | null;
      readonly defaultTargetBranchName: string | null;
      readonly aheadCount: number | null;
      readonly behindCount: number | null;
      readonly analysis: WorkingBufferAnalysis;
      readonly branches: readonly { readonly id: BranchId; readonly name: string }[];
      readonly validationLabel: "Schema valid" | "Needs attention";
      readonly headSnapshot: ValidatedSchemaSnapshot;
      readonly baseSql: string;
      readonly branchHeadSql: string;
      readonly headToBufferDiff: SemanticDiff | null;
      readonly recentRevisions: readonly {
        readonly id: RevisionId;
        readonly message: string;
        readonly createdAt: string;
        readonly parentCount: number;
        readonly evidenceKind: RevisionEvidence["kind"];
        readonly sql: string;
        readonly parentRevisionId: RevisionId | null;
        readonly parentDiff: SemanticDiff | null;
        readonly snapshot: ValidatedSchemaSnapshot;
      }[];
    }
  | WorkspaceExportView;

interface WorkspaceExportViewFields {
  readonly kind: "export";
  readonly projectId: ProjectId;
  readonly value: string;
}

export type WorkspaceExportView = WorkspaceExportViewFields &
  (
    | {
        readonly format: "project-json";
        readonly revisionId?: never;
        readonly resultBranchId?: never;
        readonly resultBranchName?: never;
        readonly branchId?: never;
        readonly branchName?: never;
        readonly fromRevisionId?: never;
        readonly toRevisionId?: never;
        readonly sourceBranchId?: never;
        readonly sourceBranchName?: never;
        readonly targetBranchId?: never;
        readonly targetBranchName?: never;
      }
    | {
        readonly format: "schema-sql";
        readonly revisionId: RevisionId;
        readonly branchId: BranchId | null;
        readonly branchName: string | null;
        readonly fromRevisionId?: never;
        readonly toRevisionId?: never;
        readonly sourceBranchId?: never;
        readonly sourceBranchName?: never;
        readonly targetBranchId?: never;
        readonly targetBranchName?: never;
        readonly resultBranchId?: never;
        readonly resultBranchName?: never;
      }
    | {
        readonly format: "migration-sql";
        readonly fromRevisionId: RevisionId;
        readonly toRevisionId: RevisionId;
        readonly sourceBranchId: BranchId;
        readonly sourceBranchName: string;
        readonly targetBranchId: BranchId;
        readonly targetBranchName: string;
        readonly revisionId?: never;
        readonly resultBranchId?: never;
        readonly resultBranchName?: never;
        readonly branchId?: never;
        readonly branchName?: never;
      }
  );

interface ProposalSummaryFields {
  readonly id: ProposalId;
  readonly title: string;
  readonly unresolvedConflictCount: number | null;
  readonly ready: boolean | null;
  readonly sourceBranchId: BranchId;
  readonly sourceBranchName: string;
  readonly targetBranchId: BranchId;
  readonly targetBranchName: string;
}

export type ProposalSummary = ProposalSummaryFields &
  (
    | {
        readonly status: "draft";
        readonly finalizedRevisionId?: never;
        readonly sourceRevisionId?: never;
        readonly targetRevisionId?: never;
      }
    | {
        readonly status: "merged";
        readonly finalizedRevisionId: RevisionId;
        readonly sourceRevisionId: RevisionId;
        readonly targetRevisionId: RevisionId;
      }
  );

export type WorkspaceProblem =
  | {
      readonly kind: "persistence-problem";
      readonly operation: RepositoryOperation;
      readonly reason: string;
    }
  | { readonly kind: "project-not-found"; readonly projectId: ProjectId }
  | { readonly kind: "branch-not-found"; readonly branchId: BranchId }
  | { readonly kind: "revision-not-found"; readonly revisionId: RevisionId }
  | { readonly kind: "proposal-not-found"; readonly proposalId: ProposalId }
  | { readonly kind: "demo-project-unavailable" }
  | { readonly kind: "duplicate-project"; readonly projectId: ProjectId }
  | { readonly kind: "duplicate-branch-id"; readonly branchId: BranchId }
  | { readonly kind: "duplicate-branch-name"; readonly name: string }
  | { readonly kind: "duplicate-revision-id"; readonly revisionId: RevisionId }
  | { readonly kind: "duplicate-proposal-id"; readonly proposalId: ProposalId }
  | { readonly kind: "same-merge-input"; readonly branchId: BranchId }
  | { readonly kind: "blank-name"; readonly field: "project" | "branch" }
  | { readonly kind: "object-id-input-exhausted"; readonly supplied: number }
  | { readonly kind: "unused-object-ids"; readonly supplied: number; readonly used: number }
  | { readonly kind: "object-id-factory-unavailable" }
  | { readonly kind: "object-id-factory-failed" }
  | { readonly kind: "sql-import-failed"; readonly problems: readonly ImportSqlProblem[] }
  | { readonly kind: "project-import-failed"; readonly problems: readonly ProjectIntegrityProblem[] }
  | { readonly kind: "semantic-calculation-failed"; readonly problems: readonly SemanticProblem[] }
  | {
      readonly kind: "history-calculation-failed";
      readonly problems: readonly HistoryProblem[];
    }
  | {
      readonly kind: "schema-rendering-failed";
      readonly problems: readonly RenderSnapshotProblem[];
    }
  | {
      readonly kind: "migration-rendering-failed";
      readonly problems: readonly MigrationRenderingProblem[];
    }
  | {
      readonly kind: "invalid-project-transition";
      readonly problems: readonly ProjectIntegrityProblem[];
    }
  | {
      readonly kind: "invalid-identity-pairing";
      readonly reason:
        | "candidate-missing"
        | "established-missing"
        | "established-already-present"
        | "kind-mismatch"
        | "not-an-eligible-candidate"
        | "base-not-ancestor";
      readonly candidateObjectId: ObjectId;
      readonly establishedObjectId: ObjectId;
    }
  | {
      readonly kind: "proposal-not-draft";
      readonly proposalId: ProposalId;
    }
  | {
      readonly kind: "proposal-out-of-date";
      readonly proposalId: ProposalId;
    }
  | {
      readonly kind: "unresolved-merge-conflicts";
      readonly proposalId: ProposalId;
      readonly conflictIds: readonly string[];
    }
  | {
      readonly kind: "invalid-merge-result";
      readonly proposalId: ProposalId;
      readonly problems: readonly SemanticProblem[];
    }
  | {
      readonly kind: "stale-or-duplicate-resolution";
      readonly proposalId: ProposalId;
      readonly problems: readonly SemanticProblem[];
    }
  | { readonly kind: "export-requires-finalized-revision"; readonly revisionId: RevisionId }
  | {
      readonly kind: "migration-source-not-pinned-parent";
      readonly fromRevisionId: RevisionId;
      readonly toRevisionId: RevisionId;
      readonly allowedRevisionIds: readonly [RevisionId, RevisionId];
    }
  | {
      readonly kind: "revision-blocked";
      readonly blockers: readonly RevisionBlocker[];
    };

export type WorkspaceResult<View extends WorkspaceView = WorkspaceView> =
  | { readonly ok: true; readonly view: View }
  | { readonly ok: false; readonly problems: readonly WorkspaceProblem[] };

export interface ProjectWorkspace {
  execute(command: WorkspaceCommand): Promise<WorkspaceResult>;
}
