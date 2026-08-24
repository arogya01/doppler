import type { ObjectKindHandler } from "../object-kinds/handlers";
import type { ObjectKindRegistry } from "../object-kinds/registry";
import {
  compareSchemaSnapshots,
  type CompareSnapshotsInput,
  type SemanticDiff,
} from "./compare";
import type { ObjectId } from "./ids";
import {
  validateSchemaSnapshot,
  type ColumnObject,
  type DatabaseObject,
  type IndexObject,
  type SchemaSnapshot,
  type SupportedDataType,
  type TableObject,
  type ValidatedSchemaSnapshot,
} from "./model";
import type {
  InvalidSchemaOperationReason,
  SemanticProblem,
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

export interface SemanticEngine {
  applyOperation(
    input: ApplyOperationInput,
  ): SemanticResult<AppliedOperation>;
  compareSnapshots(
    input: CompareSnapshotsInput,
  ): SemanticResult<SemanticDiff>;
}

function ownObject(
  snapshot: SchemaSnapshot,
  objectId: ObjectId,
): DatabaseObject | undefined {
  return Object.prototype.hasOwnProperty.call(snapshot.objects, objectId)
    ? snapshot.objects[objectId]
    : undefined;
}

function handlerFor<ObjectType extends DatabaseObject>(
  registry: ObjectKindRegistry,
  object: ObjectType,
): ObjectKindHandler<ObjectType> {
  return registry[object.kind] as ObjectKindHandler<ObjectType>;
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
  const validated = validateSchemaSnapshot(candidate);

  if (!validated.ok) {
    return validated;
  }

  const handlerProblems: SemanticProblem[] = [];

  for (const registryId of Object.keys(candidate.objects).sort()) {
    const object = ownObject(candidate, registryId as ObjectId)!;
    const handler = handlerFor(registry, object);
    handlerProblems.push(...handler.validateProperties(object));
    handlerProblems.push(...handler.validateDependencies(object, candidate));

    const seenReferences = new Set<ObjectId>();
    for (const referencedId of handler.referencedIds(object)) {
      if (seenReferences.has(referencedId)) {
        continue;
      }

      seenReferences.add(referencedId);
      if (!ownObject(candidate, referencedId)) {
        handlerProblems.push({
          kind: "invalid-reference",
          objectId: object.id,
          referencedId,
        });
      }
    }
  }

  if (handlerProblems.length > 0) {
    return { ok: false, problems: handlerProblems };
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
  return {
    compareSnapshots: (input) => compareSchemaSnapshots(registry, input),
    applyOperation: ({ snapshot, operation }) => {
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
    },
  };
}
