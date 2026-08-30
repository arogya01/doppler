import { z } from "zod";
import {
  branchId,
  objectId,
  projectId,
  revisionId,
  type BranchId,
  type ObjectId,
  type ProjectId,
  type RevisionId,
  type SemanticDiff,
  type SemanticProblem,
  type ValidatedSchemaSnapshot,
} from "../semantic-engine";
import type { IdentityDecision } from "../semantic-engine/identity-decision";
import type { IdentityQuestion } from "./identity-reconciliation";

export type { IdentityDecision, IdentityPairRef } from "../semantic-engine/identity-decision";

export interface EditorSelection {
  readonly from: number;
  readonly to: number;
  readonly scrollTop: number;
}

export interface WorkbenchPaneLayout {
  readonly profile: "desktop" | "tablet" | "mobile";
  readonly explorerWidthPx: number;
  readonly inspectorWidthPx: number;
  readonly explorerCollapsed: boolean;
  readonly inspectorCollapsed: boolean;
  readonly mobileTab: "explorer" | "editor" | "inspector";
}

export interface WorkingBufferRecord {
  readonly projectId: ProjectId;
  readonly branchId: BranchId;
  readonly baseRevisionId: RevisionId;
  readonly sql: string;
  readonly identityDecisions: readonly IdentityDecision[];
  readonly editorSelection: EditorSelection | null;
  readonly paneLayout: WorkbenchPaneLayout | null;
  readonly updatedAt: string;
}

export function workingBufferKey(
  projectId: ProjectId,
  branchId: BranchId,
): string {
  return `${projectId}\u0000${branchId}`;
}

export function isWorkingBufferOutOfDate(
  buffer: WorkingBufferRecord,
  branchHeadRevisionId: RevisionId,
): boolean {
  return buffer.baseRevisionId !== branchHeadRevisionId;
}

export type WorkingBufferState =
  | "clean"
  | "valid-working-changes"
  | "invalid-sql"
  | "unsupported-sql"
  | "invalid-schema"
  | "unresolved-identity-question"
  | "out-of-date";

export type WorkingDiagnostic =
  | { readonly kind: "sql-syntax"; readonly message: string; readonly position: number }
  | { readonly kind: "unsupported-sql"; readonly message: string }
  | { readonly kind: "invalid-schema"; readonly problems: readonly SemanticProblem[] }
  | { readonly kind: "identity-question"; readonly question: IdentityQuestion }
  | {
      readonly kind: "out-of-date";
      readonly baseRevisionId: RevisionId;
      readonly branchHeadRevisionId: RevisionId;
    };

export type RevisionBlocker =
  | { readonly kind: "no-working-changes" }
  | { readonly kind: "sql-parse-failed" }
  | { readonly kind: "unsupported-sql" }
  | { readonly kind: "invalid-candidate-snapshot" }
  | { readonly kind: "unresolved-identity-question" }
  | { readonly kind: "empty-revision-message" }
  | { readonly kind: "out-of-date" };

export function blockerSentence(blocker: RevisionBlocker): string {
  switch (blocker.kind) {
    case "no-working-changes":
      return "No working changes.";
    case "sql-parse-failed":
      return "SQL parsing failed.";
    case "unsupported-sql":
      return "Unsupported SQL.";
    case "invalid-candidate-snapshot":
      return "The candidate snapshot is invalid.";
    case "unresolved-identity-question":
      return "Unresolved identity question.";
    case "empty-revision-message":
      return "Enter a revision message.";
    case "out-of-date":
      return "Working buffer is out of date.";
  }
}

export interface ObjectSqlRange {
  readonly objectId: ObjectId;
  readonly from: number;
  readonly to: number;
}

interface WorkingBufferAnalysisBase {
  readonly buffer: WorkingBufferRecord;
  readonly outOfDate: boolean;
  readonly diagnostics: readonly WorkingDiagnostic[];
  readonly identityQuestions: readonly IdentityQuestion[];
  readonly changeCount: number;
  readonly objectRanges: readonly ObjectSqlRange[];
  readonly revisionBlockers: readonly Exclude<
    RevisionBlocker,
    { kind: "empty-revision-message" }
  >[];
}

interface SnapshotlessWorkingBufferAnalysis<
  State extends "invalid-sql" | "unsupported-sql" | "invalid-schema",
> {
  readonly state: State;
  readonly candidateSnapshot: null;
  readonly workingChanges: null;
}

interface SnapshotWorkingBufferAnalysis<
  State extends
    | "clean"
    | "valid-working-changes"
    | "unresolved-identity-question"
    | "out-of-date",
> {
  readonly state: State;
  readonly candidateSnapshot: ValidatedSchemaSnapshot;
  readonly workingChanges: SemanticDiff;
}

interface BlockedWorkingBufferMigration {
  readonly migrationSql: null;
  readonly migrationBlocker: string;
}

interface AvailableWorkingBufferMigration {
  readonly migrationSql: string;
  readonly migrationBlocker: null;
}

export type WorkingBufferAnalysis = WorkingBufferAnalysisBase &
  (
    | (SnapshotlessWorkingBufferAnalysis<"invalid-sql"> &
        BlockedWorkingBufferMigration)
    | (SnapshotlessWorkingBufferAnalysis<"unsupported-sql"> &
        BlockedWorkingBufferMigration)
    | (SnapshotlessWorkingBufferAnalysis<"invalid-schema"> &
        BlockedWorkingBufferMigration)
    | (SnapshotWorkingBufferAnalysis<"clean"> &
        BlockedWorkingBufferMigration)
    | (SnapshotWorkingBufferAnalysis<"unresolved-identity-question"> &
        BlockedWorkingBufferMigration)
    | (SnapshotWorkingBufferAnalysis<"out-of-date"> &
        BlockedWorkingBufferMigration)
    | (SnapshotWorkingBufferAnalysis<"valid-working-changes"> &
        (
          | BlockedWorkingBufferMigration
          | AvailableWorkingBufferMigration
        ))
  );

const nonblankString = z.string().refine((value) => value.trim().length > 0, {
  message: "must not be blank",
});
const instant = z.iso.datetime({ offset: true });
const objectIdSchema = nonblankString.transform(objectId);
const revisionIdSchema = nonblankString.transform(revisionId);
const branchIdSchema = nonblankString.transform(branchId);
const projectIdSchema = nonblankString.transform(projectId);
const objectKindSchema = z.enum([
  "table",
  "column",
  "primary-key",
  "unique-constraint",
  "foreign-key",
  "index",
]);
const identityPairFields = {
  establishedObjectId: objectIdSchema,
  establishedAddress: z.array(z.string()),
  candidateAddress: z.array(z.string()),
  objectKind: objectKindSchema,
};
const identityDecisionSchema = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("keep-delete-and-add"), ...identityPairFields })
    .strict(),
  z
    .object({ kind: z.literal("pair-as-rename"), ...identityPairFields })
    .strict(),
]);
const editorSelectionSchema = z
  .object({
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
    scrollTop: z.number().nonnegative(),
  })
  .strict()
  .refine((selection) => selection.from <= selection.to, {
    message: "selection start must not exceed selection end",
  });
const paneWidthSchema = z.number().int().min(160).max(480);
const workbenchPaneLayoutSchema = z
  .object({
    profile: z.enum(["desktop", "tablet", "mobile"]),
    explorerWidthPx: paneWidthSchema,
    inspectorWidthPx: paneWidthSchema,
    explorerCollapsed: z.boolean(),
    inspectorCollapsed: z.boolean(),
    mobileTab: z.enum(["explorer", "editor", "inspector"]),
  })
  .strict();
const workingBufferSchema = z
  .object({
    projectId: projectIdSchema,
    branchId: branchIdSchema,
    baseRevisionId: revisionIdSchema,
    sql: z.string(),
    identityDecisions: z.array(identityDecisionSchema),
    editorSelection: editorSelectionSchema.nullable(),
    paneLayout: workbenchPaneLayoutSchema.nullable(),
    updatedAt: instant,
  })
  .strict();

export function parseWorkingBuffer(
  value: unknown,
):
  | { readonly ok: true; readonly value: WorkingBufferRecord }
  | { readonly ok: false } {
  const parsed = workingBufferSchema.safeParse(value);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false };
}
