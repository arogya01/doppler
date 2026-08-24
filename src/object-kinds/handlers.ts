import type { ObjectId } from "../semantic-engine/ids";
import type {
  ColumnObject,
  DatabaseObject,
  ForeignKeyObject,
  IndexObject,
  PrimaryKeyObject,
  SchemaSnapshot,
  TableObject,
  UniqueConstraintObject,
} from "../semantic-engine/model";
import type { SchemaOperation } from "../semantic-engine/operations";
import type { SemanticProblem } from "../semantic-engine/result";

export type ObjectKind = DatabaseObject["kind"];

export type ObjectOfKind<Kind extends ObjectKind> = Extract<
  DatabaseObject,
  { readonly kind: Kind }
>;

export interface ObjectKindHandler<ObjectType extends DatabaseObject> {
  readonly kind: ObjectType["kind"];
  ownedIds(
    object: ObjectType,
    snapshot: SchemaSnapshot,
  ): readonly ObjectId[];
  referencedIds(object: ObjectType): readonly ObjectId[];
  validateProperties(object: ObjectType): readonly SemanticProblem[];
  applyOperation(
    object: ObjectType | undefined,
    operation: SchemaOperation,
  ): ObjectType | undefined;
}

function invalidAddress(
  objectId: ObjectId,
  reason: Extract<SemanticProblem, { kind: "invalid-address" }>["reason"],
): SemanticProblem {
  return { kind: "invalid-address", objectId, reason };
}

function hasDuplicates(ids: readonly ObjectId[]): boolean {
  return new Set(ids).size !== ids.length;
}

function validateColumnIdList(
  objectId: ObjectId,
  columnIds: readonly ObjectId[],
): readonly SemanticProblem[] {
  const problems: SemanticProblem[] = [];

  if (columnIds.length === 0) {
    problems.push(
      invalidAddress(objectId, "empty-column-reference-list"),
    );
  }

  if (hasDuplicates(columnIds)) {
    problems.push(invalidAddress(objectId, "duplicate-column-reference"));
  }

  return problems;
}

function directOwnedIds(
  ownerId: ObjectId,
  snapshot: SchemaSnapshot,
): readonly ObjectId[] {
  return Object.values(snapshot.objects)
    .filter(
      (object): object is Exclude<DatabaseObject, TableObject> =>
        object.kind !== "table" && object.parentId === ownerId,
    )
    .map((object) => object.id)
    .sort();
}

function renamed<ObjectType extends DatabaseObject>(
  object: ObjectType,
  operation: SchemaOperation,
): ObjectType | undefined {
  if (
    operation.kind !== "rename-object" ||
    operation.objectId !== object.id
  ) {
    return undefined;
  }

  return operation.name === object.name
    ? object
    : { ...object, name: operation.name };
}

function applyExistingOperation<ObjectType extends DatabaseObject>(
  object: ObjectType | undefined,
  operation: SchemaOperation,
): ObjectType | undefined {
  if (!object) {
    return undefined;
  }

  if (
    operation.kind === "remove-object" &&
    operation.objectId === object.id
  ) {
    return undefined;
  }

  return renamed(object, operation) ?? object;
}

export const tableHandler: ObjectKindHandler<TableObject> = {
  kind: "table",
  ownedIds: (object, snapshot) => directOwnedIds(object.id, snapshot),
  referencedIds: () => [],
  validateProperties: (object) => {
    if (!hasDuplicates(object.columnIds)) {
      return [];
    }

    return [invalidAddress(object.id, "duplicate-table-column")];
  },
  applyOperation: (object, operation) =>
    !object && operation.kind === "add-table"
      ? operation.table
      : applyExistingOperation(object, operation),
};

export const columnHandler: ObjectKindHandler<ColumnObject> = {
  kind: "column",
  ownedIds: () => [],
  referencedIds: () => [],
  validateProperties: () => [],
  applyOperation: (object, operation) => {
    if (!object && operation.kind === "add-column") {
      return operation.column;
    }

    const updatedColumn = applyExistingOperation(object, operation);

    if (!updatedColumn || updatedColumn !== object) {
      return updatedColumn;
    }

    if (
      operation.kind !== "change-column" ||
      operation.objectId !== updatedColumn.id
    ) {
      return updatedColumn;
    }

    if (
      (operation.dataType === undefined ||
        operation.dataType === updatedColumn.dataType) &&
      (operation.nullable === undefined ||
        operation.nullable === updatedColumn.nullable)
    ) {
      return updatedColumn;
    }

    return {
      ...updatedColumn,
      ...(operation.dataType === undefined
        ? {}
        : { dataType: operation.dataType }),
      ...(operation.nullable === undefined
        ? {}
        : { nullable: operation.nullable }),
    };
  },
};

export const primaryKeyHandler: ObjectKindHandler<PrimaryKeyObject> = {
  kind: "primary-key",
  ownedIds: () => [],
  referencedIds: (object) => object.columnIds,
  validateProperties: (object) =>
    validateColumnIdList(object.id, object.columnIds),
  applyOperation: applyExistingOperation,
};

export const uniqueConstraintHandler: ObjectKindHandler<UniqueConstraintObject> =
  {
    kind: "unique-constraint",
    ownedIds: () => [],
    referencedIds: (object) => object.columnIds,
    validateProperties: (object) =>
      validateColumnIdList(object.id, object.columnIds),
    applyOperation: applyExistingOperation,
  };

export const foreignKeyHandler: ObjectKindHandler<ForeignKeyObject> = {
  kind: "foreign-key",
  ownedIds: () => [],
  referencedIds: (object) => [
    ...object.columnIds,
    object.referencedTableId,
    ...object.referencedColumnIds,
  ],
  validateProperties: (object) => {
    const problems = [
      ...validateColumnIdList(object.id, object.columnIds),
    ];

    if (object.referencedColumnIds.length === 0) {
      problems.push(
        invalidAddress(object.id, "empty-referenced-column-list"),
      );
    }

    if (hasDuplicates(object.referencedColumnIds)) {
      problems.push(
        invalidAddress(
          object.id,
          "duplicate-referenced-column-reference",
        ),
      );
    }

    if (object.columnIds.length !== object.referencedColumnIds.length) {
      problems.push(
        invalidAddress(object.id, "foreign-key-column-count-mismatch"),
      );
    }

    return problems;
  },
  applyOperation: applyExistingOperation,
};

export const indexHandler: ObjectKindHandler<IndexObject> = {
  kind: "index",
  ownedIds: () => [],
  referencedIds: (object) => object.columnIds,
  validateProperties: (object) =>
    validateColumnIdList(object.id, object.columnIds),
  applyOperation: (object, operation) =>
    !object && operation.kind === "add-index"
      ? operation.index
      : applyExistingOperation(object, operation),
};
