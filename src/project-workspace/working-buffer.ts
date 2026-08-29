import { z } from "zod";
import {
  branchId,
  objectId,
  projectId,
  revisionId,
  type BranchId,
  type ProjectId,
  type RevisionId,
} from "../semantic-engine";
import type { IdentityDecision } from "../semantic-engine/identity-decision";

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
    from: z.number(),
    to: z.number(),
    scrollTop: z.number(),
  })
  .strict();
const workbenchPaneLayoutSchema = z
  .object({
    profile: z.enum(["desktop", "tablet", "mobile"]),
    explorerWidthPx: z.number(),
    inspectorWidthPx: z.number(),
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
