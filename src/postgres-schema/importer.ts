import {
  objectId,
  validateSchemaSnapshot,
  type DatabaseObject,
  type InvalidSchemaInvariantProblem,
  type ObjectId,
  type SchemaSnapshot,
  type SemanticProblem,
  type ValidatedSchemaSnapshot,
} from "../semantic-engine";
import {
  evaluatePostgresEligibility,
  type EligiblePostgresSchema,
  type NormalizedColumn,
  type NormalizedConstraint,
  type NormalizedIndex,
  type NormalizedSchemaObject,
  type NormalizedTable,
  type UnsupportedConstructProblem,
} from "./eligibility";
import { parsePostgresSql, type SqlSyntaxProblem } from "./parser";

export type ImportSqlProblem =
  | SqlSyntaxProblem
  | UnsupportedConstructProblem
  | {
      readonly kind: "invalid-imported-schema";
      readonly problems: readonly SemanticProblem[];
    };

export interface ImportSqlInput {
  readonly sql: string;
  readonly nextId: () => ObjectId;
}

export interface ImportedPostgresSchema {
  readonly snapshot: ValidatedSchemaSnapshot;
}

export type ImportSqlResult =
  | { readonly ok: true; readonly value: ImportedPostgresSchema }
  | { readonly ok: false; readonly problems: readonly ImportSqlProblem[] };

function tableKey(namespace: string, name: string): string {
  return JSON.stringify([namespace, name]);
}

function columnKey(namespace: string, table: string, column: string): string {
  return JSON.stringify([namespace, table, column]);
}

type NormalizedForeignKey = Extract<
  NormalizedConstraint,
  { readonly kind: "foreign-key" }
>;

function foreignKeyTableKey(constraint: NormalizedForeignKey): string {
  return tableKey(
    constraint.referencedNamespace,
    constraint.referencedTableName,
  );
}

function unresolvedId(
  kind: "table" | "column",
  key: string,
  allocatedIds: ReadonlySet<ObjectId>,
): ObjectId {
  let candidate = objectId(`unresolved:${kind}:${key}`);
  while (allocatedIds.has(candidate)) {
    candidate = objectId(`${candidate}#`);
  }
  return candidate;
}

interface AllocatedSchemaIds {
  readonly allocatedIds: ReadonlySet<ObjectId>;
  readonly tableIds: ReadonlyMap<string, ObjectId>;
  readonly columnIds: ReadonlyMap<string, ObjectId>;
  readonly tableObjectIds: ReadonlyMap<NormalizedTable, ObjectId>;
  readonly columnObjectIds: ReadonlyMap<NormalizedColumn, ObjectId>;
  readonly constraintObjectIds: ReadonlyMap<NormalizedConstraint, ObjectId>;
  readonly indexObjectIds: ReadonlyMap<NormalizedIndex, ObjectId>;
}

function allocateSchemaIds(
  schema: EligiblePostgresSchema,
  nextId: () => ObjectId,
):
  | { readonly ok: true; readonly value: AllocatedSchemaIds }
  | {
      readonly ok: false;
      readonly problem: SemanticProblem;
    } {
  const tableIds = new Map<string, ObjectId>();
  const columnIds = new Map<string, ObjectId>();
  const tableObjectIds = new Map<NormalizedTable, ObjectId>();
  const columnObjectIds = new Map<NormalizedColumn, ObjectId>();
  const constraintObjectIds = new Map<NormalizedConstraint, ObjectId>();
  const indexObjectIds = new Map<NormalizedIndex, ObjectId>();
  const allocatedIds = new Set<ObjectId>();
  const allocateId = ():
    | { readonly ok: true; readonly value: ObjectId }
    | { readonly ok: false; readonly problem: SemanticProblem } => {
    const id = nextId();
    if (allocatedIds.has(id)) {
      return {
        ok: false,
        problem: { kind: "duplicate-object-identity", objectId: id },
      };
    }
    allocatedIds.add(id);
    return { ok: true, value: id };
  };

  for (const statement of schema.statements) {
    if (statement.kind === "index") {
      const allocated = allocateId();
      if (!allocated.ok) return allocated;
      indexObjectIds.set(statement, allocated.value);
      continue;
    }

    const allocatedTable = allocateId();
    if (!allocatedTable.ok) return allocatedTable;
    const tableId = allocatedTable.value;
    tableObjectIds.set(statement, tableId);
    tableIds.set(tableKey(statement.namespace, statement.name), tableId);
    for (const column of statement.columns) {
      const allocatedColumn = allocateId();
      if (!allocatedColumn.ok) return allocatedColumn;
      const columnId = allocatedColumn.value;
      columnObjectIds.set(column, columnId);
      columnIds.set(
        columnKey(statement.namespace, statement.name, column.name),
        columnId,
      );
    }
    for (const constraint of statement.constraints) {
      const allocatedConstraint = allocateId();
      if (!allocatedConstraint.ok) return allocatedConstraint;
      constraintObjectIds.set(constraint, allocatedConstraint.value);
    }
  }

  return {
    ok: true,
    value: {
      allocatedIds,
      tableIds,
      columnIds,
      tableObjectIds,
      columnObjectIds,
      constraintObjectIds,
      indexObjectIds,
    },
  };
}

function idForSchemaObject(
  object: NormalizedSchemaObject,
  ids: AllocatedSchemaIds,
): ObjectId {
  if (object.kind === "table") {
    return ids.tableObjectIds.get(object)!;
  }
  if (object.kind === "index") {
    return ids.indexObjectIds.get(object)!;
  }
  return ids.constraintObjectIds.get(object)!;
}

function schemaInvariantProblems(
  schema: EligiblePostgresSchema,
  ids: AllocatedSchemaIds,
): readonly InvalidSchemaInvariantProblem[] {
  return schema.invariants.map((invariant) => ({
    kind: "invalid-schema-invariant",
    rule: invariant.rule,
    objectIds: invariant.objects.map((object) => idForSchemaObject(object, ids)),
  }));
}

function assembleSnapshot(
  schema: EligiblePostgresSchema,
  ids: AllocatedSchemaIds,
): SchemaSnapshot {
  const objects = Object.create(null) as Record<ObjectId, DatabaseObject>;
  const {
    allocatedIds,
    tableIds,
    columnIds,
    tableObjectIds,
    columnObjectIds,
    constraintObjectIds,
    indexObjectIds,
  } = ids;

  for (const statement of schema.statements) {
    if (statement.kind === "table") {
      const parentId = tableObjectIds.get(statement)!;
      const statementColumnIds = statement.columns.map(
        (column) => columnObjectIds.get(column)!,
      );
      objects[parentId] = {
        id: parentId,
        kind: "table",
        namespace: statement.namespace,
        name: statement.name,
        columnIds: statementColumnIds,
      };
      for (const [position, column] of statement.columns.entries()) {
        const columnId = statementColumnIds[position]!;
        objects[columnId] = {
          id: columnId,
          kind: "column",
          namespace: statement.namespace,
          name: column.name,
          parentId,
          dataType: column.dataType,
          nullable: column.nullable,
          position,
        };
      }
      for (const constraint of statement.constraints) {
        const id = constraintObjectIds.get(constraint)!;
        const common = {
          id,
          namespace: statement.namespace,
          name: constraint.name,
          parentId,
          columnIds: constraint.columnNames.map(
            (name) =>
              columnIds.get(
                columnKey(statement.namespace, statement.name, name),
              ) ??
              unresolvedId(
                "column",
                columnKey(statement.namespace, statement.name, name),
                allocatedIds,
              ),
          ),
        };
        objects[id] =
          constraint.kind === "foreign-key"
            ? {
                ...common,
                kind: "foreign-key",
                referencedTableId:
                  tableIds.get(foreignKeyTableKey(constraint)) ??
                  unresolvedId(
                    "table",
                    foreignKeyTableKey(constraint),
                    allocatedIds,
                  ),
                referencedColumnIds: referencedColumnNames(
                  constraint,
                  schema,
                ).map(
                  (name) =>
                    columnIds.get(
                      columnKey(
                        constraint.referencedNamespace,
                        constraint.referencedTableName,
                        name,
                      ),
                    ) ??
                    unresolvedId(
                      "column",
                      columnKey(
                        constraint.referencedNamespace,
                        constraint.referencedTableName,
                        name,
                      ),
                      allocatedIds,
                    ),
                ),
              }
            : { ...common, kind: constraint.kind };
      }
      continue;
    }

    const parentKey = tableKey(statement.namespace, statement.tableName);
    const parentId =
      tableIds.get(parentKey) ??
      unresolvedId("table", parentKey, allocatedIds);
    const id = indexObjectIds.get(statement)!;
    objects[id] = {
      id,
      kind: "index",
      namespace: statement.namespace,
      name: statement.name,
      parentId,
      columnIds: statement.columnNames.map(
        (name) =>
          columnIds.get(
            columnKey(statement.namespace, statement.tableName, name),
          ) ??
          unresolvedId(
            "column",
            columnKey(statement.namespace, statement.tableName, name),
            allocatedIds,
          ),
      ),
      unique: statement.unique,
    };
  }

  return { formatVersion: 1, objects };
}

function referencedColumnNames(
  constraint: NormalizedForeignKey,
  schema: EligiblePostgresSchema,
): readonly string[] {
  return (
    schema.referencedColumnNames.get(constraint) ??
    constraint.referencedColumnNames
  );
}

export async function importSql(input: ImportSqlInput): Promise<ImportSqlResult> {
  const parsed = await parsePostgresSql(input.sql);
  if (!parsed.ok) {
    return { ok: false, problems: [parsed.problem] };
  }

  const eligible = evaluatePostgresEligibility(parsed.value);
  if (!eligible.ok) {
    return { ok: false, problems: eligible.problems };
  }

  const allocated = allocateSchemaIds(eligible.value, input.nextId);
  if (!allocated.ok) {
    return {
      ok: false,
      problems: [
        { kind: "invalid-imported-schema", problems: [allocated.problem] },
      ],
    };
  }

  const invariantProblems = schemaInvariantProblems(
    eligible.value,
    allocated.value,
  );
  if (invariantProblems.length > 0) {
    return {
      ok: false,
      problems: [
        { kind: "invalid-imported-schema", problems: invariantProblems },
      ],
    };
  }

  const validated = validateSchemaSnapshot(
    assembleSnapshot(eligible.value, allocated.value),
  );
  return validated.ok
    ? { ok: true, value: { snapshot: validated.value } }
    : {
        ok: false,
        problems: [
          { kind: "invalid-imported-schema", problems: validated.problems },
        ],
      };
}
