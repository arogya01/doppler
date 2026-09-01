import { useRef, useState } from "react";
import type { WorkspaceCommand, WorkspaceView } from "../../project-workspace/commands";
import {
  mergeRequestStatusLabel,
  type MergeRequestUiStatus,
} from "../../project-workspace/merge-request-status";
import {
  objectAddress,
  type ConflictResolution,
  type MergeProof,
  type ObjectId,
  type RevisionId,
  type SchemaSnapshot,
  type ValidatedSchemaSnapshot,
} from "../../semantic-engine";
import { ConsumerEvidence } from "../merge-review/ConsumerEvidence";
import { ProofDetails } from "../merge-review/ProofDetails";
import { GeneratedMigrationSql } from "../schema-studio/GeneratedMigration";
import { SchemaStudio } from "../schema-studio/SchemaStudio";
import { SchemaDiffView } from "./SchemaDiffView";

interface MergeRequestViewProps {
  readonly view: Extract<WorkspaceView, { kind: "merge-request" }>;
  readonly pending: boolean;
  readonly pendingKind?: WorkspaceCommand["kind"] | null;
  readonly onResolve: (resolution: ConflictResolution) => void;
  readonly onRefresh: () => void;
  readonly onFinalize: (message: string) => void;
  readonly onExportSchema?: (revisionId: RevisionId) => void;
  readonly onExportMigration?: (fromRevisionId: RevisionId, toRevisionId: RevisionId) => void;
}

function displayedStatus(
  status: MergeRequestUiStatus,
  pending: boolean,
  pendingKind: WorkspaceCommand["kind"] | null | undefined,
): MergeRequestUiStatus {
  if (status === "merged") return "merged";
  if (pending && pendingKind === "finalize-merge") return "merging";
  if (pending) return "checking";
  return status;
}

function outcomeSummary(
  status: MergeRequestUiStatus,
  ready: boolean,
  unresolvedCount: number,
): string {
  switch (status) {
    case "merged":
      return "The target branch now contains the merged schema.";
    case "draft":
      return "This merge request is still a draft.";
    case "checking":
    case "merging":
      return "Doppler is checking the proposal.";
    case "out-of-date":
      return "The proposal is out of date.";
    case "invalid-proposed-schema":
      return "The proposed schema is invalid.";
    case "ready":
      return "The proposed result is ready to merge.";
    case "conflicts":
      return ready
        ? "The proposed result is ready to merge."
        : `${unresolvedCount} ${unresolvedCount === 1 ? "decision" : "decisions"} ${unresolvedCount === 1 ? "needs" : "need"} you`;
  }
}

const tabs = ["Overview", "Schema diff", "Schema Studio", "Migration SQL"] as const;
type MergeRequestTab = (typeof tabs)[number];
type MergeRequestTabSelection =
  | {
      readonly tab: Exclude<MergeRequestTab, "Migration SQL">;
    }
  | {
      readonly tab: "Migration SQL";
      readonly proposal: Extract<WorkspaceView, { kind: "merge-request" }>["proposal"];
    };

function intentSummary(facts: MergeProof["leftIntent"]): string {
  return facts.length > 0
    ? facts.map(({ summary }) => summary).join(" ")
    : "No change recorded.";
}

function addressFor(
  objectId: ObjectId,
  snapshots: readonly SchemaSnapshot[],
): string {
  for (const snapshot of snapshots) {
    const addressed = objectAddress(snapshot as ValidatedSchemaSnapshot, objectId);
    if (addressed.ok) return addressed.value.join(".");
    const object = snapshot.objects[objectId];
    if (object) return `${object.namespace}.${object.name}`;
  }
  return objectId;
}

export function MergeRequestView({
  view,
  pending,
  pendingKind = null,
  onResolve,
  onRefresh,
  onFinalize,
  onExportSchema,
  onExportMigration,
}: MergeRequestViewProps) {
  const targetName = view.targetBranchName;
  const sourceName = view.sourceBranchName;
  const [tabSelection, setTabSelection] = useState<MergeRequestTabSelection>({
    tab: "Overview",
  });
  const [selectedObjectId, setSelectedObjectId] = useState<ObjectId | null>(null);
  const defaultMessage = `Merge ${sourceName} into ${targetName}`;
  const [revisionMessage, setRevisionMessage] = useState(defaultMessage);
  const finalizeDialogRef = useRef<HTMLDialogElement>(null);
  const mergeButtonRef = useRef<HTMLButtonElement>(null);
  const status = displayedStatus(view.status, pending, pendingKind);
  const schemaValid = view.proposal.validation.every((entry) => entry.ok);
  const unresolved = view.proposal.proofs.filter((proof) => proof.status === "unresolved");
  const automatic = view.proposal.changeCards.filter((card) => card.status === "automatic");
  const selectedProof =
    unresolved[0] ??
    view.proposal.proofs.find((proof) => proof.status === "resolved") ??
    view.proposal.proofs[0];
  const migrationUnavailable = view.migrationSql === null;
  const tab =
    tabSelection.tab === "Migration SQL" &&
    (migrationUnavailable || tabSelection.proposal !== view.proposal)
      ? "Overview"
      : tabSelection.tab;
  const canMerge = view.ready && !pending && status !== "merged";

  const openFinalizeDialog = () => {
    const dialog = finalizeDialogRef.current;
    if (!dialog || !canMerge) return;
    setRevisionMessage(defaultMessage);
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
      return;
    }
    dialog.setAttribute("open", "");
  };

  const closeFinalizeDialog = () => {
    const dialog = finalizeDialogRef.current;
    if (!dialog) return;
    if (typeof dialog.close === "function") {
      dialog.close();
    } else {
      dialog.removeAttribute("open");
    }
    mergeButtonRef.current?.focus();
  };

  return (
    <section
      aria-labelledby="merge-request-heading"
      className="merge-review"
      aria-busy={pending && status !== "merged"}
    >
      <header className="review-heading">
        <div>
          <p className="section-label">{sourceName} {"->"} {targetName}</p>
          <div className="review-title-row">
            <h1 id="merge-request-heading">{view.title}</h1>
            <span className={view.ready && !pending ? "badge badge-resolved" : "badge badge-unresolved"}>
              {mergeRequestStatusLabel(status)}
            </span>
          </div>
          <p className="review-subtitle">
            <span>{sourceName}: {view.sourceHeadMessage}</span>
            {" · "}
            <span>{targetName}: {view.targetHeadMessage}</span>
          </p>
        </div>
        {status === "out-of-date" ? (
          <button
            type="button"
            className="secondary-button"
            disabled={pending}
            onClick={onRefresh}
          >
            Refresh proposal
          </button>
        ) : null}
        <details className="revision-pins">
          <summary>Revision pins</summary>
          <dl aria-label="Revision pins" className="revision-list">
            <div>
              <dt>{sourceName}</dt>
              <dd className="font-mono">{view.sourceRevisionId}</dd>
            </div>
            <div>
              <dt>{targetName}</dt>
              <dd className="font-mono">{view.targetRevisionId}</dd>
            </div>
            <div>
              <dt>Shared ancestor</dt>
              <dd className="font-mono">{view.baseRevisionId}</dd>
            </div>
          </dl>
        </details>
      </header>

      <div className="workbench-tablist" role="tablist" aria-label="Merge request">
        {tabs.map((item) => (
          <button
            key={item}
            type="button"
            className="workbench-tab"
            role="tab"
            id={`merge-tab-${item}`}
            aria-selected={tab === item}
            disabled={item === "Migration SQL" && migrationUnavailable}
            onClick={() => {
              if (item === "Migration SQL") {
                if (migrationUnavailable) return;
                setTabSelection({ tab: item, proposal: view.proposal });
                return;
              }
              setTabSelection({ tab: item });
            }}
          >
            {item}
          </button>
        ))}
      </div>

      {tab === "Overview" ? (
        <div
          role="tabpanel"
          aria-label="Overview"
          aria-labelledby="merge-tab-Overview"
          className="merge-overview"
        >
          <section>
            <h2>Outcome</h2>
            <p>
              {outcomeSummary(status, view.ready && !pending, unresolved.length)}
            </p>
            <p>
              {view.ready
                ? "The proposed schema can advance the target branch. Doppler does not deploy a database."
                : "Resolve every decision and pass validation before merging. Doppler does not deploy a database."}
            </p>
            <ul className="evidence-badges" aria-label="Evidence states">
              <li>
                <span className={schemaValid ? "badge badge-resolved" : "badge badge-unresolved"}>
                  {schemaValid ? "Schema valid" : "Needs attention"}
                </span>
              </li>
              <li>
                <span className={canMerge ? "badge badge-resolved" : "badge badge-unresolved"}>
                  {canMerge ? "Merge ready" : "Merge blocked"}
                </span>
              </li>
              <li>
                <span className="badge">Declared consumer review</span>
              </li>
              <li>
                <span className={!migrationUnavailable && view.ready ? "badge badge-resolved" : "badge badge-unresolved"}>
                  {!migrationUnavailable && view.ready
                    ? "Migration SQL generated"
                    : "Migration SQL unavailable"}
                </span>
              </li>
            </ul>
          </section>

          <section>
            <h2>Unresolved decisions</h2>
            {unresolved.length === 0 ? (
              <p>No unresolved decisions.</p>
            ) : (
              unresolved.map((proof) => {
                const conflict = view.conflicts.find(
                  (entry) => entry.proofKey === proof.proofKey,
                );
                if (!conflict) return null;
                return (
                  <article key={proof.proofKey} className="decision-card" aria-labelledby={`conflict-${proof.proofKey}`}>
                    <h3 id={`conflict-${proof.proofKey}`}>{proof.conclusion}</h3>
                    <p>
                      What {sourceName} changed: {intentSummary(proof.rightIntent)}
                    </p>
                    <p>
                      What {targetName} changed: {intentSummary(proof.leftIntent)}
                    </p>
                    <p>
                      These changes cannot apply automatically. {proof.rule.summary}
                    </p>
                    <p>
                      Affected objects:{" "}
                      {proof.objectIds
                        .map((objectId) =>
                          addressFor(objectId, [
                            view.proposal.proposedSnapshot,
                            view.proposal.left,
                            view.proposal.right,
                            view.proposal.base,
                          ]),
                        )
                        .join(", ")}
                    </p>
                    {proof.dependencyPath && proof.dependencyPath.length > 0 ? (
                      <p className="font-mono">
                        Dependency path: {proof.dependencyPath.join(" → ")}
                      </p>
                    ) : null}
                    <div className="resolution-group" role="group" aria-label="Resolve conflict">
                      <button
                        type="button"
                        className="resolution-button"
                        aria-label={`Use ${targetName} branch`}
                        disabled={pending}
                        onClick={() =>
                          onResolve({ kind: "use-left", conflictId: conflict.id })
                        }
                      >
                        <strong>Use {targetName} branch</strong>
                        <span>Keep the {targetName} intention.</span>
                      </button>
                      <button
                        type="button"
                        className="resolution-button"
                        aria-label={`Use ${sourceName} branch`}
                        disabled={pending}
                        onClick={() =>
                          onResolve({ kind: "use-right", conflictId: conflict.id })
                        }
                      >
                        <strong>Use {sourceName} branch</strong>
                        <span>Keep the {sourceName} intention.</span>
                      </button>
                      <button
                        type="button"
                        className="resolution-button"
                        aria-label="Keep shared ancestor"
                        disabled={pending}
                        onClick={() =>
                          onResolve({ kind: "keep-base", conflictId: conflict.id })
                        }
                      >
                        <strong>Keep shared ancestor</strong>
                        <span>Use the shared ancestor for this decision.</span>
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </section>

          <section>
            <h2>Auto-merged changes</h2>
            {automatic.length === 0 ? (
              <p>No changes merge automatically.</p>
            ) : (
              <ul>
                {automatic.map((card) => (
                  <li key={card.key}>{card.summary}</li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h2>Schema validation</h2>
            <ul>
              {view.proposal.validation.map((entry) => (
                <li key={entry.code}>
                  {entry.ok ? "Passed" : "Failed"} · {entry.code}
                </li>
              ))}
            </ul>
          </section>

          {selectedProof ? (
            <ProofDetails
              proof={selectedProof}
              leftName={targetName}
              rightName={sourceName}
            />
          ) : null}

          <ConsumerEvidence
            evidence={view.consumerEvidence}
            proofObjectIds={selectedProof?.objectIds ?? []}
          />

          <section>
            <h2>Merge schema</h2>
            <p>
              {canMerge
                ? "Create a two-parent revision and advance the target branch."
                : "Merge schema stays disabled until conflicts, validation, full-schema rendering, and target migration SQL all pass."}
            </p>
          </section>
        </div>
      ) : null}

      {tab === "Schema diff" ? (
        <div role="tabpanel" aria-labelledby="merge-tab-Schema diff">
          <SchemaDiffView
            targetName={targetName}
            targetSnapshot={view.proposal.left}
            proposedSnapshot={view.proposal.proposedSnapshot}
            diff={view.targetToResultDiff}
            selectedObjectId={selectedObjectId}
            onSelectObject={setSelectedObjectId}
          />
        </div>
      ) : null}

      {tab === "Schema Studio" ? (
        <div role="tabpanel" aria-labelledby="merge-tab-Schema Studio">
          <SchemaStudio
            mode="merge-review"
            base={view.proposal.base}
            target={view.proposal.left}
            source={view.proposal.right}
            result={view.proposal.proposedSnapshot}
            changes={view.targetToResultDiff?.changes ?? []}
            selectedObjectId={selectedObjectId}
            onSelectObject={setSelectedObjectId}
          />
        </div>
      ) : null}

      {tab === "Migration SQL" ? (
        <div role="tabpanel" aria-labelledby="merge-tab-Migration SQL">
          {migrationUnavailable && !view.migrationBlocker ? (
            <p>
              Migration SQL is unavailable until conflicts are resolved and the proposed schema validates.
            </p>
          ) : (
            <GeneratedMigrationSql
              sql={view.migrationSql}
              blocker={view.migrationBlocker}
              selectedObjectId={selectedObjectId}
              snapshots={[view.proposal.proposedSnapshot, view.proposal.left]}
            />
          )}
        </div>
      ) : null}

      <footer className="finalization-gate" aria-label="Merge schema">
        <div className="finalization-gate-inner">
          <div>
            <strong>{canMerge ? "Ready to merge" : "Merge blocked"}</strong>
            <span>
              {canMerge
                ? "All decisions are recorded and validation passes."
                : "Resolve every decision and pass validation before merging."}
            </span>
          </div>
          {status === "merged" && view.finalizedRevisionId ? (
            <div className="flex items-center gap-2">
              {onExportSchema ? (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={pending}
                  onClick={() => {
                    const revisionId = view.finalizedRevisionId;
                    if (revisionId) onExportSchema(revisionId);
                  }}
                >
                  Export schema
                </button>
              ) : null}
              {onExportMigration ? (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={pending}
                  onClick={() => {
                    const revisionId = view.finalizedRevisionId;
                    if (revisionId) onExportMigration(view.targetRevisionId, revisionId);
                  }}
                >
                  Export migration
                </button>
              ) : null}
            </div>
          ) : (
            <button
              ref={mergeButtonRef}
              type="button"
              className="primary-button"
              disabled={!canMerge}
              onClick={openFinalizeDialog}
            >
              Merge schema
            </button>
          )}
        </div>
      </footer>

      <dialog
        ref={finalizeDialogRef}
        className="finalize-dialog"
        aria-labelledby="finalize-dialog-heading"
        aria-describedby="finalize-dialog-description"
      >
        <form
          method="dialog"
          onSubmit={(event) => {
            event.preventDefault();
            if (revisionMessage.trim().length === 0 || pending || !canMerge) return;
            closeFinalizeDialog();
            onFinalize(revisionMessage.trim());
          }}
        >
          <div className="dialog-heading">
            <h2 id="finalize-dialog-heading">Merge schema</h2>
            <p id="finalize-dialog-description">
              This confirmation does not deploy a database. It records the merge in local history.
            </p>
          </div>
          <ul>
            <li>create one two-parent revision</li>
            <li>advance {targetName}</li>
            <li>leave {sourceName} unchanged</li>
            <li>preserve this merge request and proof as review history</li>
          </ul>
          <label>
            Revision message
            <input
              className="field"
              value={revisionMessage}
              onChange={(event) => setRevisionMessage(event.target.value)}
              autoComplete="off"
              required
            />
          </label>
          <div className="dialog-actions">
            <button type="button" className="secondary-button" onClick={closeFinalizeDialog}>
              Cancel
            </button>
            <button
              type="submit"
              className="primary-button"
              disabled={revisionMessage.trim().length === 0 || pending}
            >
              Merge schema
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
