# Doppler

Doppler is a local-first web app for semantic version control of a focused PostgreSQL schema subset. It lets a reviewer import a schema, create immutable branch revisions, compare each branch with its shared base, inspect a proof-based three-way merge, resolve conflicts, and export deterministic SQL.

Version one is a static, single-user browser application. It has no backend, accounts, synchronization, collaboration, live database connection, or row data. Unsupported or ambiguous SQL is rejected explicitly rather than guessed or partially imported.

## Requirements

- Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`
- pnpm `10.15.1`
- Chromium for the browser acceptance tests

## Install and run

```bash
pnpm install
pnpm dev --host 127.0.0.1
```

Open the local URL printed by Vite. On the first machine setup, install the browser used by the acceptance suite:

```bash
pnpm exec playwright install chromium
```

The complete verification commands are:

```bash
pnpm test
pnpm build
pnpm test:e2e
```

For active development, `pnpm test:watch` reruns focused unit tests. `pnpm check` runs the unit suite and production build; run `pnpm test:e2e` separately for real-browser acceptance. The browser suite builds the production bundle and serves `dist/` through Vite Preview, so it tests the static artifact rather than the development server.

## Evaluator journey

1. Choose **Load demo project**.
2. Compare `customer-experience` with `query-performance`. Doppler shows Base → branch changes separately; it does not mistake Left → Right for either branch's intent.
3. Choose **Review merge**. Inspect the proposed snapshot, the automatic/conflict/readiness counts, and reveal the structured proof behind a decision.
4. Finalize the ready proposal into a new result branch.
5. Copy the canonical schema SQL. Migration SQL can also be exported from either pinned parent to the result branch.

To exercise authoring instead, import a supported `CREATE TABLE`, create two branches from the imported base, apply guided changes, then compare and review them. The precise accepted SQL grammar and exclusions are in [Supported PostgreSQL](docs/supported-postgresql.md).

## Local data and recovery

Projects are stored in IndexedDB database `doppler-v1` for the exact browser profile and origin. `localhost`, `127.0.0.1`, and a deployed origin have separate stores. Incognito sessions, browser storage clearing or eviction, and profile loss can permanently remove work that was not exported.

Saves atomically replace one complete Project Document; a failed save leaves the last valid copy intact. **Export project backup** produces portable Project JSON containing schema metadata, identities, branches, revisions, and proposals—but no row data. Importing the same Project ID atomically replaces its local copy. Project JSON is the version-one recovery format, not deployment SQL; only import trusted files you intend to store locally.

The demo uses a fixed Project ID, so loading it again replaces that local demo. Diagnostics are intentionally redacted: they contain stable codes and safe structural facts, never SQL, snapshots, object or project names, raw error messages, stacks, or storage contents.

## Architecture map

- [Accepted system design](docs/design/system-design.md)
- [Product and technical decisions](decisions.md)
- [Shared domain language](CONTEXT.md)
- [Architecture decision records](docs/adr/)
- [Supported PostgreSQL](docs/supported-postgresql.md)

The pure Semantic Engine owns canonical schema truth, operations, comparison, history, dependencies, validation, merge decisions, and proofs. PostgreSQL translation, project orchestration, IndexedDB persistence, and React presentation sit outside that boundary.

## Architecture completion-gate evidence

The test names below map directly to section 16 of the [system design](docs/design/system-design.md#16-completion-gates). Browser tests run against the built static bundle.

| Completion gate | Executable evidence |
| --- | --- |
| Static app completes the evaluator journey without external setup | [`e2e/evaluator-journey.spec.ts`](e2e/evaluator-journey.spec.ts) — `desktop evaluator completes the proof-based demo journey @desktop`; `production PostgreSQL 17 WASM imports a supported table @desktop` |
| All six Proof Scenarios pass through the Semantic Engine | [`src/fixtures/proof-scenarios.test.ts`](src/fixtures/proof-scenarios.test.ts) — `defines the six accepted executable proof scenarios`; `pins the complete proof contract and canonical SQL bytes` |
| Unsupported SQL creates no partial Project Document | [`src/project-workspace/workspace.test.ts`](src/project-workspace/workspace.test.ts) — `unsupported SQL creates no project document or saved project entry`; [`e2e/evaluator-journey.spec.ts`](e2e/evaluator-journey.spec.ts) — `unsupported SQL leaves the local project list empty @desktop` |
| Left/Right symmetry, deterministic rerun, and Project Document round-trip pass | [`src/fixtures/proof-scenarios.test.ts`](src/fixtures/proof-scenarios.test.ts) — `repeats every merge byte-for-byte and preserves semantic Left/Right symmetry`; `round-trips the extended demo Project Document with executable scenario pins`; [`src/project-workspace/project-document.test.ts`](src/project-workspace/project-document.test.ts) — `parses and byte-stably round trips a valid Project Document V1`; [`e2e/evaluator-journey.spec.ts`](e2e/evaluator-journey.spec.ts) — `portable project JSON restores the same identities and history @desktop` |
| Finalization is blocked by unresolved conflicts or validation problems | [`src/project-workspace/workspace.test.ts`](src/project-workspace/workspace.test.ts) — `blocks unresolved finalization without saving`; `semantic validation failure leaves finalization at zero saves` |
| Every automatic decision and primary conflict renders a Merge Proof | [`src/fixtures/proof-scenarios.test.ts`](src/fixtures/proof-scenarios.test.ts) — `pins the complete proof contract and canonical SQL bytes`; [`src/app/App.test.tsx`](src/app/App.test.tsx) — `progressively discloses the structured proof without replacing its conclusion`; [`e2e/evaluator-journey.spec.ts`](e2e/evaluator-journey.spec.ts) — `desktop evaluator completes the proof-based demo journey @desktop`; `mobile review keeps proof controls readable without horizontal overflow @mobile` |
| Input Branch revisions remain unchanged through analysis, resolution, and finalization | [`src/project-workspace/workspace.test.ts`](src/project-workspace/workspace.test.ts) — `finalizes a pinned proposal into a new branch without moving inputs`; `conflict resolution and finalization preserve pinned input snapshot bytes` |
| A fresh stranger can run, test, and understand the supported subset | This README, [Supported PostgreSQL](docs/supported-postgresql.md), the production WASM smoke test, and the exact commands above |
