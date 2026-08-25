import type { ObjectId } from "../semantic-engine/ids";
import type {
  SemanticPropertyDelta,
  SemanticPropertyName,
  SemanticPropertyValues,
} from "../semantic-engine/compare";
import {
  buildDirectOwnershipIndex,
  supportedDataTypes,
} from "../semantic-engine/model";
import type {
  ColumnObject,
  DatabaseObject,
  DirectOwnershipIndex,
  ForeignKeyObject,
  IndexObject,
  PrimaryKeyObject,
  SchemaSnapshot,
  TableObject,
  UniqueConstraintObject,
} from "../semantic-engine/model";
import type { SchemaOperation } from "../semantic-engine/operations";
import type { SemanticInvariantClaim } from "../semantic-engine/semantic-invariant-contract";
import type {
  SchemaShapeReason,
  SemanticProblem,
  SemanticResult,
} from "../semantic-engine/result";
import {
  columnPostgres,
  foreignKeyPostgres,
  indexPostgres,
  primaryKeyPostgres,
  tablePostgres,
  uniqueConstraintPostgres,
  type PostgresObjectRendering,
} from "./postgres-rendering";

export type ObjectKind = DatabaseObject["kind"];

export type ObjectOfKind<Kind extends ObjectKind> = Extract<
  DatabaseObject,
  { readonly kind: Kind }
>;

export type HandlerOperationResult<ObjectType extends DatabaseObject> =
  | { readonly status: "applied"; readonly object: ObjectType }
  | { readonly status: "removed" }
  | { readonly status: "not-applicable" };

export interface HandlerMergeResult<ObjectType extends DatabaseObject> {
  readonly object: ObjectType;
  readonly outcome: "automatic" | "conflict";
  readonly classification: string;
  readonly rule: { readonly code: string; readonly summary: string };
  readonly leftOnlyProperties: readonly string[];
  readonly rightOnlyProperties: readonly string[];
  readonly identicalProperties: readonly string[];
  readonly conflictingProperties: readonly string[];
}

export interface IdentityCandidateEvidence {
  readonly eligible: boolean;
  readonly codes: readonly (
    | "same-object-kind"
    | "same-owner"
    | "compatible-structural-signature"
    | "shared-name-token"
  )[];
  readonly baseObjectId: ObjectId;
  readonly candidateObjectId: ObjectId;
  readonly baseNameTokens: readonly string[];
  readonly candidateNameTokens: readonly string[];
  readonly sharedNameTokens: readonly string[];
  readonly baseStructuralSignature: string;
  readonly candidateStructuralSignature: string;
}

export interface ObjectKindHandler<ObjectType extends DatabaseObject> {
  readonly kind: ObjectType["kind"];
  readonly postgres: PostgresObjectRendering<ObjectType>;
  validateShape(
    objectId: ObjectId,
    value: unknown,
  ): SemanticResult<ObjectType>;
  ownedIds(
    object: ObjectType,
    snapshot: SchemaSnapshot,
    ownershipIndex?: DirectOwnershipIndex,
  ): readonly ObjectId[];
  referencedIds(object: ObjectType): readonly ObjectId[];
  remapIdentity(
    object: ObjectType,
    fromObjectId: ObjectId,
    toObjectId: ObjectId,
  ): ObjectType;
  identityCandidateEvidence(
    base: ObjectType,
    candidate: ObjectType,
    baseSnapshot: SchemaSnapshot,
    candidateSnapshot: SchemaSnapshot,
  ): IdentityCandidateEvidence;
  /**
   * Compares every persisted field owned by this kind except the identity
   * headers: id and kind are invariants, while name is emitted as a rename by
   * the semantic comparison coordinator.
   */
  compareProperties(
    base: ObjectType,
    target: ObjectType,
  ): readonly SemanticPropertyDelta[];
  merge(
    base: ObjectType,
    left: ObjectType,
    right: ObjectType,
  ): HandlerMergeResult<ObjectType>;
  semanticInvariantClaims(
    object: ObjectType,
    snapshot: SchemaSnapshot,
  ): readonly SemanticInvariantClaim[];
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

interface ShapeIssue {
  readonly path: readonly (string | number)[];
  readonly reason: SchemaShapeReason;
}

type ShapeCheck = (value: unknown, field: string) => readonly ShapeIssue[];

function shapeIssue(
  path: readonly (string | number)[],
  reason: SchemaShapeReason,
): ShapeIssue {
  return { path, reason };
}

const stringShape: ShapeCheck = (value, field) =>
  typeof value === "string" ? [] : [shapeIssue([field], "wrong-type")];

const objectIdShape: ShapeCheck = (value, field) =>
  typeof value === "string" && value.trim().length > 0
    ? []
    : [shapeIssue([field], "wrong-type")];

const booleanShape: ShapeCheck = (value, field) =>
  typeof value === "boolean" ? [] : [shapeIssue([field], "wrong-type")];

const positionShape: ShapeCheck = (value, field) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0
    ? []
    : [shapeIssue([field], "wrong-type")];

const supportedDataTypeSet: ReadonlySet<unknown> = new Set(supportedDataTypes);

const dataTypeShape: ShapeCheck = (value, field) =>
  typeof value !== "string"
    ? [shapeIssue([field], "wrong-type")]
    : supportedDataTypeSet.has(value)
      ? []
      : [shapeIssue([field], "unsupported-value")];

const objectIdArrayShape: ShapeCheck = (value, field) => {
  if (!Array.isArray(value)) return [shapeIssue([field], "wrong-type")];

  const issues: ShapeIssue[] = [];
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, index)) {
      issues.push(shapeIssue([field, index], "sparse-array-element"));
    } else if (
      typeof value[index] !== "string" ||
      value[index].trim().length === 0
    ) {
      issues.push(shapeIssue([field, index], "wrong-type"));
    }
  }
  return issues;
};

function validatePersistedShape<ObjectType extends DatabaseObject>(
  objectId: ObjectId,
  value: unknown,
  expectedKind: ObjectType["kind"],
  kindFields: Readonly<Record<string, ShapeCheck>>,
): SemanticResult<ObjectType> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      ok: false,
      problems: [
        {
          kind: "invalid-object-shape",
          objectId,
          path: [],
          reason: "wrong-type",
        },
      ],
    };
  }

  const record = value as Readonly<Record<string, unknown>>;
  const fields: readonly (readonly [string, ShapeCheck])[] = [
    ["id", objectIdShape],
    [
      "kind",
      (fieldValue, field) =>
        fieldValue === expectedKind
          ? []
          : [shapeIssue([field], "unsupported-value")],
    ],
    ["namespace", stringShape],
    ["name", stringShape],
    ...Object.entries(kindFields),
  ];
  const problems: SemanticProblem[] = [];
  const allowedFields = new Set(fields.map(([field]) => field));

  for (const [field, check] of fields) {
    if (!Object.prototype.hasOwnProperty.call(record, field)) {
      problems.push({
        kind: "invalid-object-shape",
        objectId,
        path: [field],
        reason: field in record ? "inherited-field" : "missing-field",
      });
      continue;
    }

    const descriptor = Object.getOwnPropertyDescriptor(record, field);
    const fieldValue =
      descriptor && "value" in descriptor ? descriptor.value : undefined;
    for (const issue of check(fieldValue, field)) {
      problems.push({
        kind: "invalid-object-shape",
        objectId,
        ...issue,
      });
    }
  }

  const unknownFields = [
    ...Object.getOwnPropertyNames(record),
    ...Object.getOwnPropertySymbols(record).map(String),
  ]
    .filter((field) => !allowedFields.has(field))
    .sort();
  for (const field of unknownFields) {
    problems.push({
      kind: "invalid-object-shape",
      objectId,
      path: [field],
      reason: "unknown-field",
    });
  }

  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, value: value as ObjectType };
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

function detachedPropertyValue(value: unknown): unknown {
  return Array.isArray(value) ? [...value] : value;
}

function equalPropertyValue(left: unknown, right: unknown): boolean {
  return Array.isArray(left) && Array.isArray(right)
    ? left.length === right.length &&
        left.every((value, index) => value === right[index])
    : left === right;
}

function mergeObjectProperties<ObjectType extends DatabaseObject>(
  base: ObjectType,
  left: ObjectType,
  right: ObjectType,
  propertyNames: readonly (keyof ObjectType & string)[],
): HandlerMergeResult<ObjectType> {
  const object = { ...base } as ObjectType;
  const writable = object as unknown as Record<string, unknown>;
  const baseRecord = base as unknown as Readonly<Record<string, unknown>>;
  const leftRecord = left as unknown as Readonly<Record<string, unknown>>;
  const rightRecord = right as unknown as Readonly<Record<string, unknown>>;
  const leftOnlyProperties: string[] = [];
  const rightOnlyProperties: string[] = [];
  const identicalProperties: string[] = [];
  const conflictingProperties: string[] = [];

  for (const property of propertyNames) {
    const leftChanged = !equalPropertyValue(
      baseRecord[property],
      leftRecord[property],
    );
    const rightChanged = !equalPropertyValue(
      baseRecord[property],
      rightRecord[property],
    );
    if (!leftChanged && !rightChanged) continue;
    if (leftChanged && !rightChanged) {
      writable[property] = detachedPropertyValue(leftRecord[property]);
      leftOnlyProperties.push(property);
    } else if (!leftChanged && rightChanged) {
      writable[property] = detachedPropertyValue(rightRecord[property]);
      rightOnlyProperties.push(property);
    } else if (equalPropertyValue(leftRecord[property], rightRecord[property])) {
      writable[property] = detachedPropertyValue(leftRecord[property]);
      identicalProperties.push(property);
    } else {
      conflictingProperties.push(property);
    }
  }

  return {
    object,
    outcome:
      conflictingProperties.length > 0 ? "conflict" : "automatic",
    classification:
      conflictingProperties.length > 0
        ? "same-property"
        : leftOnlyProperties.length > 0 || rightOnlyProperties.length > 0
          ? "disjoint-properties"
          : "identical-properties",
    rule:
      conflictingProperties.length > 0
        ? {
            code: "same-property",
            summary:
              "Both branches require different values for one property.",
          }
        : {
            code: "disjoint-property-changes",
            summary: "The changed properties do not compete.",
          },
    leftOnlyProperties,
    rightOnlyProperties,
    identicalProperties,
    conflictingProperties,
  };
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

const ignoredIdentityNameTokens = new Set([
  "id",
  "key",
  "idx",
  "pk",
  "fk",
  "table",
  "column",
]);

function identityNameTokens(name: string): readonly string[] {
  return [...new Set(
    name
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(
        (token) =>
          token.length >= 2 && !ignoredIdentityNameTokens.has(token),
      ),
  )].sort();
}

function candidateEvidence<ObjectType extends DatabaseObject>(
  base: ObjectType,
  candidate: ObjectType,
  baseStructuralSignature: string,
  candidateStructuralSignature: string,
): IdentityCandidateEvidence {
  const baseNameTokens = identityNameTokens(base.name);
  const candidateNameTokens = identityNameTokens(candidate.name);
  const candidateTokenSet = new Set(candidateNameTokens);
  const sharedNameTokens = baseNameTokens.filter((token) =>
    candidateTokenSet.has(token),
  );
  const sameOwner =
    ("parentId" in base ? base.parentId : undefined) ===
    ("parentId" in candidate ? candidate.parentId : undefined);
  const compatibleStructure =
    baseStructuralSignature === candidateStructuralSignature;
  const codes: IdentityCandidateEvidence["codes"][number][] = [
    "same-object-kind",
  ];
  if (sameOwner) codes.push("same-owner");
  if (compatibleStructure) codes.push("compatible-structural-signature");
  if (sharedNameTokens.length > 0) codes.push("shared-name-token");
  return {
    eligible:
      sameOwner && compatibleStructure && sharedNameTokens.length > 0,
    codes,
    baseObjectId: base.id,
    candidateObjectId: candidate.id,
    baseNameTokens,
    candidateNameTokens,
    sharedNameTokens,
    baseStructuralSignature,
    candidateStructuralSignature,
  };
}

function ownedObjects(
  snapshot: SchemaSnapshot,
  ownerId: ObjectId,
): readonly Exclude<DatabaseObject, TableObject>[] {
  return Object.values(snapshot.objects)
    .filter(
      (object): object is Exclude<DatabaseObject, TableObject> =>
        "parentId" in object && object.parentId === ownerId,
    )
    .sort((left, right) =>
      left.kind < right.kind
        ? -1
        : left.kind > right.kind
          ? 1
          : left.name < right.name
            ? -1
            : left.name > right.name
              ? 1
              : 0,
    );
}

function tableStructuralSignature(
  table: TableObject,
  snapshot: SchemaSnapshot,
): string {
  const columns = table.columnIds.map((columnId) => {
    const column = ownObject(snapshot, columnId);
    return column?.kind === "column"
      ? [column.dataType, column.nullable, column.position]
      : ["missing-column"];
  });
  const ownedKinds = ownedObjects(snapshot, table.id)
    .filter(({ kind }) => kind !== "column")
    .map((object) => [
      object.kind,
      "columnIds" in object ? object.columnIds.length : 0,
      "referencedColumnIds" in object ? object.referencedColumnIds.length : 0,
      "unique" in object ? object.unique : null,
    ])
    .sort((left, right) => {
      const leftKey = JSON.stringify(left);
      const rightKey = JSON.stringify(right);
      return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
    });
  return JSON.stringify({ columns, ownedKinds });
}

function arityStructuralSignature(
  object:
    | PrimaryKeyObject
    | UniqueConstraintObject
    | ForeignKeyObject
    | IndexObject,
): string {
  return JSON.stringify({
    columnCount: object.columnIds.length,
    ...(object.kind === "foreign-key"
      ? { referencedColumnCount: object.referencedColumnIds.length }
      : {}),
    ...(object.kind === "index" ? { unique: object.unique } : {}),
  });
}

function remapId(
  value: ObjectId,
  fromObjectId: ObjectId,
  toObjectId: ObjectId,
): ObjectId {
  return value === fromObjectId ? toObjectId : value;
}

function remapIds(
  values: readonly ObjectId[],
  fromObjectId: ObjectId,
  toObjectId: ObjectId,
): readonly ObjectId[] {
  return values.map((value) => remapId(value, fromObjectId, toObjectId));
}

export const tableHandler: ObjectKindHandler<TableObject> = {
  kind: "table",
  postgres: tablePostgres,
  validateShape: (objectId, value) =>
    validatePersistedShape<TableObject>(objectId, value, "table", {
      columnIds: objectIdArrayShape,
    }),
  ownedIds: (object, _snapshot, ownershipIndex) =>
    (ownershipIndex ?? buildDirectOwnershipIndex(_snapshot)).get(object.id) ??
    [],
  referencedIds: () => [],
  remapIdentity: (object, fromObjectId, toObjectId) => ({
    ...object,
    id: remapId(object.id, fromObjectId, toObjectId),
    columnIds: remapIds(object.columnIds, fromObjectId, toObjectId),
  }),
  identityCandidateEvidence: (
    base,
    candidate,
    baseSnapshot,
    candidateSnapshot,
  ) =>
    candidateEvidence(
      base,
      candidate,
      tableStructuralSignature(base, baseSnapshot),
      tableStructuralSignature(candidate, candidateSnapshot),
    ),
  compareProperties: (base, target) => [
    ...scalarPropertyDelta("namespace", base.namespace, target.namespace),
    ...arrayPropertyDelta("columnIds", base.columnIds, target.columnIds),
  ],
  merge: (base, left, right) =>
    mergeObjectProperties(base, left, right, ["namespace", "columnIds"]),
  semanticInvariantClaims: () => [],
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
  postgres: columnPostgres,
  validateShape: (objectId, value) =>
    validatePersistedShape<ColumnObject>(objectId, value, "column", {
      parentId: objectIdShape,
      dataType: dataTypeShape,
      nullable: booleanShape,
      position: positionShape,
    }),
  ownedIds: () => [],
  referencedIds: () => [],
  remapIdentity: (object, fromObjectId, toObjectId) => ({
    ...object,
    id: remapId(object.id, fromObjectId, toObjectId),
    parentId: remapId(object.parentId, fromObjectId, toObjectId),
  }),
  identityCandidateEvidence: (base, candidate) =>
    candidateEvidence(
      base,
      candidate,
      JSON.stringify([base.dataType, base.nullable, base.position]),
      JSON.stringify([
        candidate.dataType,
        candidate.nullable,
        candidate.position,
      ]),
    ),
  compareProperties: (base, target) => [
    ...scalarPropertyDelta("namespace", base.namespace, target.namespace),
    ...scalarPropertyDelta("parentId", base.parentId, target.parentId),
    ...scalarPropertyDelta("dataType", base.dataType, target.dataType),
    ...scalarPropertyDelta("nullable", base.nullable, target.nullable),
    ...scalarPropertyDelta("position", base.position, target.position),
  ],
  merge: (base, left, right) =>
    mergeObjectProperties(base, left, right, [
      "namespace",
      "parentId",
      "dataType",
      "nullable",
      "position",
    ]),
  semanticInvariantClaims: () => [],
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
  postgres: primaryKeyPostgres,
  validateShape: (objectId, value) =>
    validatePersistedShape<PrimaryKeyObject>(
      objectId,
      value,
      "primary-key",
      {
        parentId: objectIdShape,
        columnIds: objectIdArrayShape,
      },
    ),
  ownedIds: () => [],
  referencedIds: (object) => object.columnIds,
  remapIdentity: (object, fromObjectId, toObjectId) => ({
    ...object,
    id: remapId(object.id, fromObjectId, toObjectId),
    parentId: remapId(object.parentId, fromObjectId, toObjectId),
    columnIds: remapIds(object.columnIds, fromObjectId, toObjectId),
  }),
  identityCandidateEvidence: (base, candidate) =>
    candidateEvidence(
      base,
      candidate,
      arityStructuralSignature(base),
      arityStructuralSignature(candidate),
    ),
  compareProperties: (base, target) => [
    ...scalarPropertyDelta("namespace", base.namespace, target.namespace),
    ...scalarPropertyDelta("parentId", base.parentId, target.parentId),
    ...arrayPropertyDelta("columnIds", base.columnIds, target.columnIds),
  ],
  merge: (base, left, right) =>
    mergeObjectProperties(base, left, right, [
      "namespace",
      "parentId",
      "columnIds",
    ]),
  semanticInvariantClaims: (object) => [
    { kind: "primary-key-owner", ownerId: object.parentId },
    {
      kind: "unique-column-tuple",
      tableId: object.parentId,
      columnIds: object.columnIds,
    },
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
    postgres: uniqueConstraintPostgres,
    validateShape: (objectId, value) =>
      validatePersistedShape<UniqueConstraintObject>(
        objectId,
        value,
        "unique-constraint",
        {
          parentId: objectIdShape,
          columnIds: objectIdArrayShape,
        },
      ),
    ownedIds: () => [],
    referencedIds: (object) => object.columnIds,
    remapIdentity: (object, fromObjectId, toObjectId) => ({
      ...object,
      id: remapId(object.id, fromObjectId, toObjectId),
      parentId: remapId(object.parentId, fromObjectId, toObjectId),
      columnIds: remapIds(object.columnIds, fromObjectId, toObjectId),
    }),
    identityCandidateEvidence: (base, candidate) =>
      candidateEvidence(
        base,
        candidate,
        arityStructuralSignature(base),
        arityStructuralSignature(candidate),
      ),
    compareProperties: (base, target) => [
      ...scalarPropertyDelta("namespace", base.namespace, target.namespace),
      ...scalarPropertyDelta("parentId", base.parentId, target.parentId),
      ...arrayPropertyDelta("columnIds", base.columnIds, target.columnIds),
    ],
    merge: (base, left, right) =>
      mergeObjectProperties(base, left, right, [
        "namespace",
        "parentId",
        "columnIds",
      ]),
    semanticInvariantClaims: (object) => [
      {
        kind: "unique-column-tuple",
        tableId: object.parentId,
        columnIds: object.columnIds,
      },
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
  postgres: foreignKeyPostgres,
  validateShape: (objectId, value) =>
    validatePersistedShape<ForeignKeyObject>(
      objectId,
      value,
      "foreign-key",
      {
        parentId: objectIdShape,
        columnIds: objectIdArrayShape,
        referencedTableId: objectIdShape,
        referencedColumnIds: objectIdArrayShape,
      },
    ),
  ownedIds: () => [],
  referencedIds: (object) => [
    ...object.columnIds,
    object.referencedTableId,
    ...object.referencedColumnIds,
  ],
  remapIdentity: (object, fromObjectId, toObjectId) => ({
    ...object,
    id: remapId(object.id, fromObjectId, toObjectId),
    parentId: remapId(object.parentId, fromObjectId, toObjectId),
    columnIds: remapIds(object.columnIds, fromObjectId, toObjectId),
    referencedTableId: remapId(
      object.referencedTableId,
      fromObjectId,
      toObjectId,
    ),
    referencedColumnIds: remapIds(
      object.referencedColumnIds,
      fromObjectId,
      toObjectId,
    ),
  }),
  identityCandidateEvidence: (base, candidate) =>
    candidateEvidence(
      base,
      candidate,
      arityStructuralSignature(base),
      arityStructuralSignature(candidate),
    ),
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
  merge: (base, left, right) =>
    mergeObjectProperties(base, left, right, [
      "namespace",
      "parentId",
      "columnIds",
      "referencedTableId",
      "referencedColumnIds",
    ]),
  semanticInvariantClaims: (object) => [
    {
      kind: "foreign-key-target",
      tableId: object.referencedTableId,
      columnIds: object.referencedColumnIds,
    },
    {
      kind: "foreign-key-endpoints",
      localColumnIds: object.columnIds,
      referencedColumnIds: object.referencedColumnIds,
    },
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
  postgres: indexPostgres,
  validateShape: (objectId, value) =>
    validatePersistedShape<IndexObject>(objectId, value, "index", {
      parentId: objectIdShape,
      columnIds: objectIdArrayShape,
      unique: booleanShape,
    }),
  ownedIds: () => [],
  referencedIds: (object) => object.columnIds,
  remapIdentity: (object, fromObjectId, toObjectId) => ({
    ...object,
    id: remapId(object.id, fromObjectId, toObjectId),
    parentId: remapId(object.parentId, fromObjectId, toObjectId),
    columnIds: remapIds(object.columnIds, fromObjectId, toObjectId),
  }),
  identityCandidateEvidence: (base, candidate) =>
    candidateEvidence(
      base,
      candidate,
      arityStructuralSignature(base),
      arityStructuralSignature(candidate),
    ),
  compareProperties: (base, target) => [
    ...scalarPropertyDelta("namespace", base.namespace, target.namespace),
    ...scalarPropertyDelta("parentId", base.parentId, target.parentId),
    ...arrayPropertyDelta("columnIds", base.columnIds, target.columnIds),
    ...scalarPropertyDelta("unique", base.unique, target.unique),
  ],
  merge: (base, left, right) =>
    mergeObjectProperties(base, left, right, [
      "namespace",
      "parentId",
      "columnIds",
      "unique",
    ]),
  semanticInvariantClaims: (object) =>
    object.unique
      ? [
          {
            kind: "unique-column-tuple" as const,
            tableId: object.parentId,
            columnIds: object.columnIds,
          },
        ]
      : [],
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
