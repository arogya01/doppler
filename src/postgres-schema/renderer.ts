import {
  buildDependencyGraph,
  objectAddress,
  validateSchemaSnapshot,
  type ColumnObject,
  type DatabaseObject,
  type ForeignKeyObject,
  type IndexObject,
  type ObjectId,
  type SchemaSnapshot,
  type SemanticProblem,
  type SupportedDataType,
  type TableObject,
  type ValidatedSchemaSnapshot,
} from "../semantic-engine";

export interface UnsupportedRenderingProblem {
  readonly kind: "unsupported-rendering";
  readonly reason: string;
  readonly objectIds: readonly ObjectId[];
}

export type RenderSnapshotProblem =
  | SemanticProblem
  | UnsupportedRenderingProblem;

export type RenderSnapshotResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly problems: readonly RenderSnapshotProblem[] };

const typeSql: Readonly<Record<SupportedDataType, string>> = {
  integer: "INTEGER",
  bigint: "BIGINT",
  text: "TEXT",
  boolean: "BOOLEAN",
  uuid: "UUID",
  date: "DATE",
  timestamp: "TIMESTAMP WITHOUT TIME ZONE",
  timestamptz: "TIMESTAMP WITH TIME ZONE",
};

const kindRank: Readonly<Record<DatabaseObject["kind"], number>> = {
  table: 0,
  column: 1,
  "primary-key": 2,
  "unique-constraint": 3,
  "foreign-key": 4,
  index: 5,
};

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function qualified(namespace: string, name: string): string {
  return `${quoteIdentifier(namespace)}.${quoteIdentifier(name)}`;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareAddresses(
  left: readonly string[],
  right: readonly string[],
): number {
  const shared = Math.min(left.length, right.length);
  for (let index = 0; index < shared; index += 1) {
    const compared = compareText(left[index]!, right[index]!);
    if (compared !== 0) return compared;
  }
  return left.length - right.length;
}

function objectComparator(snapshot: ValidatedSchemaSnapshot) {
  return (left: DatabaseObject, right: DatabaseObject): number => {
    const namespaceOrder = compareText(left.namespace, right.namespace);
    if (namespaceOrder !== 0) return namespaceOrder;

    const rankOrder = kindRank[left.kind] - kindRank[right.kind];
    if (rankOrder !== 0) return rankOrder;

    const leftAddress = objectAddress(snapshot, left.id);
    const rightAddress = objectAddress(snapshot, right.id);
    if (!leftAddress.ok || !rightAddress.ok) {
      return compareText(left.id, right.id);
    }
    return (
      compareAddresses(leftAddress.value, rightAddress.value) ||
      compareText(left.id, right.id)
    );
  };
}

function objectsOfKind<Kind extends DatabaseObject["kind"]>(
  snapshot: ValidatedSchemaSnapshot,
  kind: Kind,
): Extract<DatabaseObject, { readonly kind: Kind }>[] {
  return Object.values(snapshot.objects).filter(
    (object): object is Extract<DatabaseObject, { readonly kind: Kind }> =>
      object.kind === kind,
  );
}

function tableOrder(
  snapshot: ValidatedSchemaSnapshot,
):
  | { readonly ok: true; readonly tables: readonly TableObject[] }
  | { readonly ok: false; readonly problem: UnsupportedRenderingProblem } {
  const compareObjects = objectComparator(snapshot);
  const tables = objectsOfKind(snapshot, "table").sort(compareObjects);
  const dependencies = new Map<ObjectId, Set<ObjectId>>(
    tables.map((table) => [table.id, new Set<ObjectId>()]),
  );
  const dependents = new Map<ObjectId, Set<ObjectId>>(
    tables.map((table) => [table.id, new Set<ObjectId>()]),
  );

  for (const foreignKey of objectsOfKind(snapshot, "foreign-key")) {
    if (foreignKey.parentId === foreignKey.referencedTableId) continue;
    dependencies.get(foreignKey.parentId)!.add(foreignKey.referencedTableId);
    dependents.get(foreignKey.referencedTableId)!.add(foreignKey.parentId);
  }

  const tableById = new Map(tables.map((table) => [table.id, table]));
  const ready = tables
    .filter((table) => dependencies.get(table.id)!.size === 0)
    .sort(compareObjects);
  const ordered: TableObject[] = [];

  while (ready.length > 0) {
    const table = ready.shift()!;
    ordered.push(table);
    for (const dependentId of dependents.get(table.id) ?? []) {
      const remaining = dependencies.get(dependentId)!;
      remaining.delete(table.id);
      if (remaining.size === 0) {
        ready.push(tableById.get(dependentId)!);
        ready.sort(compareObjects);
      }
    }
  }

  if (ordered.length !== tables.length) {
    const objectIds = tables
      .filter((table) => dependencies.get(table.id)!.size > 0)
      .sort(compareObjects)
      .map((table) => table.id);
    return {
      ok: false,
      problem: {
        kind: "unsupported-rendering",
        reason: "cyclic-table-reference",
        objectIds,
      },
    };
  }

  return { ok: true, tables: ordered };
}

function columnNames(
  snapshot: ValidatedSchemaSnapshot,
  columnIds: readonly ObjectId[],
): string {
  return columnIds
    .map((columnId) => {
      const column = snapshot.objects[columnId];
      if (!column || column.kind !== "column") {
        throw new Error("Validated constraints must reference columns");
      }
      return quoteIdentifier(column.name);
    })
    .join(", ");
}

export function renderColumnDefinition(column: ColumnObject): string {
  return `${quoteIdentifier(column.name)} ${typeSql[column.dataType]}${
    column.nullable ? "" : " NOT NULL"
  }`;
}

export function renderConstraintDefinition(
  snapshot: ValidatedSchemaSnapshot,
  constraint: Exclude<
    DatabaseObject,
    TableObject | ColumnObject | IndexObject
  >,
): string {
  const prefix = `CONSTRAINT ${quoteIdentifier(constraint.name)}`;
  const localColumns = columnNames(snapshot, constraint.columnIds);
  if (constraint.kind === "primary-key") {
    return `${prefix} PRIMARY KEY (${localColumns})`;
  }
  if (constraint.kind === "unique-constraint") {
    return `${prefix} UNIQUE (${localColumns})`;
  }

  const referencedTable = snapshot.objects[constraint.referencedTableId];
  if (!referencedTable || referencedTable.kind !== "table") {
    throw new Error("Validated foreign keys must reference a table");
  }
  return `${prefix} FOREIGN KEY (${localColumns}) REFERENCES ${qualified(
    referencedTable.namespace,
    referencedTable.name,
  )} (${columnNames(snapshot, constraint.referencedColumnIds)})`;
}

export function renderTableCreation(
  snapshot: ValidatedSchemaSnapshot,
  table: TableObject,
  includeForeignKeys = true,
): string {
  const compareObjects = objectComparator(snapshot);
  const columns = table.columnIds.map((columnId) => {
    const column = snapshot.objects[columnId];
    if (!column || column.kind !== "column") {
      throw new Error("Validated tables must own columns");
    }
    return column;
  });
  const constraints = Object.values(snapshot.objects)
    .filter(
      (object): object is Exclude<
        DatabaseObject,
        TableObject | ColumnObject | IndexObject
      > =>
        (object.kind === "primary-key" ||
          object.kind === "unique-constraint" ||
          object.kind === "foreign-key") &&
        object.parentId === table.id &&
        (includeForeignKeys || object.kind !== "foreign-key"),
    )
    .sort(compareObjects);
  const lines = [
    ...columns.map(renderColumnDefinition),
    ...constraints.map((constraint) =>
      renderConstraintDefinition(snapshot, constraint),
    ),
  ];
  return `CREATE TABLE ${qualified(table.namespace, table.name)} (\n${lines
    .map((line) => `  ${line}`)
    .join(",\n")}\n);`;
}

export function renderIndexCreation(
  snapshot: ValidatedSchemaSnapshot,
  index: IndexObject,
): string {
  const table = snapshot.objects[index.parentId];
  if (!table || table.kind !== "table") {
    throw new Error("Validated indexes must belong to tables");
  }
  return `CREATE ${index.unique ? "UNIQUE " : ""}INDEX ${quoteIdentifier(
    index.name,
  )}\n  ON ${qualified(table.namespace, table.name)} (${columnNames(
    snapshot,
    index.columnIds,
  )});`;
}

export function renderSnapshot(snapshot: SchemaSnapshot): RenderSnapshotResult {
  const validated = validateSchemaSnapshot(snapshot);
  if (!validated.ok) return validated;

  // SQL emission relies on the same complete dependency contract as merge and
  // validation. This also prevents partial output for a semantic cycle.
  const graph = buildDependencyGraph(validated.value);
  if (!graph.ok) return graph;
  const graphOrder = graph.value.creationOrder();
  if (!graphOrder.ok) return graphOrder;

  const orderedTables = tableOrder(validated.value);
  if (!orderedTables.ok) {
    return { ok: false, problems: [orderedTables.problem] };
  }

  const compareObjects = objectComparator(validated.value);
  const statements = [
    ...orderedTables.tables.map((table) =>
      renderTableCreation(validated.value, table),
    ),
    ...objectsOfKind(validated.value, "index")
      .sort(compareObjects)
      .map((index) => renderIndexCreation(validated.value, index)),
  ];

  return {
    ok: true,
    value: statements.length === 0 ? "" : `${statements.join("\n\n")}\n`,
  };
}

export function renderForeignKeyAddition(
  snapshot: ValidatedSchemaSnapshot,
  foreignKey: ForeignKeyObject,
): string {
  const owner = snapshot.objects[foreignKey.parentId];
  if (!owner || owner.kind !== "table") {
    throw new Error("Validated foreign keys must belong to tables");
  }
  return `ALTER TABLE ${qualified(owner.namespace, owner.name)}\n  ADD ${renderConstraintDefinition(
    snapshot,
    foreignKey,
  )};`;
}

export { quoteIdentifier, qualified, typeSql };
