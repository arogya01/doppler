import {
  columnHandler,
  foreignKeyHandler,
  indexHandler,
  primaryKeyHandler,
  tableHandler,
  uniqueConstraintHandler,
  type ObjectKind,
  type ObjectKindHandler,
  type ObjectOfKind,
  type IdentityCandidateEvidence,
} from "./handlers";
import type {
  DatabaseObject,
  SchemaSnapshot,
} from "../semantic-engine/model";

export type ObjectKindRegistry = {
  readonly [Kind in ObjectKind]: ObjectKindHandler<ObjectOfKind<Kind>>;
};

export function handlerFor<ObjectType extends DatabaseObject>(
  registry: ObjectKindRegistry,
  object: ObjectType,
): ObjectKindHandler<ObjectType> {
  return registry[object.kind] as ObjectKindHandler<ObjectType>;
}

export function identityCandidateEvidence(
  registry: ObjectKindRegistry,
  base: DatabaseObject,
  candidate: DatabaseObject,
  baseSnapshot: SchemaSnapshot,
  candidateSnapshot: SchemaSnapshot,
): IdentityCandidateEvidence | undefined {
  if (base.kind !== candidate.kind) return undefined;
  const handler = handlerFor(registry, base) as ObjectKindHandler<
    DatabaseObject
  >;
  return handler.identityCandidateEvidence(
    base,
    candidate,
    baseSnapshot,
    candidateSnapshot,
  );
}

export const objectKindRegistry = {
  table: tableHandler,
  column: columnHandler,
  "primary-key": primaryKeyHandler,
  "unique-constraint": uniqueConstraintHandler,
  "foreign-key": foreignKeyHandler,
  index: indexHandler,
} satisfies ObjectKindRegistry;
