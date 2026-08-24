# Doppler

Doppler helps developers understand and combine competing changes to a database's structure before those changes reach a real database.

## Language

**Database Structure**:
The blueprint describing how a database is organized—its tables, columns, keys, relationships, and indexes—without any row data.
_Avoid_: Schema, PostgreSQL schema

**PostgreSQL Namespace**:
A named container such as `public` that groups database objects inside one PostgreSQL database.
_Avoid_: Schema

**Merge Reviewer**:
A developer deciding whether schema changes from two branches can safely coexist and resolving cases that require human judgment.
_Avoid_: User, approver, database administrator

**Schema Snapshot**:
The complete Database Structure understood by Doppler at a particular point in a branch's history.
_Avoid_: SQL file, database dump, state

**Schema Operation**:
An explicit, meaning-preserving change applied to a Schema Snapshot, such as renaming a column or adding a foreign key.
_Avoid_: SQL edit, text change, mutation

**Schema Revision**:
An immutable checkpoint in a project's history containing a materialized Schema Snapshot, its semantic operation evidence, and links to zero, one, or two parent revisions.
_Avoid_: Commit, saved file, mutable version

**Branch**:
A human-named movable pointer to one Schema Revision; advancing a Branch creates a new revision rather than changing an existing one.
_Avoid_: Schema copy, folder, mutable snapshot

**Merge Base**:
The unique nearest shared ancestor Schema Revision used to supply the Base Snapshot for a three-way merge.
_Avoid_: Main branch, oldest revision, manually chosen snapshot

**Base Snapshot**:
The shared ancestor Schema Snapshot from which both inputs to a three-way merge descended.
_Avoid_: Main branch, target branch, oldest branch

**Left Input**:
One of the two descendant Schema Snapshots compared with the Base Snapshot. “Left” is a neutral engine and test label; the product interface shows its actual branch name.
_Avoid_: Winner, preferred branch, target

**Right Input**:
The other descendant Schema Snapshot compared with the Base Snapshot. It has the same status as the Left Input; swapping Left and Right must not change the semantic merge outcome.
_Avoid_: Loser, secondary branch, source

**Database Object**:
A structural element represented in a Schema Snapshot, such as a table, column, key, or index.
_Avoid_: SQL statement, node, entity

**Object Identity**:
A project-scoped, immutable identifier that means “this is the same logical Database Object” across Schema Snapshots, even when its name or definition changes.
_Avoid_: Name, qualified name, PostgreSQL OID, address

**Object Address**:
The current SQL-facing location of a Database Object, formed from its namespace, parent objects, and name—for example, `public.orders.customer_id`.
_Avoid_: Object Identity, ID

**Object Lineage**:
The retained history connecting a Database Object in a descendant Schema Snapshot to the same Object Identity in its ancestor.
_Avoid_: Similarity, matching shape, name history

**Identity Pairing**:
An explicit Merge Reviewer decision that two Database Objects without retained Object Lineage represent the same logical object.
_Avoid_: Automatic rename detection, fuzzy match

**Rename Candidate**:
A non-binding suggestion that two lineage-less Database Objects may represent a rename, based on explainable structural similarities.
_Avoid_: Rename, confirmed identity, automatic match

**Automatic Merge**:
A combination of Left and Right branch changes that Doppler can prove preserves both intentions and produces a valid Schema Snapshot.
_Avoid_: Best guess, non-overlapping text edit, conflict suppression

**Merge Conflict**:
A case where Doppler cannot prove that competing branch intentions can coexist—for example, incompatible changes to one property, drop versus modification, an Object Address collision, ambiguous identity, or an invalid dependency.
_Avoid_: Error, parse failure, any change to the same Database Object

**Merge Explanation**:
The evidence showing which Base, Left, and Right changes Doppler compared and why it produced an Automatic Merge or Merge Conflict.
_Avoid_: Log message, confidence score

**Merge Proof**:
A deterministic, inspectable receipt that connects Object Identity, Base and branch intentions, the applied merge rule, dependency evidence, and validation to one Automatic Merge or Merge Conflict.
_Avoid_: AI explanation, confidence score, debug log, prose-only rationale

**Merge Proposal**:
A reversible review artifact containing a Proposed Snapshot, automatic decisions, reviewer decisions, Merge Explanations, unresolved Merge Conflicts, and validation issues; it does not change either input branch.
_Avoid_: Merge result, merged branch, final schema

**Proposed Snapshot**:
The tentative Database Structure assembled inside a Merge Proposal, which may be inspected but is not final while conflicts or validation issues remain.
_Avoid_: Merged schema, branch head, valid result

**Merge Finalization**:
The explicit act that accepts a conflict-free, valid Merge Proposal as a new Schema Snapshot and enables SQL export.
_Avoid_: Merge analysis, save draft, automatic commit

**Conflict Resolution**:
An explicit Merge Reviewer decision for one Merge Conflict: keep the Base intention, use Left, use Right, or provide a Guided Resolution. Every resolution is recorded and revalidated in the full Merge Proposal.
_Avoid_: Conflict deletion, SQL patch, branch preference

**Guided Resolution**:
A reviewer-authored alternative outcome expressed only through supported Schema Operations when Base, Left, and Right are all unsuitable.
_Avoid_: Raw SQL, manual model edit, heuristic choice

**Merge Review Workspace**:
The central product surface where a Merge Reviewer inspects the Proposed Snapshot, automatic decisions, Merge Conflicts, explanations, dependency paths, validation status, and final SQL preview.
_Avoid_: Dashboard, SQL editor, database administration console

**Semantic Change Card**:
A plain-language review item describing one branch intention, Automatic Merge, or Merge Conflict, with deeper Base/branch and dependency evidence available on selection.
_Avoid_: SQL diff hunk, log entry, notification

**Project Document**:
The versioned portable representation of one Doppler project, including snapshots, branches, Object Identities, Schema Operations, Merge Proposals, and Conflict Resolutions.
_Avoid_: SQL dump, database backup, browser cache

**Demo Project**:
A deterministic, resettable Project Document shipped with Doppler to demonstrate the complete import-to-export journey.
_Avoid_: Seed database, production sample, tutorial video

**Proof Scenario**:
A fixed Base Snapshot, two named branch inputs, reviewer decisions, and expected semantic outputs that together demonstrate one merge behavior end to end.
_Avoid_: Example, demo script, snapshot test

**Micro-fixture**:
A minimal test case that isolates one parser, object-handler, dependency, validation, ordering, or persistence rule without carrying the full Demo Project.
_Avoid_: Demo Project, random schema, end-to-end scenario

**Diagnostic Bundle**:
A downloadable local report containing redacted application events, project-format version, and failure context needed to reproduce an error without external telemetry.
_Avoid_: Analytics, crash upload, Project Document backup

**Dependency**:
A relationship in which one Database Object relies on another remaining valid, such as an index relying on its indexed columns.
_Avoid_: Link, reference, association

**Ownership Dependency**:
A lifecycle relationship in which a parent Database Object owns a child, such as a table owning its columns, keys, constraints, and indexes. An explicit parent removal includes its owned descendants.
_Avoid_: Foreign-key reference, automatic external cascade

**Reference Dependency**:
A validity relationship in which one Database Object needs another to remain resolvable, such as an index needing its columns or a foreign key needing its local and target columns.
_Avoid_: Ownership, containment

**Dependency Path**:
The shortest explainable chain from a changed Database Object to an affected dependent object.
_Avoid_: Stack trace, generic validation error

**Unsupported Construct**:
An input element outside Doppler's documented schema world that is rejected explicitly rather than ignored or approximated.
_Avoid_: Unknown SQL, parse failure, edge case
