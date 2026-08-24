import { expect, test } from "vitest";
import {
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import {
  createSemanticEngine,
  objectId,
  type DatabaseObject,
  type ObjectId,
  type SchemaSnapshot,
  type SemanticDiff,
} from "../semantic-engine";
import { createPostgresSchemaAdapter, postgresSchema } from ".";

const id = (value: string) => objectId(value);

function schema(...objects: readonly DatabaseObject[]): SchemaSnapshot {
  return {
    formatVersion: 1,
    objects: Object.fromEntries(
      objects.map((object) => [object.id, object]),
    ) as SchemaSnapshot["objects"],
  };
}

function table(
  objectId: ObjectId,
  name: string,
  columnIds: readonly ObjectId[],
  namespace = "public",
): DatabaseObject {
  return { id: objectId, kind: "table", namespace, name, columnIds };
}

function column(
  objectId: ObjectId,
  parentId: ObjectId,
  name: string,
  position: number,
  namespace = "public",
): DatabaseObject {
  return {
    id: objectId,
    kind: "column",
    namespace,
    name,
    parentId,
    dataType: "integer",
    nullable: false,
    position,
  };
}

function unique(
  objectId: ObjectId,
  parentId: ObjectId,
  name: string,
  columnIds: readonly ObjectId[],
  namespace = "public",
): DatabaseObject {
  return {
    id: objectId,
    kind: "unique-constraint",
    namespace,
    name,
    parentId,
    columnIds,
  };
}

function foreignKey(
  objectId: ObjectId,
  parentId: ObjectId,
  name: string,
  columnIds: readonly ObjectId[],
  referencedTableId: ObjectId,
  referencedColumnIds: readonly ObjectId[],
  namespace = "public",
): DatabaseObject {
  return {
    id: objectId,
    kind: "foreign-key",
    namespace,
    name,
    parentId,
    columnIds,
    referencedTableId,
    referencedColumnIds,
  };
}

function index(
  objectId: ObjectId,
  parentId: ObjectId,
  name: string,
  columnIds: readonly ObjectId[],
  uniqueIndex = false,
): DatabaseObject {
  return {
    id: objectId,
    kind: "index",
    namespace: "public",
    name,
    parentId,
    columnIds,
    unique: uniqueIndex,
  };
}

function compare(base: SchemaSnapshot, target: SchemaSnapshot): SemanticDiff {
  const result = createSemanticEngine(objectKindRegistry).compareSnapshots({
    base,
    target,
  });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error("Expected valid snapshots");
  return result.value;
}

function mutualForeignKeys(): SchemaSnapshot {
  const a = id("table_a");
  const aId = id("column_a_id");
  const aB = id("column_a_b");
  const b = id("table_b");
  const bId = id("column_b_id");
  const bA = id("column_b_a");
  return schema(
    table(a, "a", [aId, aB]),
    column(aId, a, "id", 0),
    column(aB, a, "b_id", 1),
    unique(id("unique_a"), a, "a_id_key", [aId]),
    foreignKey(id("fk_a_b"), a, "a_b_fkey", [aB], b, [bId]),
    table(b, "b", [bId, bA]),
    column(bId, b, "id", 0),
    column(bA, b, "a_id", 1),
    unique(id("unique_b"), b, "b_id_key", [bId]),
    foreignKey(id("fk_b_a"), b, "b_a_fkey", [bA], a, [aId]),
  );
}

test("renders and re-imports mutual foreign keys after every table", async () => {
  const rendered = postgresSchema.renderSnapshot(mutualForeignKeys());
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;

  const secondTableEnd = rendered.value.indexOf(");", rendered.value.indexOf("CREATE TABLE", 1));
  const firstForeignKey = rendered.value.indexOf("ADD CONSTRAINT");
  expect(firstForeignKey).toBeGreaterThan(secondTableEnd);
  expect(rendered.value.match(/ALTER TABLE/g)).toHaveLength(2);

  let next = 0;
  const imported = await postgresSchema.importSql({
    sql: rendered.value,
    nextId: () => id(`imported-${++next}`),
  });
  expect(imported).toEqual(expect.objectContaining({ ok: true }));
  if (imported.ok) {
    expect(
      Object.values(imported.value.snapshot.objects).filter(
        (object) => object.kind === "foreign-key",
      ),
    ).toHaveLength(2);
  }
});

test("renders a unique-index provider before its foreign key", () => {
  const parent = id("table_parent");
  const parentId = id("column_parent_id");
  const child = id("table_child");
  const childParentId = id("column_child_parent_id");
  const provider = id("index_parent_id_unique");
  const fk = id("foreign_key_child_parent");
  const rendered = postgresSchema.renderSnapshot(
    schema(
      table(parent, "parent", [parentId]),
      column(parentId, parent, "id", 0),
      table(child, "child", [childParentId]),
      column(childParentId, child, "parent_id", 0),
      index(provider, parent, "parent_id_unique_idx", [parentId], true),
      foreignKey(
        fk,
        child,
        "child_parent_fkey",
        [childParentId],
        parent,
        [parentId],
      ),
    ),
  );

  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  expect(rendered.value.indexOf('CREATE UNIQUE INDEX "parent_id_unique_idx"')).toBeLessThan(
    rendered.value.indexOf('ADD CONSTRAINT "child_parent_fkey"'),
  );
});

test("re-adds a changed foreign key only after its newly added target", () => {
  const owner = id("table_owner");
  const ownerId = id("column_owner_id");
  const ownerRef = id("column_owner_ref");
  const oldTarget = id("table_old_target");
  const oldId = id("column_old_id");
  const newTarget = id("table_new_target");
  const newId = id("column_new_id");
  const fk = id("fk_owner_target");
  const base = schema(
    table(owner, "owner", [ownerId, ownerRef]),
    column(ownerId, owner, "id", 0),
    column(ownerRef, owner, "target_id", 1),
    table(oldTarget, "old_target", [oldId]),
    column(oldId, oldTarget, "id", 0),
    unique(id("unique_old"), oldTarget, "old_target_id_key", [oldId]),
    foreignKey(fk, owner, "owner_target_fkey", [ownerRef], oldTarget, [oldId]),
  );
  const target = schema(
    ...Object.values(base.objects).filter((object) => object.id !== fk),
    foreignKey(fk, owner, "owner_target_fkey", [ownerRef], newTarget, [newId]),
    table(newTarget, "new_target", [newId]),
    column(newId, newTarget, "id", 0),
    unique(id("unique_new"), newTarget, "new_target_id_key", [newId]),
  );

  const rendered = postgresSchema.renderMigration(compare(base, target));
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  expect(rendered.value.indexOf("DROP CONSTRAINT")).toBeLessThan(
    rendered.value.indexOf('CREATE TABLE "public"."new_target"'),
  );
  expect(rendered.value.indexOf('CREATE TABLE "public"."new_target"')).toBeLessThan(
    rendered.value.lastIndexOf("ADD CONSTRAINT"),
  );
});

test("adds a uniqueness provider before an adversarially addressed foreign key", () => {
  const child = id("table_a_child");
  const childParent = id("column_child_parent");
  const parent = id("table_z_parent");
  const parentId = id("column_parent_id");
  const provider = id("unique_z_provider");
  const fk = id("foreign_key_a_reference");
  const base = schema(
    table(child, "a_child", [childParent]),
    column(childParent, child, "parent_id", 0),
    table(parent, "z_parent", [parentId]),
    column(parentId, parent, "id", 0),
  );
  const target = schema(
    ...Object.values(base.objects),
    unique(provider, parent, "z_parent_id_key", [parentId]),
    foreignKey(
      fk,
      child,
      "a_child_parent_fkey",
      [childParent],
      parent,
      [parentId],
    ),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: true,
    value: `ALTER TABLE "public"."z_parent"
  ADD CONSTRAINT "z_parent_id_key" UNIQUE ("id");

ALTER TABLE "public"."a_child"
  ADD CONSTRAINT "a_child_parent_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."z_parent" ("id");
`,
  });
});

test("orders every potential provider deterministically before its foreign key", () => {
  const child = id("table_m_child");
  const childParent = id("column_child_parent");
  const parent = id("table_parent");
  const parentId = id("column_parent_id");
  const selectedProvider = id("unique_a_selected");
  const otherProvider = id("unique_z_other");
  const fk = id("foreign_key_m_reference");
  const base = schema(
    table(child, "m_child", [childParent]),
    column(childParent, child, "parent_id", 0),
    table(parent, "parent", [parentId]),
    column(parentId, parent, "id", 0),
  );
  const target = schema(
    ...Object.values(base.objects),
    unique(selectedProvider, parent, "z_selected_key", [parentId]),
    unique(otherProvider, parent, "a_other_key", [parentId]),
    foreignKey(
      fk,
      child,
      "m_child_parent_fkey",
      [childParent],
      parent,
      [parentId],
    ),
  );

  const rendered = postgresSchema.renderMigration(compare(base, target));
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  expect(rendered.value.indexOf('ADD CONSTRAINT "a_other_key"')).toBeLessThan(
    rendered.value.indexOf('ADD CONSTRAINT "z_selected_key"'),
  );
  expect(rendered.value.indexOf('ADD CONSTRAINT "z_selected_key"')).toBeLessThan(
    rendered.value.indexOf('ADD CONSTRAINT "m_child_parent_fkey"'),
  );
});

test("removes an adversarially addressed foreign key before its uniqueness provider", () => {
  const child = id("table_a_child");
  const childParent = id("column_child_parent");
  const parent = id("table_z_parent");
  const parentId = id("column_parent_id");
  const provider = id("unique_z_provider");
  const fk = id("foreign_key_a_reference");
  const target = schema(
    table(child, "a_child", [childParent]),
    column(childParent, child, "parent_id", 0),
    table(parent, "z_parent", [parentId]),
    column(parentId, parent, "id", 0),
  );
  const base = schema(
    ...Object.values(target.objects),
    unique(provider, parent, "z_parent_id_key", [parentId]),
    foreignKey(
      fk,
      child,
      "a_child_parent_fkey",
      [childParent],
      parent,
      [parentId],
    ),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: true,
    value: `ALTER TABLE "public"."a_child"
  DROP CONSTRAINT "a_child_parent_fkey";

ALTER TABLE "public"."z_parent"
  DROP CONSTRAINT "z_parent_id_key";
`,
  });
});

test("rebinds an unchanged foreign key when replacing its unique provider", () => {
  const parent = id("table_parent");
  const parentId = id("column_parent_id");
  const child = id("table_child");
  const childParent = id("column_child_parent");
  const oldProvider = id("unique_old_provider");
  const newProvider = id("unique_new_provider");
  const fk = id("foreign_key_child_parent");
  const common = [
    table(parent, "parent", [parentId]),
    column(parentId, parent, "id", 0),
    table(child, "child", [childParent]),
    column(childParent, child, "parent_id", 0),
    foreignKey(
      fk,
      child,
      "child_parent_fkey",
      [childParent],
      parent,
      [parentId],
    ),
  ] as const;
  const base = schema(
    ...common,
    unique(oldProvider, parent, "parent_old_key", [parentId]),
  );
  const target = schema(
    ...common,
    unique(newProvider, parent, "parent_new_key", [parentId]),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: true,
    value: `ALTER TABLE "public"."child"
  DROP CONSTRAINT "child_parent_fkey";

ALTER TABLE "public"."parent"
  DROP CONSTRAINT "parent_old_key";

ALTER TABLE "public"."parent"
  ADD CONSTRAINT "parent_new_key" UNIQUE ("id");

ALTER TABLE "public"."child"
  ADD CONSTRAINT "child_parent_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."parent" ("id");
`,
  });
});

test("rebinds an unchanged foreign key around same-provider recreation", () => {
  const parent = id("table_parent");
  const first = id("column_parent_first");
  const second = id("column_parent_second");
  const child = id("table_child");
  const childFirst = id("column_child_first");
  const childSecond = id("column_child_second");
  const provider = id("unique_parent_pair");
  const fk = id("foreign_key_child_parent");
  const common = [
    table(parent, "parent", [first, second]),
    column(first, parent, "first", 0),
    column(second, parent, "second", 1),
    table(child, "child", [childFirst, childSecond]),
    column(childFirst, child, "first", 0),
    column(childSecond, child, "second", 1),
    foreignKey(
      fk,
      child,
      "child_parent_fkey",
      [childFirst, childSecond],
      parent,
      [first, second],
    ),
  ] as const;
  const base = schema(
    ...common,
    unique(provider, parent, "parent_pair_key", [first, second]),
  );
  const target = schema(
    ...common,
    unique(provider, parent, "parent_pair_key", [second, first]),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: true,
    value: `ALTER TABLE "public"."child"
  DROP CONSTRAINT "child_parent_fkey";

ALTER TABLE "public"."parent"
  DROP CONSTRAINT "parent_pair_key";

ALTER TABLE "public"."parent"
  ADD CONSTRAINT "parent_pair_key" UNIQUE ("second", "first");

ALTER TABLE "public"."child"
  ADD CONSTRAINT "child_parent_fkey" FOREIGN KEY ("first", "second") REFERENCES "public"."parent" ("first", "second");
`,
  });
});

test("rebinds an unchanged foreign key when one of multiple providers is removed", () => {
  const parent = id("table_parent");
  const parentId = id("column_parent_id");
  const child = id("table_child");
  const childParent = id("column_child_parent");
  const retainedProvider = id("unique_retained_provider");
  const removedProvider = id("unique_removed_provider");
  const fk = id("foreign_key_child_parent");
  const common = [
    table(parent, "parent", [parentId]),
    column(parentId, parent, "id", 0),
    table(child, "child", [childParent]),
    column(childParent, child, "parent_id", 0),
    unique(retainedProvider, parent, "parent_retained_key", [parentId]),
    foreignKey(
      fk,
      child,
      "child_parent_fkey",
      [childParent],
      parent,
      [parentId],
    ),
  ] as const;
  const base = schema(
    ...common,
    unique(removedProvider, parent, "parent_removed_key", [parentId]),
  );
  const target = schema(...common);

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: true,
    value: `ALTER TABLE "public"."child"
  DROP CONSTRAINT "child_parent_fkey";

ALTER TABLE "public"."parent"
  DROP CONSTRAINT "parent_removed_key";

ALTER TABLE "public"."child"
  ADD CONSTRAINT "child_parent_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."parent" ("id");
`,
  });
});

test("preserves moved-FK source and target actions during provider rebinding", () => {
  const source = id("table_source");
  const sourceRef = id("column_source_ref");
  const destination = id("table_destination");
  const destinationRef = id("column_destination_ref");
  const oldTarget = id("table_old_target");
  const oldTargetId = id("column_old_target_id");
  const newTarget = id("table_new_target");
  const newTargetId = id("column_new_target_id");
  const oldProvider = id("unique_old_provider");
  const newProvider = id("unique_new_provider");
  const fk = id("foreign_key_moved");
  const common = [
    table(source, "source", [sourceRef]),
    column(sourceRef, source, "target_id", 0),
    table(destination, "destination", [destinationRef]),
    column(destinationRef, destination, "target_id", 0),
    table(oldTarget, "old_target", [oldTargetId]),
    column(oldTargetId, oldTarget, "id", 0),
    table(newTarget, "new_target", [newTargetId]),
    column(newTargetId, newTarget, "id", 0),
  ] as const;
  const base = schema(
    ...common,
    unique(oldProvider, oldTarget, "old_target_id_key", [oldTargetId]),
    foreignKey(
      fk,
      source,
      "moved_target_fkey",
      [sourceRef],
      oldTarget,
      [oldTargetId],
    ),
  );
  const target = schema(
    ...common,
    unique(newProvider, newTarget, "new_target_id_key", [newTargetId]),
    foreignKey(
      fk,
      destination,
      "moved_target_fkey",
      [destinationRef],
      newTarget,
      [newTargetId],
    ),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: true,
    value: `ALTER TABLE "public"."source"
  DROP CONSTRAINT "moved_target_fkey";

ALTER TABLE "public"."old_target"
  DROP CONSTRAINT "old_target_id_key";

ALTER TABLE "public"."new_target"
  ADD CONSTRAINT "new_target_id_key" UNIQUE ("id");

ALTER TABLE "public"."destination"
  ADD CONSTRAINT "moved_target_fkey" FOREIGN KEY ("target_id") REFERENCES "public"."new_target" ("id");
`,
  });
});

test("rebinds an unchanged foreign key around both supported endpoint casts", () => {
  const parent = id("table_parent");
  const parentId = id("column_parent_id");
  const parentPk = id("primary_key_parent");
  const child = id("table_child");
  const childParent = id("column_child_parent");
  const fk = id("foreign_key_child_parent");
  const base = schema(
    table(parent, "parent", [parentId]),
    column(parentId, parent, "id", 0),
    {
      id: parentPk,
      kind: "primary-key",
      namespace: "public",
      name: "parent_pkey",
      parentId: parent,
      columnIds: [parentId],
    },
    table(child, "child", [childParent]),
    column(childParent, child, "parent_id", 0),
    foreignKey(
      fk,
      child,
      "child_parent_fkey",
      [childParent],
      parent,
      [parentId],
    ),
  );
  const target = schema(
    ...Object.values(base.objects).map((object) =>
      object.id === parentId || object.id === childParent
        ? { ...object, dataType: "text" as const }
        : object,
    ),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: true,
    value: `ALTER TABLE "public"."child"
  DROP CONSTRAINT "child_parent_fkey";

ALTER TABLE "public"."child"
  ALTER COLUMN "parent_id" TYPE TEXT USING "parent_id"::TEXT;

ALTER TABLE "public"."parent"
  ALTER COLUMN "id" TYPE TEXT USING "id"::TEXT;

ALTER TABLE "public"."child"
  ADD CONSTRAINT "child_parent_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."parent" ("id");
`,
  });
});

test("rejects a full schema whose foreign-key endpoint types differ", () => {
  const parent = id("table_parent");
  const parentId = id("column_parent_id");
  const parentPk = id("primary_key_parent");
  const child = id("table_child");
  const childParent = id("column_child_parent");
  const fk = id("foreign_key_child_parent");
  const invalid = schema(
    table(parent, "parent", [parentId]),
    {
      id: parentId,
      kind: "column",
      namespace: "public",
      name: "id",
      parentId: parent,
      dataType: "text",
      nullable: false,
      position: 0,
    },
    {
      id: parentPk,
      kind: "primary-key",
      namespace: "public",
      name: "parent_pkey",
      parentId: parent,
      columnIds: [parentId],
    },
    table(child, "child", [childParent]),
    column(childParent, child, "parent_id", 0),
    foreignKey(
      fk,
      child,
      "child_parent_fkey",
      [childParent],
      parent,
      [parentId],
    ),
  );

  expect(postgresSchema.renderSnapshot(invalid)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-schema-invariant",
        rule: "foreign-key-type-mismatch",
        objectIds: [fk, childParent, parentId],
      },
    ],
  });
});

test("rejects a migration target whose foreign-key endpoint types differ", () => {
  const parent = id("table_parent");
  const parentId = id("column_parent_id");
  const parentPk = id("primary_key_parent");
  const child = id("table_child");
  const childParent = id("column_child_parent");
  const fk = id("foreign_key_child_parent");
  const base = schema(
    table(parent, "parent", [parentId]),
    column(parentId, parent, "id", 0),
    {
      id: parentPk,
      kind: "primary-key",
      namespace: "public",
      name: "parent_pkey",
      parentId: parent,
      columnIds: [parentId],
    },
    table(child, "child", [childParent]),
    column(childParent, child, "parent_id", 0),
    foreignKey(
      fk,
      child,
      "child_parent_fkey",
      [childParent],
      parent,
      [parentId],
    ),
  );
  const target = schema(
    ...Object.values(base.objects).map((object) =>
      object.id === parentId
        ? { ...object, dataType: "text" as const }
        : object,
    ),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-schema-invariant",
        rule: "foreign-key-type-mismatch",
        objectIds: [fk, childParent, parentId],
      },
    ],
  });
});

test("rejects adding a column into the middle of an existing table", () => {
  const users = id("table_users");
  const first = id("column_first");
  const inserted = id("column_inserted");
  const last = id("column_last");
  const base = schema(
    table(users, "users", [first, last]),
    column(first, users, "first", 0),
    column(last, users, "last", 1),
  );
  const target = schema(
    table(users, "users", [first, inserted, last]),
    column(first, users, "first", 0),
    column(inserted, users, "inserted", 1),
    column(last, users, "last", 2),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: false,
    problems: [
      {
        kind: "unsupported-rendering",
        reason: "column-addition-not-suffix",
        objectIds: [inserted],
      },
    ],
  });
});

test("appends multiple columns in target position order rather than address order", () => {
  const users = id("table_users");
  const existing = id("column_existing");
  const firstAdded = id("column_z_first_added");
  const secondAdded = id("column_a_second_added");
  const addedIndex = id("index_a_second_added");
  const base = schema(
    table(users, "users", [existing]),
    column(existing, users, "existing", 0),
  );
  const target = schema(
    table(users, "users", [existing, firstAdded, secondAdded]),
    column(existing, users, "existing", 0),
    column(firstAdded, users, "z_first_added", 1),
    column(secondAdded, users, "a_second_added", 2),
    index(addedIndex, users, "a_second_added_idx", [secondAdded]),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: true,
    value: `ALTER TABLE "public"."users"
  ADD COLUMN "z_first_added" INTEGER NOT NULL;

ALTER TABLE "public"."users"
  ADD COLUMN "a_second_added" INTEGER NOT NULL;

CREATE INDEX "a_second_added_idx"
  ON "public"."users" ("a_second_added");
`,
  });
});

test("topologically orders a larger suffix-addition action set", () => {
  const users = id("table_users_large_actions");
  const existing = id("column_existing_large_actions");
  const additions = Array.from({ length: 48 }, (_, position) => ({
    id: id(`column_${String(47 - position).padStart(2, "0")}_large`),
    name: `added_${String(position).padStart(2, "0")}`,
    position: position + 1,
  }));
  const addedIndex = id("index_00_large_actions");
  const base = schema(
    table(users, "large_actions", [existing]),
    column(existing, users, "existing", 0),
  );
  const target = schema(
    table(users, "large_actions", [
      existing,
      ...additions.map((addition) => addition.id),
    ]),
    column(existing, users, "existing", 0),
    ...additions.map((addition) =>
      column(
        addition.id,
        users,
        addition.name,
        addition.position,
      ),
    ),
    index(
      addedIndex,
      users,
      "large_actions_last_idx",
      [additions.at(-1)!.id],
    ),
  );

  const rendered = postgresSchema.renderMigration(compare(base, target));
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  expect(
    [...rendered.value.matchAll(/ADD COLUMN "([^"]+)"/g)].map(
      (match) => match[1],
    ),
  ).toEqual(additions.map((addition) => addition.name));
  expect(rendered.value.indexOf("CREATE INDEX")).toBeGreaterThan(
    rendered.value.lastIndexOf("ADD COLUMN"),
  );
});

test("recreates changed indexes and constraints after a newly added column", () => {
  const users = id("table_users");
  const email = id("column_email");
  const normalized = id("column_normalized");
  const emailIndex = id("index_email");
  const emailUnique = id("unique_email");
  const base = schema(
    table(users, "users", [email]),
    column(email, users, "email", 0),
    unique(emailUnique, users, "users_email_key", [email]),
    index(emailIndex, users, "users_email_idx", [email]),
  );
  const target = schema(
    table(users, "users", [email, normalized]),
    column(email, users, "email", 0),
    column(normalized, users, "normalized_email", 1),
    unique(emailUnique, users, "users_email_key", [normalized]),
    index(emailIndex, users, "users_email_idx", [normalized]),
  );

  const rendered = postgresSchema.renderMigration(compare(base, target));
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  const addColumn = rendered.value.indexOf("ADD COLUMN");
  expect(addColumn).toBeGreaterThan(rendered.value.indexOf("DROP INDEX"));
  expect(addColumn).toBeGreaterThan(rendered.value.indexOf("DROP CONSTRAINT"));
  expect(addColumn).toBeLessThan(rendered.value.lastIndexOf("CREATE INDEX"));
  expect(addColumn).toBeLessThan(rendered.value.lastIndexOf("ADD CONSTRAINT"));
});

test("uses a renamed object's current name for its later recreation", () => {
  const users = id("table_users");
  const email = id("column_email");
  const name = id("column_name");
  const emailIndex = id("index_email");
  const emailUnique = id("unique_email");
  const base = schema(
    table(users, "users", [email, name]),
    column(email, users, "email", 0),
    column(name, users, "name", 1),
    unique(emailUnique, users, "users_email_key", [email]),
    index(emailIndex, users, "users_email_idx", [email]),
  );
  const target = schema(
    table(users, "users", [email, name]),
    column(email, users, "email", 0),
    column(name, users, "name", 1),
    unique(emailUnique, users, "users_name_key", [name]),
    index(emailIndex, users, "users_name_idx", [name]),
  );

  const rendered = postgresSchema.renderMigration(compare(base, target));
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  expect(rendered.value).toContain('DROP INDEX "public"."users_name_idx"');
  expect(rendered.value).toContain('DROP CONSTRAINT "users_name_key"');
  expect(rendered.value).not.toContain('DROP INDEX "public"."users_email_idx"');
  expect(rendered.value).not.toContain('DROP CONSTRAINT "users_email_key"');
});

test("uses post-rename table and schema addresses for later removals", () => {
  const users = id("table_users");
  const email = id("column_email");
  const name = id("column_name");
  const base = schema(
    table(users, "users", [email, name]),
    column(email, users, "email", 0),
    column(name, users, "name", 1),
  );
  const renamed = schema(
    table(users, "accounts", [name]),
    column(name, users, "name", 0),
  );
  const moved = schema(
    table(users, "users", [name], "sales"),
    column(name, users, "name", 0, "sales"),
  );

  const renamedSql = postgresSchema.renderMigration(compare(base, renamed));
  expect(renamedSql.ok).toBe(true);
  if (renamedSql.ok) {
    expect(renamedSql.value).toContain('ALTER TABLE "public"."accounts"\n  DROP COLUMN "email"');
  }
  const movedSql = postgresSchema.renderMigration(compare(base, moved));
  expect(movedSql.ok).toBe(true);
  if (movedSql.ok) {
    expect(movedSql.value).toContain('ALTER TABLE "sales"."users"\n  DROP COLUMN "email"');
  }
});

test("does not emit an executable-looking migration for a transient rename swap", () => {
  const users = id("table_users");
  const first = id("column_first");
  const second = id("column_second");
  const base = schema(
    table(users, "users", [first, second]),
    column(first, users, "first", 0),
    column(second, users, "second", 1),
  );
  const target = schema(
    table(users, "users", [first, second]),
    column(first, users, "second", 0),
    column(second, users, "first", 1),
  );

  const rendered = postgresSchema.renderMigration(compare(base, target));
  expect(rendered).toEqual({
    ok: false,
    problems: [
      {
        kind: "unsupported-rendering",
        reason: "transient-rename-collision",
        objectIds: [first, second],
      },
    ],
  });
});

test("orders a rename chain from its free destination backward", () => {
  const users = id("table_users");
  const first = id("column_first");
  const second = id("column_second");
  const base = schema(
    table(users, "users", [first, second]),
    column(first, users, "first", 0),
    column(second, users, "second", 1),
  );
  const target = schema(
    table(users, "users", [first, second]),
    column(first, users, "second", 0),
    column(second, users, "third", 1),
  );

  const rendered = postgresSchema.renderMigration(compare(base, target));
  expect(rendered.ok).toBe(true);
  if (rendered.ok) {
    expect(rendered.value.indexOf('RENAME COLUMN "second" TO "third"')).toBeLessThan(
      rendered.value.indexOf('RENAME COLUMN "first" TO "second"'),
    );
  }
});

test("finishes owner rename chains before renaming owned objects", () => {
  const firstTable = id("table_first");
  const secondTable = id("table_second");
  const ownedColumn = id("column_owned");
  const otherColumn = id("column_other");
  const base = schema(
    table(firstTable, "a", [ownedColumn]),
    column(ownedColumn, firstTable, "x", 0),
    table(secondTable, "b", [otherColumn]),
    column(otherColumn, secondTable, "z", 0),
  );
  const target = schema(
    table(firstTable, "b", [ownedColumn]),
    column(ownedColumn, firstTable, "y", 0),
    table(secondTable, "c", [otherColumn]),
    column(otherColumn, secondTable, "z", 0),
  );

  const rendered = postgresSchema.renderMigration(compare(base, target));
  expect(rendered).toEqual({
    ok: true,
    value: `ALTER TABLE "public"."b"
  RENAME TO "c";

ALTER TABLE "public"."a"
  RENAME TO "b";

ALTER TABLE "public"."b"
  RENAME COLUMN "x" TO "y";
`,
  });
});

test("moves constraints and indexes by dropping their current address then adding the target", () => {
  const source = id("table_source");
  const sourceId = id("column_source_id");
  const sourceUnique = id("column_source_unique");
  const sourceRef = id("column_source_ref");
  const destination = id("table_destination");
  const destinationId = id("column_destination_id");
  const destinationUnique = id("column_destination_unique");
  const destinationRef = id("column_destination_ref");
  const referenced = id("table_referenced");
  const referencedId = id("column_referenced_id");
  const pk = id("pk_moved");
  const uq = id("unique_moved");
  const fk = id("fk_moved");
  const idx = id("index_moved");
  const base = schema(
    table(source, "source", [sourceId, sourceUnique, sourceRef]),
    column(sourceId, source, "id", 0),
    column(sourceUnique, source, "code", 1),
    column(sourceRef, source, "referenced_id", 2),
    table(destination, "destination", [destinationId, destinationUnique, destinationRef], "sales"),
    column(destinationId, destination, "id", 0, "sales"),
    column(destinationUnique, destination, "code", 1, "sales"),
    column(destinationRef, destination, "referenced_id", 2, "sales"),
    table(referenced, "referenced", [referencedId]),
    column(referencedId, referenced, "id", 0),
    unique(id("referenced_unique"), referenced, "referenced_id_key", [referencedId]),
    { id: pk, kind: "primary-key", namespace: "public", name: "source_pkey", parentId: source, columnIds: [sourceId] },
    unique(uq, source, "source_code_key", [sourceUnique]),
    foreignKey(fk, source, "source_referenced_fkey", [sourceRef], referenced, [referencedId]),
    index(idx, source, "source_code_idx", [sourceUnique]),
  );
  const target = schema(
    ...Object.values(base.objects).filter(
      (object) => ![pk, uq, fk, idx].includes(object.id),
    ),
    { id: pk, kind: "primary-key", namespace: "sales", name: "destination_pkey", parentId: destination, columnIds: [destinationId] },
    unique(uq, destination, "destination_code_key", [destinationUnique], "sales"),
    foreignKey(fk, destination, "destination_referenced_fkey", [destinationRef], referenced, [referencedId], "sales"),
    { id: idx, kind: "index", namespace: "sales", name: "destination_code_idx", parentId: destination, columnIds: [destinationUnique], unique: false },
  );

  const rendered = postgresSchema.renderMigration(compare(base, target));
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  expect(rendered.value).not.toContain("RENAME CONSTRAINT");
  expect(rendered.value).not.toContain("RENAME INDEX");
  expect(rendered.value).toContain('ALTER TABLE "public"."source"\n  DROP CONSTRAINT "source_pkey"');
  expect(rendered.value).toContain('ALTER TABLE "public"."source"\n  DROP CONSTRAINT "source_code_key"');
  expect(rendered.value).toContain('ALTER TABLE "public"."source"\n  DROP CONSTRAINT "source_referenced_fkey"');
  expect(rendered.value).toContain('DROP INDEX "public"."source_code_idx"');
  expect(rendered.value).toContain('ALTER TABLE "sales"."destination"\n  ADD CONSTRAINT "destination_pkey"');
  expect(rendered.value).toContain('ALTER TABLE "sales"."destination"\n  ADD CONSTRAINT "destination_code_key"');
  expect(rendered.value).toContain('ALTER TABLE "sales"."destination"\n  ADD CONSTRAINT "destination_referenced_fkey"');
  expect(rendered.value).toContain('CREATE INDEX "destination_code_idx"\n  ON "sales"."destination"');
});

test.each([
  { label: "empty", name: "" },
  { label: "NUL", name: "bad\0name" },
  { label: "overlong", name: "é".repeat(32) },
  { label: "ill-formed UTF-16", name: "bad\ud800name" },
])("rejects $label PostgreSQL identifiers before snapshot SQL emission", ({ name }) => {
  const invalidTable = id("table_invalid_identifier");
  expect(postgresSchema.renderSnapshot(schema(table(invalidTable, name, [])))).toEqual({
    ok: false,
    problems: [
      {
        kind: "unsupported-rendering",
        reason: "invalid-postgres-identifier",
        objectIds: [invalidTable],
      },
    ],
  });
});

test("rejects an invalid rename target before migration SQL emission", () => {
  const users = id("table_users");
  const email = id("column_email");
  const base = schema(
    table(users, "users", [email]),
    column(email, users, "email", 0),
  );
  const target = schema(
    table(users, "users", [email]),
    column(email, users, "", 0),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: false,
    problems: [
      {
        kind: "unsupported-rendering",
        reason: "invalid-postgres-identifier",
        objectIds: [email],
      },
    ],
  });
});

test("rejects schema-wide PostgreSQL relation-name collisions", () => {
  const firstTable = id("table_first");
  const firstColumn = id("column_first");
  const firstIndex = id("index_first");
  const secondTable = id("table_second");
  const secondColumn = id("column_second");
  const secondIndex = id("index_second");

  expect(
    postgresSchema.renderSnapshot(
      schema(
        table(firstTable, "first", [firstColumn]),
        column(firstColumn, firstTable, "id", 0),
        index(firstIndex, firstTable, "shared_idx", [firstColumn]),
        table(secondTable, "second", [secondColumn]),
        column(secondColumn, secondTable, "id", 0),
        index(secondIndex, secondTable, "shared_idx", [secondColumn]),
      ),
    ),
  ).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-schema-invariant",
        rule: "relation-name-collision",
        objectIds: [firstIndex, secondIndex],
      },
    ],
  });
});

test("rejects multiple primary keys on one table", () => {
  const accounts = id("table_accounts");
  const accountId = id("column_account_id");
  const accountCode = id("column_account_code");
  const firstPrimaryKey = id("primary_key_first");
  const secondPrimaryKey = id("primary_key_second");

  expect(
    postgresSchema.renderSnapshot(
      schema(
        table(accounts, "accounts", [accountId, accountCode]),
        column(accountId, accounts, "id", 0),
        column(accountCode, accounts, "code", 1),
        {
          id: firstPrimaryKey,
          kind: "primary-key",
          namespace: "public",
          name: "accounts_first_pkey",
          parentId: accounts,
          columnIds: [accountId],
        },
        {
          id: secondPrimaryKey,
          kind: "primary-key",
          namespace: "public",
          name: "accounts_second_pkey",
          parentId: accounts,
          columnIds: [accountCode],
        },
      ),
    ),
  ).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-schema-invariant",
        rule: "multiple-primary-keys",
        objectIds: [accounts, firstPrimaryKey, secondPrimaryKey],
      },
    ],
  });
});

test("rejects a foreign key target tuple without a PostgreSQL unique key", () => {
  const parent = id("table_parent");
  const parentId = id("column_parent_id");
  const child = id("table_child");
  const childParentId = id("column_child_parent_id");
  const childForeignKey = id("foreign_key_child_parent");
  const invalid = schema(
    table(parent, "parent", [parentId]),
    column(parentId, parent, "id", 0),
    table(child, "child", [childParentId]),
    column(childParentId, child, "parent_id", 0),
    foreignKey(
      childForeignKey,
      child,
      "child_parent_fkey",
      [childParentId],
      parent,
      [parentId],
    ),
  );

  expect(postgresSchema.renderSnapshot(invalid)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-schema-invariant",
        rule: "foreign-key-target-not-unique",
        objectIds: [childForeignKey, parent],
      },
    ],
  });
});

test("rejects a migration whose target violates PostgreSQL invariants", () => {
  const parent = id("table_parent");
  const parentId = id("column_parent_id");
  const child = id("table_child");
  const childParentId = id("column_child_parent_id");
  const childForeignKey = id("foreign_key_child_parent");
  const base = schema(
    table(parent, "parent", [parentId]),
    column(parentId, parent, "id", 0),
    table(child, "child", [childParentId]),
    column(childParentId, child, "parent_id", 0),
  );
  const target = schema(
    ...Object.values(base.objects),
    foreignKey(
      childForeignKey,
      child,
      "child_parent_fkey",
      [childParentId],
      parent,
      [parentId],
    ),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-schema-invariant",
        rule: "foreign-key-target-not-unique",
        objectIds: [childForeignKey, parent],
      },
    ],
  });
});

test("rejects a migration whose base violates PostgreSQL invariants", () => {
  const parent = id("table_parent");
  const parentId = id("column_parent_id");
  const child = id("table_child");
  const childParentId = id("column_child_parent_id");
  const childForeignKey = id("foreign_key_child_parent");
  const parentUnique = id("unique_parent_id");
  const base = schema(
    table(parent, "parent", [parentId]),
    column(parentId, parent, "id", 0),
    table(child, "child", [childParentId]),
    column(childParentId, child, "parent_id", 0),
    foreignKey(
      childForeignKey,
      child,
      "child_parent_fkey",
      [childParentId],
      parent,
      [parentId],
    ),
  );
  const target = schema(
    ...Object.values(base.objects),
    unique(parentUnique, parent, "parent_id_key", [parentId]),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-schema-invariant",
        rule: "foreign-key-target-not-unique",
        objectIds: [childForeignKey, parent],
      },
    ],
  });
});

test("rejects a transient schema-address swap", () => {
  const first = id("table_first");
  const firstId = id("column_first_id");
  const second = id("table_second");
  const secondId = id("column_second_id");
  const base = schema(
    table(first, "a", [firstId]),
    column(firstId, first, "id", 0),
    table(second, "a", [secondId], "sales"),
    column(secondId, second, "id", 0, "sales"),
  );
  const target = schema(
    table(first, "a", [firstId], "sales"),
    column(firstId, first, "id", 0, "sales"),
    table(second, "a", [secondId]),
    column(secondId, second, "id", 0),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: false,
    problems: [
      {
        kind: "unsupported-rendering",
        reason: "transient-schema-collision",
        objectIds: [first, second],
      },
    ],
  });
});

test("moves a namespace chain from its free destination backward", () => {
  const first = id("table_first");
  const firstId = id("column_first_id");
  const second = id("table_second");
  const secondId = id("column_second_id");
  const base = schema(
    table(first, "a", [firstId]),
    column(firstId, first, "id", 0),
    table(second, "a", [secondId], "sales"),
    column(secondId, second, "id", 0, "sales"),
  );
  const target = schema(
    table(first, "a", [firstId], "sales"),
    column(firstId, first, "id", 0, "sales"),
    table(second, "a", [secondId], "archive"),
    column(secondId, second, "id", 0, "archive"),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: true,
    value: `ALTER TABLE "sales"."a"
  SET SCHEMA "archive";

ALTER TABLE "public"."a"
  SET SCHEMA "sales";
`,
  });
});

test("uses post-rename names while ordering namespace occupancy", () => {
  const first = id("table_first");
  const firstId = id("column_first_id");
  const second = id("table_second");
  const secondId = id("column_second_id");
  const base = schema(
    table(first, "a", [firstId]),
    column(firstId, first, "id", 0),
    table(second, "b", [secondId], "sales"),
    column(secondId, second, "id", 0, "sales"),
  );
  const target = schema(
    table(first, "b", [firstId], "sales"),
    column(firstId, first, "id", 0, "sales"),
    table(second, "b", [secondId], "archive"),
    column(secondId, second, "id", 0, "archive"),
  );

  expect(postgresSchema.renderMigration(compare(base, target))).toEqual({
    ok: true,
    value: `ALTER TABLE "public"."a"
  RENAME TO "b";

ALTER TABLE "sales"."b"
  SET SCHEMA "archive";

ALTER TABLE "public"."b"
  SET SCHEMA "sales";
`,
  });
});

test("composes PostgreSQL rendering from the supplied object-kind handlers", () => {
  const users = id("table_users");
  const email = id("column_email");
  const emailIndex = id("index_email");
  const registry = {
    ...objectKindRegistry,
    index: {
      ...objectKindRegistry.index,
      postgres: {
        ...objectKindRegistry.index.postgres,
        fullSchema: () => ({
          phase: 30,
          sql: "CREATE INDEX supplied_by_the_registered_handler;",
        }),
      },
    },
  } satisfies ObjectKindRegistry;
  const adapter = createPostgresSchemaAdapter(registry);
  const rendered = adapter.renderSnapshot(
    schema(
      table(users, "users", [email]),
      column(email, users, "email", 0),
      index(emailIndex, users, "users_email_idx", [email]),
    ),
  );

  expect(rendered.ok).toBe(true);
  if (rendered.ok) {
    expect(rendered.value).toContain(
      "CREATE INDEX supplied_by_the_registered_handler;",
    );
  }
});
