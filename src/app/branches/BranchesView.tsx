import { useState } from "react";
import type {
  ProposalSummary,
  WorkspaceView,
} from "../../project-workspace/commands";
import {
  objectAddress,
  supportedDataTypes,
  type DatabaseObject,
  type SupportedDataType,
  type ValidatedSchemaSnapshot,
} from "../../semantic-engine/model";
import type { BranchId, ObjectId, RevisionId } from "../../semantic-engine/ids";
import type { SchemaOperation } from "../../semantic-engine/operations";

type ProjectView = Extract<WorkspaceView, { kind: "project" }>;
type ProjectBranch = ProjectView["branches"][number];
type FinalizedProposal = Extract<ProposalSummary, { status: "finalized" }>;

interface ColumnEdit {
  readonly branchId: BranchId;
  readonly objectId: ObjectId;
  readonly dataType?: SupportedDataType;
  readonly nullable?: boolean;
}

interface BranchesViewProps {
  readonly view: ProjectView;
  readonly pending: boolean;
  readonly onCreateBranch: (name: string, fromRevisionId: RevisionId) => void;
  readonly onApplyOperation: (
    branchId: BranchId,
    operation: SchemaOperation,
  ) => void;
  readonly onCompare: (leftBranchId: BranchId, rightBranchId: BranchId) => void;
  readonly onOpenProposal: (proposal: ProjectView["proposals"][number]) => void;
  readonly onExportProject: () => void;
  readonly onExportSchema: (proposal: FinalizedProposal) => void;
  readonly onExportMigration: (
    proposal: FinalizedProposal,
    fromRevisionId: RevisionId,
  ) => void;
}

function objectLabel(
  snapshot: ValidatedSchemaSnapshot,
  object: DatabaseObject,
): string {
  const address = objectAddress(snapshot, object.id);
  return `${address.ok ? address.value.join(".") : object.id} · ${object.kind}`;
}

function objectsFor(branch: ProjectBranch): readonly DatabaseObject[] {
  return Object.values(branch.headSnapshot.objects).sort((left, right) => {
    const leftKey = `${left.namespace}\u0000${left.name}\u0000${left.id}`;
    const rightKey = `${right.namespace}\u0000${right.name}\u0000${right.id}`;
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });
}

function FinalizedExports({
  proposal,
  pending,
  onExportSchema,
  onExportMigration,
}: {
  readonly proposal: FinalizedProposal;
  readonly pending: boolean;
  readonly onExportSchema: (proposal: FinalizedProposal) => void;
  readonly onExportMigration: (
    proposal: FinalizedProposal,
    fromRevisionId: RevisionId,
  ) => void;
}) {
  const [sourceSide, setSourceSide] = useState<"left" | "right">("left");
  const fromRevisionId = sourceSide === "left"
    ? proposal.leftRevisionId
    : proposal.rightRevisionId;

  return (
    <div className="mt-4 flex flex-col gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-end">
      <button
        type="button"
        className="secondary-button"
        disabled={pending}
        onClick={() => onExportSchema(proposal)}
      >
        Export {proposal.resultBranchName} schema
      </button>
      <label className="grid gap-2 text-sm font-medium text-slate-700">
        Migration starting branch
        <select
          className="field"
          value={sourceSide}
          onChange={(event) => setSourceSide(event.target.value as "left" | "right")}
        >
          <option value="left">{proposal.leftBranchName}</option>
          <option value="right">{proposal.rightBranchName}</option>
        </select>
      </label>
      <button
        type="button"
        className="secondary-button"
        disabled={pending}
        onClick={() => onExportMigration(proposal, fromRevisionId)}
      >
        Export migration
      </button>
    </div>
  );
}

export function BranchesView({
  view,
  pending,
  onCreateBranch,
  onApplyOperation,
  onCompare,
  onOpenProposal,
  onExportProject,
  onExportSchema,
  onExportMigration,
}: BranchesViewProps) {
  const candidates = view.branches.filter(({ name }) => name !== "main");
  const defaults = candidates.length >= 2 ? candidates : view.branches;
  const [leftId, setLeftId] = useState<BranchId | "">(defaults[0]?.id ?? "");
  const [rightId, setRightId] = useState<BranchId | "">(defaults[1]?.id ?? "");
  const mainBranchId = view.branches.find(({ name }) => name === "main")?.id;
  const featurePairAvailable = candidates.length >= 2;
  const selectedLeft =
    featurePairAvailable && leftId === mainBranchId
      ? candidates[0]!.id
      : view.branches.some(({ id }) => id === leftId)
        ? leftId
        : (defaults[0]?.id ?? "");
  const selectedRight =
    featurePairAvailable &&
    (rightId === "" || rightId === mainBranchId || rightId === selectedLeft)
      ? (candidates.find(({ id }) => id !== selectedLeft)?.id ?? "")
      : view.branches.some(({ id }) => id === rightId)
        ? rightId
        : (defaults.find(({ id }) => id !== selectedLeft)?.id ?? "");
  const canCompare =
    selectedLeft.length > 0 &&
    selectedRight.length > 0 &&
    selectedLeft !== selectedRight;

  const [newBranchName, setNewBranchName] = useState("");
  const [fromBranchId, setFromBranchId] = useState<BranchId | "">(
    view.branches[0]?.id ?? "",
  );
  const sourceBranch =
    view.branches.find(({ id }) => id === fromBranchId) ?? view.branches[0];
  const [operationBranchName, setOperationBranchName] = useState(
    candidates[0]?.name ?? view.branches[0]?.name ?? "",
  );
  const operationBranch =
    view.branches.find(({ name }) => name === operationBranchName) ??
    candidates[0] ??
    view.branches[0];
  const availableObjects = operationBranch ? objectsFor(operationBranch) : [];
  const [objectId, setObjectId] = useState<ObjectId | "">(
    availableObjects[0]?.id ?? "",
  );
  const selectedObject =
    availableObjects.find(({ id }) => id === objectId) ?? availableObjects[0];
  const [operationKind, setOperationKind] = useState<
    "rename-object" | "change-column" | "remove-object"
  >("rename-object");
  const [newObjectName, setNewObjectName] = useState("");
  const [columnEdit, setColumnEdit] = useState<ColumnEdit | null>(null);
  const selectedColumn =
    selectedObject?.kind === "column" ? selectedObject : null;
  const activeColumnEdit =
    selectedColumn &&
    columnEdit !== null &&
    columnEdit.branchId === operationBranch?.id &&
    columnEdit.objectId === selectedColumn.id
      ? columnEdit
      : null;
  const dataType =
    activeColumnEdit?.dataType ?? selectedColumn?.dataType ?? "text";
  const nullable =
    activeColumnEdit?.nullable ?? selectedColumn?.nullable ?? false;
  const hasColumnEdit =
    activeColumnEdit?.dataType !== undefined ||
    activeColumnEdit?.nullable !== undefined;

  function updateColumnEdit(edit: Pick<ColumnEdit, "dataType" | "nullable">) {
    if (!operationBranch || !selectedColumn) return;
    setColumnEdit((current) => {
      const editsSelectedColumn =
        current?.branchId === operationBranch.id &&
        current.objectId === selectedColumn.id;
      return {
        ...(editsSelectedColumn
          ? current
          : { branchId: operationBranch.id, objectId: selectedColumn.id }),
        ...edit,
      };
    });
  }

  function submitOperation() {
    if (!operationBranch || !selectedObject) return;
    if (operationKind === "rename-object") {
      onApplyOperation(operationBranch.id, {
        kind: "rename-object",
        objectId: selectedObject.id,
        name: newObjectName,
      });
    } else if (operationKind === "change-column") {
      if (!activeColumnEdit) return;
      onApplyOperation(operationBranch.id, {
        kind: "change-column",
        objectId: selectedObject.id,
        ...(activeColumnEdit.dataType === undefined
          ? {}
          : { dataType: activeColumnEdit.dataType }),
        ...(activeColumnEdit.nullable === undefined
          ? {}
          : { nullable: activeColumnEdit.nullable }),
      });
      setColumnEdit(null);
    } else {
      onApplyOperation(operationBranch.id, {
        kind: "remove-object",
        objectId: selectedObject.id,
      });
    }
  }

  return (
    <section aria-labelledby="branches-heading" className="mx-auto w-full max-w-5xl">
      <p className="text-pretty text-sm font-semibold text-blue-700">Project</p>
      <div className="mt-3 flex flex-col gap-5 border-b border-slate-200 pb-8 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 id="branches-heading" className="text-balance text-3xl font-semibold sm:text-5xl">
            {view.name}
          </h1>
          <p className="mt-3 max-w-2xl text-pretty text-slate-600">
            Create branch intentions, apply guided object changes, then compare both sides from their shared base.
          </p>
        </div>
        <button type="button" className="secondary-button shrink-0" onClick={onExportProject} disabled={pending}>
          Export project backup
        </button>
      </div>

      <section aria-labelledby="create-branch-heading" className="mt-8">
        <h2 id="create-branch-heading" className="text-balance text-xl font-semibold">
          {view.branches.length === 1 ? "Create your first branch" : "Create a branch"}
        </h2>
        <form
          className="mt-4 grid gap-4 border-y border-slate-200 py-5 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            if (newBranchName.trim() && sourceBranch) {
              onCreateBranch(newBranchName.trim(), sourceBranch.headRevisionId);
              setNewBranchName("");
            }
          }}
        >
          <label className="grid gap-2 text-sm font-medium text-slate-700">
            New branch name
            <input className="field" value={newBranchName} onChange={(event) => setNewBranchName(event.target.value)} />
          </label>
          <label className="grid gap-2 text-sm font-medium text-slate-700">
            Starting branch
            <select className="field" value={sourceBranch?.id ?? ""} onChange={(event) => setFromBranchId(event.target.value as BranchId)}>
              {view.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </label>
          <button type="submit" className="primary-button" disabled={pending || !newBranchName.trim() || !sourceBranch}>
            Create branch
          </button>
        </form>
      </section>

      {view.branches.length > 1 && operationBranch ? (
        <section aria-labelledby="guided-change-heading" className="mt-10">
          <h2 id="guided-change-heading" className="text-balance text-xl font-semibold">Apply a guided change</h2>
          <form className="mt-4 grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2 sm:p-6" onSubmit={(event) => { event.preventDefault(); submitOperation(); }}>
            <label className="grid gap-2 text-sm font-medium text-slate-700">
              Change branch
              <select className="field" value={operationBranch.name} onChange={(event) => setOperationBranchName(event.target.value)}>
                {view.branches.map((branch) => <option key={branch.id} value={branch.name}>{branch.name}</option>)}
              </select>
            </label>
            <label className="grid gap-2 text-sm font-medium text-slate-700">
              Change type
              <select className="field" value={operationKind} onChange={(event) => setOperationKind(event.target.value as typeof operationKind)}>
                <option value="rename-object">Rename object</option>
                <option value="change-column">Change column</option>
                <option value="remove-object">Remove object</option>
              </select>
            </label>
            <label className="grid gap-2 text-sm font-medium text-slate-700 sm:col-span-2">
              Object to change
              <select className="field" value={selectedObject?.id ?? ""} onChange={(event) => setObjectId(event.target.value as ObjectId)}>
                {availableObjects.map((object) => <option key={object.id} value={object.id}>{objectLabel(operationBranch.headSnapshot, object)}</option>)}
              </select>
            </label>
            {operationKind === "rename-object" ? (
              <label className="grid gap-2 text-sm font-medium text-slate-700 sm:col-span-2">
                New object name
                <input className="field" value={newObjectName} onChange={(event) => setNewObjectName(event.target.value)} />
              </label>
            ) : null}
            {operationKind === "change-column" ? (
              <>
                <label className="grid gap-2 text-sm font-medium text-slate-700">
                  Data type
                  <select className="field" value={dataType} onChange={(event) => updateColumnEdit({ dataType: event.target.value as SupportedDataType })}>
                    {supportedDataTypes.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>
                <label className="flex items-center gap-3 self-end pb-3 text-sm font-medium text-slate-700">
                  <input type="checkbox" checked={nullable} onChange={(event) => updateColumnEdit({ nullable: event.target.checked })} />
                  Nullable
                </label>
              </>
            ) : null}
            <div className="sm:col-span-2">
              <button
                type="submit"
                className="primary-button"
                disabled={pending || !selectedObject || (operationKind === "rename-object" && !newObjectName.trim()) || (operationKind === "change-column" && (!selectedColumn || !hasColumnEdit))}
              >
                Apply change
              </button>
              {operationKind === "change-column" && selectedObject?.kind !== "column" ? (
                <p className="mt-2 text-pretty text-sm text-amber-800">Choose a column for this change.</p>
              ) : null}
            </div>
          </form>
        </section>
      ) : null}

      {view.branches.length > 1 ? (
        <form
          className="mt-10 grid gap-5 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-[1fr_auto_1fr] sm:items-end sm:p-7"
          onSubmit={(event) => {
            event.preventDefault();
            if (canCompare) onCompare(selectedLeft as BranchId, selectedRight as BranchId);
          }}
        >
          <label className="grid gap-2 text-sm font-medium text-slate-700">
            Left branch
            <select className="field" value={selectedLeft} onChange={(event) => setLeftId(event.target.value as BranchId)}>
              {view.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </label>
          <span aria-hidden="true" className="hidden pb-3 text-slate-400 sm:block">+</span>
          <label className="grid gap-2 text-sm font-medium text-slate-700">
            Right branch
            <select className="field" value={selectedRight} onChange={(event) => setRightId(event.target.value as BranchId)}>
              {view.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </label>
          <div className="sm:col-span-3">
            <button type="submit" className="primary-button" disabled={!canCompare || pending}>Compare branches</button>
            {!canCompare ? <p className="mt-2 text-pretty text-sm text-amber-800">Choose two different branches.</p> : null}
          </div>
        </form>
      ) : null}

      {view.proposals.length > 0 ? (
        <section aria-labelledby="saved-reviews" className="mt-10">
          <h2 id="saved-reviews" className="text-balance text-xl font-semibold">Pinned reviews</h2>
          <ul className="mt-4 divide-y divide-slate-200 border-y border-slate-200">
            {view.proposals.map((proposal) => (
              <li key={proposal.id} className="py-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-medium">{proposal.leftBranchName} + {proposal.rightBranchName}</p>
                    <p className="mt-1 text-pretty text-sm text-slate-600">
                      {proposal.status === "finalized" ? `Finalized as ${proposal.resultBranchName}` : proposal.ready ? "Ready to finalize" : `${proposal.unresolvedConflictCount ?? "Unknown"} decisions remain`}
                    </p>
                  </div>
                  {proposal.status === "draft" ? (
                    <button type="button" className="secondary-button shrink-0" disabled={pending} onClick={() => onOpenProposal(proposal)}>Resume review</button>
                  ) : null}
                </div>
                {proposal.status === "finalized" ? (
                  <FinalizedExports proposal={proposal} pending={pending} onExportSchema={onExportSchema} onExportMigration={onExportMigration} />
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );
}
