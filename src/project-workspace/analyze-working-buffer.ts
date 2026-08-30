import {
  postgresSchema,
  type ImportSqlProblem,
  type ImportSqlResult,
} from "../postgres-schema";
import {
  validateSchemaSnapshot,
  type DatabaseObject,
  type ObjectId,
  type RevisionId,
  type SchemaSnapshot,
  type SemanticDiff,
  type SemanticEngine,
  type SemanticProblem,
  type ValidatedSchemaSnapshot,
} from "../semantic-engine";
import { reconcileCandidateSnapshot } from "./identity-reconciliation";
import { databaseObjectAddressKey } from "./object-address";
import {
  blockerSentence,
  type ObjectSqlRange,
  type RevisionBlocker,
  type WorkingBufferAnalysis,
  type WorkingBufferRecord,
  type WorkingBufferState,
  type WorkingDiagnostic,
} from "./working-buffer";

export interface AnalyzeWorkingBufferInput {
  readonly buffer: WorkingBufferRecord;
  readonly branchHeadRevisionId: RevisionId;
  readonly baseSnapshot: ValidatedSchemaSnapshot;
  readonly importSql: (input: {
    readonly sql: string;
    readonly nextId: () => ObjectId;
  }) => Promise<ImportSqlResult>;
  readonly nextObjectId: () => ObjectId;
  readonly compareSnapshots: SemanticEngine["compareSnapshots"];
}

type AnalysisBlocker = Exclude<RevisionBlocker, { kind: "empty-revision-message" }>;

function snapshotObject(
  snapshot: SchemaSnapshot,
  id: ObjectId,
): DatabaseObject | undefined {
  return Object.prototype.hasOwnProperty.call(snapshot.objects, id)
    ? snapshot.objects[id]
    : undefined;
}

function remapObjectRanges(
  imported: SchemaSnapshot,
  reconciled: SchemaSnapshot,
  ranges: readonly ObjectSqlRange[],
): readonly ObjectSqlRange[] {
  const byKey = new Map<string, ObjectId>();
  for (const object of Object.values(reconciled.objects)) {
    const key = databaseObjectAddressKey(reconciled, object);
    if (key === undefined) continue;
    byKey.set(key, object.id);
  }
  const remapped: ObjectSqlRange[] = [];
  for (const range of ranges) {
    const object = snapshotObject(imported, range.objectId);
    if (!object) continue;
    const key = databaseObjectAddressKey(imported, object);
    if (key === undefined) continue;
    const objectId = byKey.get(key);
    if (!objectId) continue;
    remapped.push({ objectId, from: range.from, to: range.to });
  }
  return remapped;
}

function migrationOutcome(
  candidate: ValidatedSchemaSnapshot | null,
  diff: SemanticDiff | null,
  blockers: readonly AnalysisBlocker[],
):
  | { readonly migrationSql: null; readonly migrationBlocker: string }
  | { readonly migrationSql: string; readonly migrationBlocker: null } {
  if (!candidate || blockers.length > 0 || !diff) {
    return {
      migrationSql: null,
      migrationBlocker: blockers[0]
        ? blockerSentence(blockers[0])
        : "The candidate snapshot is invalid.",
    };
  }
  const rendered = postgresSchema.renderMigration(diff);
  if (rendered.ok) {
    return { migrationSql: rendered.value, migrationBlocker: null };
  }
  const problem = rendered.problems[0];
  return {
    migrationSql: null,
    migrationBlocker:
      problem && "reason" in problem && typeof problem.reason === "string"
        ? problem.reason
        : problem?.kind ?? "unsupported-rendering",
  };
}

function uniqueBlockers(
  blockers: readonly AnalysisBlocker[],
): readonly AnalysisBlocker[] {
  const seen = new Set<AnalysisBlocker["kind"]>();
  const unique: AnalysisBlocker[] = [];
  for (const blocker of blockers) {
    if (seen.has(blocker.kind)) continue;
    seen.add(blocker.kind);
    unique.push(blocker);
  }
  return unique;
}

function firstBlockerSentence(
  blockers: readonly AnalysisBlocker[],
  fallback: string,
): string {
  const blocker = blockers[0];
  return blocker === undefined ? fallback : blockerSentence(blocker);
}

function unsupportedMessage(problem: Extract<ImportSqlProblem, { kind: "unsupported-construct" }>): string {
  return `${problem.construct} at ${problem.path}`;
}

function importedSchemaProblems(
  problems: readonly ImportSqlProblem[],
): readonly SemanticProblem[] {
  return problems.flatMap((problem) =>
    problem.kind === "invalid-imported-schema" ? problem.problems : [],
  );
}

function failedImportAnalysis(
  buffer: WorkingBufferRecord,
  outOfDate: boolean,
  branchHeadRevisionId: RevisionId,
  problems: readonly ImportSqlProblem[],
): WorkingBufferAnalysis {
  const diagnostics: WorkingDiagnostic[] = [];
  const revisionBlockers: AnalysisBlocker[] = [];
  if (outOfDate) {
    diagnostics.push({
      kind: "out-of-date",
      baseRevisionId: buffer.baseRevisionId,
      branchHeadRevisionId,
    });
    revisionBlockers.push({ kind: "out-of-date" });
  }

  const syntax = problems.filter(
    (problem): problem is Extract<ImportSqlProblem, { kind: "sql-syntax" }> =>
      problem.kind === "sql-syntax",
  );
  const unsupported = problems.filter(
    (
      problem,
    ): problem is Extract<ImportSqlProblem, { kind: "unsupported-construct" }> =>
      problem.kind === "unsupported-construct",
  );

  let state: Extract<
    WorkingBufferState,
    "invalid-sql" | "unsupported-sql" | "invalid-schema"
  >;
  if (syntax.length > 0) {
    state = "invalid-sql";
    for (const problem of syntax) {
      diagnostics.push({
        kind: "sql-syntax",
        message: problem.message,
        position: problem.position,
      });
    }
    revisionBlockers.push({ kind: "sql-parse-failed" });
  } else if (unsupported.length > 0) {
    state = "unsupported-sql";
    for (const problem of unsupported) {
      diagnostics.push({
        kind: "unsupported-sql",
        message: unsupportedMessage(problem),
      });
    }
    revisionBlockers.push({ kind: "unsupported-sql" });
  } else {
    state = "invalid-schema";
    diagnostics.push({
      kind: "invalid-schema",
      problems: importedSchemaProblems(problems),
    });
    revisionBlockers.push({ kind: "invalid-candidate-snapshot" });
  }

  const unique = uniqueBlockers(revisionBlockers);
  return {
    buffer,
    outOfDate,
    state,
    diagnostics,
    identityQuestions: [],
    candidateSnapshot: null,
    workingChanges: null,
    changeCount: 0,
    objectRanges: [],
    revisionBlockers: unique,
    migrationSql: null,
    migrationBlocker: firstBlockerSentence(
      unique,
      "The working SQL could not be imported.",
    ),
  };
}

function invalidSchemaAnalysis(
  buffer: WorkingBufferRecord,
  outOfDate: boolean,
  branchHeadRevisionId: RevisionId,
  problems: readonly SemanticProblem[],
  objectRanges: readonly ObjectSqlRange[] = [],
): WorkingBufferAnalysis {
  const diagnostics: WorkingDiagnostic[] = [];
  const revisionBlockers: AnalysisBlocker[] = [];
  if (outOfDate) {
    diagnostics.push({
      kind: "out-of-date",
      baseRevisionId: buffer.baseRevisionId,
      branchHeadRevisionId,
    });
    revisionBlockers.push({ kind: "out-of-date" });
  }
  diagnostics.push({ kind: "invalid-schema", problems });
  revisionBlockers.push({ kind: "invalid-candidate-snapshot" });
  const unique = uniqueBlockers(revisionBlockers);
  return {
    buffer,
    outOfDate,
    state: "invalid-schema",
    diagnostics,
    identityQuestions: [],
    candidateSnapshot: null,
    workingChanges: null,
    changeCount: 0,
    objectRanges,
    revisionBlockers: unique,
    migrationSql: null,
    migrationBlocker: firstBlockerSentence(
      unique,
      "The candidate snapshot is invalid.",
    ),
  };
}

export async function analyzeWorkingBuffer(
  input: AnalyzeWorkingBufferInput,
): Promise<WorkingBufferAnalysis> {
  const outOfDate = input.buffer.baseRevisionId !== input.branchHeadRevisionId;
  const imported = await input.importSql({
    sql: input.buffer.sql,
    nextId: input.nextObjectId,
  });
  if (!imported.ok) {
    return failedImportAnalysis(
      input.buffer,
      outOfDate,
      input.branchHeadRevisionId,
      imported.problems,
    );
  }

  const reconciled = reconcileCandidateSnapshot({
    base: input.baseSnapshot,
    candidate: imported.value.snapshot,
    decisions: input.buffer.identityDecisions,
  });
  const objectRanges = reconciled.ok
    ? remapObjectRanges(
        imported.value.snapshot,
        reconciled.value.snapshot,
        imported.value.objectRanges,
      )
    : imported.value.objectRanges;
  if (!reconciled.ok) {
    return invalidSchemaAnalysis(
      input.buffer,
      outOfDate,
      input.branchHeadRevisionId,
      reconciled.problems,
      objectRanges,
    );
  }

  const validated = validateSchemaSnapshot(reconciled.value.snapshot);
  if (!validated.ok) {
    return invalidSchemaAnalysis(
      input.buffer,
      outOfDate,
      input.branchHeadRevisionId,
      validated.problems,
      objectRanges,
    );
  }

  const diagnostics: WorkingDiagnostic[] = [];
  const revisionBlockers: AnalysisBlocker[] = [];
  if (outOfDate) {
    diagnostics.push({
      kind: "out-of-date",
      baseRevisionId: input.buffer.baseRevisionId,
      branchHeadRevisionId: input.branchHeadRevisionId,
    });
    revisionBlockers.push({ kind: "out-of-date" });
  }

  const identityQuestions = reconciled.value.questions;
  for (const question of identityQuestions) {
    diagnostics.push({ kind: "identity-question", question });
  }
  if (identityQuestions.length > 0) {
    revisionBlockers.push({ kind: "unresolved-identity-question" });
  }

  const compared = input.compareSnapshots({
    base: input.baseSnapshot,
    target: validated.value,
  });
  if (!compared.ok) {
    return invalidSchemaAnalysis(
      input.buffer,
      outOfDate,
      input.branchHeadRevisionId,
      compared.problems,
      objectRanges,
    );
  }

  const changeCount = compared.value.changes.length;
  if (changeCount === 0 && identityQuestions.length === 0) {
    revisionBlockers.push({ kind: "no-working-changes" });
  }

  let state: Exclude<
    WorkingBufferState,
    "invalid-sql" | "unsupported-sql" | "invalid-schema"
  >;
  if (identityQuestions.length > 0) {
    state = "unresolved-identity-question";
  } else if (outOfDate) {
    state = "out-of-date";
  } else if (changeCount === 0) {
    state = "clean";
  } else {
    state = "valid-working-changes";
  }

  const unique = uniqueBlockers(revisionBlockers);
  const common = {
    buffer: input.buffer,
    outOfDate,
    diagnostics,
    identityQuestions,
    candidateSnapshot: validated.value,
    workingChanges: compared.value,
    changeCount,
    objectRanges,
    revisionBlockers: unique,
  };
  if (state === "valid-working-changes") {
    return {
      ...common,
      state,
      ...migrationOutcome(validated.value, compared.value, unique),
    };
  }
  return {
    ...common,
    state,
    migrationSql: null,
    migrationBlocker: firstBlockerSentence(
      unique,
      "The working changes cannot be migrated.",
    ),
  };
}
