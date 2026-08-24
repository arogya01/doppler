# Question 15 ELI5 Visual Refresh

## Goal

Redesign `design-notes/question-15-history-model.html` so a newcomer can understand Doppler's proposed history model from one calm picture with very little reading. The page remains a self-contained HTML explainer and asks the same unresolved design question; it does not change the underlying recommendation.

## Visual direction

Use an editorial-diagram layout rather than a dashboard or presentation poster. The page uses a light neutral canvas, dark readable text, and one restrained blue accent. Remove gradients, glow effects, purple accents, emoji, excessive card containers, and oversized display typography.

The main illustration should dominate the page: one base revision splits into two named branch revisions and rejoins at a merge revision. Connections must remain understandable on a narrow screen without horizontal scrolling.

## Information hierarchy

1. A compact title and one-sentence explanation.
2. The branch-history illustration as the primary teaching device.
3. Three short definitions: Branch, Revision, and Operation.
4. One concise comparison explaining why the hybrid model is recommended over operations-only or mutable-snapshots-only storage.
5. The existing confirmation question.

Use plain language first. Technical identifiers such as `R1` may appear only as supporting labels. Keep paragraphs short, use comfortable line lengths, and avoid decorative labels that compete with the diagram.

## Responsive and accessibility behavior

The layout must reflow vertically on small screens, preserve readable connection order, and avoid sideways scrolling. Maintain strong text contrast, semantic headings, visible focus styles for any links, and respect reduced-motion preferences. No animation or interaction is required.

## Acceptance criteria

- The page communicates base, two branches, and merge result without relying on the surrounding conversation.
- The diagram is visually dominant and the page contains materially less text than the current version.
- There are no gradients, purple accents, emoji, glow effects, or repeated card grids.
- The page works at desktop and mobile widths without clipped content or horizontal scrolling.
- The recommendation remains an immutable revision graph with materialized snapshots, semantic operation evidence, and parent links.
- The page still ends by asking whether to lock this history model.

## Out of scope

This refresh does not redesign older explainers, build the Doppler product interface, add JavaScript, or change the history-model decision itself.
