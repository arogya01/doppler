import type { ObjectId } from "../semantic-engine/ids";
import type {
  SemanticPropertyDelta,
  SemanticPropertyName,
  SemanticPropertyValues,
} from "../semantic-engine/compare";
import { isSupportedObjectRecord } from "../semantic-engine/model";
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

export type HandlerOperationResult<ObjectType extends DatabaseObject> =
  | { readonly status: "applied"; readonly object: ObjectType }
  | { readonly status: "removed" }
  | { readonly status: "not-applicable" };

export interface ObjectKindHandler<ObjectType extends DatabaseObject> {
  readonly kind: ObjectType["kind"];
  ownedIds(
    object: ObjectType,
    snapshot: SchemaSnapshot,
  ): readonly ObjectId[];
  referencedIds(object: ObjectType): readonly ObjectId[];
  /**
   * Compares every persisted field owned by this kind except the identity
   * headers: id and kind are invariants, while name is emitted as a rename by
   * the semantic comparison coordinator.
   */
  compareProperties(
    base: ObjectType,
    target: ObjectType,
  ): readonly SemanticPropertyDelta[];
  validateProperties(object: ObjectType): readonly SemanticProblem[];
  validateDependencies(
    object: ObjectType,
    snapshot: SchemaSnapshot,
  ): readonly SemanticProblem[];
  applyOperation(
    object: ObjectType | undefined,
    operation: SchemaOperation,
  ): HandlerOperationResult<ObjectType>;
}

function invalidAddress(
  objectId: ObjectId,
  reason: Extract<SemanticProblem, { kind: "invalid-address" }>["reason"],
): SemanticProblem {
  return { kind: "invalid-address", objectId, reason };
}

function invalidReference(
  objectId: ObjectId,
  referencedId: ObjectId,
): SemanticProblem {
  return { kind: "invalid-reference", objectId, referencedId };
}

function ownObject(
  snapshot: SchemaSnapshot,
  objectId: ObjectId,
): DatabaseObject | undefined {
  return Object.prototype.hasOwnProperty.call(snapshot.objects, objectId)
    ? snapshot.objects[objectId]
    : undefined;
}

function validateColumnDependencies(
  objectId: ObjectId,
  ownerId: ObjectId,
  columnIds: readonly ObjectId[],
  snapshot: SchemaSnapshot,
): readonly SemanticProblem[] {
  const problems: SemanticProblem[] = [];

  for (const columnId of new Set(columnIds)) {
    const column = ownObject(snapshot, columnId);

    if (column?.kind !== "column" || column.parentId !== ownerId) {
      problems.push(invalidReference(objectId, columnId));
    }
  }

  return problems;
}

function validateTableColumnList(
  table: TableObject,
  snapshot: SchemaSnapshot,
): readonly SemanticProblem[] {
  const problems: SemanticProblem[] = [];

  for (const [position, columnId] of table.columnIds.entries()) {
    const listedObject = ownObject(snapshot, columnId);

    if (!listedObject) {
      problems.push(invalidAddress(columnId, "listed-column-missing"));
    } else if (listedObject.kind !== "column") {
      problems.push(invalidAddress(columnId, "listed-child-not-column"));
    } else if (listedObject.parentId !== table.id) {
      problems.push(
        invalidAddress(columnId, "listed-column-parent-mismatch"),
      );
    } else if (listedObject.position !== position) {
      problems.push(invalidAddress(columnId, "column-position-mismatch"));
    }
  }

  return problems;
}

function validateColumnMembership(
  column: ColumnObject,
  snapshot: SchemaSnapshot,
): readonly SemanticProblem[] {
  const owner = ownObject(snapshot, column.parentId);
  if (owner?.kind !== "table") return [];

  const position = owner.columnIds.indexOf(column.id);
  if (position === -1) {
    return [invalidAddress(column.id, "column-not-listed")];
  }

  return position === column.position
    ? []
    : [invalidAddress(column.id, "column-position-mismatch")];
}

function hasDuplicates(ids: readonly ObjectId[]): boolean {
  return new Set(ids).size !== ids.length;
}

type ScalarPropertyName = Exclude<
  SemanticPropertyName,
  "columnIds" | "referencedColumnIds"
>;

type ArrayPropertyName = "columnIds" | "referencedColumnIds";

function scalarPropertyDelta<Property extends ScalarPropertyName>(
  property: Property,
  before: SemanticPropertyValues[Property],
  after: SemanticPropertyValues[Property],
): readonly SemanticPropertyDelta<Property>[] {
  return before === after
    ? []
    : [{ property, before, after } as SemanticPropertyDelta<Property>];
}

function arrayPropertyDelta<Property extends ArrayPropertyName>(
  property: Property,
  before: SemanticPropertyValues[Property],
  after: SemanticPropertyValues[Property],
): readonly SemanticPropertyDelta<Property>[] {
  const equal =
    before.length === after.length &&
    before.every((value, index) => value === after[index]);

  return equal
    ? []
    : [
        {
          property,
          before: [...before],
          after: [...after],
        } as SemanticPropertyDelta<Property>,
      ];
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
        isSupportedObjectRecord(object) &&
        object.kind !== "table" &&
        object.parentId === ownerId,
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

function applied<ObjectType extends DatabaseObject>(
  object: ObjectType,
): HandlerOperationResult<ObjectType> {
  return { status: "applied", object };
}

function commonExistingOperation<ObjectType extends DatabaseObject>(
  object: ObjectType | undefined,
  operation: SchemaOperation,
): HandlerOperationResult<ObjectType> | undefined {
  if (!object) {
    return undefined;
  }

  if (
    operation.kind === "remove-object" &&
    operation.objectId === object.id
  ) {
    return { status: "removed" };
  }

  const renamedObject = renamed(object, operation);
  return renamedObject ? applied(renamedObject) : undefined;
}

export const tableHandler: ObjectKindHandler<TableObject> = {
  kind: "table",
  ownedIds: (object, snapshot) => directOwnedIds(object.id, snapshot),
  referencedIds: () => [],
  compareProperties: (base, target) => [
    ...scalarPropertyDelta("namespace", base.namespace, target.namespace),
    ...arrayPropertyDelta("columnIds", base.columnIds, target.columnIds),
  ],
  validateProperties: (object) => {
    if (!hasDuplicates(object.columnIds)) {
      return [];
    }

    return [invalidAddress(object.id, "duplicate-table-column")];
  },
  validateDependencies: validateTableColumnList,
  applyOperation: (object, operation) => {
    if (!object && operation.kind === "add-table") {
      return applied(operation.table);
    }

    return (
      commonExistingOperation(object, operation) ?? {
        status: "not-applicable",
      }
    );
  },
};

export const columnHandler: ObjectKindHandler<ColumnObject> = {
  kind: "column",
  ownedIds: () => [],
  referencedIds: () => [],
  compareProperties: (base, target) => [
    ...scalarPropertyDelta("namespace", base.namespace, target.namespace),
    ...scalarPropertyDelta("parentId", base.parentId, target.parentId),
    ...scalarPropertyDelta("dataType", base.dataType, target.dataType),
    ...scalarPropertyDelta("nullable", base.nullable, target.nullable),
    ...scalarPropertyDelta("position", base.position, target.position),
  ],
  validateProperties: () => [],
  validateDependencies: validateColumnMembership,
  applyOperation: (object, operation) => {
    if (!object && operation.kind === "add-column") {
      return applied(operation.column);
    }

    const commonResult = commonExistingOperation(object, operation);

    if (commonResult) {
      return commonResult;
    }

    if (
      !object ||
      operation.kind !== "change-column" ||
      operation.objectId !== object.id
    ) {
      return { status: "not-applicable" };
    }

    if (
      (operation.dataType === undefined ||
        operation.dataType === object.dataType) &&
      (operation.nullable === undefined ||
        operation.nullable === object.nullable)
    ) {
      return applied(object);
    }

    return applied({
      ...object,
      ...(operation.dataType === undefined
        ? {}
        : { dataType: operation.dataType }),
      ...(operation.nullable === undefined
        ? {}
        : { nullable: operation.nullable }),
    });
  },
};

export const primaryKeyHandler: ObjectKindHandler<PrimaryKeyObject> = {
  kind: "primary-key",
  ownedIds: () => [],
  referencedIds: (object) => object.columnIds,
  compareProperties: (base, target) => [
    ...scalarPropertyDelta("namespace", base.namespace, target.namespace),
    ...scalarPropertyDelta("parentId", base.parentId, target.parentId),
    ...arrayPropertyDelta("columnIds", base.columnIds, target.columnIds),
  ],
  validateProperties: (object) =>
    validateColumnIdList(object.id, object.columnIds),
  validateDependencies: (object, snapshot) =>
    validateColumnDependencies(
      object.id,
      object.parentId,
      object.columnIds,
      snapshot,
    ),
  applyOperation: (object, operation) =>
    commonExistingOperation(object, operation) ?? {
      status: "not-applicable",
    },
};

export const uniqueConstraintHandler: ObjectKindHandler<UniqueConstraintObject> =
  {
    kind: "unique-constraint",
    ownedIds: () => [],
    referencedIds: (object) => object.columnIds,
    compareProperties: (base, target) => [
      ...scalarPropertyDelta("namespace", base.namespace, target.namespace),
      ...scalarPropertyDelta("parentId", base.parentId, target.parentId),
      ...arrayPropertyDelta("columnIds", base.columnIds, target.columnIds),
    ],
    validateProperties: (object) =>
      validateColumnIdList(object.id, object.columnIds),
    validateDependencies: (object, snapshot) =>
      validateColumnDependencies(
        object.id,
        object.parentId,
        object.columnIds,
        snapshot,
      ),
    applyOperation: (object, operation) =>
      commonExistingOperation(object, operation) ?? {
        status: "not-applicable",
      },
  };

export const foreignKeyHandler: ObjectKindHandler<ForeignKeyObject> = {
  kind: "foreign-key",
  ownedIds: () => [],
  referencedIds: (object) => [
    ...object.columnIds,
    object.referencedTableId,
    ...object.referencedColumnIds,
  ],
  compareProperties: (base, target) => [
    ...scalarPropertyDelta("namespace", base.namespace, target.namespace),
    ...scalarPropertyDelta("parentId", base.parentId, target.parentId),
    ...arrayPropertyDelta("columnIds", base.columnIds, target.columnIds),
    ...scalarPropertyDelta(
      "referencedTableId",
      base.referencedTableId,
      target.referencedTableId,
    ),
    ...arrayPropertyDelta(
      "referencedColumnIds",
      base.referencedColumnIds,
      target.referencedColumnIds,
    ),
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
  validateDependencies: (object, snapshot) => {
    const problems = [
      ...validateColumnDependencies(
        object.id,
        object.parentId,
        object.columnIds,
        snapshot,
      ),
    ];

    const referencedTable = ownObject(snapshot, object.referencedTableId);
    if (referencedTable?.kind !== "table") {
      problems.push(invalidReference(object.id, object.referencedTableId));
    }

    if (referencedTable?.kind === "table") {
      problems.push(
        ...validateColumnDependencies(
          object.id,
          object.referencedTableId,
          object.referencedColumnIds,
          snapshot,
        ),
      );
    } else {
      for (const columnId of new Set(object.referencedColumnIds)) {
        if (ownObject(snapshot, columnId)?.kind !== "column") {
          problems.push(invalidReference(object.id, columnId));
        }
      }
    }

    return problems;
  },
  applyOperation: (object, operation) =>
    commonExistingOperation(object, operation) ?? {
      status: "not-applicable",
    },
};

export const indexHandler: ObjectKindHandler<IndexObject> = {
  kind: "index",
  ownedIds: () => [],
  referencedIds: (object) => object.columnIds,
  compareProperties: (base, target) => [
    ...scalarPropertyDelta("namespace", base.namespace, target.namespace),
    ...scalarPropertyDelta("parentId", base.parentId, target.parentId),
    ...arrayPropertyDelta("columnIds", base.columnIds, target.columnIds),
    ...scalarPropertyDelta("unique", base.unique, target.unique),
  ],
  validateProperties: (object) =>
    validateColumnIdList(object.id, object.columnIds),
  validateDependencies: (object, snapshot) =>
    validateColumnDependencies(
      object.id,
      object.parentId,
      object.columnIds,
      snapshot,
    ),
  applyOperation: (object, operation) => {
    if (!object && operation.kind === "add-index") {
      return applied(operation.index);
    }

    return (
      commonExistingOperation(object, operation) ?? {
        status: "not-applicable",
      }
    );
  },
};
