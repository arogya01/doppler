import { expect, test } from "vitest";
import { objectKindRegistry } from "../object-kinds/registry";
import {
  createSemanticEngine,
  objectId,
  type ObjectId,
  type SchemaSnapshot,
  type SupportedDataType,
  type ValidatedSchemaSnapshot,
} from "../semantic-engine";
import { postgresSchema } from ".";

const ids = {
  table: objectId("table_users"),
  email: objectId("column_email"),
  name: objectId("column_name"),
  index: objectId("index_email"),
} as const;

function snapshot(input: {
  readonly emailName?: string;
  readonly emailNullable?: boolean;
  readonly includeName?: boolean;
  readonly includeIndex?: boolean;
  readonly reverseColumns?: boolean;
  readonly namespace?: string;
  readonly tableName?: string;
} = {}): SchemaSnapshot {
  const namespace = input.namespace ?? "public";
  const columnIds: ObjectId[] = [ids.email];
  if (input.includeName) columnIds.push(ids.name);
  if (input.reverseColumns) columnIds.reverse();
  const objects: Record<ObjectId, SchemaSnapshot["objects"][ObjectId]> = {
    [ids.table]: {
      id: ids.table,
      kind: "table",
      namespace,
      name: input.tableName ?? "users",
      columnIds,
    },
    [ids.email]: {
      id: ids.email,
      kind: "column",
      namespace,
      name: input.emailName ?? "email",
      parentId: ids.table,
      dataType: "text",
      nullable: input.emailNullable ?? false,
      position: input.reverseColumns ? 1 : 0,
    },
  };
  if (input.includeName) {
    objects[ids.name] = {
      id: ids.name,
      kind: "column",
      namespace,
      name: "name",
      parentId: ids.table,
      dataType: "text",
      nullable: true,
      position: input.reverseColumns ? 0 : 1,
    };
  }
  if (input.includeIndex) {
    objects[ids.index] = {
      id: ids.index,
      kind: "index",
      namespace,
      name: "users_email_idx",
      parentId: ids.table,
      columnIds: [ids.email],
      unique: false,
    };
  }
  return { formatVersion: 1, objects };
}

function diff(base: SchemaSnapshot, target: SchemaSnapshot) {
  const compared = createSemanticEngine(objectKindRegistry).compareSnapshots({
    base,
    target,
  });
  expect(compared.ok).toBe(true);
  if (!compared.ok) throw new Error("Expected valid snapshots");
  return compared.value;
}

function withEmailType(
  input: SchemaSnapshot,
  dataType: SupportedDataType,
): SchemaSnapshot {
  const email = input.objects[ids.email]!;
  if (email.kind !== "column") throw new Error("Expected email column");
  return {
    ...input,
    objects: {
      ...input.objects,
      [ids.email]: { ...email, dataType },
    },
  };
}

function withIndexColumns(
  input: SchemaSnapshot,
  columnIds: readonly ObjectId[],
): SchemaSnapshot {
  const index = input.objects[ids.index]!;
  if (index.kind !== "index") throw new Error("Expected index");
  return {
    ...input,
    objects: {
      ...input.objects,
      [ids.index]: { ...index, columnIds },
    },
  };
}

test("renders renames before properties and creations before dependents", () => {
  const migration = diff(
    snapshot(),
    snapshot({ emailName: "primary_email", emailNullable: true, includeIndex: true }),
  );

  const first = postgresSchema.renderMigration(migration);
  const second = postgresSchema.renderMigration(migration);

  expect(first).toEqual(second);
  expect(first).toEqual({
    ok: true,
    value: `ALTER TABLE "public"."users"
  RENAME COLUMN "email" TO "primary_email";

ALTER TABLE "public"."users"
  ALTER COLUMN "primary_email" DROP NOT NULL;

CREATE INDEX "users_email_idx"
  ON "public"."users" ("primary_email");
`,
  });
});

test("removes references before the column they depend on", () => {
  const migration = diff(
    snapshot({ includeName: true, includeIndex: true }),
    {
      formatVersion: 1,
      objects: {
        [ids.table]: {
          id: ids.table,
          kind: "table",
          namespace: "public",
          name: "users",
          columnIds: [ids.name],
        },
        [ids.name]: {
          id: ids.name,
          kind: "column",
          namespace: "public",
          name: "name",
          parentId: ids.table,
          dataType: "text",
          nullable: true,
          position: 0,
        },
      },
    },
  );

  expect(postgresSchema.renderMigration(migration)).toEqual({
    ok: true,
    value: `DROP INDEX "public"."users_email_idx";

ALTER TABLE "public"."users"
  DROP COLUMN "email";
`,
  });
});

test("returns an explicit problem for a change with no safe SQL form", () => {
  const migration = diff(
    snapshot({ includeName: true }),
    snapshot({ includeName: true, reverseColumns: true }),
  );

  const result = postgresSchema.renderMigration(migration);
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.problems).toContainEqual({
    kind: "unsupported-rendering",
    reason: "column-position-change",
    objectIds: [ids.email],
  });
  expect(result).not.toHaveProperty("value");
});

// Keeps the public API honest: callers receive a trusted diff, not two loose
// snapshots that the renderer might silently reinterpret.
test("accepts the validated snapshots carried by SemanticDiff", () => {
  const migration = diff(snapshot(), snapshot());
  const trusted: ValidatedSchemaSnapshot = migration.target;
  expect(trusted.formatVersion).toBe(1);
  expect(postgresSchema.renderMigration(migration)).toEqual({ ok: true, value: "" });
});

test("renames through the old namespace before moving the table", () => {
  const migration = diff(
    snapshot(),
    snapshot({
      namespace: "sales",
      tableName: "accounts",
      emailName: "primary_email",
    }),
  );

  expect(postgresSchema.renderMigration(migration)).toEqual({
    ok: true,
    value: `ALTER TABLE "public"."users"
  RENAME TO "accounts";

ALTER TABLE "public"."accounts"
  RENAME COLUMN "email" TO "primary_email";

ALTER TABLE "public"."accounts"
  SET SCHEMA "sales";
`,
  });
});

test("rejects a PostgreSQL column cast outside the handler policy", () => {
  const target = withEmailType(snapshot(), "integer");

  expect(postgresSchema.renderMigration(diff(snapshot(), target))).toEqual({
    ok: false,
    problems: [
      {
        kind: "unsupported-rendering",
        reason: "unsupported-column-type-change",
        objectIds: [ids.email],
      },
    ],
  });
});

test("renders the handler's supported widening cast", () => {
  const base = withEmailType(snapshot(), "integer");
  const target = withEmailType(snapshot(), "bigint");

  expect(postgresSchema.renderMigration(diff(base, target))).toEqual({
    ok: true,
    value: `ALTER TABLE "public"."users"
  ALTER COLUMN "email" TYPE BIGINT;
`,
  });
});

test("renders an explicit USING expression for a supported text cast", () => {
  const base = withEmailType(snapshot(), "integer");

  expect(postgresSchema.renderMigration(diff(base, snapshot()))).toEqual({
    ok: true,
    value: `ALTER TABLE "public"."users"
  ALTER COLUMN "email" TYPE TEXT USING "email"::TEXT;
`,
  });
});

test("drops changed dependencies before altering column properties", () => {
  const base = withEmailType(
    snapshot({ includeName: true, includeIndex: true }),
    "integer",
  );
  const target = withIndexColumns(
    withEmailType(
      snapshot({ includeName: true, includeIndex: true }),
      "bigint",
    ),
    [ids.name],
  );

  expect(postgresSchema.renderMigration(diff(base, target))).toEqual({
    ok: true,
    value: `DROP INDEX "public"."users_email_idx";

ALTER TABLE "public"."users"
  ALTER COLUMN "email" TYPE BIGINT;

CREATE INDEX "users_email_idx"
  ON "public"."users" ("name");
`,
  });
});
