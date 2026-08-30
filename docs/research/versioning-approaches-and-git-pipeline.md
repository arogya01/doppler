# Versioning approaches behind Doppler, and its Git-like pipeline

**Status:** Research note grounded in Doppler's accepted decisions and current implementation

**Research date:** 2026-08-28

**Evidence policy:** Doppler claims link to repository decisions, ADRs, design documents, and implementation. External claims link only to official documentation, first-party source code or engineering notes, and original papers. Sections marked "Assessment" are conclusions drawn for Doppler, not claims made by the cited projects.

## Executive answer

Doppler did not choose one versioning technique. It chose a deliberately layered combination:

- a canonical semantic snapshot says what the Database Structure is at one point;
- stable project-scoped Object Identities say which table, column, key, or index is the same logical object across snapshots;
- guided Schema Operations retain intent, especially for renames;
- immutable revisions and parent links form the history graph;
- named branches are movable pointers to revisions;
- a three-way merge compares Base to Left and Base to Right, rather than comparing Left directly with Right;
- explicit dependency rules and whole-snapshot validation decide whether the combined intentions are valid;
- a proof is required before any automatic merge;
- a persisted proposal separates analysis and review from final history;
- finalization creates a new two-parent revision and a new result branch, while leaving both inputs unchanged.

The resulting model is best described as an **immutable hybrid revision graph with semantic three-way merge**. "Hybrid" matters. A snapshot-only design forgets how a rename happened. An operation-log-only design makes every read and recovery depend on replay. Doppler stores both the complete result and the evidence that produced it. This is the accepted decision in [decision 15](../../decisions.md#15-store-immutable-hybrid-revision-history) and [ADR 0011](../adr/0011-immutable-hybrid-revision-graph.md).

It is Git-like at the history level, but it is not Git internally. Git content-addresses blobs, trees, and commits, and its branches are refs to commits. Doppler currently uses supplied revision IDs, embeds a full semantic snapshot in each revision, stores all project state in one validated Project Document, and atomically replaces that document in IndexedDB. Git merges file content. Doppler merges schema-object intentions and refuses an automatic result unless it can prove identity, rule compatibility, dependency validity, and structural validity.

## The three problems that often get mixed together

Database "version control" can mean three different jobs:

| Job | Question | Typical mechanism | What it does not answer by itself |
| --- | --- | --- | --- |
| Deployment history | What instructions ran, in what order, against this database? | Numbered or dependency-ordered migration scripts plus a history table | Whether two branch changes can coexist semantically |
| State history | What complete Database Structure existed at revision X? | Schema snapshots, desired-state files, catalog introspection | Whether a missing old name plus a new name was a rename |
| Branch integration | What did each descendant change relative to its shared ancestor, and can both intentions survive? | A revision graph, stable object lineage, and three-way merge rules | Whether the resulting DDL is operationally safe on a live production database |

Flyway is primarily a deployment-history tool. Migra is primarily a two-state schema differ. Git is a general history graph and textual merge engine. PlanetScale's Vitess workflow is primarily a live-deployment safety system. Doppler's current v1 focuses on state history and semantic branch integration, then renders deterministic SQL. It deliberately does not execute that SQL against a live database, migrate row data, or prove zero-downtime application compatibility. Those product limits are recorded in [decisions 3, 10, and 11](../../decisions.md#3-support-a-small-dependency-rich-postgresql-world).

## What Doppler actually compared

This section is the historical record. It separates alternatives named in Doppler's own decision documents from additional approaches researched later in this note.

### Input and authoring

Doppler chose supported PostgreSQL `CREATE TABLE` import followed by guided Schema Operations and deterministic SQL export. The recorded alternatives were unrestricted SQL for every branch change and a visual-only schema builder. Guided operations won because `RenameObject(objectId, newName)` preserves intent that two endpoint snapshots cannot recover. The cost is a smaller expressible PostgreSQL subset. See [decision 2](../../decisions.md#2-import-sql-then-make-guided-changes).

It also chose depth over breadth: a small set of tables, columns, keys, foreign keys, and ordinary indexes, each with comparison, merge, dependency, validation, rendering, and fixture behavior. The alternative was broader PostgreSQL coverage with shallower semantics. See [decision 3](../../decisions.md#3-support-a-small-dependency-rich-postgresql-world) and [the supported subset](../supported-postgresql.md).

### Canonical semantic model

Doppler chose a PostgreSQL adapter around a parser-independent canonical model. The alternatives included coupling semantic truth directly to the parser and central object-specific switch statements. Registered handlers own each object's comparison, merge, dependency, validation, and PostgreSQL boundary behavior. See [decision 4](../../decisions.md#4-extend-the-engine-through-registered-object-kind-handlers), [ADR 0001](../adr/0001-registry-driven-object-kind-extensions.md), and the current [`DatabaseObject` union](../../src/semantic-engine/model.ts#L21-L85).

This means SQL text is an input and output format, not the unit of comparison. The implementation compares validated `DatabaseObject` records by Object Identity and typed properties in [`compareSchemaSnapshots`](../../src/semantic-engine/compare.ts#L210-L333).

### Object identity

Doppler explicitly compared:

- qualified names as identity;
- structural similarity as automatic rename inference;
- PostgreSQL catalog OIDs;
- predecessor annotations without internal IDs;
- project-scoped stable IDs preserved through branch lineage.

It chose stable IDs plus explicit operations. When lineage is missing, a structural match is only a Rename Candidate. A reviewer must explicitly pair it before the new object receives the established identity. See [decision 5](../../decisions.md#5-retain-object-identity-never-infer-it-silently), [ADR 0002](../adr/0002-layered-database-object-identity.md), and the earlier [object-identity research](object-identity-strategies.md).

The current code follows that contract. `id` is separate from `name`; dependencies hold Object IDs; renaming changes the object record under the same key; and [`pairObjectIdentity`](../../src/semantic-engine/identity-pairing.ts#L17-L64) remaps the candidate plus dependent references only after workspace-level eligibility and ancestry checks.

### Automatic merge policy

Doppler chose proof-based automatic merge. The named alternatives were:

- merge edits that touch different text regions;
- use a similarity or confidence threshold;
- prefer one branch automatically;
- classify every change to the same object as a conflict.

The accepted rule is narrower and more useful. Identity must be known, a registered object-kind rule must show that both intentions coexist, and the whole proposed snapshot must validate. A rename on one side and a compatible property or dependency change on the other can merge. Competing values for one property, drop versus modify, address collision, ambiguous identity, unsupported behavior, or invalid dependencies become conflicts. See [decision 6](../../decisions.md#6-require-proof-before-merging-automatically) and [ADR 0003](../adr/0003-proof-based-automatic-merge.md).

### Review before history mutation

Doppler chose a reversible Merge Proposal. The alternatives were immediate target-branch mutation, SQL export while conflicts remained, or a conflict list without a complete tentative snapshot. Finalization re-runs analysis and requires no unresolved conflicts plus whole-snapshot validity. See [decision 7](../../decisions.md#7-produce-a-reviewable-proposal-before-finalizing-a-merge) and [ADR 0004](../adr/0004-reviewable-merge-proposal.md).

Conflict resolutions are semantic data: keep Base, use Left, use Right, or apply supported guided operations. Raw SQL patches, direct model edits, branch precedence, and only-Left-or-Right selection were rejected. See [decision 8](../../decisions.md#8-resolve-conflicts-through-semantic-choices) and [ADR 0005](../adr/0005-semantic-conflict-resolution.md).

### Dependency handling

Doppler compared explicit ownership and reference edges with direct-definition-only validation, one undifferentiated edge type, implicit `CASCADE`, and silently discarding dependents. It chose identity-based ownership and reference dependencies. Owner removal includes owned descendants. External references are protected and can block a merge. See [decision 9](../../decisions.md#9-model-ownership-and-reference-dependencies-explicitly) and [ADR 0006](../adr/0006-explicit-dependency-graph.md).

### Revision storage

Doppler explicitly compared:

- replaying only an operation log;
- overwriting one mutable snapshot per branch;
- copying branch histories without parent links;
- immutable revisions containing a full snapshot, parent links, and semantic evidence.

The hybrid revision won because reads and recovery use a complete materialized snapshot, while operation and merge evidence retains intention and ancestry. The accepted storage cost is duplicate structural data across small local revisions. See [decision 15](../../decisions.md#15-store-immutable-hybrid-revision-history).

### Broader approaches, not recorded as final-round Doppler candidates

Content-addressing, operational transformation, and CRDTs are useful comparison points, but Doppler's decision record does not say they were finalists for v1. The same is true of adopting Flyway, Sqitch, Atlas, or PlanetScale wholesale. They help explain the design space. They should not be rewritten into the project history as if Doppler rejected each product in a formal selection exercise.

## Approach 1: version raw SQL as ordinary text

### Mechanics

Put `schema.sql`, `pg_dump --schema-only` output, or migration SQL files in Git. Git records file snapshots and shows line-oriented diffs. Git's rename similarity index is the percentage of unchanged lines in a file, and `-M<n>` uses that score as a rename threshold ([Git diff documentation](https://git-scm.com/docs/git-diff.html)).

PostgreSQL can emit a schema-only dump, but `pg_dump` is a transfer and backup tool whose output depends on tool and server version constraints; it is not a schema-object identity format ([PostgreSQL `pg_dump`](https://www.postgresql.org/docs/current/app-pgdump.html)).

### Strengths

- The artifact is familiar, reviewable, and executable.
- It fits existing Git hosting, pull requests, signing, and backup.
- Raw SQL can express PostgreSQL behavior beyond a restricted semantic model.
- An explicit `ALTER TABLE ... RENAME COLUMN` carries rename intent inside that one migration.

### Failure modes

- Formatting, quoting, object order, and statement decomposition can produce textual changes without a semantic change.
- A one-line edit can have wide dependency effects that line adjacency does not reveal.
- A full before/after snapshot cannot prove rename versus drop/add.
- File identity and database-object identity are different. Git may recognize that `old.sql` became `new.sql`; it does not thereby know that `public.orders.customer_id` is the same logical column as `buyer_id`.
- Git can merge non-overlapping text into SQL that parses but violates schema invariants, or conflict on reordered equivalent statements.

### Assessment for Doppler

Raw SQL remains a necessary boundary format, but it is too weak as semantic truth. Doppler therefore parses supported SQL into a canonical model and renders SQL after semantic review. It does not text-merge SQL.

## Approach 2: append-only imperative migrations

### Mechanics

Each change is an instruction that moves a database forward. A database-side ledger records what ran.

- Flyway applies versioned migrations once, in version order, and stores version, description, checksum, and status in `flyway_schema_history` ([versioned migrations](https://documentation.red-gate.com/fd/versioned-migrations-273973333.html), [schema history](https://documentation.red-gate.com/flyway/flyway-concepts/migrations/flyway-schema-history-table)).
- Liquibase identifies a changeset by changelog path, author, and ID, records it in `DATABASECHANGELOG`, and offers structured change types such as `renameColumn` ([changesets](https://docs.liquibase.com/concepts/changelogs/changeset.html), [`DATABASECHANGELOG`](https://docs.liquibase.com/concepts/basic/databasechangelog-table.html), [`renameColumn`](https://docs.liquibase.com/community/reference-guide-5-0/change-types/renamecolumn)).
- Sqitch uses native deploy, revert, and verify scripts, and lets changes declare dependencies rather than relying only on numeric order ([Sqitch first-party README](https://github.com/sqitchers/sqitch/blob/develop/README.md#L219-L235), [`sqitch verify`](https://sqitch.org/docs/manual/sqitch-verify/)).
- Prisma Migrate combines a declarative model with editable SQL migrations. Prisma calls the migrations directory the source of truth for data-model history and warns that customized intent can exist there but not in the Prisma schema ([overview](https://docs.prisma.io/docs/orm/prisma-migrate), [migration histories](https://www.prisma.io/docs/orm/v6/prisma-migrate/understanding-prisma-migrate/migration-histories)).

### Strengths

- The exact transition is reviewable. A rename, backfill, constraint staging sequence, or data rewrite can be explicit.
- Execution order and per-environment application state are first-class.
- Checksums expose changed applied history.
- Imperative SQL can coordinate structure and row-data changes that an endpoint snapshot cannot express.

### Failure modes

- Migration identity is not schema-object identity. A Flyway version or Liquibase changeset ID identifies an instruction, not the column that instruction touches.
- Two branches can add different new migration files with no textual conflict but still create the same table or impose incompatible constraints. Atlas documents exactly this parallel-file failure when explaining its `atlas.sum` integrity file ([migration directory integrity](https://atlasgo.io/concepts/migration-directory-integrity)).
- Reconstructing current state requires replay or a live target. Replays depend on every historical script, engine behavior, and environment assumption remaining valid.
- Joining two migration histories does not prove that their effects commute.
- A model-derived migration may still mistake a rename for destructive drop/add. Prisma's documented fix is to generate a draft and replace the default drop/add SQL with `RENAME COLUMN` ([customizing migrations](https://docs.prisma.io/docs/orm/prisma-migrate/workflows/customizing-migrations#example-rename-a-field)).

### Assessment for Doppler

An operation log is valuable evidence, but insufficient as the only stored truth. Doppler borrows explicit intent and auditability while materializing every revision's complete snapshot. It does not maintain a deployment ledger because it does not connect to target databases in v1.

## Approach 3: normalized or canonical schema snapshots

### Mechanics

Parse the input into a typed model, normalize equivalent spellings and ordering, and serialize it deterministically. Compare model objects and properties rather than source lines.

Migra represented the direct two-state version of this idea: compare PostgreSQL schema A with schema B and generate the SQL required to move from A to B. Its original project is now officially deprecated, but its first-party README still states that contract ([Migra repository](https://github.com/djrobstep/migra#readme)).

Doppler goes further. Its snapshot is a map from stable Object ID to a typed database object. References hold IDs rather than names. The renderer owns stable SQL formatting instead of round-tripping the parser AST. See the [canonical semantic model](../../src/semantic-engine/model.ts#L117-L120), [system design section 5](../design/system-design.md#5-canonical-semantic-model), and [PostgreSQL pipeline](../design/system-design.md#7-postgresql-import-and-sql-export).

### Strengths

- Equivalent formatting and statement order can normalize to one semantic state.
- Reads and recovery do not require replaying every prior operation.
- Whole-snapshot validation can catch duplicate addresses, broken references, cycles, and unsupported object kinds.
- Deterministic serialization gives stable fixtures, exports, and diagnostics.

### Failure modes

- Two snapshots show endpoints, not the transition's intent.
- A rename and a drop/add can have the same endpoint shape.
- Identical definitions do not prove shared lineage. Two teams may independently create equal-looking objects for different meanings.
- Full snapshots duplicate data unless the storage layer deduplicates them.

### Assessment for Doppler

Snapshots are the right read model and recovery unit, but not enough for merge. Doppler adds stable IDs, operation evidence, and a revision graph.

## Approach 4: state-based desired-schema diff

### Mechanics

Declare the desired end state, inspect the current state, calculate `current -> desired`, and generate or apply a migration plan.

- Atlas `schema diff` accepts a `--from` state and a `--to` state, where either side can be a database, SQL or HCL schema, or migration directory, and emits SQL to move between them ([Atlas schema diff](https://atlasgo.io/declarative/diff)).
- Liquibase `diff` compares a reference database with a target database and reports missing, unexpected, and changed objects ([Liquibase diff](https://docs.liquibase.com/secure/reference-guide-5-2/database-inspection-change-tracking-and-utility-commands/diff)).
- Skeema expresses desired state as `CREATE TABLE` statements and diffs it against MySQL-family databases ([Skeema requirements](https://www.skeema.io/docs/requirements/)).
- Prisma's declarative side can diff its model, migration history, and a development database, while editable SQL migrations preserve imperative details ([Prisma mental model](https://docs.prisma.io/docs/orm/prisma-migrate/understanding-prisma-migrate/mental-model)).
- Migra compared two PostgreSQL schema states and generated migration SQL ([Migra repository](https://github.com/djrobstep/migra#readme)).

### Strengths

- The desired end state is concise and easy to audit.
- Drift detection is natural.
- A planner can order dependent DDL and flag destructive changes.
- The model can be independent of how the current database arrived there.

### Failure modes

- A two-state comparison cannot identify branch intent relative to a common ancestor.
- Rename ambiguity remains. Skeema states that declarative `CREATE TABLE` input cannot distinguish column or table rename from drop/add with certainty, so it treats the difference as drop/add and blocks unsafe execution by default ([Skeema rename limitation](https://www.skeema.io/docs/requirements/#renaming-columns-or-tables)).
- Planning the same endpoint from different live starting states may produce different operational SQL.
- State convergence does not by itself preserve explicit human intent, row transformations, or application deployment ordering.

Atlas's evolution is instructive. It first detected possible rename pairs and asked interactively because rename versus drop/add is impossible to fully disambiguate from desired end state ([Atlas v0.22](https://atlasgo.io/blog/2024/05/01/atlas-v-0-22)). It later added `renamed_from` and `-- atlas:renamed_from` so the author can put predecessor intent in HCL or SQL ([declarative renames](https://atlasgo.io/changelog/declarative-schema-renames)).

### Assessment for Doppler

Doppler uses state diff inside a larger three-way process. It computes `Base -> Left` and `Base -> Right`, then combines typed intentions by shared Object Identity. Desired-state diff is a component, not the whole version-control model.

## Approach 5: event or operation log as the source of truth

### Mechanics

Store `AddTable`, `RenameObject`, `ChangeColumn`, and similar operations. Rebuild a snapshot by replaying the log. Branches share a prefix and append different operations.

This is cleaner than raw SQL when the operation vocabulary is typed. It retains the distinction between rename and drop/add. It can also record exactly which identity an operation targets.

### Strengths

- Intent is explicit.
- History is naturally auditable.
- Shared prefixes and branch-local suffixes are compact.
- Operations can drive precise user-facing explanations.

### Failure modes

- Every load depends on correct replay from the beginning or a checkpoint.
- A bug fix or semantic change in an old operation handler can change replayed history unless operation formats and behavior remain versioned forever.
- One corrupted or unsupported event can block all later state.
- Operations that were valid when authored can become invalid when interleaved with another branch.
- An operation sequence says what was requested. The materialized result and whole-snapshot invariants still need validation.

### Assessment for Doppler

Doppler rejected operation-log-only storage. An ordinary one-parent revision stores both the resulting snapshot and the exact accepted operation in `RevisionEvidence` ([history types](../../src/semantic-engine/history.ts#L5-L55)). Merge revisions store the proposal and Base/Left/Right pins. Identity pairing has its own evidence type. This keeps the receipt without making ordinary reads depend on replay.

## Approach 6: stable object IDs and retained lineage

### Mechanics

Assign each logical database object an immutable ID inside the project. Copy it into branch descendants. A rename changes the SQL-facing address but not the ID. Dependencies point to IDs, then the renderer resolves current names.

PostgreSQL itself separates relation identity from name inside one live catalog: `pg_class.oid` is the row identifier while `relname` is the relation name; columns have `attrelid`, `attnum`, and a separate `attname` ([`pg_class`](https://www.postgresql.org/docs/current/catalog-pg-class.html), [`pg_attribute`](https://www.postgresql.org/docs/current/catalog-pg-attribute.html)). A `regclass` constant tracks the originally identified object through later renaming because it stores an OID ([PostgreSQL object identifier types](https://www.postgresql.org/docs/current/datatype-oid.html)). PostgreSQL also records dependency relationships between catalog objects in `pg_depend` ([`pg_depend`](https://www.postgresql.org/docs/current/catalog-pg-depend.html)).

Those catalog OIDs are not portable Doppler IDs. PostgreSQL documents `oid` as an unsigned four-byte internal identifier that is not sufficient for database-wide uniqueness in large databases ([object identifier types](https://www.postgresql.org/docs/current/datatype-oid.html)). Plain SQL export and recreation do not establish a cross-project OID lineage contract.

Dolt offers a close version-control precedent. Its column tags are unique column identifiers retained across renames, but Dolt's first-party history explains that deterministic tag generation was not truly history-independent and sometimes caused merge conflicts that needed manual repair ([Dolt column tags](https://www.dolthub.com/blog/2025-05-15-column-tags/)).

### Strengths

- Rename plus concurrent type, index, or foreign-key change can target one shared subject.
- Two independently created same-name objects remain distinguishable until an explicit decision coalesces them.
- Dependencies survive renames.
- Three-way grouping becomes deterministic.

### Failure modes

- Ordinary SQL does not carry hidden project IDs.
- Imported clones, copy/paste, and independently created objects need explicit identity rules.
- Deriving IDs from mutable content defeats stability. Making generation deterministic also risks treating independent equal-looking objects as the same intention.
- IDs prove lineage, not validity. A stable identity can still receive incompatible edits.

### Assessment for Doppler

Stable project IDs are the primary identity mechanism. They are paired with explicit operation evidence and conservative recovery when lineage is absent. Project JSON preserves them. Plain SQL import starts a new lineage root.

## Approach 7: heuristic rename detection

### Mechanics

When old state has a removal and new state has an addition, score possible pairs using name, kind, type, position, constraints, dependencies, or unchanged content.

There are several safe and unsafe ways to use the score:

1. automatically assert identity above a threshold;
2. show a candidate and ask a person;
3. use the score only to improve presentation while retaining drop/add semantics;
4. refuse to guess.

Git uses similarity of unchanged lines for file rename detection ([Git diff](https://git-scm.com/docs/git-diff.html)). Django's migration autodetector compares removed and added model or field definitions and asks whether the object was renamed; the first-party questioner defaults the interactive answer to No ([Django autodetector source](https://github.com/django/django/blob/main/django/db/migrations/autodetector.py), [questioner source](https://github.com/django/django/blob/main/django/db/migrations/questioner.py)). Atlas historically used an interactive rename question, while Skeema refuses to infer table and column renames from desired state ([Atlas v0.22](https://atlasgo.io/blog/2024/05/01/atlas-v-0-22), [Skeema requirements](https://www.skeema.io/docs/requirements/#renaming-columns-or-tables)).

### Strengths

- It helps recover from external snapshots that lost metadata.
- It can reduce a large matching problem to one understandable reviewer question.
- Exact specialized cases, such as an otherwise unchanged index definition, may be strong enough for a narrow optimization.

### Failure modes

- A renamed object can also change type or constraints, lowering similarity.
- Two independent additions can be identical in shape.
- Small schemas can produce multiple equally plausible candidates.
- A false rename can hide destructive data loss or merge unrelated intentions.

### Assessment for Doppler

Heuristics may nominate. They may not decide. The workspace checks ancestry, object kind, absence of the established ID in the candidate snapshot, and handler-provided eligibility before creating a new one-parent identity-pairing revision ([workspace pairing path](../../src/project-workspace/workspace.ts#L727-L824)).

## Approach 8: structural fingerprints and content-addressing

### Mechanics

Canonicalize an object or snapshot and hash it. The hash can identify exact content, detect tampering, deduplicate equal content, or accelerate equality checks.

Git is a content-addressable filesystem. Blobs store file content, trees map names to objects, commits refer to a top-level tree and parent commits, and object IDs retrieve exact stored content ([Git objects](https://git-scm.com/book/en/v2/Git-Internals-Git-Objects.html)). Git refs give human-readable names to commit object IDs and move as history advances ([Git references](https://git-scm.com/book/en/v2/Git-Internals-Git-References)).

### What hashes are good at

- exact equality;
- immutable revision or artifact integrity;
- deduplication of repeated snapshots or object subtrees;
- cache keys and reproducible exports;
- detecting edited migration histories. Atlas's `atlas.sum`, Flyway checksums, Liquibase checksums, and Sqitch's plan integrity all use hashes for this family of job ([Atlas integrity file](https://atlasgo.io/concepts/migration-directory-integrity), [Flyway history](https://documentation.red-gate.com/flyway/flyway-concepts/migrations/flyway-schema-history-table), [Liquibase checksums](https://docs.liquibase.com/community/user-guide-5-0-4/what-is-a-changeset-checksum), [Sqitch first-party README](https://github.com/sqitchers/sqitch/blob/develop/README.md#L228-L235)).

### Why a content hash is not stable schema-object identity

- Change a column's type, nullability, name, owner, or dependency and its content hash changes.
- Keep two independently created columns byte-for-byte equal and their hashes match, even if the teams meant different things.
- A partial fingerprint softens the first problem by ignoring fields, but makes collisions and false pairing more likely.
- Including parent context makes the hash change when an ancestor is renamed. Excluding context can collapse objects that happen to share local shape.

### Assessment for Doppler

Content hashes would be useful later for Project Document integrity, snapshot deduplication, or content-addressed storage. They must not replace Doppler Object Identity. Current revision IDs are supplied branded strings, not hashes of snapshot content; canonical JSON and SQL are deterministic, but identity remains lineage-based.

## Approach 9: two-way diff versus three-way merge

### Two-way diff

Given A and B, calculate how they differ. This answers `A -> B`. It does not tell whether A removed something, B added it, both edited a shared ancestor, or one side simply lagged behind.

Two-way diff is enough for:

- current database versus desired schema;
- one revision versus another for review;
- generating a migration from one known source state to one known target state.

It is not enough to reconstruct two branch intentions.

### Three-way merge

Given Base, Left, and Right:

1. calculate `Base -> Left`;
2. calculate `Base -> Right`;
3. group both change sets by stable Object Identity and affected property;
4. combine changes only under explicit semantic rules;
5. validate the complete result.

Git performs a three-way merge using the two branch-tip snapshots and their common ancestor, then creates a merge commit with multiple parents when the histories diverged ([Git branching and merging](https://git-scm.com/book/en/v2/Git-Branching-Basic-Branching-and-Merging.html)). Its index exposes the ancestor, current head, and other head as stages 1, 2, and 3 for conflicts ([Git merge](https://git-scm.com/docs/git-merge)).

Git defines a merge base as a best common ancestor. There can be more than one best base in a criss-cross history ([Git merge-base](https://git-scm.com/docs/git-merge-base.html)). Git's default `ort` strategy can recursively combine multiple bases into a virtual base ([Git merge](https://git-scm.com/docs/git-merge)). Doppler v1 deliberately does less: it requires exactly one nearest shared ancestor and reports an ambiguous-merge-base problem otherwise.

### Why three-way changes the answer

Suppose Base has `customer_id` with Object ID `col_42`.

- Left renames `col_42` to `buyer_id`.
- Right adds index `idx_orders_customer` whose `columnIds` contains `col_42`.

A direct Left-versus-Right comparison sees different endpoint shapes. A three-way semantic comparison sees two intentions relative to Base. The rename changes the address of `col_42`; the index still references `col_42`. If the final address is free and all dependencies validate, both intentions survive.

If both sides rename `col_42` to different names, identity is known but the desired value of the `name` property conflicts. Stable identity does not force an automatic winner.

## Approach 10: operational transformation and CRDTs

These are concurrency models, not drop-in substitutes for semantic schema merge.

### Operational transformation

Operational transformation changes one concurrent operation relative to another so replicas or editors can integrate them. The original groupware paper describes lock-free responsive collaboration and states that the algorithm needs some semantics of the operations ([Ellis and Gibbs, 1989](https://doi.org/10.1145/67544.66963)).

For schema editing, that would require transformation rules such as:

- transform `AddIndex(columnId)` against `RenameColumn(columnId)`;
- reject or transform `ChangeType(columnId)` against `DropColumn(columnId)`;
- decide how a table drop changes operations against its owned columns and external references.

Those rules begin to look like Doppler's object-kind merge and dependency rules. OT could help a future real-time multi-author editor sequence fine-grained operations. It would not remove the need for stable identity, PostgreSQL invariants, unsupported-construct checks, or a reviewable conflict when no meaning-preserving transformation exists.

### CRDTs

A CRDT defines data and merge operations so independently changed replicas converge. The JSON CRDT paper guarantees that all replicas with the same changes converge without losing updates for its defined nested map and list semantics ([Kleppmann and Beresford, 2017](https://martin.kleppmann.com/2017/04/24/json-crdt.html)). Automerge's first-party documentation also notes that concurrent writes to one property still have multiple values even though the library picks a deterministic visible winner ([Automerge repository](https://github.com/automerge/automerge#conflicting-changes)).

Convergence is weaker than semantic correctness for a database schema. A deterministic last-writer or actor-ID winner can make every replica equal while silently discarding one branch's rename. Independently merging maps can produce a foreign key whose target was removed, two objects at one SQL address, an invalid column order, or an unsupported DDL transition. Avoiding that requires a custom schema CRDT whose operations encode every invariant and conflict policy. The CRDT becomes the semantic engine rather than replacing it.

### Assessment for Doppler

OT and CRDTs are a poor fit for the current single-user, explicit-review v1. They may later help synchronize draft comments, UI selections, or non-authoritative collaboration state. The authoritative Schema Snapshot should still pass Doppler's proof and validation gates before finalization.

## How the named tools map onto the approaches

| Tool or system | Primary model | Rename/identity behavior | Branch integration model | What Doppler borrows or rejects |
| --- | --- | --- | --- | --- |
| [Flyway](https://documentation.red-gate.com/fd/versioned-migrations-273973333.html) | Ordered versioned migration scripts plus database history table | Rename is explicit only when authored in SQL; migration checksum identifies script content | Source control must reconcile migration files; Flyway applies pending versions | Borrows immutable applied-history discipline conceptually; rejects migration-log-only semantic truth |
| [Liquibase](https://docs.liquibase.com/concepts/changelogs/changeset.html) | Structured changesets, checksums, and optional database diff | Explicit `renameColumn`; changeset identity is not object identity | Changelog/source control integration, not semantic three-way object merge | Borrows typed change vocabulary and checks; keeps separate Object IDs |
| [Sqitch](https://github.com/sqitchers/sqitch/blob/develop/README.md#L219-L235) | Native deploy/revert/verify scripts with declared change dependencies | Identity lives in authored change names and SQL, not schema objects | Plan/dependency integrity rather than endpoint semantic merge | Borrows explicit dependency and verification mindset; keeps full snapshots and object lineage |
| [Prisma Migrate](https://docs.prisma.io/docs/orm/prisma-migrate) | Declarative model plus editable imperative SQL migrations | Default model diff can emit drop/add for rename; author edits draft to rename | Migration history conflicts are resolved in source control and development workflows | Validates the need for both end state and transition intent |
| [Atlas](https://atlasgo.io/concepts/declarative-vs-versioned) | Declarative or versioned workflows with two-state planner | Interactive rename confirmation, now portable `renamed_from` metadata | `atlas.sum` forces migration-history reconciliation and rebase | Closest portable-annotation precedent; Doppler adds stable lifetime IDs and semantic three-way merge |
| [Migra](https://github.com/djrobstep/migra#readme) | PostgreSQL A-to-B catalog/schema diff | Endpoint diff, no persistent project object lineage | No Git-like revision graph in its core contract | Useful model for semantic two-way migration rendering, but not branch merge |
| [Skeema](https://www.skeema.io/docs/requirements/) | Declarative `CREATE TABLE` desired state | Refuses to infer table/column renames; drop/add is unsafe by default | Git stores desired files; current-to-desired diff drives execution | Strong precedent for honest uncertainty |
| [PlanetScale Vitess](https://planetscale.com/docs/vitess/schema-changes) | Isolated database branches plus deploy requests and online DDL | End-state comparison cannot prove rename; direct table/column rename is unsupported | Deploy request compares development and base schemas and rechecks live deployability | Product inspiration for review, but it solves operational deployment safety, not stable object lineage |
| [PostgreSQL catalog](https://www.postgresql.org/docs/current/catalogs.html) | Live catalog rows, OIDs, attribute numbers, and dependencies | Runtime identity survives rename inside one catalog | No source-style branch merge in ordinary PostgreSQL | Demonstrates identity separate from name; OIDs are not portable Doppler IDs |
| [Dolt](https://www.dolthub.com/blog/2025-05-15-column-tags/) | Versioned relational database with branch/merge and column tags | Hidden column tags can retain rename identity, with documented collision/history-independence problems | True database three-way merge including schema and data | Closest external precedent; warns against reconstructing IDs from content |
| [Git](https://git-scm.com/docs/gitdatamodel.html) | Content-addressed blobs, trees, commits, and movable refs | File rename detection uses line similarity; object IDs identify content, not logical schema objects | Three-way textual/tree merge from best common ancestor(s) | Supplies the history graph pattern, not the semantic object model |

PlanetScale's official docs say a development branch is an isolated database whose source schema is copied, and deploy requests compare and validate changes before deployment ([branching](https://planetscale.com/docs/vitess/schema-changes/branching), [schema-change workflow](https://planetscale.com/docs/vitess/schema-changes)). They also state that direct table and column renames are unsupported in that Vitess workflow. Doppler should not claim PlanetScale-style production deployability merely because both products use the word "branch".

## Why the final hybrid wins for Doppler

| Requirement | Text SQL | Migration log | Canonical snapshots | Stable IDs | Three-way merge | Doppler hybrid |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ignore formatting noise | No | Not inherently | Yes | N/A | Depends on representation | Yes |
| Preserve exact rename intent | Only if explicit DDL remains | Yes, if authored | No | Identity survives rename but not its reason | Needs lineage | Yes |
| Read any revision without replay | Yes for full dumps | No | Yes | N/A | N/A | Yes |
| Distinguish equal-looking independent additions | No | Sometimes by separate operations | No | Yes | Yes with IDs | Yes |
| Combine rename with concurrent dependency change | Textually fragile | Requires manual reconciliation | Cannot infer identity alone | Enables matching | Enables intent comparison | Yes, under a proof rule |
| Detect invalid cross-object result | Not reliably | Only at execution or explicit verification | Yes with dependency validation | No | Only if merge engine validates | Yes |
| Preserve branch ancestry | Git can | Migration folder usually linearizes | Not alone | Not alone | Requires graph | Yes |
| Recover from one portable local artifact | SQL loses hidden lineage | Requires complete scripts and replay environment | Yes for current state | Only if metadata included | Requires graph | Project JSON preserves all of it |

The key is division of responsibility:

- **Snapshot:** current semantic truth.
- **Object ID:** identity through time.
- **Operation evidence:** why one revision differs from its parent.
- **Parent links:** ancestry.
- **Branch pointer:** current named head.
- **Proposal:** reversible review state pinned to immutable inputs.
- **Proof:** why one automatic combination or conflict exists.
- **Validation:** whether the assembled snapshot is structurally and dependency-valid.
- **SQL renderer:** deterministic boundary output after semantic decisions are complete.

## Git's pipeline, then Doppler's equivalent

### Git in compact form

Git stores immutable objects in an object database. A blob holds file content. A tree maps path names to blobs or child trees. A commit points to a top-level tree, records parent commit IDs, and carries metadata. A branch is a named ref containing a commit ID. `HEAD` normally points to the current branch ref. A new commit writes content/tree/commit objects, then moves the current ref ([Git data model](https://git-scm.com/docs/gitdatamodel.html), [Git objects](https://git-scm.com/book/en/v2/Git-Internals-Git-Objects.html), [Git references](https://git-scm.com/book/en/v2/Git-Internals-Git-References)).

For diverged histories, Git finds a best common ancestor, computes a three-way tree/content merge, and records a new commit whose parents are the two integrated heads. A fast-forward is different: if the current head is already an ancestor of the other, Git can move the ref without creating a merge commit ([Git merge](https://git-scm.com/docs/git-merge)).

### The closest conceptual mapping

| Git | Doppler | Important mismatch |
| --- | --- | --- |
| Repository/object database | One Project Document persisted as one IndexedDB row | Doppler does not store an object database of separately hashed nodes |
| Commit | Schema Revision | Doppler revision ID is supplied, not derived from snapshot, parents, evidence, author, or timestamp |
| Top-level tree | Materialized Schema Snapshot | Snapshot is a typed Object-ID map embedded in every revision, not a recursively shared tree |
| Blob/tree object ID | No direct equivalent | Doppler Object ID means logical lineage, not content equality |
| Branch ref | `Branch { id, name, headRevisionId }` | Doppler creates and stores all branch records inside the Project Document |
| Commit parent(s) | `parentIds` with exactly 0, 1, or 2 entries | Git permits merge commits with more parents; Doppler v1 does not |
| Merge base | Unique nearest shared Schema Revision | Doppler rejects multiple nearest bases; Git `ort` can create a virtual base |
| Index/merge state | Stored Merge Proposal plus resolutions | Doppler proposal is durable and reviewer-facing, with exact Base/Left/Right pins and proofs |
| Three-way file merge | Semantic `analyzeMerge(Base, Left, Right, resolutions)` | Doppler groups typed changes by object identity and property, then validates dependencies |
| Merge commit | Finalized two-parent Schema Revision | Doppler always creates a new result branch and does not move either input branch |
| Working tree | No exact equivalent | Editing happens through workspace commands against a selected branch head |
| Bundle/clone | Project JSON export/import is the nearest v1 recovery artifact | No remotes, fetch, push, partial clone, or content deduplication |

The most important non-analogy is this:

> A Git object ID means "these exact bytes and headers." A Doppler Object ID means "this is the same logical database object even if its name or properties changed."

Using a Git-style content hash as a Doppler column ID would destroy the rename and concurrent-modification behavior the product exists to support.

## The exact Doppler versioning pipeline

The steps below describe the current code, not a future design.

### 1. Import creates the root revision

Input is supported PostgreSQL SQL plus externally supplied project, branch, revision, timestamp, and object IDs.

1. The PostgreSQL adapter parses the complete input.
2. The eligibility pass rejects any unsupported construct. It does not save a partial snapshot.
3. Import normalizes supported objects and assigns a fresh Object ID to each one.
4. The semantic layer validates the whole snapshot.
5. The workspace creates a `SchemaRevision` with `parentIds: []`, the materialized snapshot, and `evidence: { kind: "import" }`.
6. It creates the initial branch pointing to that revision.
7. It validates the complete Project Document and saves it atomically.

The implementation is in [`importSqlProject`](../../src/project-workspace/workspace.ts#L278-L366). The all-or-nothing input contract is specified in [system design section 7](../design/system-design.md#7-postgresql-import-and-sql-export).

```text
R0  import revision
snapshot: S0
parents: []
evidence: import

main ──► R0
```

### 2. Creating a branch moves no history and copies no snapshot

`create-branch` validates a unique nonblank branch name and ID, checks that the source revision exists, then creates another pointer to that same immutable revision. It creates no new revision. See [`create-branch`](../../src/project-workspace/workspace.ts#L495-L531).

```text
                 ┌── main
                 │
R0 ◄──────────────┤
                 │
                 └── query-performance
```

Both names point to `R0`. The snapshot and Object IDs are shared by ancestry, not cloned into unrelated identity space.

### 3. A guided change creates a one-parent revision

For `apply-operation`:

1. Load the selected branch and its head revision.
2. Pass that immutable snapshot and one typed Schema Operation to the pure semantic engine.
3. The object-kind handler applies the operation against the addressed Object ID.
4. Validate the complete candidate snapshot.
5. Create a new revision with the old head as its single parent, store the full resulting snapshot, and retain the accepted operation as evidence.
6. Advance only that branch's `headRevisionId`.
7. Validate and atomically save the whole Project Document.

See [`apply-operation`](../../src/project-workspace/workspace.ts#L534-L564), the [`SchemaOperation` union](../../src/semantic-engine/operations.ts#L32-L55), and [`withRevision`](../../src/project-workspace/workspace.ts#L252-L267).

```text
R0 ──► R1
      snapshot: S1
      parents: [R0]
      evidence: RenameObject(col_42, "buyer_id")

customer-experience ──► R1
query-performance  ───► R0
```

The prior snapshot is never edited. Renaming retains `col_42`; only its address-facing name changes.

### 4. Parallel branch changes form a DAG

Apply another operation to a branch still at `R0`:

```text
           R1  rename col_42
          /
R0  base
          \
           R2  add idx_77 -> columnIds [col_42]

customer-experience ──► R1
query-performance  ───► R2
```

Each ordinary revision has one parent, so branches retain a shared ancestor rather than becoming independent mutable copies.

### 5. Compare finds the base and computes two semantic diffs

For branch comparison:

1. Validate the history graph, including parent existence, parent counts, cycles, branch heads, evidence shape, and merge provenance.
2. Walk ancestor links from both branch heads.
3. Find common ancestors that are not dominated by a nearer common descendant.
4. Require exactly one nearest common ancestor.
5. Compare Base to Left and Base to Right separately by Object ID.
6. Emit typed changes: added, removed, renamed, or property-changed.

The merge-base algorithm is in [`createMergeBaseQuery`](../../src/semantic-engine/history.ts#L571-L667). Branch comparison is in [`compare-branches`](../../src/project-workspace/workspace.ts#L592-L659). Typed diffing is in [`compareSchemaSnapshots`](../../src/semantic-engine/compare.ts#L210-L333).

The product must not use `Left -> Right` as either branch's intention. That would mislabel changes already present in Base and lose who changed what.

### 6. Merge analysis creates a pinned draft proposal

`analyze-merge` does not change a branch.

1. Resolve each selected branch to its current immutable head.
2. Find the unique merge base.
3. Create a stored draft proposal containing exact `baseRevisionId`, `leftRevisionId`, `rightRevisionId`, both branch IDs, and an empty resolution list.
4. Rebuild analysis from the three pinned snapshots.
5. Save the proposal only after the analysis and Project Document validate.

See [`analyze-merge`](../../src/project-workspace/workspace.ts#L661-L724) and [`StoredMergeProposalV1`](../../src/project-workspace/project-document.ts#L27-L48).

Pinning matters. If either branch later advances, an existing review still refers to the exact three revisions it started with.

### 7. The semantic engine builds a proposal and proofs

The engine:

1. validates Base, Left, Right, and resolution data;
2. calculates `Base -> Left` and `Base -> Right`;
3. groups related changes by stable Object ID;
4. detects branch-only address collisions;
5. applies symmetric object-kind merge rules without branch precedence;
6. starts from Base and applies proven automatic decisions;
7. keeps a safe tentative value for unresolved conflicts;
8. builds ownership and reference dependency evidence;
9. validates the complete Proposed Snapshot;
10. emits deterministic proofs, conflicts, change cards, and validation evidence.

The public contract is [`analyzeMerge`](../../src/semantic-engine/merge.ts#L1854-L2237), returning the structure defined by [`MergeProposalContent`](../../src/semantic-engine/merge.ts#L113-L125). The result contains detached Base, Left, and Right snapshots, both diffs, the Proposed Snapshot, conflicts, resolutions, proofs, cards, and validation evidence.

```text
                    P1 draft proposal
                    pins: R0, R1, R2
                    result: tentative S3
                    proofs: automatic/conflict receipts
                    resolutions: []

           R1  ─────────────┐
          /                  │
R0  ─────                   analyze only
          \                  │
           R2  ─────────────┘

No branch pointer moves.
```

### 8. Missing lineage is repaired only by explicit pairing

If external SQL created a new object ID for what may be an old logical object, Doppler can expose a Rename Candidate. Pairing is a history-changing decision, not a transient UI guess.

The workspace requires:

- the supplied Base revision to be an ancestor of the branch head;
- both candidate and established objects to exist in the appropriate snapshots;
- the established ID not already to exist in the candidate snapshot;
- matching object kinds;
- handler-provided candidate evidence to be eligible.

It then remaps the candidate ID and all relevant identity references, validates the result, creates a one-parent revision with `identity-pairing` evidence, and advances that branch. See [`pair-identity`](../../src/project-workspace/workspace.ts#L727-L824) and [`pairObjectIdentity`](../../src/semantic-engine/identity-pairing.ts#L17-L64).

Because branch history changed, the reviewer should analyze a fresh proposal against the new branch head. Doppler does not silently mutate an already pinned proposal's inputs.

### 9. Conflict resolution is data, followed by complete re-analysis

A resolution is one of:

- `keep-base`;
- `use-left`;
- `use-right`;
- `guided` with supported Schema Operations.

When a resolution is added, the workspace appends it to the draft proposal and calls the semantic engine again using the same pinned revisions plus the complete resolution list. Stale and duplicate conflict IDs are rejected. Guided operations must change a contested fact and produce a valid snapshot. See [`resolve-conflict`](../../src/project-workspace/workspace.ts#L827-L888) and the resolution handling in [`analyzeMerge`](../../src/semantic-engine/merge.ts#L1993-L2160).

This is not an in-place patch to stored Proposed Snapshot bytes. The proposal stores decisions; analysis reproducibly rebuilds the tentative snapshot.

### 10. Finalization re-proves everything, then creates a merge revision

Finalization has a strict gate:

1. The proposal must still be a draft.
2. The requested result revision and branch IDs and name must be unique.
3. Re-run the full merge analysis from pinned revisions and stored resolutions.
4. Require zero unresolved conflicts.
5. Require every validation entry to pass.
6. Render canonical full-schema SQL successfully.
7. Compute and render a supported migration from **each** pinned parent to the proposed result. This proves both export paths before history is saved.
8. Create a revision with parents `[leftRevisionId, rightRevisionId]`, the validated materialized snapshot, and merge evidence linking the proposal and all three pins.
9. Create a new named result branch pointing to the merge revision.
10. Mark the proposal finalized and link its result revision and branch.
11. Validate and atomically save the whole Project Document.

See [`finalize-merge`](../../src/project-workspace/workspace.ts#L890-L1021).

```text
           R1  ──────────┐
          /               \
R0  ─────                  R3  finalized merge revision
          \               /
           R2  ──────────┘

customer-experience ──► R1       unchanged
query-performance  ───► R2       unchanged
combined-review     ───► R3       new branch

R3.parents = [R1, R2]
R3.snapshot = validated S3
R3.evidence = { proposalId: P1, base: R0, left: R1, right: R2 }
```

Unlike a normal `git merge`, there is no checked-out target branch that advances. Left and Right are peers. The finalized result gets a third branch name. Unlike Git fast-forward behavior, the current code always creates a two-parent merge revision during finalization.

### 11. Export is derived from finalized semantic history

Doppler offers:

- canonical full-schema SQL for a finalized result revision;
- migration SQL from either pinned parent to that finalized result;
- deterministic Project JSON containing revisions, branches, snapshots, identities, proposals, and resolutions.

Migration export rejects a source revision that is not one of the finalized proposal's two pinned parents. See [`prepare-migration-export`](../../src/project-workspace/workspace.ts#L1059-L1118). Project JSON uses recursively key-sorted canonical serialization with a trailing newline ([`serializeProjectDocument`](../../src/project-workspace/project-document.ts#L1127-L1167)).

Plain schema SQL is a deployment artifact and loses hidden Doppler lineage when imported as a new project. Project JSON is the v1 backup and history-preserving interchange format.

### 12. Persistence is one validated atomic document replacement

The repository interface exposes only `list`, `load`, and `save` for whole Project Documents ([`ProjectRepository`](../../src/persistence/project-repository.ts#L10-L14)). The IndexedDB adapter stores one row per project and uses a read-write Dexie transaction to `put` the complete validated row ([`IndexedDbProjectRepository.save`](../../src/persistence/indexeddb.ts#L177-L193)).

This makes a workspace command transaction conceptually simple:

```text
load one valid Project Document
        │
        ▼
calculate one pure semantic transition
        │
        ▼
validate the complete next Project Document
        │
        ▼
atomically replace one IndexedDB row
```

It is local durability, not multi-writer concurrency control. There is no compare-and-swap revision, server transaction, remote synchronization, or collaborative merge of two browser copies in v1.

## Worked example: rename plus concurrent index

Base `R0`:

```text
table id: tbl_orders       address: public.orders
column id: col_customer    address: public.orders.customer_id
```

Left operation at `R1`:

```text
RenameObject(col_customer, "buyer_id")
```

Right operation at `R2`:

```text
AddIndex(
  id = idx_customer_lookup,
  parentId = tbl_orders,
  columnIds = [col_customer]
)
```

The pipeline sees:

```text
Base -> Left:  renamed col_customer
Base -> Right: added idx_customer_lookup referencing col_customer
```

It does not see "customer_id disappeared on one side" and "buyer_id appeared on the other" because identity never depended on the name. The index reference also uses `col_customer`, not a string address. The automatic rule can preserve both intentions:

```text
public.orders.buyer_id
index idx_customer_lookup on public.orders(buyer_id)
```

The renderer resolves the final name only at SQL output. Automatic merge still requires the new address to be free and the complete dependency graph and snapshot to validate.

Now change Left and Right to two different renames:

```text
Left:  col_customer.name = buyer_id
Right: col_customer.name = account_id
```

Both edits have perfect identity information. They conflict because one semantic property has two incompatible requested values. This illustrates the whole design in one sentence:

> Identity tells Doppler which facts to compare. A merge rule and validation decide whether those facts can coexist.

## Important boundaries and unresolved future choices

### Current, implemented boundaries

- Revisions and snapshots are immutable by convention and validation, but not content-addressed.
- Each revision stores a full snapshot, so storage grows with revision count times schema size.
- Ordinary revisions record one operation. A guided conflict resolution may contain several operations, but the final merge revision points to the proposal rather than copying all resolutions into its evidence record.
- The semantic engine supports add-table, add-column, and add-index operations, but the current branch UI exposes rename, column type/nullability changes, and removal. Guided key and foreign-key authoring remains narrower than the accepted design language.
- The merge model supports Guided Resolution, but the current review UI exposes only Keep Base, Use Left, and Use Right.
- Identity Pairing is implemented in the workspace, persistence validation, and tests, but the current React interface has no control that dispatches it.
- Branch names are unique within one Project Document.
- Finalization creates a new result branch and never updates either input.
- Multiple nearest merge bases stop the workflow. There is no recursive virtual-base merge.
- There is no rebase, cherry-pick, tag, history rewrite, branch deletion, remote, push, pull, staging area, or garbage collection. These cuts are explicit in [decision 15](../../decisions.md#15-store-immutable-hybrid-revision-history).
- There is no live database execution, row-data migration, runtime application-impact proof, account system, or collaboration.

### Sensible future extensions that preserve the design

1. **Portable lineage metadata.** Add validated `renamed_from` comments or a sidecar manifest so SQL export and re-import can preserve or explicitly re-establish identity. Atlas and sqldef show that predecessor annotations can work at a text boundary ([Atlas declarative renames](https://atlasgo.io/changelog/declarative-schema-renames), [sqldef rename annotations](https://github.com/sqldef/sqldef#renaming-tables-columns-and-indexes)). This needs its own ADR because copy/paste and stale predecessor claims are subtle.
2. **Hashes for integrity and storage, not identity.** Hash canonical snapshots or subtrees to deduplicate repeated data and detect tampering. Keep project Object IDs stable and independent of those hashes.
3. **Checkpoints only if replay becomes useful.** If richer event history arrives, retain materialized revisions as recovery checkpoints. Do not make correctness depend on replaying arbitrary historical SQL.
4. **Hosted optimistic concurrency.** A remote repository could save only if the Project Document version still matches, then ask the semantic layer to reconcile divergent heads. A generic last-write-wins document store would be unsafe.
5. **Collaborative draft state.** A CRDT may be appropriate for comments, cursor presence, or non-authoritative reviewer UI state. Final schema truth should still pass proof and validation gates.
6. **Operational deployment analysis as a separate layer.** Lock risk, data backfill, application compatibility, and rollout order need live metadata and deployment policy. PlanetScale, Atlas analyzers, and migration tools address parts of that problem. They should not be implied by static semantic merge.

## Final conclusion

The alternatives each preserve a different kind of truth:

- raw SQL preserves syntax;
- migration history preserves execution instructions;
- a canonical snapshot preserves endpoint state;
- an operation log preserves stated intent;
- stable IDs preserve logical lineage;
- a revision DAG preserves ancestry;
- three-way merge preserves the distinction between two descendant intentions;
- dependency validation preserves structural consistency;
- Merge Proof preserves the reason for an automatic decision or conflict.

Doppler's final design works because it refuses to make any one of those stand in for all the others. The snapshot is not treated as intent. The operation ID is not treated as object identity. Equality is not treated as lineage. A branch name is not treated as a snapshot. A clean text merge is not treated as a valid schema merge. And deterministic convergence is not treated as proof that both intentions survived.

The shortest accurate description is:

> Doppler stores Git-like immutable revision ancestry, but performs merge over stable, typed PostgreSQL object identities, with explicit operations as evidence and whole-snapshot proofs as the safety gate.
