# Doppler Geist UI arena brief

## Artifact

Produce a complete, responsive HTML prototype for Doppler's merge-review screen. The prototype must show the same unresolved merge scenario as the current app and include a short rationale beside the HTML file.

## Product contract

- Doppler is a local-first PostgreSQL schema version-control tool.
- The main product moment is reviewing a merge proposal pinned to three revisions.
- The reviewer should understand what changed, why Doppler blocked or accepted it, and what single decision remains.
- Deterministic Merge Proof evidence and declared application-consumer evidence must remain visibly separate. Consumer data is incomplete and must never imply exhaustive impact coverage.
- Use the existing fixture language: `checkout` and `reporting`, a proposed removal of `public.orders.status`, and a new dependent index.
- Preserve the current interaction contract: filter the change queue, select a change, expand proof details, choose left, right, or base, and finalize only when ready.

## Geist design contract

- Use Geist Sans for interface copy and Geist Mono for schema addresses, revisions, and proof identifiers.
- Use neutral page and component backgrounds. Apply amber only to the unresolved decision, green only to passed checks or resolved state, blue only for informational emphasis, and gray for neutral metadata.
- Use compact, sentence-case interface copy. Badges contain one or two words and are not interactive.
- Use a semantic Description-style definition list for pinned revisions, an Entity-style row for each change, a Note-style block for the unresolved consequence, and a bordered Table only for comparable facts.
- Use visible grid guides only when they clarify the relationship between merge inputs and result. Do not use decorative grids behind ordinary content.
- Use the lowest elevation that separates an active panel. Prefer borders over stacked shadows.
- Keep the primary action singular. Resolution choices are secondary actions until the proposal becomes ready.

## Scenario content

- Project: Checkout schema
- Proposal: `checkout` + `reporting`
- Shared base: `rev_orders_001`
- Left revision: `rev_checkout_008`
- Right revision: `rev_reporting_005`
- Automatic changes: 2
- Decisions required: 1
- Selected decision: `public.orders.status` was removed on checkout, while reporting added `idx_orders_status` that depends on it.
- Declared consumers: Checkout API, verified 2 days ago; Reporting worker, verified 18 days ago. Copy must state that declarations may be incomplete.

## Rubric

1. Decision clarity: the unresolved semantic conflict and its consequence are understandable within ten seconds.
2. Evidence honesty: pinned Merge Proof facts and incomplete consumer declarations are distinct in wording, color, and structure.
3. Geist fidelity: typography, color roles, borders, density, component semantics, and hierarchy follow the official Geist guidance.
4. Interaction continuity: the queue, proof expansion, resolution choices, and finalization gate remain obvious.
5. Responsive utility: the screen still works at 390px and does not hide core evidence or actions.
6. Maintainability: the composition can map onto the existing React components without changing semantic-engine or persistence contracts.

## Output

Each candidate writes only inside its assigned directory:

- `prototype.html`
- `rationale.md`, naming alternatives considered and rejected

