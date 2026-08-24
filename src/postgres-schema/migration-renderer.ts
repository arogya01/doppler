import {
  buildDependencyGraph,
  type ColumnObject,
  type DatabaseObject,
  type ObjectId,
  type SemanticChange,
  type SemanticDiff,
  type SemanticProblem,
  type ValidatedSchemaSnapshot,
} from "../semantic-engine";
import {
  qualified,
  quoteIdentifier,
  renderColumnDefinition,
  renderConstraintDefinition,
  renderForeignKeyAddition,
  renderIndexCreation,
  renderTableCreation,
  typeSql,
  type UnsupportedRenderingProblem,
} from "./renderer";

export type MigrationRenderingProblem =
  | SemanticProblem
  | UnsupportedRenderingProblem;

export type RenderMigrationResult =
  | { readonly ok: true; readonly value: string }
  | {
      readonly ok: false;
      readonly problems: readonly MigrationRenderingProblem[];
    };

function objectAt(
  snapshot: ValidatedSchemaSnapshot,
  objectId: ObjectId,
): DatabaseObject {
  const object = snapshot.objects[objectId];
  if (!object) throw new Error("SemanticDiff must refer to its snapshots");
  return object;
}

function ownerTable(
  snapshot: ValidatedSchemaSnapshot,
  object: Exclude<DatabaseObject, { readonly kind: "table" }>,
) {
  const table = objectAt(snapshot, object.parentId);
  if (table.kind !== "table") {
    throw new Error("Validated owned objects must belong to tables");
  }
  return table;
}

function unsupported(
  reason: string,
  objectId: ObjectId,
): UnsupportedRenderingProblem {
  return { kind: "unsupported-rendering", reason, objectIds: [objectId] };
}

function renderRename(
  diff: SemanticDiff,
  change: Extract<SemanticChange, { readonly kind: "renamed" }>,
): string {
  const target = objectAt(diff.target, change.objectId);
  const base = objectAt(diff.base, change.objectId);
  const oldName = change.from.at(-1)!;
  if (target.kind === "table") {
    return `ALTER TABLE ${qualified(base.namespace, oldName)}\n  RENAME TO ${quoteIdentifier(target.name)};`;
  }
  if (target.kind === "index") {
    return `ALTER INDEX ${qualified(base.namespace, oldName)}\n  RENAME TO ${quoteIdentifier(target.name)};`;
  }
  const targetOwner = ownerTable(diff.target, target);
  if (base.kind === "table") {
    throw new Error("SemanticDiff must preserve an identity's object kind");
  }
  const baseOwner = ownerTable(diff.base, base);
  if (target.kind === "column") {
    return `ALTER TABLE ${qualified(baseOwner.namespace, targetOwner.name)}\n  RENAME COLUMN ${quoteIdentifier(oldName)} TO ${quoteIdentifier(target.name)};`;
  }
  return `ALTER TABLE ${qualified(baseOwner.namespace, targetOwner.name)}\n  RENAME CONSTRAINT ${quoteIdentifier(oldName)} TO ${quoteIdentifier(target.name)};`;
}

function renderDrop(
  snapshot: ValidatedSchemaSnapshot,
  object: DatabaseObject,
): string {
  if (object.kind === "table") {
    return `DROP TABLE ${qualified(object.namespace, object.name)};`;
  }
  if (object.kind === "index") {
    return `DROP INDEX ${qualified(object.namespace, object.name)};`;
  }
  const owner = ownerTable(snapshot, object);
  if (object.kind === "column") {
    return `ALTER TABLE ${qualified(owner.namespace, owner.name)}\n  DROP COLUMN ${quoteIdentifier(object.name)};`;
  }
  return `ALTER TABLE ${qualified(owner.namespace, owner.name)}\n  DROP CONSTRAINT ${quoteIdentifier(object.name)};`;
}

function renderAdd(
  snapshot: ValidatedSchemaSnapshot,
  object: DatabaseObject,
): string {
  if (object.kind === "table") {
    return renderTableCreation(snapshot, object, false);
  }
  if (object.kind === "index") {
    return renderIndexCreation(snapshot, object);
  }
  const owner = ownerTable(snapshot, object);
  if (object.kind === "column") {
    return `ALTER TABLE ${qualified(owner.namespace, owner.name)}\n  ADD COLUMN ${renderColumnDefinition(object)};`;
  }
  if (object.kind === "foreign-key") {
    return renderForeignKeyAddition(snapshot, object);
  }
  return `ALTER TABLE ${qualified(owner.namespace, owner.name)}\n  ADD ${renderConstraintDefinition(snapshot, object)};`;
}

function sameIds(left: readonly ObjectId[], right: readonly ObjectId[]): boolean {
  return left.length === right.length && left.every((id) => right.includes(id));
}

function preservesSharedColumnOrder(
  diff: SemanticDiff,
  column: ColumnObject,
): boolean {
  const baseColumn = objectAt(diff.base, column.id);
  if (baseColumn.kind !== "column") return false;
  const baseOwner = objectAt(diff.base, baseColumn.parentId);
  const targetOwner = objectAt(diff.target, column.parentId);
  if (baseOwner.kind !== "table" || targetOwner.kind !== "table") return false;
  const shared = new Set(
    baseOwner.columnIds.filter((columnId) =>
      targetOwner.columnIds.includes(columnId),
    ),
  );
  const baseShared = baseOwner.columnIds.filter((columnId) =>
    shared.has(columnId),
  );
  const targetShared = targetOwner.columnIds.filter((columnId) =>
    shared.has(columnId),
  );
  return (
    baseShared.length === targetShared.length &&
    baseShared.every((columnId, index) => columnId === targetShared[index])
  );
}

function renderColumnProperty(
  snapshot: ValidatedSchemaSnapshot,
  column: ColumnObject,
  change: Extract<SemanticChange, { readonly kind: "property-changed" }>,
): string | UnsupportedRenderingProblem | undefined {
  const owner = ownerTable(snapshot, column);
  const prefix = `ALTER TABLE ${qualified(owner.namespace, owner.name)}\n  ALTER COLUMN ${quoteIdentifier(column.name)}`;
  if (change.property === "dataType") {
    return `${prefix} TYPE ${typeSql[column.dataType]};`;
  }
  if (change.property === "nullable") {
    return `${prefix} ${column.nullable ? "DROP" : "SET"} NOT NULL;`;
  }
  if (change.property === "namespace") return undefined;
  if (change.property === "position") {
    return unsupported("column-position-change", column.id);
  }
  return unsupported(`column-${change.property}-change`, column.id);
}

function rankByOrder(order: readonly ObjectId[]): ReadonlyMap<ObjectId, number> {
  return new Map(order.map((objectId, index) => [objectId, index]));
}

function compareByRank(ranks: ReadonlyMap<ObjectId, number>) {
  return (left: SemanticChange, right: SemanticChange): number =>
    (ranks.get(left.objectId) ?? Number.MAX_SAFE_INTEGER) -
      (ranks.get(right.objectId) ?? Number.MAX_SAFE_INTEGER) ||
    (left.objectId < right.objectId
      ? -1
      : left.objectId > right.objectId
        ? 1
        : 0);
}

export function renderMigration(diff: SemanticDiff): RenderMigrationResult {
  const baseGraph = buildDependencyGraph(diff.base);
  if (!baseGraph.ok) return baseGraph;
  const targetGraph = buildDependencyGraph(diff.target);
  if (!targetGraph.ok) return targetGraph;
  const removalOrder = baseGraph.value.removalOrder();
  if (!removalOrder.ok) return removalOrder;
  const creationOrder = targetGraph.value.creationOrder();
  if (!creationOrder.ok) return creationOrder;

  const renames = diff.changes.filter(
    (change): change is Extract<SemanticChange, { readonly kind: "renamed" }> =>
      change.kind === "renamed",
  );
  const properties = diff.changes.filter(
    (
      change,
    ): change is Extract<
      SemanticChange,
      { readonly kind: "property-changed" }
    > =>
      change.kind === "property-changed",
  );
  const additions = diff.changes
    .filter(
      (change): change is Extract<SemanticChange, { readonly kind: "added" }> =>
        change.kind === "added",
    )
    .sort(compareByRank(rankByOrder(creationOrder.value)));
  const removals = diff.changes
    .filter(
      (change): change is Extract<SemanticChange, { readonly kind: "removed" }> =>
        change.kind === "removed",
    )
    .sort(compareByRank(rankByOrder(removalOrder.value)));
  const addedTables = new Set(
    additions
      .filter((change) => change.objectKind === "table")
      .map((change) => change.objectId),
  );
  const removedTables = new Set(
    removals
      .filter((change) => change.objectKind === "table")
      .map((change) => change.objectId),
  );
  const recreated = new Set<ObjectId>();
  const problems: UnsupportedRenderingProblem[] = [];
  const statements: string[] = renames.map((change) =>
    renderRename(diff, change),
  );

  for (const change of properties) {
    const target = objectAt(diff.target, change.objectId);
    const base = objectAt(diff.base, change.objectId);
    if (target.kind === "column") {
      if (
        change.property === "position" &&
        preservesSharedColumnOrder(diff, target)
      ) {
        continue;
      }
      const rendered = renderColumnProperty(diff.target, target, change);
      if (typeof rendered === "string") statements.push(rendered);
      else if (rendered) problems.push(rendered);
      continue;
    }
    if (target.kind === "table") {
      if (change.property === "columnIds") {
        if (
          Array.isArray(change.before) &&
          Array.isArray(change.after) &&
          sameIds(
            change.before as readonly ObjectId[],
            change.after as readonly ObjectId[],
          )
        ) {
          problems.push(unsupported("table-column-order-change", target.id));
        }
        continue;
      }
      if (change.property === "namespace") {
        statements.push(
          `ALTER TABLE ${qualified(base.namespace, target.name)}\n  SET SCHEMA ${quoteIdentifier(target.namespace)};`,
        );
      } else {
        problems.push(unsupported(`table-${change.property}-change`, target.id));
      }
      continue;
    }
    if (change.property === "namespace") continue;
    if (recreated.has(target.id)) continue;
    if (
      target.kind === "index" ||
      target.kind === "primary-key" ||
      target.kind === "unique-constraint" ||
      target.kind === "foreign-key"
    ) {
      statements.push(renderDrop(diff.base, base), renderAdd(diff.target, target));
      recreated.add(target.id);
      continue;
    }
  }

  for (const change of removals) {
    const object = change.base;
    if (object.kind !== "table" && removedTables.has(object.parentId)) continue;
    statements.push(renderDrop(diff.base, object));
  }

  for (const change of additions) {
    const object = change.target;
    if (
      object.kind !== "table" &&
      object.kind !== "index" &&
      object.kind !== "foreign-key" &&
      addedTables.has(object.parentId)
    ) {
      continue;
    }
    statements.push(renderAdd(diff.target, object));
  }

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    value: statements.length === 0 ? "" : `${statements.join("\n\n")}\n`,
  };
}
