# How schema tools decide whether an object is still “the same thing”

**Status:** Research input for Doppler's object-identity decision

**Research date:** 2026-08-23

**Evidence policy:** Primary sources only: official documentation and first-party source code or engineering notes. Statements labeled **Inference** are design conclusions drawn from that evidence, not claims made verbatim by the projects.

## Executive answer

There is no generally reliable way to recover object identity from two ordinary SQL snapshots alone.

If one snapshot contains `customer_id` and the next contains `account_id`, the final shapes cannot prove whether a developer renamed one column, deleted one and created another, or replaced it while preserving the type. Mature tools therefore choose among five strategies:

1. **Keep a stable hidden identifier.** PostgreSQL does this inside one live catalog; Dolt has historically done it for versioned columns.
2. **Record the operation.** Alembic, EF Core, Django, Liquibase, and hand-edited Prisma migrations can store an explicit rename after a human has supplied the intent.
3. **Store a predecessor hint beside the desired state.** Atlas now supports `renamed_from`; sqldef uses a similar annotation.
4. **Use structural similarity only to ask.** Django and Atlas detect plausible rename pairs, but require confirmation rather than treating similarity as proof.
5. **Refuse to guess.** Alembic, Prisma, Skeema, and PlanetScale's Vitess workflow default to drop-plus-add, warn, or block when rename intent is unavailable.

For Doppler's already-selected hybrid workflow—base SQL import followed by guided operations—the strongest design is a combination:

- Assign each imported Database Object a Doppler-owned stable ID once.
- Preserve that ID through branches and guided rename/type/nullability operations.
- Store explicit operations for auditability and explanations.
- Match by ID during three-way merge.
- When lineage is missing, let structure produce **rename suggestions only**, never automatic identity.
- Provide an explicit pairing action (and later an optional `renamed_from`-style portable annotation) for imported snapshots.

This is closer to PostgreSQL/Dolt internally, with Atlas/Django-style safe recovery when metadata is absent.

## ELI5 mental model

Think of a child named Maya who wears a name sticker.

- **Name-only tools** say the sticker *is* the child. If `Maya` becomes `M`, they see one child leave and another arrive.
- **Heuristic tools** notice the two children look alike and ask, “Was Maya renamed to M?”
- **Operation-log tools** remember that an adult performed “rename Maya to M.”
- **Stable-ID tools** put an invisible wristband on the child. The sticker can change while the wristband does not.

For Doppler, a human-readable name is the sticker; a stable object ID is the wristband; a `RenameColumn` operation is the receipt showing why the sticker changed.

## Comparison at a glance

| Project / layer | What is actually identified | Rename behavior | Ambiguity / failure behavior | Does it need lineage? |
|---|---|---|---|---|
| PostgreSQL catalog | Relations by catalog OID; columns by relation OID + attribute number | In-catalog references can survive a rename because they bind to object identity, not only spelling | OIDs are internal, 32-bit, and unsuitable as portable/global IDs | Yes: identity belongs to one live catalog |
| Dolt | Versioned columns have hidden numeric tags; merge also tries name matching. Tables do not have an equivalent ID in the inspected path | SQL column rename retains the tag; table rename is inferred from surviving tagged columns | Divergent deterministic tag generation can conflict; manual tag repair exists | Yes: strongest matching uses inherited tags and a common ancestor |
| Alembic | Migration revisions have IDs; schema objects are compared principally by names and definitions | Autogenerate emits add/drop for table or column renames; developer edits candidate migration | Multiple revision heads are explicit; a merge revision joins the DAG but reconciliation is authored by a human | Revision lineage yes; object lineage no |
| Django migrations | Historical project states keyed by app/model/field names | Equal-looking removed/added objects become rename candidates and prompt for confirmation | Declined/noninteractive candidates remain add/delete; large simultaneous model changes may defeat detection | Adjacent historical states yes; no persistent object ID |
| EF Core | Current model compared with a checked-in model snapshot | A property rename commonly scaffolds drop/add; developer replaces it with `RenameColumn` | Warns about possible data loss; diverged migration trees must be re-based/re-scaffolded | Ordered snapshot lineage yes; no documented stable schema-object ID |
| Prisma Migrate | Migration files and `_prisma_migrations` track migration history | Field rename defaults to create/drop; developer edits a draft migration to `RENAME COLUMN` | History conflict or drift prompts a dev reset; no semantic branch merge | Migration history yes; object identity is not retained by the declarative model |
| Liquibase | A changeset is identified by path + author + ID | Rename is an explicit change type with old and new names | Snapshot/diff categories are missing/unexpected/changed; changeset identity does not establish object identity | Changeset lineage yes; object lineage only if the authored changeset records it |
| Flyway | Versioned migration by version, description, and checksum | Rename is whatever the authored SQL says | Detects edited/missing/out-of-order migrations, not rename intent in core migration execution | Migration lineage yes; no documented object lineage in the core workflow |
| Skeema | Declarative `CREATE TABLE` desired state, matched to live objects by name/shape | Tables/columns cannot be safely inferred as renames; interpreted as drop/add. Narrow index-only rename detection exists | Destructive result is marked unsafe and blocked unless explicitly allowed | No persistent object lineage in desired-state files |
| Atlas | Desired schema state, plus optional predecessor metadata | Interactive candidate confirmation historically; now `renamed_from` / `atlas:renamed_from` can preserve intent in text | Noninteractive rename without intent can fall back to drop/create; explicit annotation removes ambiguity | Only immediate predecessor metadata is required; no global UUID necessary |
| sqldef | Desired SQL plus an explicit `@renamed from=` annotation | Annotation produces native rename DDL | Without the annotation, ordinary state comparison cannot prove the rename | Immediate predecessor hint only |
| PlanetScale Vitess | End-state schemas on isolated MySQL/Vitess branches, compared by deploy request | Direct table/column renames are unsupported; simple rename-like cases produce an alert, not an inferred rename | Uses add → dual-write/backfill → cut over → drop; rechecks deployability/conflicts before deployment | No documented persistent schema-object lineage in the declarative diff |
| PlanetScale Postgres | Fully isolated PostgreSQL database branches | Standard PostgreSQL DDL is applied directly to a development branch | No Vitess-style deploy requests or schema merge; the same changes are manually applied to production | Not an object-identity or semantic-merge system |

## Evidence by project

### 1. PostgreSQL: real runtime identity exists, but it is not portable schema identity

**Confirmed evidence**

- PostgreSQL's `pg_class` stores a relation's `oid` separately from its `relname`; the OID is the catalog row identifier, while `relname` is the table/index/view name ([`pg_class`](https://www.postgresql.org/docs/current/catalog-pg-class.html)).
- `pg_attribute` stores a column name as `attname`, but identifies which relation owns it with `attrelid` and assigns it an `attnum` ([`pg_attribute`](https://www.postgresql.org/docs/current/catalog-pg-attribute.html)).
- PostgreSQL's `regclass` documentation says an early-bound object reference is really an OID and continues to track the originally identified object after later renaming or schema reassignment. Such references can also create catalog dependencies ([Object Identifier Types](https://www.postgresql.org/docs/current/datatype-oid.html)).
- The same documentation warns that OIDs are unsigned four-byte integers and are not sufficient for database-wide uniqueness in large databases.

**Inference for Doppler**

This proves that separating identity from name is practical and useful. It does **not** make PostgreSQL OIDs suitable as Doppler IDs: a SQL dump does not carry them as a durable cross-project contract, and a recreated/cloned schema may receive different catalog OIDs. Doppler can copy the pattern, not the values.

### 2. Dolt: hidden column identifiers help three-way merge, but generated IDs create their own failure modes

**Confirmed evidence**

- Dolt describes column tags as unique identifiers for columns. It historically used them to decide whether columns on different branches were the same during schema merge ([DoltHub: Column Tags](https://www.dolthub.com/blog/2025-05-15-column-tags/)).
- In first-party source, a column stores a mutable `Name` and a separate `uint64 Tag` ([column model](https://github.com/dolthub/dolt/blob/0d6b06015867dd0cabd2eb51ff222691aae992dc/go/libraries/doltcore/schema/column.go#L53-L67)). A column modification constructs the replacement with the existing column's tag, so an SQL rename changes the name while retaining the tag ([table alteration source](https://github.com/dolthub/dolt/blob/0d6b06015867dd0cabd2eb51ff222691aae992dc/go/libraries/doltcore/sqle/tables.go#L2226-L2265)).
- The same first-party engineering note explains that tags became hidden and deterministically generated so independently created equivalent columns could often receive the same tag. It also says the generation depends on current table state and is not truly history-independent.
- Modern Dolt tries to match columns by name and uses tags more as a fallback, but tag collisions or mismatches can still block a merge. Dolt exposes `schema update-tag` and `schema copy-tags` to repair those cases.
- The current three-way schema merger receives ours, theirs, and a common ancestor. Column mapping tries tags first and falls back to case-insensitive name matching when tags differ ([merge source](https://github.com/dolthub/dolt/blob/0d6b06015867dd0cabd2eb51ff222691aae992dc/go/libraries/doltcore/merge/merge_schema.go#L714-L758)). Duplicate tags/names and incompatible edits become schema conflicts ([merge source](https://github.com/dolthub/dolt/blob/0d6b06015867dd0cabd2eb51ff222691aae992dc/go/libraries/doltcore/merge/merge_schema.go#L405-L573)).
- Tables do not have an analogous first-class ID in the inspected diff path. Same scoped names match first; unmatched tables are recognized as a rename only when their schemas share at least one tagged column whose name is also unchanged ([table-delta source](https://github.com/dolthub/dolt/blob/0d6b06015867dd0cabd2eb51ff222691aae992dc/go/libraries/doltcore/diff/table_deltas.go#L317-L390)).
- Dolt's storage is keyed by numeric column tag rather than column name, so a rename or reorder need not rewrite every row ([DoltHub: Introducing Type Changes](https://www.dolthub.com/blog/2021-02-10-introducing-type-changes/)).
- First-party integration tests cover schema merge conflicts for concurrent column renames, including two branches renaming the same base column differently ([Dolt conflict-detection tests](https://github.com/dolthub/dolt/blob/main/integration-tests/bats/conflict-detection.bats)).

**Inference for Doppler**

Dolt is the closest precedent for our actual three-way-merge problem. Its history also warns against trying to deterministically *reconstruct* stable IDs from object content. Doppler can avoid that trap because it controls branch creation: assign a random project-scoped ID once, copy it into descendants, and never derive it from mutable names/types. Dolt's mixed treatment of columns, tables, and indexes is also a warning that identity policy must be explicit per Database Object kind rather than assumed to work uniformly.

### 3. Alembic: names for schema comparison, explicit operations for corrected intent, IDs for migration history

**Confirmed evidence**

- Alembic autogenerate compares database state with SQLAlchemy metadata and produces **candidate migrations** that developers are expected to review.
- Its official docs state that table-name and column-name changes are not detected as renames. Both appear as add/drop pairs and must be hand-edited into rename operations ([Auto Generating Migrations](https://alembic.sqlalchemy.org/en/latest/autogenerate.html)).
- Alembic revision files have explicit revision IDs and parent revision(s). When source branches produce multiple heads, `alembic merge` creates a new revision whose `down_revision` points to both. The generated merge revision is normally empty, though a developer may put reconciliation operations in it ([Working with Branches](https://alembic.sqlalchemy.org/en/latest/branches.html)).

**Inference for Doppler**

Alembic has strong **migration identity** and a DAG, but no automatic schema-object lineage. Its branch merge joins histories; it does not prove that two object changes commute. Doppler should not confuse “both branches now have one head” with a semantic merge.

### 4. Django: structural heuristics narrow the question; a human supplies identity

**Confirmed evidence**

- Django's migration operations include explicit `RenameModel`, `RenameField`, and `RenameIndex` operations. The docs warn that a model rename combined with many field changes may look like delete/create and may require manually adding `RenameModel` ([Migration Operations](https://docs.djangoproject.com/en/6.0/ref/migration-operations/)).
- In Django's first-party autodetector source, a new model is compared with removed models by a relation-agnostic deep field definition; when definitions match, the questioner is asked whether it was a rename ([autodetector source](https://github.com/django/django/blob/main/django/db/migrations/autodetector.py#L544-L609)).
- For fields, the autodetector scans a new field against removed fields in the same model, deeply deconstructs both definitions, and asks for confirmation when they match (with a special case for `db_column`) ([autodetector source](https://github.com/django/django/blob/main/django/db/migrations/autodetector.py#L988-L1028)).
- The interactive questioner defaults to **No** and asks “Was ... renamed to ...?” Its branch-merge question explicitly warns that merging only works if printed operations do not conflict and asks the user to decide ([questioner source](https://github.com/django/django/blob/main/django/db/migrations/questioner.py#L209-L236)).
- `makemigrations --noinput` suppresses prompts; if a suppressed prompt cannot be resolved automatically, Django exits with code 3 ([django-admin](https://docs.djangoproject.com/en/6.0/ref/django-admin/#makemigrations)).

**Inference for Doppler**

Django demonstrates the safest role for heuristics: reduce a large search space to a small, explainable question. Similarity is evidence for a prompt, not proof of identity. Its “default No” is a strong precedent for Doppler's safe uncertainty principle.

### 5. EF Core: snapshot lineage improves diffing, but a rename still needs an explicit correction

**Confirmed evidence**

- EF Core compares the current model with a checked-in model snapshot to generate each migration ([Migrations Overview](https://learn.microsoft.com/en-us/ef/core/managing-schemas/migrations/)).
- Microsoft documents that renaming a property from `Name` to `FullName` commonly scaffolds `DropColumn("Name")` plus `AddColumn("FullName")`. Because EF cannot generally distinguish replacement from rename, the developer must replace those operations with `RenameColumn`; the scaffolder warns when generated operations may lose data ([Managing Migrations](https://learn.microsoft.com/en-us/ef/core/managing-schemas/migrations/managing#column-renames)).
- Current EF team guidance says migrations form an ordered sequence. Parallel branches can create diverged migration trees whose snapshots omit each other's changes. EF Core 11 adds the latest migration ID to the snapshot so source control exposes that divergence; the prescribed resolution is to discard/re-create one migration on top of the merged snapshot ([Migrations in Team Environments](https://learn.microsoft.com/en-us/ef/core/managing-schemas/migrations/teams)).

**Inference for Doppler**

A previous snapshot is necessary to know what changed, but it is not sufficient to know *why*. Stable IDs or explicit operations are still needed. EF's current handling also shows that a text merge of snapshots is not a semantic migration merge.

### 6. Prisma Migrate: the customized migration contains intent that the declarative schema cannot express

**Confirmed evidence**

- Prisma calls its model hybrid: the Prisma schema is declarative, while generated SQL migrations are fully customizable ([Prisma Migrate overview](https://docs.prisma.io/docs/orm/prisma-migrate)).
- By default, renaming a field creates a new column and drops the existing column. Prisma instructs users to generate a draft with `--create-only` and edit the SQL into `RENAME COLUMN`; the same approach applies to model/table renames ([Customizing migrations](https://www.prisma.io/docs/orm/prisma-migrate/workflows/customizing-migrations#example-rename-a-field)).
- The migrations directory is the source of truth for data-model history, while `_prisma_migrations` checks whether a migration was applied, deleted, or changed. Customized intent may exist only in migration SQL and not in `schema.prisma` ([Migration histories](https://www.prisma.io/docs/orm/prisma-migrate/understanding-prisma-migrate/migration-histories)).
- A history conflict means migration files and `_prisma_migrations` disagree; switching feature branches can trigger it. In development, the CLI asks to reset and replay migrations ([Troubleshooting](https://docs.prisma.io/docs/orm/prisma-migrate/workflows/troubleshooting#handling-migration-history-conflicts)).

**Inference for Doppler**

Prisma cleanly separates end state from transition intent. Doppler should retain both: canonical snapshots answer “what exists here?” while explicit operations answer “how did this descendant get here?” A three-way semantic merge should not be reduced to migration-folder consistency.

### 7. Liquibase: stable changeset identity is not stable database-object identity

**Confirmed evidence**

- Liquibase uniquely identifies a changeset by changelog file path, author, and ID. Its `DATABASECHANGELOG` table records that composite along with a checksum ([What is a Changeset?](https://docs.liquibase.com/concepts/changelogs/changeset.html), [`DATABASECHANGELOG`](https://docs.liquibase.com/concepts/basic/databasechangelog-table.html)).
- `renameColumn` is an explicit change type whose required coordinates include the table, old column name, and new column name ([`renameColumn`](https://docs.liquibase.com/community/reference-guide-5-0/change-types/renamecolumn)).
- Liquibase diff output classifies schema differences as changed, missing, or unexpected across selected object kinds ([`diff` reference](https://docs.liquibase.com/secure/reference-guide-5-2-1/database-inspection-change-tracking-and-utility-commands/diff-json)).

**Inference for Doppler**

The changeset's ID answers “has this instruction run?” It does not answer “is this renamed column the same object?” That continuity exists only because the author chose an explicit rename change type. Doppler likewise needs separate IDs for commits/operations and schema objects.

### 8. Flyway: identify and validate scripts, leave object intent inside SQL

**Confirmed evidence**

- Flyway versioned migrations are applied exactly once and have a version, description, and checksum. The schema history table records applications and validates that applied scripts were not later changed ([Versioned migrations](https://documentation.red-gate.com/fd/versioned-migrations-273973333.html), [Schema history table](https://documentation.red-gate.com/flyway/flyway-concepts/migrations/flyway-schema-history-table)).
- Flyway's core migration workflow discovers SQL/Java/script migrations and executes pending versioned migrations in order ([Migrations](https://documentation.red-gate.com/flyway/flyway-concepts/migrations)).
- Flyway's optional schema model stores each database object in a separate human-readable file for object-level Git history, while migrations remain the deployment history ([Schema model](https://documentation.red-gate.com/flyway/flyway-concepts/schema-model)).

**Inference for Doppler**

The documented core contract identifies scripts, not logical objects inside them. A rename is reliable when the SQL script explicitly says `RENAME`; it is not reconstructed from two endpoints by migration version/checksum. Object-per-file Git history may improve review, but a file rename still is not a portable semantic identity guarantee.

### 9. Skeema: an honest refusal is safer than a clever guess

**Confirmed evidence**

- Skeema represents desired state as `CREATE TABLE` statements. Its official requirements say it cannot know with absolute certainty whether a table/column difference is a rename or drop-plus-add, so it does not support table/column renames declaratively ([Requirements: Renaming columns or tables](https://www.skeema.io/docs/requirements/#renaming-columns-or-tables)).
- Skeema interprets the attempted rename as drop/add. Because destructive actions are unsafe by default, it prevents execution unless `allow-unsafe` or the configured small-table exception permits it.
- Skeema can automatically detect the narrower case of an index rename when the index definition is otherwise unchanged and the database supports native rename. Otherwise it emits drop/add for the index ([Tables: secondary indexes](https://www.skeema.io/docs/features/tables/)).

**Inference for Doppler**

This is a useful boundary: high-confidence structural equivalence may justify a specialized optimization for disposable objects such as indexes, but tables/columns carrying data demand explicit intent. Doppler's UI should make “I do not know” a first-class result rather than burying it behind a probability score.

### 10. Atlas: move rename lineage into the desired-state text

**Confirmed evidence**

- Atlas explicitly describes rename vs drop/add as impossible to completely disambiguate from desired end state. Its original solution was to detect potential rename scenarios during planning and ask the user to confirm ([Atlas v0.22 rename detection](https://atlasgo.io/blog/2024/05/01/atlas-v-0-22)).
- Atlas now supports `renamed_from` on HCL tables, columns, and indexes, plus `-- atlas:renamed_from` comments in SQL schema files. It then plans native rename statements instead of drop/create ([Declarative Schema Renames](https://atlasgo.io/changelog/declarative-schema-renames)).
- Atlas says the earlier interactive prompt cannot work for a noninteractive agent; without supplied intent a would-be rename can fall back to drop/create. The textual predecessor annotation makes intent reviewable and automatable.
- Atlas `schema diff` is a two-state `--from` / `--to` calculation, not a semantic three-way branch merge ([Database Schema Diff](https://atlasgo.io/declarative/diff)). Parallel versioned migrations are reconciled by merging/rebasing migration files and regenerating the migration-directory integrity hash, with application/schema conflicts resolved by the author ([Migration Directory Integrity](https://atlasgo.io/concepts/migration-directory-integrity)).

**Inference for Doppler**

Atlas offers the strongest portable fallback for Doppler. A permanent UUID is best inside a Doppler project, but a human-readable `renamed_from` hint can cross an ordinary SQL boundary without inventing a new schema language. The annotation should be treated as a claim to validate, not blindly trusted if the predecessor is missing or ambiguous.

### 11. sqldef: another independent precedent for explicit predecessor annotations

**Confirmed evidence**

- sqldef supports table, column, index, and enum renames through `-- @renamed from=old_name` annotations in desired SQL and generates native rename DDL ([sqldef README: Renaming Tables, Columns, and Indexes](https://github.com/sqldef/sqldef#renaming-tables-columns-and-indexes)).

**Inference for Doppler**

Atlas and sqldef converging on the same mechanism is evidence that lightweight predecessor metadata is understandable in a declarative SQL workflow. It is especially attractive for export/re-import, where Doppler's hidden project IDs would otherwise be lost.

### 12. PlanetScale: manage rename risk without claiming object identity

**Confirmed evidence**

- PlanetScale's established Vitess/MySQL workflow copies a source branch's schema into an isolated development database. A deploy request then shows the development schema diff against the target/base branch and checks whether it is deployable ([Branching](https://planetscale.com/docs/vitess/schema-changes/branching), [Deploy requests](https://planetscale.com/docs/vitess/schema-changes/deploy-requests)).
- PlanetScale explicitly says this comparison is declarative: it compares the end states of two branches. Consequently, it cannot know whether a missing old name plus a new name means rename or drop/add ([Handling table and column renames](https://planetscale.com/docs/vitess/schema-changes/handling-table-and-column-renames)).
- It may detect simple rename-looking cases and alert the reviewer, but it deliberately does not generate a rename because the heuristic is not guaranteed to reflect the requested intent.
- Direct table and column renames are unsupported in this workflow. The documented safe path is expand/migrate/contract: add the new column, make the application write both, backfill, switch application reads/writes, then drop the old column. This solves zero-downtime application compatibility, not logical object identity.
- Deploy requests warn about destructive changes and known production conflicts. They are analyzed again when queued so concurrently queued schema changes do not silently invalidate one another. PlanetScale says the reviewer remains responsible for confirming merge details.
- A separate kind of identity appears during online data copying: both old and new table schemas must share columns covered by a non-null unique key, allowing PlanetScale to correlate **rows** across the two physical tables ([Online DDL change unique keys](https://planetscale.com/docs/vitess/schema-changes/onlineddl-change-unique-keys)). This is row identity for migration mechanics, not durable schema-object identity.
- PlanetScale Postgres currently has a different contract. Its branches are isolated PostgreSQL databases, but they do not use Vitess deploy requests; users make standard DDL changes on the development branch and manually apply the same changes to production ([PlanetScale Postgres branching](https://planetscale.com/docs/postgres/branching)).

**Inference for Doppler**

PlanetScale validates our conservative boundary: structural similarity can justify a warning or question, not an automatic identity decision. But it is not a direct blueprint for Doppler's semantic three-way merge. PlanetScale Vitess primarily asks, “Can this end-state change be deployed to a live application safely?” Doppler asks, “Do these two descendant changes refer to the same logical object, and can both intentions coexist?” Stable project-scoped IDs plus explicit operations let Doppler answer the second question; PlanetScale instead avoids the ambiguous rename and prescribes a safe multi-deployment rollout.

## The key distinction: identity, equality, and address are different

Doppler should keep three questions separate:

1. **Identity:** Is this the same logical object through time? Example: column ID `col_123` before and after a rename.
2. **Equality:** Do two objects currently have equivalent definitions? Two branches may independently create identical columns that are equal in shape but do not share lineage.
3. **Address:** How does SQL refer to it right now? Example: `public.orders.customer_id`.

Names are addresses. Structural comparison can establish equality. Only retained lineage or an explicit human decision can establish identity.

Conflating these creates dangerous merge rules. For example, two independently added `status text` columns may be structurally equal, but treating them as automatically identical can hide that the branches intended different meanings. Conversely, a renamed column whose type also changed may be structurally unequal while still being the same logical object.

## Design options for Doppler

### Option A — Qualified names are identity

**Shape:** Identify a column by `(schema, table, column name)`.

**Advantages:** Simple; ordinary SQL round-trips perfectly; no metadata store.

**Failure:** Every rename becomes delete/add. A rename on one branch cannot be safely combined with a type/index/foreign-key change on the other because the engine loses the common subject.

**Verdict:** Insufficient for Doppler's memorable three-way-merge case.

### Option B — Structural fingerprinting

**Shape:** Hash kind, type, constraints, position, dependencies, or other properties and match similar removed/added objects.

**Advantages:** Works without stored metadata; useful for suggestions.

**Failure:** Mutable properties change; identical independent additions collide conceptually; small schemas produce many equally plausible matches; content-derived IDs repeat Dolt's history-independence problem.

**Verdict:** Good candidate generator, unsafe source of truth.

### Option C — Stable Doppler-owned IDs

**Shape:** Assign immutable random IDs to every canonical object and preserve them through descendants.

**Advantages:** Exact branch matching; rename plus concurrent modification becomes straightforward; IDs do not depend on names or types; deterministic three-way comparison.

**Failure:** Plain SQL does not carry IDs. Reimporting an exported snapshot without metadata breaks lineage. Copy/paste and independent creation need clear “new identity” rules.

**Verdict:** Best primary identity inside a Doppler project.

### Option D — Explicit operations and predecessor annotations

**Shape:** Guided `RenameColumn(id, newName)` operations inside Doppler; optionally export/import `renamed_from` metadata.

**Advantages:** Human intent is inspectable; provides explanations; portable annotation can restore identity at an SQL boundary; aligns with Atlas, sqldef, EF, Prisma, Liquibase, and Alembic practice.

**Failure:** An operation log alone can be incomplete or edited; `renamed_from` usually spans one transition rather than an entire lifetime; must validate references.

**Verdict:** Essential companion to stable IDs, not a replacement for them.

### Option E — Reuse PostgreSQL OIDs

**Shape:** Ingest catalog OIDs and attribute numbers as object IDs.

**Advantages:** Real identity inside a single live database; naturally survives a rename there.

**Failure:** Doppler starts from SQL, not a durable live catalog; recreated databases and portable dumps do not preserve a safe global identity contract; PostgreSQL itself warns about OID uniqueness limits.

**Verdict:** At most an import hint for the same catalog, never canonical Doppler identity.

## Recommended v1 identity contract

### Canonical data

Every canonical Database Object should have:

```text
ObjectIdentity {
  id: DopplerObjectId        // immutable, random, project-scoped
  kind: ObjectKind           // table, column, index, constraint ...
  parentId?: DopplerObjectId // e.g. column -> table
}

ObjectAddress {
  namespace: string
  localName: string
}
```

The `id` is not generated from the address or the definition. A branch clones IDs from its ancestor. Creating a genuinely new object allocates a new ID. Renaming changes only the address.

Dependencies should target IDs, not names. SQL rendering resolves the current address at the boundary.

### Operation record

Keep intent-preserving operations alongside resulting snapshots:

```text
RenameObject {
  objectId
  oldAddress
  newAddress
}
```

The snapshot is the authoritative current state; the validated operation record is the explanation and audit trail. Replaying operations may be useful, but v1 merge correctness should not require replaying arbitrary historical SQL.

### Match order during diff/merge

1. Match exact stable ID.
2. If IDs are missing because input came from an external SQL snapshot, honor a validated explicit predecessor annotation or reviewer pairing.
3. Otherwise, produce ranked structural candidates with reasons.
4. Never convert a candidate into identity without confirmation.
5. If unresolved, retain delete/add and mark the destructive/ambiguous consequence clearly.

### Conflict consequences

Stable identity makes these rules explainable:

- **Rename vs type change on the same base ID:** usually compatible; apply both if the target name is free and the type change is otherwise valid.
- **Two different renames of the same base ID:** identity is known, desired address conflicts; require a name choice.
- **Drop vs modify/rename of the same base ID:** conflict; one branch removes the subject the other changes.
- **Two new objects with the same address but different IDs:** address collision. Even identical definitions should be reported as independent additions; a later policy may offer an explicit coalesce action.
- **Rename into an existing object's address:** conflict even though the renamed object's identity is clear.
- **Dependency changed on one branch while target renamed on the other:** dependency remains attached by target ID and can be rendered with the new name.

### SQL portability boundary

For v1, ordinary SQL import should create a new lineage root. Exported migration SQL preserves intent through explicit `ALTER ... RENAME` statements, but a full `CREATE`-only snapshot does not.

A later portable metadata format can use comments such as:

```sql
-- doppler:renamed_from customer_id
account_id bigint NOT NULL
```

or a sidecar manifest mapping current addresses to stable IDs. The choice should be a separate ADR because it affects interoperability, copy/paste behavior, and source-control review.

## Minimum proving fixtures

1. Base column renamed on branch A and type-changed on branch B: one merged column, same ID, new name and type.
2. Same base column renamed to two different names: explicit conflict referencing one stable ID.
3. Column dropped on A and indexed on B: dependency-aware conflict.
4. Two independent same-name additions: address collision; no accidental ID coalescing.
5. Rename plus foreign-key/index dependency changes: dependencies continue through target IDs.
6. Reimported SQL without IDs: rename is not asserted automatically; reviewer gets a candidate or delete/add.
7. Explicit `renamed_from` / pairing with a missing or multiply matched predecessor: validation error, not silent acceptance.
8. Exported migration contains native PostgreSQL rename SQL in dependency-safe order.
9. Determinism: identical base/left/right models and decisions produce byte-identical merged model and SQL.

## Decision-ready conclusion

The strongest common lesson is not “always use UUIDs” or “never use heuristics.” It is:

> Identity must come from retained lineage or an explicit decision. Shape can suggest identity, but cannot prove it.

Doppler is unusually well-positioned because v1 already chooses a guided-operation workflow after the initial SQL import. We do not need to solve arbitrary rename inference as the happy path. We can make stable IDs exact inside the project, make rename intent explicit in operations, and reserve heuristics for honest recovery when external SQL has lost lineage.

That provides a trustworthy foundation for the project's signature demo: one branch renames a column while the other changes or depends on that same column, and Doppler merges or conflicts based on the shared object—not on the spelling of its name.
