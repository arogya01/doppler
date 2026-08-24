# Doppler Decisions

This is the running record of product and implementation decisions made while designing Doppler.

## 1. Design first for the merge-review moment

**Decision:** The first release is designed primarily for a Merge Reviewer comparing and combining two proposed schema branches before either change reaches a real database.

**Serious alternative:** Design primarily for the developer creating and experimenting on one branch.

**Why:** The review moment concentrates Doppler's hardest and most memorable value: semantic comparison, automatic merging, understandable conflicts, and explicit human decisions. Branch authors still benefit, but their editing workflow is secondary to making the final merge trustworthy.

**Accepted trade-off:** The first release will not try to become a full schema-development environment or live database administration tool.

## 2. Import SQL, then make guided changes

**Decision:** Version one imports a starting Schema Snapshot from supported PostgreSQL `CREATE TABLE` SQL. Developers then evolve branches through explicit Schema Operations in a guided interface, and Doppler exports the reviewed result as SQL.

**Serious alternatives:** Accept unrestricted SQL for every branch change, or avoid SQL entirely and construct schemas only through a visual editor.

**Why:** SQL import makes the demo feel grounded in a real application. Guided operations preserve intent—especially renames—rather than forcing Doppler to guess from a deletion and addition. SQL export still produces an artifact developers can use.

**Accepted trade-off:** Version one is not a general SQL editor. A developer cannot express an arbitrary PostgreSQL operation unless Doppler provides a corresponding guided operation.

## 3. Support a small, dependency-rich PostgreSQL world

**Decision:** Version one understands tables; columns with a documented set of common built-in types and nullability; primary keys; unique constraints; foreign keys; and ordinary indexes. It supports creating and dropping tables, adding/dropping/renaming columns, changing a column's type or nullability, and attaching/removing supported keys and indexes.

**Serious alternative:** Support a broader catalogue of PostgreSQL objects and syntax with shallower diff and merge behavior.

**Why:** This set is large enough to demonstrate structural relationships and a dependency-aware merge—for example, one branch renaming a column while another adds an index that uses it. It remains small enough for every supported object and operation to receive explicit comparison, merge, validation, rendering, and fixture coverage.

**Deliberately cut:** Views, materialized views, triggers, functions, enums, custom types, check constraints, partial or expression indexes, partitions, generated columns, row data, and live database execution.

**Accepted trade-off:** Real PostgreSQL schemas commonly contain excluded constructs. Doppler will surface each Unsupported Construct clearly rather than import an incomplete Schema Snapshot.

## 4. Extend the engine through registered object-kind handlers

**Decision:** Each supported Database Object kind supplies a cohesive handler covering its canonical representation, PostgreSQL parsing and rendering, semantic comparison, merge behavior, dependency rules, validation, and fixtures. A registry lets the core engine discover these handlers without object-specific branches in the merge coordinator.

**Serious alternatives:** Put all object behavior in central switch statements, build a runtime plugin system, or couple object behavior directly to the PostgreSQL parser.

**Why:** A maintainer should be able to add a supported object kind without rewriting the coordinator or editing unrelated object modules. Keeping SQL input/output at the boundary also leaves room for a future dialect adapter without promising multi-dialect support now.

**Proof obligation:** Adding a representative object kind must require a new handler and its tests, plus only registry composition—not edits to the merge coordinator or existing handlers.

**Accepted trade-off:** Maintainers must implement the complete handler contract even for simple objects. Runtime/user-installed plugins and multi-dialect support are explicitly outside version one.

## 5. Retain object identity; never infer it silently

**Decision:** Doppler assigns every imported Database Object a project-scoped, immutable Object Identity and preserves it through branches and guided Schema Operations. Dependencies refer to Object Identities while SQL rendering resolves their current Object Addresses. Schema Operation history records explicit rename intent and provides an explanation for address changes.

**When lineage is missing:** A plain SQL import starts new Object Lineage unless portable identity metadata is available. Doppler may show ranked, explainable Rename Candidates, but only an explicit Identity Pairing by the Merge Reviewer can connect them. A heuristic result never becomes identity automatically.

**Serious alternatives:** Treat qualified names as identity; infer renames from structural similarity; reuse PostgreSQL catalog OIDs; or require explicit predecessor annotations without internal IDs.

**Why:** Names change, structurally equal objects can have different intentions, and PostgreSQL OIDs do not survive portable SQL boundaries. Stable inherited identity makes dependency-aware three-way merge deterministic, while explicit operation history and reviewer confirmation keep every identity decision explainable.

**Merge consequences:** A rename on one branch and a property change on the same Object Identity can coexist; two different renames of one identity conflict; drop versus modify conflicts; and independently created objects with different identities but the same Object Address cause an address collision.

**Accepted trade-off:** Exporting and later re-importing ordinary SQL loses Doppler's hidden lineage. Version one treats that import conservatively instead of guessing; portable sidecar or SQL-comment metadata may be added later.

## 6. Require proof before merging automatically

**Decision:** Doppler produces an Automatic Merge only when Object Identity is known, both branch intentions can coexist under an explicit object-kind rule, and the combined Schema Snapshot passes dependency and structural validation. Every automatic result includes a Merge Explanation tied to the Base, Left, and Right changes.

**Conflict boundary:** Doppler produces a Merge Conflict when branches demand incompatible values for the same semantic property, one drops an object the other modifies or depends upon, independently created identities collide at one Object Address, identity is ambiguous, an Unsupported Construct affects the decision, or the combined result fails validation.

**Important clarification:** Two changes touching the same Database Object do not necessarily conflict. A rename on one branch and an index added against the same stable Object Identity on the other can merge because both intentions survive. Two branches renaming that identity to different Object Addresses cannot.

**Serious alternatives:** Merge all changes affecting different textual regions; use confidence thresholds; automatically prefer one branch; or classify every same-object edit as a conflict.

**Why:** A proof-based rule gives each registered object-kind handler a testable obligation and makes safe uncertainty visible. It avoids silent data-structure decisions while still permitting valuable semantic combinations that text merging would miss.

**Accepted trade-off:** Doppler will produce more reviewable conflicts than a heuristic system, especially for imported or newly supported constructs. Extending automatic behavior requires a deterministic rule, fixtures, and an explanation—not merely tuning a similarity score.

## 7. Produce a reviewable proposal before finalizing a merge

**Decision:** Three-way merge analysis creates a reversible Merge Proposal rather than immediately changing a branch. The proposal contains a Proposed Snapshot, all Automatic Merges and Merge Explanations, reviewer decisions, unresolved Merge Conflicts, and validation issues.

**Finalization gate:** Merge Finalization is allowed only when no Merge Conflict remains unresolved and the complete Proposed Snapshot passes structural and dependency validation. Finalization creates the new Schema Snapshot and enables deterministic SQL export; neither input branch is mutated during analysis or review.

**Serious alternatives:** Immediately update the target branch when merge analysis runs; emit SQL even while conflicts remain; or store only a list of conflicts without assembling a tentative whole.

**Why:** A reviewer needs to inspect automatic combinations in context, reconsider resolutions, and see downstream validation effects without mistaking an incomplete merge for a finished result. A complete tentative snapshot also exposes interactions that isolated conflict cards would miss.

**Accepted trade-off:** Doppler must persist or reproducibly rebuild proposal state and distinguish drafts from finalized history. SQL export waits until review is complete rather than serving as an escape hatch around unresolved semantic decisions.

## 8. Resolve conflicts through semantic choices

**Decision:** Every Merge Conflict is resolved explicitly by keeping Base, using Left, using Right, or creating a Guided Resolution through supported Schema Operations. The resulting Conflict Resolution is recorded in the Merge Proposal and triggers validation of the complete Proposed Snapshot and its affected dependencies.

**No raw SQL escape hatch:** Conflict review cannot directly edit SQL or Doppler's internal representation. If the desired outcome cannot be expressed through supported Schema Operations, the conflict remains unresolved; the reviewer may return to a branch, make supported changes, and run the merge again.

**Serious alternatives:** Offer only Left-versus-Right selection; allow arbitrary SQL patches; let reviewers directly manipulate serialized model data; or silently choose a branch by precedence.

**Why:** Base, Left, Right, and a guided alternative cover rejection, selection, and reconciliation without discarding semantic intent. Recording the choice makes the result explainable and deterministic, while revalidation exposes downstream effects instead of treating conflict cards as isolated edits.

**Accepted trade-off:** Some legitimate PostgreSQL resolutions will be impossible in version one because the supported operation set is deliberately small. Doppler surfaces that limitation rather than accepting instructions it cannot model or verify.

## 9. Model ownership and reference dependencies explicitly

**Decision:** Each registered Database Object handler declares Ownership Dependencies and Reference Dependencies by Object Identity. The merge engine builds a deterministic in-memory dependency graph for each Schema Snapshot and Proposed Snapshot; no separate graph database or infrastructure service is required.

**Lifecycle rule:** Removing an owner through an explicit supported operation removes its owned descendants as one declared intention. Doppler never silently removes an external referencing object merely to make another change valid; a broken Reference Dependency produces a Merge Conflict unless an explicit branch change or Conflict Resolution removes or redirects it.

**Engine responsibilities:** The dependency graph determines affected objects, validates that every reference resolves, orders creation before dependents and removal after dependents, and supplies a concise Dependency Path in each relevant Merge Explanation.

**Serious alternatives:** Validate only direct object definitions; treat every relationship as the same kind of edge; copy PostgreSQL's implicit cascade behavior; or automatically discard dependent changes during merge.

**Why:** Ownership captures one coherent lifecycle intention, while references protect independent intentions on other objects or branches. Stable identities let dependencies survive renames, and explicit paths make root causes understandable without flooding the reviewer with secondary errors.

**Accepted trade-off:** Every object-kind handler must declare complete dependency behavior and test both valid ordering and broken-reference cases. Missing or contradictory edges are engine defects rather than conditions the renderer may repair silently.

**Merge vocabulary:** Design documentation and engine fixtures use Base, Left, and Right as neutral roles. Base is the shared ancestor; Left and Right are peer descendant inputs with no implied precedence. The interface presents actual branch names, and swapping Left and Right must preserve the semantic outcome.

## 10. Center the product on one merge-review workspace

**Decision:** Version one uses a short linear journey: import a Base Snapshot; create named branches and apply guided Schema Operations; compare semantic changes; then review, resolve, finalize, and export from one Merge Review Workspace.

**Workspace hierarchy:** The interface shows actual branch names, an outline of the Proposed Snapshot, a queue of Semantic Change Cards, details and dependency evidence for the selected item, counts of automatic decisions and unresolved conflicts, validation readiness, and the finalization/export gate. Plain-language outcomes lead; Base/branch evidence and engine vocabulary appear progressively.

**Serious alternatives:** Build a database-administration dashboard, lead with an ER-diagram canvas, use a free-form SQL editor as the primary surface, or split review across many object-specific pages.

**Why:** The Merge Reviewer and the evaluator need one place to understand what happened, why Doppler made each decision, what remains blocked, and what SQL will result. Import and branch editing are necessary setup surfaces, but they should not compete with the submission's semantic-merge capability.

**Deliberately cut:** Free-form SQL editing, a general ER-diagram editor, query execution, database metrics, user administration, GitHub synchronization, real-time collaboration, and customizable dashboard widgets.

**Accepted trade-off:** Branch authoring and schema visualization remain intentionally modest. The product optimizes the complete review story rather than trying to serve every database-development moment.

## 11. Keep version one local-first and backend-free

**Decision:** Doppler version one is a statically deployed, single-user browser application. A pure semantic engine remains independent of UI and persistence; an application layer accesses versioned Project Documents through a repository interface backed by IndexedDB.

**Durability and recovery:** Accepted Schema Operations, Merge Proposals, and Conflict Resolutions autosave locally. Users can export and import a portable Project Document that preserves Object Identity and history, and can reset or reload a deterministic Demo Project.

**Observability:** Expected input, merge, and validation failures appear as structured product states. Unexpected failures are caught by an application error boundary and can produce a redacted Diagnostic Bundle. Version one sends no external telemetry.

**Serious alternative:** Add an application server, hosted persistence database, accounts, API layer, and remote observability from the beginning.

**Why:** The required journey has one reviewer, no collaboration, no live database, and no cross-device requirement. Removing backend work protects the five-day budget for parsing, semantic merge, dependencies, fixtures, and review quality. The repository boundary leaves a later hosted implementation possible without coupling storage to the engine.

**Deliberately cut:** Authentication, remote project storage, shareable project URLs, synchronization, server APIs, secrets, and production database connectivity.

**Accepted trade-off:** Clearing browser storage loses projects that were not exported. Projects remain device-local, and diagnostics require the user to download and share a bundle manually.

## 12. Make the Demo Project the executable proof suite

**Decision:** Doppler ships one deterministic commerce Demo Project built around `customers`, `orders`, and `payments`, with fixed Object Identities, primary and unique keys, foreign keys, and ordinary indexes. The same Project Document supports the evaluator journey and a set of end-to-end Proof Scenarios.

**Required Proof Scenarios:** The suite covers a rename combined with a new index, a drop opposed by a new dependency, incompatible additions at one Object Address, competing edits to one property, ambiguous rename identity after lineage is lost, and an Unsupported Construct. Each scenario fixes the Base Snapshot, two named branches, any reviewer decisions, the expected Automatic Merges and Merge Conflicts, the expected Merge Explanations and Dependency Paths, and canonical SQL after successful resolution.

**Focused coverage:** Small Micro-fixtures isolate individual object-kind handlers, malformed input, dependency ordering, invalid references, Left/Right symmetry, and Project Document export/import. They supplement the shared commerce story rather than inventing a disconnected miniature schema for every end-to-end test.

**Proof invariants:** Repeated analysis of the same inputs must be deterministic; swapping Left and Right must preserve the semantic outcome; Project Document export/import must preserve Object Identity and history; and promised text or SQL artifacts must be byte-stable.

**Serious alternatives:** Use randomized generated schemas for most coverage, build one large production-like sample, or create an unrelated bespoke schema for every merge case.

**Why:** One familiar world lets reviewers understand each scenario without relearning the data model, while fixed expected artifacts turn the demo into an executable specification for identity, dependencies, merge behavior, explanations, and rendering. Micro-fixtures retain precise failure localization where the end-to-end story would be too broad.

**Accepted trade-off:** Three commerce tables do not represent the breadth or messiness of a production PostgreSQL database. They prove depth and consistency inside Doppler's declared version-one boundary; they do not claim universal SQL coverage.

## 13. Make Merge Proof the signature capability

**Decision:** Every Automatic Merge and Merge Conflict carries a structured, deterministic Merge Proof. The proof connects the relevant Object Identities, Base fact, Left and Right intentions, object-kind merge rule, Dependency Path where relevant, validation result, and semantic outcome. The interface renders it progressively from a plain-language conclusion to detailed evidence.

**One contract, three consumers:** The Merge Review Workspace uses Merge Proofs behind Semantic Change Cards; Proof Scenarios assert their structured fields; and Diagnostic Bundles can include redacted proofs. These consumers do not reconstruct explanations independently from logs or incidental engine state.

**Proof boundary:** A Merge Proof records deterministic evidence already known to Doppler. It is not generated by AI, does not contain a probability or confidence threshold, and never converts an unknown identity or unsupported rule into apparent certainty. A failed proof gate produces an explicit Merge Conflict and names the missing or contradictory evidence.

**Serious alternatives:** Treat explanations as UI-authored prose, add a primarily visual dependency graph, or prioritize an interactive what-if resolution simulator.

**Why:** Doppler's hard problem is trust, not merely producing a combined snapshot. A first-class proof object makes the engine's safety boundary visible, testable, reusable, and memorable without adding a separate capability outside the semantic merge core.

**Accepted trade-off:** Merge rules and dependency validation must return stable evidence as well as outcomes. This requires more deliberate data design and fixture maintenance than emitting strings or logging intermediate steps.

## 14. Keep semantic truth in a pure engine

**Decision:** Doppler's semantic engine is a deterministic, side-effect-free core that owns Object Identity, Schema Operations, semantic comparison, three-way merge, dependency analysis, validation, and Merge Proof construction. It accepts versioned plain data and returns plain structured results without depending on the browser, interface framework, storage, clocks, randomness, network access, or PostgreSQL parser internals.

**Boundary shape:** A PostgreSQL adapter translates supported SQL into and out of canonical Schema Snapshots. An application layer coordinates project and proposal workflows through repository interfaces. The browser interface renders application state, while an IndexedDB adapter provides local persistence. None of these outer parts may duplicate or override semantic decisions made by the engine.

**Narrow contract:** The central analysis operation is conceptually `analyze(Base, Left, Right, reviewer decisions) -> Merge Proposal with Merge Proofs`. Inputs remain unchanged; the same versioned input produces the same semantic output.

**Serious alternatives:** Organize all behavior as interface-oriented feature slices, let persistence models become the canonical domain representation, or split the engine into backend services in version one.

**Why:** Doppler's hardest behavior must be testable independently from screens, storage, and SQL syntax details. A pure center makes determinism and proof fixtures enforceable, prevents merge rules from leaking across the application, and preserves replaceable boundaries for parsing, rendering, persistence, and later hosting.

**Accepted trade-off:** The application needs explicit mapping and orchestration code at the boundaries, and engine APIs must be designed deliberately instead of reaching directly into browser or database facilities.

## 15. Store immutable hybrid revision history

**Decision:** A Branch is a movable name pointing to an immutable Schema Revision. Every revision materializes its complete Schema Snapshot, links to zero parents for an import, one parent for an ordinary Schema Operation, or two parents for Merge Finalization, and retains the semantic operation or merge-decision evidence that produced it.

**Merge ancestry:** Doppler finds the unique nearest shared ancestor revision of the two selected branch heads and uses its Schema Snapshot as the Merge Base. If history produces more than one equally valid nearest ancestor, version one stops with an explicit ambiguous-merge-base problem rather than choosing silently.

**Finalization:** A finalized Merge Proposal creates a two-parent Schema Revision and a new named result Branch. It does not advance or rewrite either input Branch. Draft proposals remain pinned to exact revision IDs even if a branch later advances.

**Serious alternatives:** Store only a replayable Schema Operation log, overwrite one mutable snapshot per Branch, or copy full unrelated branch histories without parent links.

**Why:** Materialized snapshots keep reads, recovery, and merge analysis simple; operations preserve rename and change intent; parent links make ancestry explicit. The hybrid avoids making every load depend on perfect event replay while retaining the evidence a semantic version-control product needs.

**Deliberately cut:** Rebase, cherry-pick, tags, history rewriting, branch deletion, and automatic resolution of multiple merge bases.

**Accepted trade-off:** Project Documents duplicate structural data across revisions. Version one accepts that storage cost because its schemas and histories are small and local, and because clarity and deterministic recovery matter more than compaction.

## 16. Use a browser-native TypeScript implementation stack

**Decision:** The first implementation uses strict TypeScript, React, Vite, and Vitest. The PostgreSQL translation module parses fixed PostgreSQL 17 syntax with the browser-capable `@supabase/pg-parser` WASM package, rejects constructs outside Doppler's subset, and renders canonical SQL itself. Zod validates versioned Project Documents at import and persistence seams. Dexie provides the IndexedDB adapter behind the Project Repository interface.

**Testing:** Engine and PostgreSQL modules are tested through their public interfaces with Vitest and golden Proof Scenarios. The Project Workspace uses an in-memory repository adapter in tests. React Testing Library covers reviewer-visible states, and one Playwright journey covers import through finalized SQL export.

**Serious alternatives:** Implement a PostgreSQL parser by hand, use a permissive JavaScript parser as semantic truth, use native IndexedDB directly, add a full-stack framework, or introduce a backend and database.

**Why:** The real PostgreSQL grammar provides reliable syntax recognition while Doppler's eligibility walker and canonical model retain control of the supported world. The remaining tools suit a static browser application, preserve strong runtime validation at file boundaries, and minimize infrastructure work inside the five-day budget.

**Accepted trade-off:** The WASM parser adds a compressed asset and asynchronous initialization, Dexie and Zod add dependencies, and PostgreSQL 17 is a deliberate grammar target rather than a claim of universal version support. All three sit behind narrow seams so they can be replaced without changing merge semantics.
