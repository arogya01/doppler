import type { DatabaseObject, SchemaSnapshot } from "../semantic-engine";
import { objectOwnerId } from "../semantic-engine/model";

export function databaseObjectAddress(
  snapshot: SchemaSnapshot,
  object: DatabaseObject,
): readonly string[] | undefined {
  const ownerId = objectOwnerId(object);
  if (ownerId === undefined) {
    return [object.namespace, object.name];
  }
  const owner = Object.prototype.hasOwnProperty.call(snapshot.objects, ownerId)
    ? snapshot.objects[ownerId]
    : undefined;
  if (!owner || objectOwnerId(owner) !== undefined) {
    return undefined;
  }
  return [owner.namespace, owner.name, object.name];
}

export function databaseObjectAddressKey(
  snapshot: SchemaSnapshot,
  object: DatabaseObject,
): string | undefined {
  const address = databaseObjectAddress(snapshot, object);
  return address === undefined
    ? undefined
    : JSON.stringify([object.kind, ...address]);
}
