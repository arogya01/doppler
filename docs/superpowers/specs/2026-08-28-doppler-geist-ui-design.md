# Doppler Geist UI design

## Goal

Make Doppler's proof-based merge review feel like a focused developer tool. The interface should explain the remaining decision in ten seconds, preserve the exact proof boundary, and expose declared application consumers without claiming complete impact coverage.

## Chosen composition

The screen uses a compact Geist-style product shell, a pinned revision definition list, a three-cell readiness summary, and a two-column review workspace. The left column is the change queue. The right column puts the selected consequence first, then the resolution choices, Merge Proof, and declared consumer evidence. A fixed gate keeps the single final action visible.

The production design starts from Arena Candidate 2. It adds Candidate 1's branch-intention comparison and Candidate 3's native controls, native finalization dialog, dashed consumer boundary, and mobile safe-area handling. The complete arena decision is recorded in `.arena/doppler-geist/synthesis.md`.

## Geist usage

Doppler will use the official Geist Sans and Geist Mono font package. It will follow Geist's component semantics rather than copy Vercel's product chrome:

- neutral page and component backgrounds;
- gray borders and the lowest useful elevation;
- black primary actions;
- amber only for unresolved decisions;
- green only for passed validation or resolved state;
- blue only for informational and pinned evidence;
- compact labels, tabular numbers, and monospace schema addresses;
- Description-style revision metadata, Entity-style queue rows, one Note for the consequence, and tables only for comparable facts.

## Evidence model

Merge Proof remains deterministic evidence produced by the semantic engine from three pinned revisions. It alone participates in merge readiness.

Declared consumer evidence is optional, read-only workspace context. Each declaration includes an application identity, display name, target schema object identities, source, and verification time. Workspace orchestration intersects those targets with a proof's object identities and passes matches to the review view. The semantic engine and dependency graph never receive this data.

The first implementation keeps declarations outside `ProjectDocumentV1`. The commerce demo injects a small inventory so the UI can demonstrate the boundary. Imported projects show an explicit unavailable state. Persisting or editing a consumer inventory is a later product change that requires its own document-format design.

## Demo scenario

The built-in demo will expose the core product moment. `checkout` removes `public.orders.status`; `reporting` adds an index that depends on it. Doppler blocks finalization until the reviewer chooses checkout, reporting, or the shared base. Checkout API and Reporting worker appear as declared consumers with provenance and verification age. The panel states that the list may be stale or incomplete.

## Components

- `AppHeader` owns product, project, and local-save context.
- `MergeReviewView` owns selection, filters, readiness, and finalization.
- `ChangeCard` renders one Entity-style change row.
- `ProofDetails` renders deterministic evidence only.
- `ConsumerEvidence` renders optional application declarations and the coverage warning.
- `SnapshotOutline` remains secondary evidence below the decision flow.

## Responsive behavior

At desktop widths the queue and decision sit side by side. At tablet and mobile widths they stack. Revision metadata and readiness cells become single-column rows. Resolution choices stack. Comparable facts can scroll inside their own container without causing document overflow. The finalization gate respects bottom and side safe areas.

## Verification

Unit tests will prove the conflict-to-resolution gate and consumer-evidence wording. Workspace tests will prove that consumer declarations are filtered by project and proof object identities without affecting readiness. End-to-end tests will run the full demo from load through resolution and finalization on desktop, then expand proof evidence and check overflow on mobile. The final running app will be inspected in the in-app browser.

