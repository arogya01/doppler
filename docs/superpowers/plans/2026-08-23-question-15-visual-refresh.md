# Question 15 Visual Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the dense Question 15 explainer with a calm, responsive editorial diagram that teaches Doppler's hybrid revision-history model at a glance.

**Architecture:** Keep the artifact as one dependency-free HTML document. Use semantic HTML and CSS Grid for the history diagram, switching to a vertical timeline on narrow screens; retain the existing recommendation and confirmation question without adding JavaScript.

**Tech Stack:** HTML5, CSS, browser-native responsive layout

---

### Task 1: Rebuild the explainer hierarchy

**Files:**
- Modify: `design-notes/question-15-history-model.html`

- [x] **Step 1: Replace the visual system**

Use a light stone background, ink text, and one blue accent. Remove gradients, glow effects, emoji, purple accents, repeated card grids, and the oversized dark-theme presentation styling. Establish a restrained type scale with a maximum content width of 1080px and body copy no wider than 680px.

- [x] **Step 2: Replace the history graphic**

Build one semantic `figure` containing four revision nodes: Base `R1`, branch revisions `R2` and `R3`, and merge revision `R4`. Use CSS Grid and border-based connectors on desktop. Below 760px, present the same nodes as an ordered vertical timeline with no minimum width and no horizontal overflow.

- [x] **Step 3: Reduce the supporting explanation**

Keep exactly three short vocabulary items—Branch, Revision, and Operation—followed by a compact recommendation comparing the hybrid model with the two rejected alternatives. Retain the final question asking whether to lock the history model.

### Task 2: Verify the artifact

**Files:**
- Test: `design-notes/question-15-history-model.html`

- [x] **Step 1: Check structural requirements**

Run:

```bash
rg -n "linear-gradient|radial-gradient|purple|violet|emoji|min-width|overflow-x" design-notes/question-15-history-model.html
```

Expected: no output for forbidden visual treatments or horizontal-layout hacks.

- [x] **Step 2: Check required teaching content**

Run:

```bash
rg -n "Branch|Revision|Operation|R1|R2|R3|R4|immutable|materialized" design-notes/question-15-history-model.html
```

Expected: matches for every required concept and revision label.

- [x] **Step 3: Inspect desktop and mobile rendering**

Open the local file at desktop width and at approximately 390px width. Confirm that the branch split and merge are visually legible, no content clips or scrolls sideways, and the diagram remains the dominant element.

Automated inspection is blocked because the browser security policy does not permit agent access to local `file://` pages. This step requires a manual refresh and visual check in the already-open tab.

The user accepted the refreshed page in the open browser tab on 2026-08-23.

- [x] **Step 4: Record repository limitation**

Do not attempt a commit: `/Users/arogyabichpuria/Documents/side-quests/doppler` is not currently a Git repository. Report the modified artifact and verification results directly.
