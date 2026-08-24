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
} from "./handlers";
import type { DatabaseObject } from "../semantic-engine/model";

export type ObjectKindRegistry = {
  readonly [Kind in ObjectKind]: ObjectKindHandler<ObjectOfKind<Kind>>;
};

export function handlerFor<ObjectType extends DatabaseObject>(
  registry: ObjectKindRegistry,
  object: ObjectType,
): ObjectKindHandler<ObjectType> {
  return registry[object.kind] as ObjectKindHandler<ObjectType>;
}

export const objectKindRegistry = {
  table: tableHandler,
  column: columnHandler,
  "primary-key": primaryKeyHandler,
  "unique-constraint": uniqueConstraintHandler,
  "foreign-key": foreignKeyHandler,
  index: indexHandler,
} satisfies ObjectKindRegistry;
