import { handlerFor, type ObjectKindRegistry } from "../object-kinds/registry";
import type { ObjectId } from "./ids";
import type {
  DatabaseObject,
  SchemaSnapshot,
  ValidatedSchemaSnapshot,
} from "./model";
import type { SemanticResult } from "./result";
import { validateSchemaSnapshotWithRegistry } from "./validate";

export interface PairObjectIdentityInput {
  readonly snapshot: SchemaSnapshot;
  readonly candidateObjectId: ObjectId;
  readonly establishedObjectId: ObjectId;
}

export function pairObjectIdentity(
  registry: ObjectKindRegistry,
  input: PairObjectIdentityInput,
): SemanticResult<ValidatedSchemaSnapshot> {
  const candidate = Object.prototype.hasOwnProperty.call(
    input.snapshot.objects,
    input.candidateObjectId,
  )
    ? input.snapshot.objects[input.candidateObjectId]
    : undefined;
  if (!candidate) {
    return {
      ok: false,
      problems: [{ kind: "missing-object", objectId: input.candidateObjectId }],
    };
  }
  if (
    input.candidateObjectId !== input.establishedObjectId &&
    Object.prototype.hasOwnProperty.call(
      input.snapshot.objects,
      input.establishedObjectId,
    )
  ) {
    return {
      ok: false,
      problems: [
        {
          kind: "duplicate-object-identity",
          objectId: input.establishedObjectId,
        },
      ],
    };
  }

  const objects = Object.create(null) as Record<ObjectId, DatabaseObject>;
  for (const object of Object.values(input.snapshot.objects)) {
    const remapped = handlerFor(registry, object).remapIdentity(
      object,
      input.candidateObjectId,
      input.establishedObjectId,
    );
    objects[remapped.id] = remapped;
  }
  return validateSchemaSnapshotWithRegistry(
    { formatVersion: 1, objects },
    registry,
  );
}
