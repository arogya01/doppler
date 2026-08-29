import type { ImportSqlProblem, ImportSqlResult } from "../postgres-schema";
import {
  validateSchemaSnapshot,
  type ObjectId,
  type RevisionId,
  type SemanticEngine,
  type SemanticProblem,
  type ValidatedSchemaSnapshot,
} from "../semantic-engine";
import { reconcileCandidateSnapshot } from "./identity-reconciliation";
import {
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

  let state: WorkingBufferState;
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
    revisionBlockers: uniqueBlockers(revisionBlockers),
  };
}

function invalidSchemaAnalysis(
  buffer: WorkingBufferRecord,
  outOfDate: boolean,
  branchHeadRevisionId: RevisionId,
  problems: readonly SemanticProblem[],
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
  return {
    buffer,
    outOfDate,
    state: "invalid-schema",
    diagnostics,
    identityQuestions: [],
    candidateSnapshot: null,
    workingChanges: null,
    changeCount: 0,
    objectRanges: [],
    revisionBlockers: uniqueBlockers(revisionBlockers),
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
  if (!reconciled.ok) {
    return invalidSchemaAnalysis(
      input.buffer,
      outOfDate,
      input.branchHeadRevisionId,
      reconciled.problems,
    );
  }

  const validated = validateSchemaSnapshot(reconciled.value.snapshot);
  if (!validated.ok) {
    return invalidSchemaAnalysis(
      input.buffer,
      outOfDate,
      input.branchHeadRevisionId,
      validated.problems,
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
    );
  }

  const changeCount = compared.value.changes.length;
  if (changeCount === 0 && identityQuestions.length === 0) {
    revisionBlockers.push({ kind: "no-working-changes" });
  }

  let state: WorkingBufferState;
  if (identityQuestions.length > 0) {
    state = "unresolved-identity-question";
  } else if (outOfDate) {
    state = "out-of-date";
  } else if (changeCount === 0) {
    state = "clean";
  } else {
    state = "valid-working-changes";
  }

  return {
    buffer: input.buffer,
    outOfDate,
    state,
    diagnostics,
    identityQuestions,
    candidateSnapshot: validated.value,
    workingChanges: compared.value,
    changeCount,
    objectRanges: [],
    revisionBlockers: uniqueBlockers(revisionBlockers),
  };
}
