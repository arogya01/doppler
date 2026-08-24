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

export type ObjectKindRegistry = {
  readonly [Kind in ObjectKind]: ObjectKindHandler<ObjectOfKind<Kind>>;
};

export const objectKindRegistry = {
  table: tableHandler,
  column: columnHandler,
  "primary-key": primaryKeyHandler,
  "unique-constraint": uniqueConstraintHandler,
  "foreign-key": foreignKeyHandler,
  index: indexHandler,
} satisfies ObjectKindRegistry;
