import type { DatabaseObject, SchemaSnapshot } from "../semantic-engine";
import { objectAddressParts } from "../semantic-engine/model";

export function databaseObjectAddressKey(
  snapshot: SchemaSnapshot,
  object: DatabaseObject,
): string | undefined {
  const address = objectAddressParts(snapshot, object);
  return address === undefined
    ? undefined
    : JSON.stringify([object.kind, ...address]);
}
