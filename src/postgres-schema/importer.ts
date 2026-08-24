import {
  objectId,
  validateSchemaSnapshot,
  type DatabaseObject,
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

function referencedColumnNames(
  constraint: NormalizedForeignKey,
  tableDefinitions: ReadonlyMap<string, NormalizedTable>,
): readonly string[] {
  if (constraint.referencedColumnNames.length > 0) {
    return constraint.referencedColumnNames;
  }

  const primaryKeys = (
    tableDefinitions.get(foreignKeyTableKey(constraint))?.constraints ?? []
  ).filter((candidate) => candidate.kind === "primary-key");
  return primaryKeys.length === 1 ? primaryKeys[0]!.columnNames : [];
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

function assembleSnapshot(
  schema: EligiblePostgresSchema,
  nextId: () => ObjectId,
): SchemaSnapshot {
  const objects: Record<ObjectId, DatabaseObject> = {};
  const tableIds = new Map<string, ObjectId>();
  const tableDefinitions = new Map<string, NormalizedTable>();
  const columnIds = new Map<string, ObjectId>();
  const tableObjectIds = new Map<NormalizedTable, ObjectId>();
  const columnObjectIds = new Map<NormalizedColumn, ObjectId>();
  const constraintObjectIds = new Map<NormalizedConstraint, ObjectId>();
  const indexObjectIds = new Map<NormalizedIndex, ObjectId>();
  const allocatedIds = new Set<ObjectId>();
  const allocateId = (): ObjectId => {
    const id = nextId();
    allocatedIds.add(id);
    return id;
  };

  for (const statement of schema.statements) {
    if (statement.kind === "index") {
      indexObjectIds.set(statement, allocateId());
      continue;
    }

    const tableId = allocateId();
    tableObjectIds.set(statement, tableId);
    tableIds.set(tableKey(statement.namespace, statement.name), tableId);
    tableDefinitions.set(
      tableKey(statement.namespace, statement.name),
      statement,
    );
    for (const column of statement.columns) {
      const columnId = allocateId();
      columnObjectIds.set(column, columnId);
      columnIds.set(
        columnKey(statement.namespace, statement.name, column.name),
        columnId,
      );
    }
    for (const constraint of statement.constraints) {
      constraintObjectIds.set(constraint, allocateId());
    }
  }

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
                  tableDefinitions,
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

export async function importSql(input: ImportSqlInput): Promise<ImportSqlResult> {
  const parsed = await parsePostgresSql(input.sql);
  if (!parsed.ok) {
    return { ok: false, problems: [parsed.problem] };
  }

  const eligible = evaluatePostgresEligibility(parsed.value);
  if (!eligible.ok) {
    return { ok: false, problems: eligible.problems };
  }

  const validated = validateSchemaSnapshot(
    assembleSnapshot(eligible.value, input.nextId),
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
