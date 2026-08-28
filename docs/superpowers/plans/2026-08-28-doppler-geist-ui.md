# Doppler Geist UI implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the approved Geist-based Doppler interface with a conflict-first demo and an evidence-safe declared-consumer panel.

**Architecture:** Keep semantic Merge Proof unchanged. Add a typed consumer-evidence input at workspace orchestration, intersect it with proof object identities, and pass the result into the review view. Recompose the existing React view around shared Geist styling and native controls.

**Tech Stack:** React 19, TypeScript, Tailwind CSS 4, Vitest, Testing Library, Playwright, official `geist` font package.

---

### Task 1: Add the declared-consumer read model

**Files:**
- Create: `src/consumer-impact/model.ts`
- Modify: `src/project-workspace/commands.ts`
- Modify: `src/project-workspace/workspace.ts`
- Test: `src/project-workspace/workspace.test.ts`

- [ ] **Step 1: Write a failing workspace test**

Create a consumer inventory with one declaration targeting an object in the selected proof and one targeting another project. Assert that the review view returns only the matching declaration under a discriminated `consumerEvidence` field and that `view.ready` is unchanged.

- [ ] **Step 2: Verify the test is red**

Run `pnpm test src/project-workspace/workspace.test.ts`. Expect TypeScript or assertion failure because `consumerEvidence` and the inventory input do not exist.

- [ ] **Step 3: Implement the smallest typed boundary**

Define `ConsumerEvidence` as `{ kind: "unavailable" } | { kind: "declared"; coverage: "incomplete"; consumers: readonly DeclaredConsumer[] }`. Add stable consumer IDs, project IDs, target `ObjectId`s, a source discriminant, and `lastVerifiedAt`. Accept the inventory in `CreateProjectWorkspaceInput`, intersect declaration targets with `analysis.proofs.flatMap(proof => proof.objectIds)`, and populate only the review view.

- [ ] **Step 4: Verify green**

Run `pnpm test src/project-workspace/workspace.test.ts`. Expect all workspace tests to pass.

### Task 2: Make the demo expose a real decision

**Files:**
- Modify: `src/fixtures/commerce-project.ts`
- Create: `src/fixtures/commerce-consumers.ts`
- Modify: `src/main.tsx`
- Test: `src/fixtures/proof-scenarios.test.ts`
- Test: `src/app/App.test.tsx`

- [ ] **Step 1: Write the failing demo expectation**

Assert that loading the demo, comparing `checkout` and `reporting`, and analyzing the merge yields one unresolved `drop-versus-new-dependency` proof. Assert that the review includes the two declared consumers but does not use them when calculating readiness.

- [ ] **Step 2: Verify the test is red**

Run `pnpm test src/app/App.test.tsx`. Expect the existing automatic demo to contradict the new unresolved-decision expectation.

- [ ] **Step 3: Replace the demo branch intentions**

Change the left revision to remove `public.orders.status` and the right revision to add `orders_status_idx` over that column. Rename the branches to `checkout` and `reporting`. Add Checkout API and Reporting worker declarations that target the status column, then inject the inventory when creating the browser workspace.

- [ ] **Step 4: Verify green**

Run `pnpm test src/app/App.test.tsx src/fixtures/proof-scenarios.test.ts`. Expect the new demo expectation and existing semantic fixtures to pass.

### Task 3: Build the Geist shell and merge review

**Files:**
- Create: `src/app/AppHeader.tsx`
- Create: `src/app/merge-review/ConsumerEvidence.tsx`
- Modify: `src/app/App.tsx`
- Modify: `src/app/merge-review/MergeReviewView.tsx`
- Modify: `src/app/merge-review/ChangeCard.tsx`
- Modify: `src/app/merge-review/ProofDetails.tsx`
- Modify: `src/app/merge-review/SnapshotOutline.tsx`
- Modify: `src/app/styles.css`
- Modify: `src/main.tsx`
- Test: `src/app/App.test.tsx`

- [ ] **Step 1: Write failing interface tests**

Assert that the unresolved review exposes a `Declared consumers` region, the phrase `Application evidence, not Merge Proof`, and `Coverage is incomplete`. Assert that `Finalize merge` is disabled until a resolution command completes. Assert that the finalization dialog has native dialog semantics and retains the `Result branch name` label.

- [ ] **Step 2: Verify the tests are red**

Run `pnpm test src/app/App.test.tsx`. Expect missing consumer region and dialog assertions.

- [ ] **Step 3: Install and import Geist**

Run `pnpm add geist`. Import `geist/font/sans.css` and `geist/font/mono.css` before the app stylesheet in `src/main.tsx`.

- [ ] **Step 4: Implement the shared shell and styling**

Add an `AppHeader` that reads the current project name from `WorkspaceView`. Replace the stone/blue main wrapper with the Geist page shell. Define reusable button, field, panel, badge, note, and fixed-gate styles in `styles.css`, using borders instead of decorative shadows and no broad letter-spacing overrides.

- [ ] **Step 5: Recompose the merge review**

Use Candidate 2's queue/detail layout. Put branch intentions and the amber consequence before the proof disclosure. Render three explicit resolution controls. Render `ProofDetails` and `ConsumerEvidence` as solid and dashed sibling cards. Use a native `dialog` for finalization and keep the primary action in a safe-area-aware fixed gate.

- [ ] **Step 6: Verify green**

Run `pnpm test src/app/App.test.tsx`. Expect all interface tests to pass with no accessibility-role ambiguity.

### Task 4: Carry the Geist language through the full journey

**Files:**
- Modify: `src/app/import/ImportView.tsx`
- Modify: `src/app/projects/ProjectListView.tsx`
- Modify: `src/app/branches/BranchesView.tsx`
- Modify: `src/app/compare/CompareView.tsx`
- Modify: `src/app/export/ExportView.tsx`
- Modify: `src/app/ProblemPanel.tsx`

- [ ] **Step 1: Apply the shared hierarchy without changing behavior**

Use the same page width, compact heading scale, neutral panels, black primary actions, metadata definition lists, and monospace identifiers. Preserve all existing labels that automated tests and assistive technology use.

- [ ] **Step 2: Run focused interface tests**

Run `pnpm test src/app/App.test.tsx`. Expect every current workflow test to pass.

### Task 5: Prove the real journey

**Files:**
- Modify: `e2e/evaluator-journey.spec.ts`

- [ ] **Step 1: Update the end-to-end expectation first**

Change the desktop demo journey to expect one decision, expand its proof, choose `Use reporting branch`, finalize as `commerce-merged`, and verify the canonical export. Keep the mobile no-overflow assertion and require the consumer coverage warning to be visible.

- [ ] **Step 2: Verify end-to-end red**

Run `pnpm test:e2e`. Expect the old automatic-demo path or old labels to fail until the UI and fixture changes are present.

- [ ] **Step 3: Run the complete automated gate**

Run `pnpm check` and `pnpm test:e2e`. Expect both commands to exit 0.

- [ ] **Step 4: Inspect the running app**

Open the local app in the in-app browser. Complete the demo journey on desktop, inspect the unresolved and resolved states, then switch to 390px and check that the document has no horizontal overflow and the fixed gate does not cover the selected decision.

