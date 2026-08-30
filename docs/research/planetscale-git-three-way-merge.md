# Git, Doppler, and PlanetScale three-way merge

**Status:** Research note based on current repository code and first-party external sources

**Research date:** 2026-08-28

**Scope:** Git's ordinary text comparison and branch merge; Doppler's current PostgreSQL semantic merge; PlanetScale's documented Vitess/MySQL schema workflow. PlanetScale Postgres is treated separately because its current branch behavior differs.

## Short answer

Yes, Git normally uses a three-way merge for ordinary text files **when it is merging**. It does not use a three-way operation merely to show an ordinary `git diff`.

- `git diff A B` compares two endpoints. `git diff A...B` first chooses the merge base, then compares that base with `B`; that display is still a two-endpoint diff, not a merge.
- `git merge` normally uses the `ort` strategy. It combines `Base -> Ours` with `Base -> Theirs`, then performs ordinary three-way file-level merges for text files where needed.
- Doppler keeps that Base/Left/Right shape, but does not merge SQL text. It compares typed PostgreSQL objects by stable identity, applies explicit per-object rules, checks dependencies, and validates the complete proposed snapshot.
- PlanetScale Vitess also uses an actual schema-specific three-way merge. PlanetScale explicitly describes it as **"similar in concept, but completely different in implementation"** from Git. Its public explanation uses semantic DDL diffs produced by Vitess `schemadiff`, applies two branch diffs in both orders, and checks validity and semantic equality.
- PlanetScale Postgres does **not** currently offer the Vitess deploy-request merge workflow. Its documentation says schema changes must be applied manually to each isolated branch.

The shared idea is the three-state question, not a shared algorithm:

```text
                         Git                 PlanetScale Vitess           Doppler
Base                  merge base          base schema snapshot        unique merge-base revision
Left / ours           current tree        current/queued schema       left semantic snapshot
Right / theirs        other tree          proposed branch schema      right semantic snapshot
Unit being merged     paths and content   MySQL schema changes        PostgreSQL objects + properties
Safety decision       text/tree rules     DDL validity + equality     explicit proofs + validation
```

## 1. Git: comparison is not the same operation as merge

### Ordinary comparison is two-way

The [`git diff` documentation](https://git-scm.com/docs/git-diff) defines comparisons between a working tree and index, index and tree, two trees, two blobs, or two files. With two commits, the two commit trees are the endpoints.

Three-dot syntax does not turn diff into a three-way merge. `git diff A...B` is defined as the equivalent of comparing `merge-base(A, B)` with `B`. The merge base changes the **before** endpoint; the emitted diff still describes one before/after comparison.

This distinction explains the apparently contradictory answer:

- Does Git compare normal files using three inputs? Usually no; `git diff` compares two versions.
- Does Git merge normal text files using three inputs? Yes; the normal file-level merge has ancestor, current, and other versions.

### A normal two-head merge is three-way

[`git merge-base`](https://git-scm.com/docs/git-merge-base) finds the best common ancestor or ancestors for a three-way merge. A best common ancestor is one that is not itself behind a better common ancestor; criss-cross history can yield more than one.

The current [`git merge` documentation](https://git-scm.com/docs/git-merge#Documentation/git-merge.txt-ort) says:

- `ort` is the default strategy for merging one branch;
- it resolves two heads using a three-way algorithm;
- if multiple common ancestors are usable, it merges them into a reference tree for the final merge;
- it detects and handles renames;
- the old `recursive` implementation was replaced, and `recursive` is now an alias for `ort` as of Git 2.50.0.

At the individual-file layer, [`gitattributes`](https://git-scm.com/docs/gitattributes#_performing_a_three_way_merge) specifies the built-in three-way text driver as the default for ordinary text. A custom driver receives `%O` for the ancestor, `%A` for the current side, and `%B` for the other side. [`git merge-file`](https://git-scm.com/docs/git-merge-file) exposes the same low-level shape directly as `current`, `base`, and `other`.

The overall path is therefore:

```text
two commit tips
      |
      v
find best common ancestor(s)
      |
      v
ort merges the three trees, handles path/rename cases
      |
      v
ordinary text paths use a three-way content merge
      |
      +--> clean content
      `--> conflict stages/markers when both edits overlap incompatibly
```

This is richer than running a three-file diff independently for every path: the tree-level strategy must also reason about adds, deletes, modes, renames, directories, submodules, and multiple merge bases. Git's own [`merge-tree` documentation](https://git-scm.com/docs/git-merge-tree) lists three-way file content merging, rename detection, directory/file conflict handling, and recursive consolidation of multiple ancestors as separate parts of the real merge.

## 2. How Doppler uses three-way merge

Doppler copies Git's ancestry-aware **shape**, not Git's textual implementation.

### Step 1: choose and pin Base, Left, and Right

Doppler revisions form an immutable parent graph. Proposal creation asks the history module for the merge base of the two branch heads, then pins the returned base revision and both head revisions in the stored proposal ([workspace](../../src/project-workspace/workspace.ts#L661-L724)). Moving either branch later therefore does not silently change the review.

The history algorithm computes all ancestors of each head, intersects them, removes common ancestors dominated by a nearer common descendant, and requires exactly one remaining candidate ([history](../../src/semantic-engine/history.ts#L571-L666)). Unlike Git `ort`, Doppler v1 does not synthesize a virtual base when criss-cross history has multiple best bases. It reports `ambiguous-merge-base`. This is an intentional conservative boundary in [ADR 0011](../adr/0011-immutable-hybrid-revision-graph.md).

### Step 2: produce two semantic diffs

The proposal passes the three pinned snapshots to `analyzeMerge` ([workspace](../../src/project-workspace/workspace.ts#L136-L160)). The engine validates all three and calculates:

```text
LeftDiff  = semanticDiff(Base, Left)
RightDiff = semanticDiff(Base, Right)
```

See the two calls in [`merge.ts`](../../src/semantic-engine/merge.ts#L1879-L1921).

`compareSchemaSnapshots` is a two-state semantic comparison, just as a textual diff is two-state. The difference is its unit: it joins objects by `ObjectId`, then emits `added`, `removed`, `renamed`, and typed property changes. Object-kind handlers compare the properties relevant to tables, columns, keys, foreign keys, and indexes ([comparison implementation](../../src/semantic-engine/compare.ts#L210-L332)). SQL formatting and line position are not merge truth.

### Step 3: combine intentions only when a rule proves compatibility

The engine groups changes by object identity, handles cross-object lifecycle/dependency cases, and asks each registered object-kind handler how two versions of the same object combine. Its built-in outcomes include:

- automatic: one-sided changes, identical two-sided changes, disjoint property changes, and a known-identity rename combined with a compatible new dependency;
- conflict: two different values for the same property, competing renames, drop versus modify, drop versus a new dependency, independent creations at the same canonical address, ambiguous identity after lineage loss, and overlapping incompatible lifecycle changes.

The rule vocabulary is declared in [`merge.ts`](../../src/semantic-engine/merge.ts#L28-L41) and summarized alongside the decision logic ([rule summaries](../../src/semantic-engine/merge.ts#L555-L579), [per-object decisions](../../src/semantic-engine/merge.ts#L1246-L1382)). [ADR 0003](../adr/0003-proof-based-automatic-merge.md) states the governing policy: known identity, an explicit compatibility rule, and a valid resulting snapshot are all required for automation.

This is where Doppler is more semantic than Git's ordinary text driver. A rename on one branch and a foreign key addition on the other can be compatible even if the corresponding SQL text would overlap. Conversely, two independently created equal-looking objects at one address are not silently treated as the same identity.

### Step 4: validate the whole proposal and retain proof

The engine builds a tentative snapshot from Base plus the decisions, validates structural and dependency invariants, and turns an invalid combined snapshot into a conflict ([merge analysis](../../src/semantic-engine/merge.ts#L1954-L2002)). Reviewer choices are semantic data: keep Base, use Left, use Right, or apply supported guided operations. Re-analysis produces deterministic Merge Proofs and a proposed snapshot ([merge result](../../src/semantic-engine/merge.ts#L2039-L2236)).

Finalization re-runs the analysis, refuses unresolved conflicts or failed validation, checks that deterministic migration SQL can be rendered from both parents, then creates a new two-parent revision and a new result branch ([finalization](../../src/project-workspace/workspace.ts#L925-L1009)). Doppler does not run that migration against a live database.

## 3. PlanetScale Vitess: real three-way schema merge, different algorithm

The most direct first-party source is PlanetScale's April 2023 engineering post, [Database branching: three-way merge for schema changes](https://planetscale.com/blog/database-branching-three-way-merge-schema-changes). It does not merely borrow pull-request terminology. It describes this simplified algorithm for two branch changes derived from the same base schema `main`:

```text
d1 = semanticDiff(main, branch1)
d2 = semanticDiff(main, branch2)

r12 = apply(d1, apply(d2, main))
r21 = apply(d2, apply(d1, main))

conflict if either application is invalid
conflict if both are valid but r12 and r21 are semantically different
compatible if both are valid and semantically equal
```

That is a genuine three-way compatibility check, but it is not Git's line merge. The semantic deltas are SQL DDL transformations such as `ALTER TABLE ... ADD COLUMN`, produced by Vitess [`schemadiff`](https://vitess.io/blog/2023-04-24-schemadiff/). `schemadiff` parses and normalizes MySQL 8 schema definitions, produces ordered changes, applies them to an in-memory schema, and validates MySQL rules and dependencies without requiring a MySQL server.

PlanetScale's article also documents schema-specific equality and overlap rules:

- adding different columns can conflict if applying them in opposite orders changes meaningful column order;
- index order is intentionally disregarded as operationally inconsequential;
- identical overlapping changes are allowed, and the remaining deploy diff adapts after the first one lands;
- a request is checked against changes already in the deployment queue.

The production algorithm is described as more elaborate than the six-step model. The public Vitess package exposes the semantic diff, normalization, validation, application, and ordering primitives ([source](https://github.com/vitessio/vitess/tree/main/go/vt/schemadiff)). PlanetScale also publishes a [thin `schemadiff` CLI](https://github.com/planetscale/schemadiff). In the first-party material reviewed, the full PlanetScale control-plane implementation for queue-level three-way orchestration is not published; the engineering post is the most detailed disclosed algorithm.

### How that appears in the current product workflow

The current [PlanetScale Vitess workflow documentation](https://planetscale.com/docs/vitess/best-practices) says a deploy request checks a proposed schema against both:

1. the production schema at the time the development branch was created; and
2. the current production schema, which may have changed since then.

When the request enters the queue, it is also analyzed against earlier queued requests. [Deploy request documentation](https://planetscale.com/docs/vitess/schema-changes/deploy-requests) says PlanetScale checks deployability, lint problems, possible data loss, and known production conflicts, while warning that conflict detection is not exhaustive.

If a branch conflicts with its base, PlanetScale's [branching documentation](https://planetscale.com/docs/vitess/schema-changes/branching#resolve-a-schema-conflict) directs the user to create a fresh branch from the up-to-date base and reapply the needed change. That differs from Doppler's persisted proposal with Base/Left/Right/guided reviewer resolutions.

Safe migrations are an operational gate, not the merge algorithm. They reject direct production DDL and require the branch/deploy-request workflow; approved DDL is then applied through non-blocking online migration machinery ([safe migrations](https://planetscale.com/docs/vitess/schema-changes/safe-migrations)). This live execution, queueing, ghost/artifact-table synchronization, cutover, and short revert window are outside Doppler v1's static merge scope.

Vitess **schema tracking** is also a separate concern. The current [Vitess schema-tracking documentation](https://vitess.io/docs/23.0/reference/features/schema-tracking/) describes VTGate maintaining authoritative table-column information for query planning and refreshing it when tablets report DDL changes. It is not the branch ancestor model or the `schemadiff` three-way conflict algorithm.

### 2026 product boundary: Vitess is not PlanetScale Postgres

The three-way deploy-request material above applies to PlanetScale Vitess/MySQL. Current [PlanetScale Postgres compatibility documentation](https://planetscale.com/docs/postgres/postgres-compatibility#branch-behavior) says Postgres branches are isolated and have no automatic schema synchronization; unlike Vitess deploy requests, schema changes must be manually applied to each branch. The [Postgres development-environment guide](https://planetscale.com/docs/postgres/development-environments) likewise tells users to run migrations on each branch and then execute the needed changes on production.

This matters for Doppler: PlanetScale's published three-way merge is a valuable comparison for semantic schema integration, but it is not presently a hosted PostgreSQL implementation Doppler can treat as a direct feature equivalent.

## 4. Direct comparison with Doppler

| Question | Git | PlanetScale Vitess | Doppler |
| --- | --- | --- | --- |
| What is versioned? | Content-addressed files/trees/commits | Independent live MySQL/Vitess branches and schema snapshots | Immutable local revisions containing PostgreSQL semantic snapshots and evidence |
| How is Base found? | Best common ancestor(s); `ort` can synthesize a base tree | Product remembers branch-time production schema and compares with current/queued schema | Unique nearest shared revision; multiple nearest bases are refused |
| What is diffed? | Paths and usually lines/blobs | Normalized MySQL schemas into ordered semantic DDL | Objects by stable `ObjectId`, then typed properties |
| What proves compatibility? | Tree/path rules plus three-way file drivers | Both DDL compositions are valid and semantically converge, plus product-specific rules | Explicit object-kind merge rule, identity proof, dependency checks, whole-snapshot validation |
| How are conflicts handled? | Index stages, markers, manual resolution | Request rejected; recreate from current base and reapply changes | Persisted proposal; Base/Left/Right/guided semantic resolutions, followed by re-analysis |
| Does it deploy live? | No database semantics | Yes, through PlanetScale's online migration and queue machinery | No; it renders deterministic SQL for review/export |

## 5. Best first-party reading order

1. [Git `git diff`](https://git-scm.com/docs/git-diff), [`git merge-base`](https://git-scm.com/docs/git-merge-base), [`git merge`](https://git-scm.com/docs/git-merge), and [`gitattributes`](https://git-scm.com/docs/gitattributes#_performing_a_three_way_merge) for the comparison/merge boundary.
2. [PlanetScale: Database branching: three-way merge for schema changes](https://planetscale.com/blog/database-branching-three-way-merge-schema-changes) for the disclosed compatibility algorithm and examples.
3. [Vitess: `schemadiff` deep dive](https://vitess.io/blog/2023-04-24-schemadiff/) and [source](https://github.com/vitessio/vitess/tree/main/go/vt/schemadiff) for the semantic two-schema primitive.
4. [PlanetScale: Deploying multiple schema changes at once](https://planetscale.com/blog/deploying-multiple-schema-changes-at-once) for dependency ordering, concurrency, and near-atomic live deployment.
5. [PlanetScale Vitess workflow](https://planetscale.com/docs/vitess/best-practices), [deploy requests](https://planetscale.com/docs/vitess/schema-changes/deploy-requests), and [branch conflict recovery](https://planetscale.com/docs/vitess/schema-changes/branching#resolve-a-schema-conflict) for current product behavior.

## Evidence limits

- All external behavioral claims above use Git, PlanetScale, Vitess, or their first-party source repositories.
- The only verbatim prose excerpt is PlanetScale's eight-word comparison of its implementation with Git; all other source material is paraphrased.
- PlanetScale says its production algorithm is more elaborate than the public model. This note therefore does not infer undisclosed control-plane details, durable object identity, rename tracking, or a Git-like commit graph.
