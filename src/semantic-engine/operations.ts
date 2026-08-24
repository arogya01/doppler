import {
  handlerFor,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import {
  compareSchemaSnapshots,
  type CompareSnapshotsInput,
  type SemanticDiff,
} from "./compare";
import {
  analyzeMerge,
  type AnalyzeMergeInput,
  type MergeProposalContent,
} from "./merge";
import type { ObjectId } from "./ids";
import {
  supportedDataTypes,
  type ColumnObject,
  type DatabaseObject,
  type IndexObject,
  type SchemaSnapshot,
  type SupportedDataType,
  type TableObject,
  type ValidatedSchemaSnapshot,
} from "./model";
import { validateSchemaSnapshotWithRegistry } from "./validate";
import type {
  InvalidSchemaOperationReason,
  SemanticResult,
} from "./result";

export type SchemaOperation =
  | { readonly kind: "add-table"; readonly table: TableObject }
  | {
      readonly kind: "add-column";
      readonly tableId: ObjectId;
      readonly column: ColumnObject;
    }
  | {
      readonly kind: "add-index";
      readonly tableId: ObjectId;
      readonly index: IndexObject;
    }
  | {
      readonly kind: "rename-object";
      readonly objectId: ObjectId;
      readonly name: string;
    }
  | {
      readonly kind: "change-column";
      readonly objectId: ObjectId;
      readonly dataType?: SupportedDataType;
      readonly nullable?: boolean;
    }
  | { readonly kind: "remove-object"; readonly objectId: ObjectId };

export interface ApplyOperationInput {
  readonly snapshot: ValidatedSchemaSnapshot;
  readonly operation: SchemaOperation;
}

export interface AppliedOperation {
  readonly operation: SchemaOperation;
  readonly snapshot: ValidatedSchemaSnapshot;
}

export interface InvalidSchemaOperationData {
  readonly path: readonly (string | number)[];
  readonly reason:
    | "wrong-type"
    | "unknown-kind"
    | "unknown-field"
    | "missing-field"
    | "invalid-field";
}

export type SchemaOperationDataResult =
  | { readonly ok: true; readonly value: SchemaOperation }
  | { readonly ok: false; readonly problem: InvalidSchemaOperationData };

function isPlainDataRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function dataValue(
  record: Readonly<Record<string, unknown>>,
  field: string,
): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, field);
  return descriptor && descriptor.enumerable && "value" in descriptor
    ? descriptor.value
    : undefined;
}

function exactDataFields(
  record: Readonly<Record<string, unknown>>,
  required: readonly string[],
  optional: readonly string[] = [],
): InvalidSchemaOperationData | undefined {
  for (const field of required) {
    if (!Object.prototype.hasOwnProperty.call(record, field)) {
      return { path: [field], reason: "missing-field" };
    }
  }
  const allowed = new Set([...required, ...optional]);
  for (const key of Reflect.ownKeys(record)) {
    if (
      typeof key !== "string" ||
      !allowed.has(key) ||
      !Object.getOwnPropertyDescriptor(record, key)?.enumerable ||
      !("value" in Object.getOwnPropertyDescriptor(record, key)!)
    ) {
      return { path: [String(key)], reason: "unknown-field" };
    }
  }
  return undefined;
}

function validRuntimeId(value: unknown): value is ObjectId {
  return typeof value === "string" && value.trim().length > 0;
}

export function validateSchemaOperationData(
  registry: ObjectKindRegistry,
  value: unknown,
): SchemaOperationDataResult {
  if (!isPlainDataRecord(value)) {
    return { ok: false, problem: { path: [], reason: "wrong-type" } };
  }
  const kind = dataValue(value, "kind");
  if (typeof kind !== "string") {
    return {
      ok: false,
      problem: {
        path: ["kind"],
        reason: Object.prototype.hasOwnProperty.call(value, "kind")
          ? "invalid-field"
          : "missing-field",
      },
    };
  }
  const fail = (
    path: readonly (string | number)[],
    reason: InvalidSchemaOperationData["reason"] = "invalid-field",
  ): SchemaOperationDataResult => ({ ok: false, problem: { path, reason } });

  if (kind === "add-table") {
    const fields = exactDataFields(value, ["kind", "table"]);
    if (fields) return { ok: false, problem: fields };
    const tableValue = dataValue(value, "table");
    const tableIdValue = isPlainDataRecord(tableValue)
      ? dataValue(tableValue, "id")
      : undefined;
    const table = registry.table.validateShape(
      validRuntimeId(tableIdValue)
        ? tableIdValue
        : ("invalid-table" as ObjectId),
      tableValue,
    );
    return table.ok
      ? { ok: true, value: { kind, table: table.value } }
      : fail(["table"]);
  }
  if (kind === "add-column" || kind === "add-index") {
    const objectField = kind === "add-column" ? "column" : "index";
    const fields = exactDataFields(value, ["kind", "tableId", objectField]);
    if (fields) return { ok: false, problem: fields };
    const tableId = dataValue(value, "tableId");
    const objectValue = dataValue(value, objectField);
    if (!validRuntimeId(tableId)) return fail(["tableId"]);
    const objectIdValue = isPlainDataRecord(objectValue)
      ? dataValue(objectValue, "id")
      : undefined;
    if (!validRuntimeId(objectIdValue)) return fail([objectField, "id"]);
    if (kind === "add-column") {
      const shaped = registry.column.validateShape(objectIdValue, objectValue);
      return shaped.ok
        ? { ok: true, value: { kind, tableId, column: shaped.value } }
        : fail([objectField]);
    }
    const shaped = registry.index.validateShape(objectIdValue, objectValue);
    return shaped.ok
      ? { ok: true, value: { kind, tableId, index: shaped.value } }
      : fail([objectField]);
  }
  if (kind === "rename-object") {
    const fields = exactDataFields(value, ["kind", "objectId", "name"]);
    if (fields) return { ok: false, problem: fields };
    const objectId = dataValue(value, "objectId");
    const name = dataValue(value, "name");
    return validRuntimeId(objectId) && typeof name === "string"
      ? { ok: true, value: { kind, objectId, name } }
      : fail([validRuntimeId(objectId) ? "name" : "objectId"]);
  }
  if (kind === "change-column") {
    const fields = exactDataFields(
      value,
      ["kind", "objectId"],
      ["dataType", "nullable"],
    );
    if (fields) return { ok: false, problem: fields };
    const objectId = dataValue(value, "objectId");
    const dataType = dataValue(value, "dataType");
    const nullable = dataValue(value, "nullable");
    const hasDataType = Object.prototype.hasOwnProperty.call(value, "dataType");
    const hasNullable = Object.prototype.hasOwnProperty.call(value, "nullable");
    if (!validRuntimeId(objectId)) return fail(["objectId"]);
    if (
      hasDataType &&
      !(supportedDataTypes as readonly unknown[]).includes(dataType)
    ) {
      return fail(["dataType"]);
    }
    if (hasNullable && typeof nullable !== "boolean") {
      return fail(["nullable"]);
    }
    return {
      ok: true,
      value: {
        kind,
        objectId,
        ...(!hasDataType
          ? {}
          : { dataType: dataType as SupportedDataType }),
        ...(!hasNullable ? {} : { nullable: nullable as boolean }),
      },
    };
  }
  if (kind === "remove-object") {
    const fields = exactDataFields(value, ["kind", "objectId"]);
    if (fields) return { ok: false, problem: fields };
    const objectId = dataValue(value, "objectId");
    return validRuntimeId(objectId)
      ? { ok: true, value: { kind, objectId } }
      : fail(["objectId"]);
  }
  return { ok: false, problem: { path: ["kind"], reason: "unknown-kind" } };
}

export interface SemanticEngine {
  applyOperation(
    input: ApplyOperationInput,
  ): SemanticResult<AppliedOperation>;
  compareSnapshots(
    input: CompareSnapshotsInput,
  ): SemanticResult<SemanticDiff>;
  analyzeMerge(input: AnalyzeMergeInput): SemanticResult<MergeProposalContent>;
}

function ownObject(
  snapshot: SchemaSnapshot,
  objectId: ObjectId,
): DatabaseObject | undefined {
  return Object.prototype.hasOwnProperty.call(snapshot.objects, objectId)
    ? snapshot.objects[objectId]
    : undefined;
}

function missingObject<T>(objectId: ObjectId): SemanticResult<T> {
  return {
    ok: false,
    problems: [{ kind: "missing-object", objectId }],
  };
}

function invalidSchemaOperation<T>(
  objectId: ObjectId,
  reason: InvalidSchemaOperationReason = "handler-not-applicable",
): SemanticResult<T> {
  return {
    ok: false,
    problems: [
      {
        kind: "invalid-schema-operation",
        objectId,
        reason,
      },
    ],
  };
}

function assertNever(value: never): never {
  throw new Error(`Unexpected Schema Operation: ${JSON.stringify(value)}`);
}

function duplicateObjectIdentity<T>(objectId: ObjectId): SemanticResult<T> {
  return {
    ok: false,
    problems: [
      {
        kind: "duplicate-object-identity",
        objectId,
      },
    ],
  };
}

function acceptedOperation(
  registry: ObjectKindRegistry,
  operation: SchemaOperation,
  candidate: SchemaSnapshot,
): SemanticResult<AppliedOperation> {
  const validated = validateSchemaSnapshotWithRegistry(candidate, registry);

  if (!validated.ok) {
    return validated;
  }

  return {
    ok: true,
    value: { operation, snapshot: validated.value },
  };
}

function ownedClosure(
  registry: ObjectKindRegistry,
  snapshot: SchemaSnapshot,
  root: DatabaseObject,
): ReadonlySet<ObjectId> {
  const removedIds = new Set<ObjectId>();
  const pending = [root];

  while (pending.length > 0) {
    const object = pending.pop()!;

    if (removedIds.has(object.id)) {
      continue;
    }

    removedIds.add(object.id);

    for (const ownedId of handlerFor(registry, object).ownedIds(
      object,
      snapshot,
    )) {
      const ownedObject = ownObject(snapshot, ownedId);

      if (ownedObject) {
        pending.push(ownedObject);
      }
    }
  }

  return removedIds;
}

export function createSemanticEngine(
  registry: ObjectKindRegistry,
): SemanticEngine {
  const applyOperation: SemanticEngine["applyOperation"] = ({
    snapshot,
    operation,
  }) => {
      switch (operation.kind) {
        case "add-table": {
          if (ownObject(snapshot, operation.table.id)) {
            return duplicateObjectIdentity(operation.table.id);
          }

          const handlerResult = registry.table.applyOperation(
            undefined,
            operation,
          );

          if (handlerResult.status !== "applied") {
            return invalidSchemaOperation(operation.table.id);
          }

          const table = handlerResult.object;
          return acceptedOperation(registry, operation, {
            formatVersion: 1,
            objects: {
              ...snapshot.objects,
              [table.id]: table,
            },
          });
        }

        case "add-column": {
          if (ownObject(snapshot, operation.column.id)) {
            return duplicateObjectIdentity(operation.column.id);
          }

          const table = ownObject(snapshot, operation.tableId);

          if (!table) {
            return missingObject(operation.tableId);
          }

          if (table.kind !== "table") {
            return invalidSchemaOperation(table.id, "wrong-target-kind");
          }

          if (operation.column.parentId !== operation.tableId) {
            return invalidSchemaOperation(
              operation.column.id,
              "owner-mismatch",
            );
          }

          const handlerResult = registry.column.applyOperation(
            undefined,
            operation,
          );

          if (handlerResult.status !== "applied") {
            return invalidSchemaOperation(operation.column.id);
          }

          const column = handlerResult.object;
          const objects: Record<ObjectId, DatabaseObject> = {
            ...snapshot.objects,
          };
          const columnIds = [...table.columnIds];
          const insertionPosition = column.position;
          const hasValidPosition =
            Number.isInteger(insertionPosition) &&
            insertionPosition >= 0 &&
            insertionPosition <= columnIds.length;

          if (hasValidPosition) {
            columnIds.splice(insertionPosition, 0, column.id);

            for (
              let position = insertionPosition;
              position < table.columnIds.length;
              position += 1
            ) {
              const shiftedId = table.columnIds[position]!;
              const shiftedObject = ownObject(snapshot, shiftedId)!;

              if (shiftedObject.kind === "column") {
                objects[shiftedId] = {
                  ...shiftedObject,
                  position: position + 1,
                };
              }
            }
          } else {
            columnIds.push(column.id);
          }

          objects[table.id] = { ...table, columnIds };
          objects[column.id] = column;

          return acceptedOperation(registry, operation, {
            formatVersion: 1,
            objects,
          });
        }

        case "add-index": {
          if (ownObject(snapshot, operation.index.id)) {
            return duplicateObjectIdentity(operation.index.id);
          }

          const table = ownObject(snapshot, operation.tableId);

          if (!table) {
            return missingObject(operation.tableId);
          }

          if (table.kind !== "table") {
            return invalidSchemaOperation(table.id, "wrong-target-kind");
          }

          if (operation.index.parentId !== operation.tableId) {
            return invalidSchemaOperation(
              operation.index.id,
              "owner-mismatch",
            );
          }

          const handlerResult = registry.index.applyOperation(
            undefined,
            operation,
          );

          if (handlerResult.status !== "applied") {
            return invalidSchemaOperation(operation.index.id);
          }

          const index = handlerResult.object;
          return acceptedOperation(registry, operation, {
            formatVersion: 1,
            objects: {
              ...snapshot.objects,
              [index.id]: index,
            },
          });
        }

        case "rename-object":
        case "change-column": {
          const object = ownObject(snapshot, operation.objectId);

          if (!object) {
            return missingObject(operation.objectId);
          }

          if (operation.kind === "change-column" && object.kind !== "column") {
            return invalidSchemaOperation(object.id, "wrong-target-kind");
          }

          const handlerResult = handlerFor(registry, object).applyOperation(
            object,
            operation,
          );

          if (handlerResult.status !== "applied") {
            return invalidSchemaOperation(object.id);
          }

          const updatedObject = handlerResult.object;
          if (updatedObject === object) {
            return acceptedOperation(registry, operation, snapshot);
          }

          return acceptedOperation(registry, operation, {
            formatVersion: 1,
            objects: {
              ...snapshot.objects,
              [object.id]: updatedObject,
            },
          });
        }

        case "remove-object": {
          const object = ownObject(snapshot, operation.objectId);

          if (!object) {
            return missingObject(operation.objectId);
          }

          const removedIds = ownedClosure(registry, snapshot, object);
          const objects: Record<ObjectId, DatabaseObject> = {
            ...snapshot.objects,
          };

          for (const removedId of removedIds) {
            const removedObject = ownObject(snapshot, removedId)!;
            const handlerResult = handlerFor(
              registry,
              removedObject,
            ).applyOperation(removedObject, {
              kind: "remove-object",
              objectId: removedId,
            });

            if (handlerResult.status !== "removed") {
              return invalidSchemaOperation(removedId);
            }

            delete objects[removedId];
          }

          if (object.kind === "column" && !removedIds.has(object.parentId)) {
            const owner = ownObject(snapshot, object.parentId);

            if (owner?.kind === "table") {
              const columnIds = owner.columnIds.filter(
                (columnId) => !removedIds.has(columnId),
              );
              objects[owner.id] = { ...owner, columnIds };

              for (const [position, columnId] of columnIds.entries()) {
                const column = ownObject(snapshot, columnId);

                if (
                  column?.kind === "column" &&
                  column.position !== position
                ) {
                  objects[columnId] = { ...column, position };
                }
              }
            }
          }

          return acceptedOperation(registry, operation, {
            formatVersion: 1,
            objects,
          });
        }

        default:
          return assertNever(operation);
      }
  };

  return {
    analyzeMerge: (input) => analyzeMerge(registry, input, applyOperation),
    compareSnapshots: (input) => compareSchemaSnapshots(registry, input),
    applyOperation,
  };
}
