import type { SemanticChange } from "../semantic-engine/compare";
import type { ObjectId } from "../semantic-engine/ids";
import type {
  ColumnObject,
  DatabaseObject,
  ForeignKeyObject,
  IndexObject,
  PrimaryKeyObject,
  SupportedDataType,
  TableObject,
  UniqueConstraintObject,
  SchemaSnapshot,
  ValidatedSchemaSnapshot,
} from "../semantic-engine/model";

export interface PostgresRenderingProblem {
  readonly reason: string;
  readonly objectIds: readonly ObjectId[];
}

export interface PostgresRenderingContext {
  readonly base?: ValidatedSchemaSnapshot;
  readonly target: ValidatedSchemaSnapshot;
  readonly addedIds: ReadonlySet<ObjectId>;
  readonly removedIds: ReadonlySet<ObjectId>;
  readonly recreateFromBaseIds: ReadonlySet<ObjectId>;
  object(snapshot: ValidatedSchemaSnapshot, objectId: ObjectId): DatabaseObject;
  owner(
    snapshot: ValidatedSchemaSnapshot,
    object: Exclude<DatabaseObject, TableObject>,
  ): TableObject;
  currentOwner(object: Exclude<DatabaseObject, TableObject>): TableObject;
  inlineDefinitions(tableId: ObjectId): readonly string[];
  preservesSharedColumnOrder(column: ColumnObject): boolean;
  isInvariantDependency(objectId: ObjectId): boolean;
}

export interface PostgresRenameRendering {
  readonly scope: string;
  readonly from: string;
  readonly to: string;
  readonly sql: string;
}

export interface PostgresNamespaceRelocation {
  readonly fromNamespace: string;
  readonly toNamespace: string;
  readonly includeOwnedRelations: boolean;
  readonly sql: string;
}

export interface PostgresInvariantClaims {
  readonly relationName?: string;
  readonly constraint?: {
    readonly ownerId: ObjectId;
    readonly name: string;
  };
  readonly primaryKeyOwnerId?: ObjectId;
  readonly uniqueColumnTuple?: {
    readonly tableId: ObjectId;
    readonly columnIds: readonly ObjectId[];
  };
  readonly foreignKeyTarget?: {
    readonly tableId: ObjectId;
    readonly columnIds: readonly ObjectId[];
  };
  readonly foreignKeyEndpoints?: {
    readonly localColumnIds: readonly ObjectId[];
    readonly referencedColumnIds: readonly ObjectId[];
  };
}

export interface PostgresPropertyRendering {
  readonly preDrop?: string;
  readonly immediate?: string;
  readonly deferredAdd?: string;
  readonly problem?: PostgresRenderingProblem;
}

export interface PostgresObjectRendering<ObjectType extends DatabaseObject> {
  readonly sortRank: number;
  invariantClaims(
    object: ObjectType,
    snapshot: SchemaSnapshot,
  ): PostgresInvariantClaims;
  namespaceRelocation?(
    base: ObjectType,
    target: ObjectType,
    context: PostgresRenderingContext,
  ): PostgresNamespaceRelocation;
  validateAdded?(
    object: ObjectType,
    context: PostgresRenderingContext,
  ): PostgresRenderingProblem | undefined;
  additionOrder?(object: ObjectType): number;
  inlineOrder?(object: ObjectType): number;
  inlineDefinition?(
    object: ObjectType,
    context: PostgresRenderingContext,
  ): string;
  fullSchema(
    object: ObjectType,
    context: PostgresRenderingContext,
  ): { readonly phase: number; readonly sql: string } | undefined;
  added(object: ObjectType, context: PostgresRenderingContext): string | undefined;
  removed(object: ObjectType, context: PostgresRenderingContext): string | undefined;
  renameIdentity(
    object: ObjectType,
    context: PostgresRenderingContext,
  ): { readonly scope: string; readonly name: string };
  renamed(
    base: ObjectType,
    target: ObjectType,
    context: PostgresRenderingContext,
  ): PostgresRenameRendering;
  propertyChanged(
    base: ObjectType,
    target: ObjectType,
    change: Extract<SemanticChange, { readonly kind: "property-changed" }>,
    context: PostgresRenderingContext,
  ): PostgresPropertyRendering;
}

const typeSql: Readonly<Record<SupportedDataType, string>> = {
  integer: "INTEGER",
  bigint: "BIGINT",
  text: "TEXT",
  boolean: "BOOLEAN",
  uuid: "UUID",
  date: "DATE",
  timestamp: "TIMESTAMP WITHOUT TIME ZONE",
  timestamptz: "TIMESTAMP WITH TIME ZONE",
};

const supportedColumnTypeCasts: Readonly<
  Record<string, "implicit" | "to-text">
> = {
  "integer:bigint": "implicit",
  "date:timestamp": "implicit",
  "integer:text": "to-text",
  "bigint:text": "to-text",
  "boolean:text": "to-text",
  "uuid:text": "to-text",
  "date:text": "to-text",
  "timestamp:text": "to-text",
  "timestamptz:text": "to-text",
};

function quote(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function qualified(namespace: string, name: string): string {
  return `${quote(namespace)}.${quote(name)}`;
}

function columnNames(
  context: PostgresRenderingContext,
  columnIds: readonly ObjectId[],
): string {
  return columnIds
    .map((columnId) => {
      const column = context.object(context.target, columnId);
      if (column.kind !== "column") {
        throw new Error("Validated constraints must reference columns");
      }
      return quote(column.name);
    })
    .join(", ");
}

function constraintDefinition(
  constraint: PrimaryKeyObject | UniqueConstraintObject | ForeignKeyObject,
  context: PostgresRenderingContext,
): string {
  const prefix = `CONSTRAINT ${quote(constraint.name)}`;
  const columns = columnNames(context, constraint.columnIds);
  if (constraint.kind === "primary-key") return `${prefix} PRIMARY KEY (${columns})`;
  if (constraint.kind === "unique-constraint") return `${prefix} UNIQUE (${columns})`;
  const referencedTable = context.object(context.target, constraint.referencedTableId);
  if (referencedTable.kind !== "table") {
    throw new Error("Validated foreign keys must reference tables");
  }
  return `${prefix} FOREIGN KEY (${columns}) REFERENCES ${qualified(
    referencedTable.namespace,
    referencedTable.name,
  )} (${columnNames(context, constraint.referencedColumnIds)})`;
}

function ownedRename(
  base: Exclude<DatabaseObject, TableObject>,
  target: Exclude<DatabaseObject, TableObject>,
  context: PostgresRenderingContext,
  objectClass: "COLUMN" | "CONSTRAINT",
): PostgresRenameRendering {
  const baseOwner = context.owner(context.base!, base);
  const targetOwner = context.owner(context.target, target);
  return {
    scope: JSON.stringify([objectClass, baseOwner.namespace, targetOwner.name]),
    from: base.name,
    to: target.name,
    sql: `ALTER TABLE ${qualified(baseOwner.namespace, targetOwner.name)}\n  RENAME ${
      objectClass
    } ${quote(base.name)} TO ${quote(target.name)};`,
  };
}

function ownedRenameIdentity(
  object: Exclude<DatabaseObject, TableObject>,
  context: PostgresRenderingContext,
  objectClass: "COLUMN" | "CONSTRAINT",
): { readonly scope: string; readonly name: string } {
  const baseOwner = context.owner(context.base!, object);
  const currentOwner = context.currentOwner(object);
  return {
    scope: JSON.stringify([
      objectClass,
      baseOwner.namespace,
      currentOwner.name,
    ]),
    name: object.name,
  };
}

function constraintAddition(
  object: PrimaryKeyObject | UniqueConstraintObject | ForeignKeyObject,
  context: PostgresRenderingContext,
): string {
  const owner = context.owner(context.target, object);
  return `ALTER TABLE ${qualified(owner.namespace, owner.name)}\n  ADD ${constraintDefinition(
    object,
    context,
  )};`;
}

function constraintDrop(
  object: PrimaryKeyObject | UniqueConstraintObject | ForeignKeyObject,
  context: PostgresRenderingContext,
): string {
  const owner = context.currentOwner(object);
  return `ALTER TABLE ${qualified(owner.namespace, owner.name)}\n  DROP CONSTRAINT ${quote(
    object.name,
  )};`;
}

function constraintPolicy<ObjectType extends
  | PrimaryKeyObject
  | UniqueConstraintObject>(
  sortRank: number,
  primaryKey: boolean,
): PostgresObjectRendering<ObjectType> {
  return {
    sortRank,
    invariantClaims: (object) => ({
      relationName: object.name,
      constraint: { ownerId: object.parentId, name: object.name },
      ...(primaryKey ? { primaryKeyOwnerId: object.parentId } : {}),
      uniqueColumnTuple: {
        tableId: object.parentId,
        columnIds: object.columnIds,
      },
    }),
    inlineOrder: () => 0,
    inlineDefinition: (object, context) => constraintDefinition(object, context),
    fullSchema: () => undefined,
    added: (object, context) =>
      context.addedIds.has(object.parentId)
        ? undefined
        : constraintAddition(object, context),
    removed: (object, context) =>
      context.removedIds.has(object.parentId)
        ? undefined
        : constraintDrop(object, context),
    renameIdentity: (object, context) =>
      ownedRenameIdentity(object, context, "CONSTRAINT"),
    renamed: (base, target, context) =>
      ownedRename(base, target, context, "CONSTRAINT"),
    propertyChanged: (base, target, change, context) =>
      change.property === "namespace"
        ? {}
        : {
            preDrop: constraintDrop(
              context.recreateFromBaseIds.has(target.id) ? base : target,
              context,
            ),
            deferredAdd: constraintAddition(target, context),
          },
  };
}

function sameIds(left: readonly ObjectId[], right: readonly ObjectId[]): boolean {
  return left.length === right.length && left.every((id) => right.includes(id));
}

function indexCreation(object: IndexObject, context: PostgresRenderingContext): string {
  const owner = context.owner(context.target, object);
  return `CREATE ${object.unique ? "UNIQUE " : ""}INDEX ${quote(
    object.name,
  )}\n  ON ${qualified(owner.namespace, owner.name)} (${columnNames(
    context,
    object.columnIds,
  )});`;
}

function indexDrop(object: IndexObject, context: PostgresRenderingContext): string {
  const owner = context.currentOwner(object);
  return `DROP INDEX ${qualified(owner.namespace, object.name)};`;
}

export const tablePostgres: PostgresObjectRendering<TableObject> = {
  sortRank: 0,
  invariantClaims: (object) => ({ relationName: object.name }),
  namespaceRelocation: (base, target) => ({
    fromNamespace: base.namespace,
    toNamespace: target.namespace,
    includeOwnedRelations: true,
    sql: `ALTER TABLE ${qualified(base.namespace, target.name)}\n  SET SCHEMA ${quote(
      target.namespace,
    )};`,
  }),
  fullSchema: (object, context) => ({
    phase: 10,
    sql: `CREATE TABLE ${qualified(object.namespace, object.name)} (\n${context
      .inlineDefinitions(object.id)
      .map((line) => `  ${line}`)
      .join(",\n")}\n);`,
  }),
  added: (object, context) =>
    `CREATE TABLE ${qualified(object.namespace, object.name)} (\n${context
      .inlineDefinitions(object.id)
      .map((line) => `  ${line}`)
      .join(",\n")}\n);`,
  removed: (object) => `DROP TABLE ${qualified(object.namespace, object.name)};`,
  renameIdentity: (object) => ({
    scope: JSON.stringify(["RELATION", object.namespace]),
    name: object.name,
  }),
  renamed: (base, target) => ({
    scope: JSON.stringify(["RELATION", base.namespace]),
    from: base.name,
    to: target.name,
    sql: `ALTER TABLE ${qualified(base.namespace, base.name)}\n  RENAME TO ${quote(
      target.name,
    )};`,
  }),
  propertyChanged: (base, target, change) => {
    if (change.property === "namespace") return {};
    if (change.property === "columnIds") {
      return sameIds(base.columnIds, target.columnIds)
        ? {
            problem: {
              reason: "table-column-order-change",
              objectIds: [target.id],
            },
          }
        : {};
    }
    return {
      problem: {
        reason: `table-${change.property}-change`,
        objectIds: [target.id],
      },
    };
  },
};

export const columnPostgres: PostgresObjectRendering<ColumnObject> = {
  sortRank: 1,
  invariantClaims: () => ({}),
  validateAdded: (object, context) => {
    if (!context.base) return undefined;
    const targetOwner = context.owner(context.target, object);
    if (context.base.objects[targetOwner.id]?.kind !== "table") return undefined;
    const addedColumnIds = targetOwner.columnIds.filter((columnId) =>
      context.addedIds.has(columnId),
    );
    if (object.id !== addedColumnIds[0]) return undefined;
    const firstAddedPosition = targetOwner.columnIds.findIndex((columnId) =>
      context.addedIds.has(columnId),
    );
    const suffixContainsSharedColumn = targetOwner.columnIds
      .slice(firstAddedPosition)
      .some((columnId) => !context.addedIds.has(columnId));
    return suffixContainsSharedColumn
      ? {
          reason: "column-addition-not-suffix",
          objectIds: addedColumnIds,
        }
      : undefined;
  },
  additionOrder: (object) => object.position,
  inlineOrder: (object) => object.position,
  inlineDefinition: (object) =>
    `${quote(object.name)} ${typeSql[object.dataType]}${
      object.nullable ? "" : " NOT NULL"
    }`,
  fullSchema: () => undefined,
  added: (object, context) => {
    if (context.addedIds.has(object.parentId)) return undefined;
    const owner = context.owner(context.target, object);
    return `ALTER TABLE ${qualified(owner.namespace, owner.name)}\n  ADD COLUMN ${quote(
      object.name,
    )} ${typeSql[object.dataType]}${object.nullable ? "" : " NOT NULL"};`;
  },
  removed: (object, context) => {
    if (context.removedIds.has(object.parentId)) return undefined;
    const owner = context.currentOwner(object);
    return `ALTER TABLE ${qualified(owner.namespace, owner.name)}\n  DROP COLUMN ${quote(
      object.name,
    )};`;
  },
  renameIdentity: (object, context) =>
    ownedRenameIdentity(object, context, "COLUMN"),
  renamed: (base, target, context) => ownedRename(base, target, context, "COLUMN"),
  propertyChanged: (base, target, change, context) => {
    if (change.property === "namespace") return {};
    if (change.property === "position") {
      return context.preservesSharedColumnOrder(target)
        ? {}
        : {
            problem: {
              reason: "column-position-change",
              objectIds: [target.id],
            },
          };
    }
    const owner = context.owner(context.target, target);
    const prefix = `ALTER TABLE ${qualified(
      owner.namespace,
      owner.name,
    )}\n  ALTER COLUMN ${quote(target.name)}`;
    if (change.property === "dataType") {
      const cast = supportedColumnTypeCasts[`${base.dataType}:${target.dataType}`];
      if (!cast) {
        return {
          problem: {
            reason: "unsupported-column-type-change",
            objectIds: [target.id],
          },
        };
      }
      return {
        immediate: `${prefix} TYPE ${typeSql[target.dataType]}${
          cast === "to-text" ? ` USING ${quote(target.name)}::TEXT` : ""
        };`,
      };
    }
    if (change.property === "nullable") {
      return {
        immediate: `${prefix} ${target.nullable ? "DROP" : "SET"} NOT NULL;`,
      };
    }
    return {
      problem: {
        reason: `column-${change.property}-change`,
        objectIds: [target.id],
      },
    };
  },
};

export const primaryKeyPostgres = constraintPolicy<PrimaryKeyObject>(2, true);
export const uniqueConstraintPostgres =
  constraintPolicy<UniqueConstraintObject>(3, false);

export const foreignKeyPostgres: PostgresObjectRendering<ForeignKeyObject> = {
  sortRank: 4,
  invariantClaims: (object, snapshot) => {
    const localColumnsExist = object.columnIds.every((columnId) => {
      const column = snapshot.objects[columnId];
      return column?.kind === "column" && column.parentId === object.parentId;
    });
    const targetColumnsExist = object.referencedColumnIds.every((columnId) => {
      const column = snapshot.objects[columnId];
      return (
        column?.kind === "column" && column.parentId === object.referencedTableId
      );
    });
    const endpointsExist =
      localColumnsExist &&
      targetColumnsExist &&
      object.columnIds.length === object.referencedColumnIds.length;
    return {
      constraint: { ownerId: object.parentId, name: object.name },
      ...(targetColumnsExist
        ? {
            foreignKeyTarget: {
              tableId: object.referencedTableId,
              columnIds: object.referencedColumnIds,
            },
          }
        : {}),
      ...(endpointsExist
        ? {
            foreignKeyEndpoints: {
              localColumnIds: object.columnIds,
              referencedColumnIds: object.referencedColumnIds,
            },
          }
        : {}),
    };
  },
  fullSchema: (object, context) => ({
    phase: 20,
    sql: constraintAddition(object, context),
  }),
  added: constraintAddition,
  removed: (object, context) => {
    const ownerRemoved = context.removedIds.has(object.parentId);
    const targetRemoved = context.removedIds.has(object.referencedTableId);
    return ownerRemoved && (!targetRemoved || object.parentId === object.referencedTableId)
      ? undefined
      : constraintDrop(object, context);
  },
  renameIdentity: (object, context) =>
    ownedRenameIdentity(object, context, "CONSTRAINT"),
  renamed: (base, target, context) =>
    ownedRename(base, target, context, "CONSTRAINT"),
  propertyChanged: (base, target, change, context) =>
    change.property === "namespace"
      ? {}
      : {
          preDrop: constraintDrop(
            context.recreateFromBaseIds.has(target.id) ? base : target,
            context,
          ),
          deferredAdd: constraintAddition(target, context),
        },
};

export const indexPostgres: PostgresObjectRendering<IndexObject> = {
  sortRank: 5,
  invariantClaims: (object) => ({
    relationName: object.name,
    ...(object.unique
      ? {
          uniqueColumnTuple: {
            tableId: object.parentId,
            columnIds: object.columnIds,
          },
        }
      : {}),
  }),
  fullSchema: (object, context) => ({
    phase: context.isInvariantDependency(object.id) ? 15 : 30,
    sql: indexCreation(object, context),
  }),
  added: indexCreation,
  removed: (object, context) =>
    context.removedIds.has(object.parentId) ? undefined : indexDrop(object, context),
  renameIdentity: (object) => ({
    scope: JSON.stringify(["RELATION", object.namespace]),
    name: object.name,
  }),
  renamed: (base, target) => ({
    scope: JSON.stringify(["RELATION", base.namespace]),
    from: base.name,
    to: target.name,
    sql: `ALTER INDEX ${qualified(base.namespace, base.name)}\n  RENAME TO ${quote(
      target.name,
    )};`,
  }),
  propertyChanged: (base, target, change, context) =>
    change.property === "namespace"
      ? {}
      : {
          preDrop: indexDrop(
            context.recreateFromBaseIds.has(target.id) ? base : target,
            context,
          ),
          deferredAdd: indexCreation(target, context),
        },
};
