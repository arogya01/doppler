import { useState } from "react";
import type { ObjectId, SchemaOperation, TableObject } from "../../semantic-engine";
import { supportedDataTypes } from "../../semantic-engine/model";

interface SchemaActionsProps {
  readonly table: TableObject | null;
  readonly blocked: boolean;
  readonly blockerText: string | null;
  readonly pending: boolean;
  readonly nextObjectId: () => ObjectId;
  readonly onApply: (operation: SchemaOperation) => void;
}

export function SchemaActions({
  table,
  blocked,
  blockerText,
  pending,
  nextObjectId,
  onApply,
}: SchemaActionsProps) {
  const [renameOpen, setRenameOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState(table?.name ?? "");
  const [columnName, setColumnName] = useState("");
  const [dataType, setDataType] = useState<(typeof supportedDataTypes)[number]>("text");
  const [nullable, setNullable] = useState(true);
  const disabled = blocked || pending || table === null;

  return (
    <div className="schema-actions">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="secondary-button"
          disabled={disabled}
          onClick={() => {
            if (!table) return;
            setNewName(table.name);
            setRenameOpen(true);
          }}
        >
          Rename table
        </button>
        <button
          type="button"
          className="secondary-button"
          disabled={disabled}
          onClick={() => {
            setColumnName("");
            setDataType("text");
            setNullable(true);
            setAddOpen(true);
          }}
        >
          Add column
        </button>
      </div>
      {blocked && blockerText ? (
        <p className="workbench-blocker-copy mt-2">{blockerText}</p>
      ) : null}

      {renameOpen && table ? (
        <dialog className="new-branch-dialog" open aria-labelledby="rename-table-title">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const name = newName.trim();
              if (!name) return;
              onApply({
                kind: "rename-object",
                objectId: table.id,
                name,
              });
              setRenameOpen(false);
            }}
          >
            <h2 id="rename-table-title" className="section-title">
              Rename table
            </h2>
            <label className="field-label mt-4 grid gap-2">
              New name
              <input
                className="field"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
              />
            </label>
            <div className="mt-5 flex gap-3">
              <button type="submit" className="primary-button" disabled={!newName.trim()}>
                Rename table
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setRenameOpen(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        </dialog>
      ) : null}

      {addOpen && table ? (
        <dialog className="new-branch-dialog" open aria-labelledby="add-column-title">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const name = columnName.trim();
              if (!name) return;
              onApply({
                kind: "add-column",
                tableId: table.id,
                column: {
                  id: nextObjectId(),
                  kind: "column",
                  namespace: table.namespace,
                  name,
                  parentId: table.id,
                  dataType,
                  nullable,
                  position: table.columnIds.length,
                },
              });
              setAddOpen(false);
            }}
          >
            <h2 id="add-column-title" className="section-title">
              Add column
            </h2>
            <label className="field-label mt-4 grid gap-2">
              Column name
              <input
                className="field"
                value={columnName}
                onChange={(event) => setColumnName(event.target.value)}
              />
            </label>
            <label className="field-label mt-4 grid gap-2">
              Type
              <select
                className="field"
                value={dataType}
                onChange={(event) =>
                  setDataType(event.target.value as (typeof supportedDataTypes)[number])
                }
              >
                {supportedDataTypes.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </label>
            <label className="field-label mt-4 flex items-center gap-2">
              <input
                type="checkbox"
                checked={nullable}
                onChange={(event) => setNullable(event.target.checked)}
              />
              Nullable
            </label>
            <div className="mt-5 flex gap-3">
              <button type="submit" className="primary-button" disabled={!columnName.trim()}>
                Add column
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setAddOpen(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        </dialog>
      ) : null}
    </div>
  );
}
