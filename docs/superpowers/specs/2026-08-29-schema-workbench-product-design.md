# Doppler schema workbench product design

> Status: Ready for written review
>
> This specification supersedes the product composition in `2026-08-28-doppler-geist-ui-design.md`. It keeps that specification's Geist visual language and evidence boundary. It replaces the form-led branch workflow with an editor-first schema workflow.

## Goal

Doppler must feel like a version-control tool for a PostgreSQL schema. A developer who uses a code editor, GitHub, or PlanetScale should understand where they are, what they changed, and how that change reaches the target branch without learning Doppler's internal model first.

The design succeeds when a new user can describe this journey after one use:

1. Open a project.
2. Create or select a source branch.
3. Edit `schema.sql`.
4. Inspect working changes and diagnostics.
5. Create a revision.
6. Open a merge request into a target branch.
7. Review the semantic merge result.
8. Resolve conflicts and merge the schema.

## Product model

### One editable source of truth

`schema.sql` is the only editable source of schema state. It describes the schema that the branch should contain.

Doppler derives these views from `schema.sql`:

- semantic working changes;
- validation diagnostics;
- the Schema Studio graph;
- generated migration SQL;
- the materialized `SchemaSnapshot` stored in a revision.

Structured schema actions, such as **Add column** and **Rename table**, edit `schema.sql`. They are shortcuts, not a second authoring system. Generated migration SQL is read-only.

### One logical schema file

Version one presents one logical `schema.sql` file. The schema explorer lists schemas, tables, columns, indexes, keys, and foreign keys. Selecting an object moves the editor to its SQL definition.

The product can add physical multi-file projects later without changing the revision model. Version one does not expose a file-splitting convention.

### Working changes precede revisions

A branch can contain working changes based on one branch-head revision. Edits do not create history on every keystroke.

The branch workflow is:

```text
Edit schema.sql
    -> parse and reconcile identity
    -> inspect semantic changes and diagnostics
    -> create a revision with a message
    -> advance the source branch head
```

Creating a revision requires valid supported PostgreSQL SQL, a valid full schema, resolved identity questions, and a non-empty revision message.

### Rename identity stays explicit

Doppler preserves stable object identity across revisions. Free-form SQL can make identity uncertain, especially when one object disappears and another appears.

Doppler follows these rules:

- An unchanged canonical object address retains its `ObjectId`.
- A new object receives a new `ObjectId`.
- A removed object loses its place in the candidate snapshot.
- A structured rename action retains the original `ObjectId` and edits the SQL.
- A free-form delete plus add remains a delete plus add until the user pairs the objects as a rename.
- Doppler never converts a similarity guess into identity truth.

An unresolved identity question appears as a diagnostic and blocks revision creation. The diagnostic offers **Keep as delete and add** and **Pair as rename** when both choices are valid.

### Merge requests are directional

A merge request has a source branch and a target branch. The title uses the direction `source -> target`.

The merge engine can keep its symmetric Base, Left, and Right analysis. The workspace maps those internal roles to the source branch, the target branch, and the shared ancestor. Ordinary UI copy does not expose Left and Right.

A merge request pins these revisions:

- the source head;
- the target head;
- the unique shared ancestor.

If either branch head moves, the merge request becomes **Out of date**. The user must refresh the proposal before merging.

Finalization creates a two-parent revision, advances the target branch to that revision, and leaves the source branch unchanged. Arbitrary branch comparison remains a secondary read-only tool.

## Product structure

Doppler has three primary surfaces. Each surface has one job.

| Surface | Job | Primary action |
| --- | --- | --- |
| Project Home | Show branch activity, open work, and merge readiness | **New branch** or **Continue working** |
| Schema Workbench | Edit desired schema state and create revisions | **Create revision** |
| Merge Request | Review and merge source changes into a target | **Merge schema** |

History, arbitrary comparison, Schema Studio, generated migration SQL, and export are supporting views inside this structure. They are not parallel top-level products.

## Zero-state landing

When no project exists in IndexedDB, Doppler shows a zero-state landing view instead of an empty Project Home. The landing explains the four-step model (import, branch, review, export), shows a static merge schematic of the demo scenario, and provides immediate access to **Load demo project**, **Open saved projects**, SQL import, and Project JSON restore. The landing is the application's first impression for evaluators and new users, so it prioritizes comprehension and one-click entry over minimalism. The zero-state is not a marketing page. It uses the same Geist typography, color roles, and density as the rest of the application.

## Project Home

The Project Home opens on the project's current work. It does not open on an import form.

### Header

The header shows:

- the project name;
- the default target branch;
- local-save state;
- **Import**;
- **New branch**.

### Continue working

If a branch has working changes, the first card shows the branch name, change count, validation state, and **Open workbench**. Doppler restores the editor selection and working buffer.

If no branch has working changes, the card offers the most recently edited branch or **Create branch**.

### Branches

Each branch row shows:

- the branch name;
- its latest revision message;
- its relationship to the default target, such as `2 revisions ahead`;
- working-change state when present;
- the next relevant action.

Revision IDs appear as secondary monospace metadata. Generated IDs never lead a row.

### Merge requests

Each merge-request row shows `source -> target`, the request title, readiness, conflict count, and age. The visible states are **Draft**, **Checking**, **Ready**, **Conflicts**, **Out of date**, and **Merged**.

### Recent revisions

The revision list reads like a commit history. Each row shows the revision message, branch, author label for the local user, relative time, parent shape, and abbreviated revision ID.

### Empty project

An empty project explains the first action in one sentence and offers **Import PostgreSQL schema**. The import flow validates all SQL before it creates a project. Unsupported SQL creates no partial project.

## Schema Workbench

The Schema Workbench is the default branch-editing surface. It resembles a focused code editor, not a database administration form.

### Workbench header

The header shows:

- `Project / source branch`;
- the source branch's relationship to the default target;
- working-change count;
- validation state;
- **Open merge request** when the branch contains at least one revision not merged into the target.

The branch selector does not hide the current branch inside a generic form control. The branch name stays visible.

### Desktop layout

The desktop layout uses three panes and one revision bar:

```text
+------------------+------------------------------+----------------------+
| Explorer         | schema.sql                   | Inspector            |
|                  |                              |                      |
| Working Changes  | SQL editor                   | Changes              |
| Schema Objects   |                              | Schema Studio        |
| Revisions        |                              | Diagnostics          |
|                  |                              | Generated migration  |
+------------------+------------------------------+----------------------+
| Change count and validation | Revision message | Create revision      |
+-----------------------------------------------------------------------+
```

The user can resize and collapse both side panes. Doppler restores pane widths per device.

### Explorer

The explorer contains three sections:

1. **Working Changes** lists changed objects and change types.
2. **Schema** lists database objects in PostgreSQL hierarchy.
3. **Revisions** lists recent revisions on the current branch.

Selecting an object in **Working Changes** or **Schema** selects its SQL and opens its change details. Selecting a revision opens a read-only snapshot or diff. The editor clearly labels read-only state.

### SQL editor

The editor provides:

- PostgreSQL syntax highlighting;
- line numbers;
- find and replace;
- undo and redo;
- familiar keyboard selection and navigation;
- autocomplete for supported object names and PostgreSQL types;
- matching brackets and quoted identifiers;
- inline parse and schema diagnostics;
- change markers in the gutter;
- jump-to-object navigation from the explorer and diagnostics.

The editor does not imitate a complete IDE. Version one has no terminal, extensions, command palette, debugger, or fake file tabs.

### Inspector

The inspector contains four tabs.

**Changes** is the default. It groups semantic changes by object and labels each change as Added, Changed, Renamed, or Removed. Selecting a change links the editor range, the Schema Studio object, and the generated migration statement.

**Schema Studio** shows the candidate schema as a derived graph. Added, changed, and removed objects use semantic highlights. Users can filter and focus the graph. Dragging the graph does not edit schema state.

**Diagnostics** groups parse errors, unsupported SQL, schema validation failures, and identity questions. Each item states what happened, where it happened, and what the user can do next.

**Generated migration** shows read-only SQL from the branch-head revision to the working candidate. When generation is unsafe or undefined, the tab explains the exact blocker instead of showing partial SQL.

### Revision bar

The revision bar remains visible at the bottom of the workbench. It shows the change count and validation state, accepts a revision message, and exposes **Create revision**.

The button is disabled when:

- there are no working changes;
- SQL parsing failed;
- the candidate snapshot is invalid;
- an identity question remains unresolved;
- the revision message is empty.

The disabled state names the blocker next to the action. It does not rely on a tooltip.

Creating a revision advances the current branch head, clears the working buffer, adds the revision to history, and keeps the user in the workbench.

### Working-buffer recovery

Doppler saves the working buffer locally with its `baseRevisionId`. A reload restores valid and invalid edits.

If the branch head no longer equals `baseRevisionId`, Doppler marks the buffer **Out of date** and prevents revision creation. The user can compare the buffer with the new head, discard the buffer, or create a new branch from the buffer. Doppler never rebases working SQL silently.

## Merge Request

The Merge Request turns the symmetric semantic merge into a directional developer workflow.

### Header

The header leads with:

- the request title;
- `source -> target`;
- status;
- source and target head messages;
- **Refresh proposal** when either head moved;
- **Merge schema** when all gates pass.

Exact revision IDs and the shared-ancestor ID remain available in an expandable definition list.

### Review tabs

The Merge Request has four tabs.

**Overview** explains the outcome in plain language. It shows readiness, semantic change cards, unresolved decisions, validation, deterministic Merge Proof, and declared consumer evidence.

**Schema diff** compares the target branch with the proposed result. It shows object-level change cards and a synchronized SQL diff. The target is always the before state.

**Schema Studio** shows the shared ancestor, target, source, and proposed result. The default view focuses on the proposed result and highlights how it differs from the target.

**Migration SQL** shows read-only SQL from the pinned target revision to the proposed result. The tab is unavailable until the proposal has no unresolved conflicts and produces a valid snapshot.

### Readiness order

The Overview presents information in this order:

1. outcome summary;
2. unresolved decisions;
3. changes that merge automatically;
4. schema validation;
5. deterministic proof and dependency paths;
6. declared consumer evidence;
7. final action.

The user sees the decision before the implementation evidence.

### Conflict resolution

Each conflict card states:

- what the source changed;
- what the target changed;
- why both changes cannot apply automatically;
- the affected objects and dependency path;
- the allowed resolutions.

Resolution labels use branch names and plain outcomes. Base, Left, and Right appear only in expanded technical evidence.

Every resolution triggers full proposal analysis. **Merge schema** remains disabled until the proposal has zero unresolved conflicts, zero validation errors, a complete full-schema rendering, and migration SQL from the target.

### Declared consumer evidence

Declared applications remain outside the semantic dependency graph and merge-readiness gate. The panel uses the heading **Declared consumers that need review** and states that the list can be stale or incomplete.

Doppler never claims that an application will break. Missing declarations never prove that no application uses an object.

### Finalization

The confirmation dialog states the exact result:

- create one two-parent revision;
- advance the target branch;
- leave the source branch unchanged;
- preserve the merge request and proof as review history.

The primary action reads **Merge schema**. Doppler does not use **Deploy** because version one does not connect to a live database.

## Supporting views

### Branch history

Branch history shows a compact revision graph beside revision messages. It distinguishes ordinary one-parent revisions from two-parent merge revisions. Selecting a revision opens its full schema, parent diff, evidence, and export actions.

### Compare branches

**Compare branches** remains a secondary read-only tool. It accepts two endpoints and explains the comparison basis. It does not create a merge proposal until the user chooses a source and a target.

### Schema Studio

Schema Studio is a visual explanation of schema state. It is never the canonical editor.

Workbench mode shows the branch-head schema and working candidate. Merge-request mode can show the shared ancestor, target, source, and proposed result. Both modes use the same object selection, dependency focus, zoom, and semantic color system.

## Interaction states

### Project states

- Empty project
- Imported project with only the default branch
- Active working branch
- Open merge requests
- Import error with zero saved data

### Workbench states

- Clean branch
- Valid working changes
- Invalid SQL
- Unsupported SQL
- Invalid schema
- Unresolved identity question
- Out-of-date working buffer
- Revision creation in progress
- Revision created

### Merge-request states

- Draft
- Checking
- Ready
- Conflicts
- Invalid proposed schema
- Out of date
- Merging
- Merged

Loading states preserve the page layout. Empty states explain the next available action. Error states retain the user's SQL and review context.

## Visual language

### Direction

The interface uses a light, compact developer-tool aesthetic. It borrows the density and hierarchy of GitHub and code editors without copying their product chrome. It keeps the restrained Geist foundation from the prior design.

The interface must not use gradients, glass effects, decorative blobs, oversized marketing headings, floating cards, excessive pills, or ornamental schema graphics.

### Color

Version one uses one light theme:

| Role | Value | Use |
| --- | --- | --- |
| Canvas | `#F7F7F5` | Page background |
| Surface | `#FFFFFF` | Editor and panels |
| Primary text | `#111318` | Headings and body text |
| Secondary text | `#667085` | Metadata |
| Border | `#D9DDE4` | Pane and control boundaries |
| Accent | `#2563EB` | Selection, links, and pinned information |
| Success | `#067647` | Valid and merged states |
| Warning | `#B54708` | Unresolved and out-of-date states |
| Danger | `#B42318` | Conflicts, removals, and blocking errors |

Added SQL uses a pale green background. Removed SQL uses a pale red background. Changed SQL uses a pale blue background. Color always appears with a label, icon, or text marker.

### Typography

Doppler uses Geist Sans for interface copy and Geist Mono for SQL, object addresses, branch names in compact metadata, and revision IDs.

- Page titles use 20 to 24 pixels.
- Panel titles use 12 to 14 pixels with medium weight.
- Body and control text use 13 to 14 pixels.
- Metadata uses 12 pixels.
- The SQL editor uses 13 pixels with a 1.55 line height.

The interface uses sentence case. It does not use all-caps headings except compact editor section labels.

### Shape and spacing

The spacing scale is 4, 8, 12, 16, 24, and 32 pixels. Dense lists use 32 to 36 pixel rows. Main controls use 32 or 36 pixel heights.

Controls use a 6 pixel radius. Panels use an 8 pixel radius only when they float above the canvas. Adjacent workbench panes meet at straight borders. Status pills use a full radius.

Shadows appear only on dialogs, menus, and temporary overlays. Persistent panels use borders, not elevation.

### Icons and actions

Icons use one 1.5 pixel stroke family. Important actions include text labels. Emoji do not appear in product UI.

Each surface has one visually dominant action. Destructive actions use danger styling only in confirmation contexts. Disabled actions show their blocker in nearby text.

### Motion

Hover and focus transitions last 120 milliseconds. Pane and disclosure transitions last 160 milliseconds. Motion uses standard ease-out timing and respects reduced-motion preferences.

The interface does not animate code changes, graph layout, success celebrations, or loading placeholders for decoration.

## Responsive behavior

Desktop widths at or above 1180 pixels show the full three-pane workbench.

At tablet widths, the explorer becomes a drawer and the inspector becomes a resizable side sheet. The editor remains visible.

At mobile widths, Project Home and Merge Request remain fully usable. The workbench becomes a single-pane sequence with **Explorer**, **Editor**, and **Inspector** tabs. The editor uses the full viewport. Desktop is the primary authoring environment, but mobile never overflows horizontally outside code and comparison regions that intentionally scroll.

## Accessibility and keyboard behavior

- Every action is reachable by keyboard.
- Focus remains visible against every surface.
- Pane resizing has keyboard controls and accessible labels.
- Tabs, trees, dialogs, and menus follow their standard ARIA interaction patterns.
- Status never depends on color alone.
- The editor exposes diagnostics to assistive technology.
- New diagnostics and merge-analysis results use a polite live region.
- Escape closes temporary overlays and never discards SQL.
- Confirmation dialogs return focus to the action that opened them.

## Domain and persistence changes

This design requires product-model changes. A visual-only rewrite cannot provide the approved workflow.

The workspace must add:

- a working buffer keyed by branch and pinned to `baseRevisionId`;
- full-schema SQL parsing during editing without partial persistence;
- candidate-snapshot validation;
- explicit identity pairings for free-form renames;
- semantic working-change derivation;
- revision creation from a validated candidate snapshot;
- directional merge-request fields for source and target;
- stale-proposal detection when either pinned head moves;
- target advancement during merge finalization;
- source preservation after finalization.

The semantic merge engine remains symmetric. Direction belongs to workspace orchestration and history finalization.

The implementation must migrate or replace the current result-branch finalization contract. It must not relabel a newly created result branch as the target.

## Evidence boundary

Doppler proves semantic PostgreSQL schema behavior within its supported SQL subset. It does not prove live migration safety, application runtime compatibility, production rollout safety, or complete consumer coverage.

The interface keeps these claims separate:

- **Schema valid** means the proposed full snapshot passes Doppler's schema validation.
- **Merge ready** means semantic conflicts and required generation gates pass.
- **Declared consumer review** means user-provided application references intersect affected schema objects.
- **Migration SQL generated** means Doppler rendered deterministic SQL for a supported transition.

None of these states means that Doppler deployed a database change.

## Non-goals

Version one does not add:

- live database connections or deployment;
- accounts, collaboration, comments, or remote repositories;
- a terminal or general-purpose IDE;
- editable migration files;
- multi-file schema projects;
- drag-to-edit Schema Studio;
- automatic identity guesses for ambiguous renames;
- complete application-impact discovery;
- rebase, cherry-pick, tags, or history rewriting.

## Acceptance criteria

### First-use comprehension

A new user can identify the current project, source branch, target branch, working changes, and next action without opening a menu. The UI never leads with generated IDs.

### Editing

A user can edit valid supported SQL, inspect semantic changes, open the derived Schema Studio view, review generated migration SQL, and create a revision without leaving the workbench.

Invalid or unsupported SQL remains in the working buffer and creates no revision. An ambiguous rename creates an identity question and no silent pairing.

### History

Creating a revision advances only the current source branch. Reloading the app preserves both valid and invalid working changes. Revision history shows one-parent and two-parent revisions clearly.

### Merge requests

A user can open `source -> target`, review the target-to-result semantic diff, inspect deterministic proof, resolve conflicts, and merge the schema. If either branch head moves, the proposal becomes out of date.

Merging creates a two-parent revision, advances the target branch, and leaves the source branch unchanged.

### Evidence

Declared consumer evidence remains visibly incomplete and never changes merge readiness. Generated migration SQL remains read-only. The interface never labels merge finalization as deployment.

### Visual quality

The three surfaces use the locked color, typography, spacing, density, border, and motion systems. The workbench reads as one continuous editing surface. It does not read as a collection of dashboard cards.

### Responsive and accessible behavior

Project Home, the workbench, and Merge Request have deliberate desktop, tablet, and mobile states. Keyboard navigation, visible focus, dialog focus return, reduced motion, and non-color status cues pass browser inspection.

## Implementation sequence

The implementation plan must order work by product contracts:

1. Add the working-buffer and identity-reconciliation domain model.
2. Add revision creation from canonical SQL.
3. Add directional merge requests and target advancement.
4. Build the shared product shell and visual tokens.
5. Build Project Home.
6. Build the Schema Workbench.
7. Build Merge Request and conflict resolution.
8. Integrate Schema Studio and generated migration SQL.
9. Verify full journeys, failure states, responsive behavior, and accessibility.

Each phase must preserve existing semantic-engine evidence or replace a changed contract with explicit tests.

## Locked decisions

This specification has no open product-design decisions. The written review can correct contradictions or missing constraints before implementation planning begins.
