# Doppler System Design

**Status:** Accepted architecture baseline

**Date:** 2026-08-23
**Scope:** Browser-only version one, designed for a five-day implementation

This document consolidates the project brief, ubiquitous language in [`CONTEXT.md`](../../CONTEXT.md), product and implementation choices in [`decisions.md`](../../decisions.md), and the accepted ADRs. It is the implementation handoff; when shorthand here conflicts with those sources, the domain language and explicit decisions win.

## 1. Outcome and constraints

Doppler lets one Merge Reviewer import a supported PostgreSQL Database Structure, create two named Branches, apply guided Schema Operations, inspect semantic differences, review a proof-based three-way merge, resolve conflicts, finalize a new result Branch, and export deterministic SQL.

Version one must protect these invariants:

1. Formatting and SQL statement order do not create semantic changes.
2. Object Identity is stable inside a Project Document and is never inferred silently.
3. Automatic Merge requires a registered rule and a valid combined snapshot.
4. Every automatic decision and conflict has a structured Merge Proof.
5. Base, Left, and Right inputs remain immutable during analysis and review.
6. The same semantic inputs and reviewer decisions produce the same semantic outputs.
7. Unsupported syntax, ambiguous identity, and invalid dependencies are explicit product states.
8. The application has no backend, accounts, live database connection, or external telemetry.

## 2. Architecture at a glance

```text
                         Browser application

  SQL text                                                   IndexedDB
     │                                                           ▲
     ▼                                                           │
┌──────────────────┐    canonical data    ┌──────────────────┐    │
│ PostgreSQL Schema │◀────────────────────▶│ Project Workspace │────┘
│ module            │                      │ module            │
└────────┬─────────┘                      └────────┬─────────┘
         │                                         │
         │ Schema Snapshot / Migration Plan        │ commands + views
         ▼                                         ▼
                  ┌────────────────────────┐
                  │ Semantic Engine module │
                  │                        │
                  │ identity · operations  │
                  │ diff · merge · graph   │
                  │ validation · proofs    │
                  └────────────────────────┘
                              ▲
                              │ plain immutable data
                              ▼
                  ┌────────────────────────┐
                  │ Merge Review UI        │
                  └────────────────────────┘
```

The Semantic Engine is the deepest module. Its interface exposes a few complete semantic operations while hiding handler dispatch, dependency traversal, validation passes, deterministic ordering, and proof assembly. The interface is also the primary test surface.

There is one real injected seam: `ProjectRepository`. It has two justified adapters:

- `IndexedDbProjectRepository` for the deployed application.
- `InMemoryProjectRepository` for Project Workspace tests and the deterministic Demo Project.

The PostgreSQL parser is hidden inside the PostgreSQL Schema module rather than exposed as a general parser seam. Replacing the parser changes one module implementation, not callers or canonical types.

## 3. Module map

```text
src/
├── semantic-engine/
│   ├── model/                 Canonical snapshots, identities, operations
│   ├── history/               Revisions, ancestry, unique merge-base lookup
│   ├── dependency/            Ownership/reference graph and ordering
│   ├── merge/                 Diff, coordinator, resolution, proof assembly
│   ├── validation/            Snapshot-wide structural validation
│   └── index.ts               Public SemanticEngine interface and types
├── object-kinds/
│   ├── table/
│   ├── column/
│   ├── primary-key/
│   ├── unique-constraint/
│   ├── foreign-key/
│   ├── index/
│   └── registry.ts            Compile-time bundle composition only
├── postgres-schema/
│   ├── parser.ts              WASM initialization and raw AST errors
│   ├── eligibility.ts         Supported-subset walker
│   ├── importer.ts            AST to canonical snapshot with assigned IDs
│   ├── renderer.ts            Canonical full-schema SQL
│   ├── migration-renderer.ts  Ordered supported migration SQL
│   └── index.ts               Public PostgreSQL Schema interface
├── project-workspace/
│   ├── commands.ts            Closed command union
│   ├── workspace.ts           Application orchestration
│   ├── project-document.ts    Versioned persisted format and migrations
│   ├── project-view.ts        Reviewer-oriented read model
│   └── errors.ts              Expected application problem union
├── persistence/
│   ├── project-repository.ts  Repository interface
│   ├── indexeddb.ts           Dexie adapter
│   └── in-memory.ts           Test/demo adapter
├── ui/
│   ├── import/
│   ├── branches/
│   ├── compare/
│   ├── merge-review/
│   ├── error-boundary/
│   └── App.tsx
└── fixtures/
    ├── commerce-project.ts
    └── proof-scenarios/
```

Tests live beside the module behavior they exercise. Golden end-to-end fixtures live under `fixtures/` because the same data feeds the demo, engine acceptance tests, UI smoke journey, and documentation.

## 4. Public module interfaces

### 4.1 Semantic Engine

```ts
interface SemanticEngine {
  applyOperation(input: ApplyOperationInput): SemanticResult<AppliedOperation>;
  compareSnapshots(input: CompareSnapshotsInput): SemanticResult<SemanticDiff>;
  analyzeMerge(input: AnalyzeMergeInput): SemanticResult<MergeProposalContent>;
}
```

`applyOperation` validates the requested intention, returns a new snapshot, and never mutates its input. `compareSnapshots` produces object-identity-based changes. `analyzeMerge` accepts Base, Left, Right, and the complete set of reviewer decisions; it rebuilds the Proposed Snapshot, validates it as a whole, and returns all Merge Proofs. Conflict resolution is therefore a re-analysis with additional decisions, not a separate mutable patch path.

The engine does not generate IDs, read time, persist data, parse SQL, render UI strings from logs, or know about Branch names. IDs are supplied by the application; branch display names are attached to the returned proof view outside semantic comparison.

### 4.2 PostgreSQL Schema

```ts
interface PostgreSqlSchema {
  importSql(input: ImportSqlInput): Promise<ImportSqlResult>;
  renderSnapshot(snapshot: SchemaSnapshot): RenderResult<string>;
  renderMigration(input: RenderMigrationInput): RenderResult<string>;
}
```

The module distinguishes `SqlSyntaxProblem` from `UnsupportedConstruct`. A successful parse is not a successful import: every AST statement and relevant child node must be consumed by a registered object-kind codec or reported as unsupported.

The module owns canonical rendering rather than editing or deparsing the imported AST. This guarantees stable formatting and prevents unsupported source details from leaking back into output.

### 4.3 Project Workspace

```ts
interface ProjectWorkspace {
  execute(command: WorkspaceCommand): Promise<WorkspaceResult<WorkspaceView>>;
}
```

`WorkspaceCommand` is a closed discriminated union covering project listing/opening, SQL import, branch creation, guided operations, merge analysis, identity pairing, conflict resolution, finalization, and export preparation. `WorkspaceView` is a matching union of project-list, project, review, and export views. For a mutating command, the workspace loads one Project Document, invokes the appropriate deep module, saves one valid new document atomically, and returns a reviewer-oriented view.

The interface intentionally avoids a method for every persistence or model detail. The UI knows commands and views, not storage tables or merge implementation.

### 4.4 Project Repository

```ts
interface ProjectRepository {
  list(): Promise<ProjectSummary[]>;
  load(id: ProjectId): Promise<ProjectDocument | null>;
  save(document: ProjectDocument): Promise<void>;
}
```

The whole small Project Document is the atomic persistence unit. This avoids reconstructing a domain graph from many IndexedDB records and makes JSON export identical to durable state. Dexie stores one document per project plus indexed summary fields for the project picker.

## 5. Canonical semantic model

All persisted types are discriminated, versioned plain data. Domain IDs are branded strings but serialize as JSON strings.

```ts
type DatabaseObject =
  | TableObject
  | ColumnObject
  | PrimaryKeyObject
  | UniqueConstraintObject
  | ForeignKeyObject
  | IndexObject;

interface ObjectHeader {
  id: ObjectId;
  kind: DatabaseObject["kind"];
  namespace: string;
  parentId?: ObjectId;
  name: string;
}

interface SchemaSnapshot {
  formatVersion: 1;
  objects: Record<ObjectId, DatabaseObject>;
}
```

References use Object IDs, never names. Addresses are derived by walking ownership parents. Column order is an explicit stable property; a rename does not change it. Supported built-in PostgreSQL types are normalized to one documented spelling.

Every object-kind bundle contributes two private implementations at composition:

```ts
interface ObjectKindBundle<T extends DatabaseObject> {
  semantic: ObjectKindHandler<T>;
  postgres: PostgreSqlObjectCodec<T>;
}
```

The Semantic Engine registry receives only `semantic`; the PostgreSQL module receives only `postgres`. Adding an object kind adds one bundle and one registry entry without editing the merge coordinator or existing kinds.

## 6. Project history and document format

```ts
interface ProjectDocumentV1 {
  formatVersion: 1;
  id: ProjectId;
  name: string;
  createdAt: string;
  updatedAt: string;
  revisions: Record<RevisionId, SchemaRevision>;
  branches: Record<BranchId, Branch>;
  proposals: Record<ProposalId, StoredMergeProposal>;
}

interface SchemaRevision {
  id: RevisionId;
  parentIds: RevisionId[]; // exactly 0, 1, or 2
  snapshot: SchemaSnapshot;
  evidence: RevisionEvidence;
  createdAt: string;
}

interface Branch {
  id: BranchId;
  name: string;
  headRevisionId: RevisionId;
}
```

Application timestamps help people orient themselves but are excluded from semantic comparisons, Merge Proofs, and canonical SQL. IDs and timestamps are generated outside the engine and passed in.

An import creates a root revision. A guided operation creates a one-parent revision and advances that Branch. A proposal pins `baseRevisionId`, `leftRevisionId`, and `rightRevisionId`, so later Branch movement cannot silently change an existing review.

Merge-base lookup computes the nearest common ancestors. Exactly one is required. Zero or multiple nearest ancestors produce structured application problems.

Finalization re-runs analysis, requires zero unresolved conflicts and zero validation errors, creates a two-parent revision, and creates a new named result Branch. It writes the revision, branch, and finalized proposal in one repository save. Input Branches remain unchanged.

Portable JSON is parsed as `unknown`, validated with the matching Zod schema, migrated if an older supported format exists, and rejected if it is newer than the application. Version one initially has only format `1`; the migration dispatcher exists but contains no speculative migrations.

## 7. PostgreSQL import and SQL export

The first implementation pins PostgreSQL 17 grammar in `@supabase/pg-parser`. The package uses PostgreSQL C parser code compiled to browser-capable WASM; the grammar parser is syntax authority, while Doppler's eligibility walker is product-scope authority.

Import pipeline:

1. Initialize the parser lazily when the import screen first needs it.
2. Parse the complete SQL string.
3. If parsing fails, return position-aware `SqlSyntaxProblem` entries.
4. Walk every statement and nested definition; collect every Unsupported Construct.
5. If any unsupported construct exists, do not create a partial snapshot.
6. Normalize supported objects, assign supplied Object IDs, build dependencies, and validate the whole snapshot.
7. Canonicalize object ordering and return the root snapshot.

Supported input statements are the documented `CREATE TABLE` subset plus ordinary `CREATE INDEX`. Namespace defaults to `public`; explicit non-`public` namespaces are retained when syntactically supported. No other statements are ignored.

Canonical full-schema SQL uses uppercase keywords, stable quoting rules, normalized built-in types, stable column order, and dependency-aware object order. The renderer always emits the same bytes for the same snapshot.

After Merge Finalization, export offers:

- Canonical full-schema SQL for the result revision.
- Migration SQL from either selected parent revision to the result. Choosing a parent affects only the generated SQL path, never merge semantics.

Migration rendering accepts only a validated semantic change plan, orders creation before dependents and removal after dependents, and fails explicitly if a desired transformation has no supported SQL rendering.

## 8. Merge algorithm

`analyzeMerge` performs these deterministic stages:

1. Validate input format versions and snapshots.
2. Build Base, Left, and Right identity maps.
3. Ask each object-kind handler for Base-to-branch semantic changes.
4. Group changes by Object Identity; group branch-only creations by Object Address to find collisions.
5. Apply registered pairwise merge rules without branch precedence.
6. Assemble a complete Proposed Snapshot.
7. Build ownership and reference dependency graphs.
8. Validate addresses, ownership, references, object properties, and supported invariants.
9. Convert failed proof gates into primary Merge Conflicts without flooding the proposal with derivative errors.
10. Emit deterministically ordered Semantic Change Cards and Merge Proofs.

Left/Right symmetry is enforced at the result level. Swapping peer inputs may swap evidence labels, but it may not change the resulting snapshot, set of conflicts, or final SQL after equivalent reviewer decisions.

Reviewer resolutions are data:

```ts
type ConflictResolution =
  | { kind: "keep-base"; conflictId: ConflictId }
  | { kind: "use-left"; conflictId: ConflictId }
  | { kind: "use-right"; conflictId: ConflictId }
  | { kind: "guided"; conflictId: ConflictId; operations: SchemaOperation[] };
```

Every re-analysis verifies that referenced conflict and object identities still exist. Stale decisions produce an explicit problem rather than being applied to a different conflict.

## 9. Merge Proof contract

A Merge Proof is structured evidence, not a log transcript:

```ts
interface MergeProof {
  proofKey: string;
  outcome: "automatic" | "conflict";
  objectIds: ObjectId[];
  baseFacts: ProofFact[];
  leftIntent: ProofFact[];
  rightIntent: ProofFact[];
  rule: { code: MergeRuleCode; summary: string };
  dependencyPath?: ObjectId[];
  validation: ProofValidation[];
  conclusion: string;
}
```

`proofKey` is derived deterministically from object identity and rule code; it is not a random ID. Facts carry stable codes and structured parameters as well as concise English. The UI progressively reveals the same proof object; fixtures assert it; diagnostics redact its human-provided names when necessary.

## 10. Expected problems and recovery

Expected failures cross module interfaces as discriminated results, not uncaught exceptions:

- `SqlSyntaxProblem` — correct the highlighted SQL.
- `UnsupportedConstruct` — remove it or start with a supported schema.
- `InvalidSchemaOperation` — change the guided operation.
- `AmbiguousIdentity` — confirm Identity Pairing.
- `AmbiguousMergeBase` — version one cannot analyze this history shape.
- `MergeConflict` — select Base, Left, Right, or Guided Resolution.
- `ValidationProblem` — inspect the object and shortest Dependency Path.
- `ProjectFormatProblem` — use a supported Project Document version.
- `PersistenceProblem` — retry, export if possible, or reload the Demo Project.

Unexpected exceptions reach the React error boundary. The downloadable Diagnostic Bundle includes application version, Project Document format version, stage, structured error codes, and redacted proof facts. It excludes raw imported SQL, full snapshots, names, and browser storage contents by default.

## 11. Interface flow

The product is a short journey, not a dashboard:

1. **Start:** load Demo Project, import SQL, or open a local project.
2. **Branches:** create named Branches and apply guided Schema Operations.
3. **Compare:** show Base-to-branch semantic changes in plain language.
4. **Merge Review Workspace:** show branch names, proposal outline, change-card queue, readiness counts, and selected proof.
5. **Resolve:** make one semantic resolution at a time and revalidate the full proposal.
6. **Finalize:** name the new result Branch after all gates pass.
7. **Export:** preview/download canonical schema SQL or choose a parent for migration SQL.

The UI never edits canonical model JSON or raw merge SQL. It dispatches Project Commands and renders Project Views. Internal Left/Right roles appear only in expanded evidence; ordinary screens use actual Branch names.

## 12. Persistence and recovery

Dexie backs one `projects` table keyed by `ProjectId`, with `name` and `updatedAt` indexed for the project picker. Each row contains one complete validated Project Document.

Autosave happens after a successful Project Command, never during an incomplete command. Workspace orchestration computes the next document first, validates it, and performs one atomic `save`. A storage failure leaves the previously stored document valid and presents a retry/export state.

Exported JSON is the recovery mechanism. Clearing site data can still remove unexported work; the product states this near project export rather than hiding the risk in documentation.

## 13. Technology choices

- **Strict TypeScript:** canonical unions, branded IDs, and exhaustive result handling. The official `strict` option enables the stricter checking family.
- **React + Vite:** a client-rendered static application with no framework server. Vite builds a static `dist/` artifact for ordinary static hosting.
- **`@supabase/pg-parser`:** real PostgreSQL grammar compiled to browser WASM, pinned to PostgreSQL 17 for version one.
- **Zod:** runtime validation and inference for untrusted imported Project Documents.
- **Dexie:** typed IndexedDB access and atomic transaction behavior behind the repository seam.
- **Vitest:** engine, adapter, and fixture tests with the same TypeScript/Vite toolchain.
- **React Testing Library:** reviewer-visible interface states through accessible queries.
- **Playwright:** one deployed end-to-end journey and responsive smoke checks.

No router, server-state cache, graph database, state-management library, worker queue, or runtime plugin system is needed in version one. React owns ephemeral view selection; the Project Workspace and persisted document own durable state.

Primary references for the replaceable stack choices:

- [Vite production and static deployment](https://vite.dev/guide/build)
- [`@supabase/pg-parser` browser/WASM design](https://github.com/supabase-community/pg-parser)
- [Dexie API and transactions](https://dexie.org/docs/API-Reference)
- [Zod runtime validation](https://zod.dev/)
- [Vitest guide](https://vitest.dev/guide/)
- [TypeScript strict mode](https://www.typescriptlang.org/tsconfig/strict)

## 14. Test architecture

The public module interface is the primary test surface.

### Semantic Engine

- Each object-kind handler: add, remove, rename/property changes, dependencies, invalid state.
- Golden Proof Scenarios: exact snapshot, conflicts, proof codes, dependency paths, and canonical ordering.
- Invariants: repeated determinism, Left/Right symmetry, immutable inputs, no silent identity pairing.

### PostgreSQL Schema

- Syntax error versus unsupported construct.
- Every supported object and operation.
- Full-consumption test proving no AST node is silently ignored.
- `import(render(snapshot))` semantic round trip.
- Stable full-schema and migration SQL golden files.

### Project Workspace and persistence

- Import through finalize using `InMemoryProjectRepository`.
- Proposal pinning when input Branches advance.
- Atomic finalization and failure recovery.
- Project Document JSON validation and same-version round trip.
- Dexie adapter contract tests against a browser-compatible IndexedDB test implementation.

### UI

- Import and unsupported-input recovery.
- Conflict-card selection and progressive Merge Proof disclosure.
- Finalization gate disabled until resolution and validation succeed.
- One Playwright evaluator journey using the commerce Demo Project.

## 15. Five-day build sequence

### Day 1 — canonical world

Scaffold strict TypeScript/React/Vite, define versioned model and object-kind registry, integrate the PostgreSQL parser, import the commerce base, reject unsupported constructs, and render canonical full-schema SQL.

### Day 2 — history and branch intent

Implement Schema Revisions, Branch pointers, Project Documents, guided operations, semantic diff, unique merge-base lookup, in-memory repository, and golden micro-fixtures.

### Day 3 — merge depth

Implement dependency graph, merge coordinator, Automatic Merge rules, Merge Conflicts, Merge Proofs, full-snapshot validation, symmetry tests, and the six Proof Scenarios.

### Day 4 — complete reviewer journey

Build the Project Workspace, IndexedDB adapter, import/branch/compare screens, central Merge Review Workspace, conflict resolutions, finalization into a new result Branch, and SQL export.

### Day 5 — trust and delivery

Add Project Document import/export, failure recovery, Diagnostic Bundle, React error boundary, interface tests, Playwright journey, responsive/accessibility polish, documentation, and static deployment.

If schedule pressure appears, preserve the complete commerce journey, all merge proofs, deterministic engine tests, and honest failure states. Cut secondary branch-authoring polish and the migration-SQL view before weakening merge semantics.

## 16. Completion gates

Architecture is implemented only when all of these hold:

- The deployed static app completes the evaluator journey without external setup.
- All six Proof Scenarios pass through the Semantic Engine interface.
- Unsupported SQL creates no partial Project Document.
- Left/Right symmetry, deterministic rerun, and Project Document round-trip tests pass.
- Finalization cannot occur with unresolved conflicts or validation problems.
- Every automatic decision and primary conflict renders a Merge Proof.
- Input Branch revisions remain unchanged after analysis, resolution, and finalization.
- A fresh stranger can run, test, and understand the supported subset from repository documentation.

## 17. Deliberate non-decisions

Static hosting vendor, visual design tokens, and the exact npm package versions are implementation and deployment choices, not architectural seams. They may be selected when scaffolding without changing this design. There are no unresolved domain, merge, history, persistence, or module-interface decisions blocking implementation.
