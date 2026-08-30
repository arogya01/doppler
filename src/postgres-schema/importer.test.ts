import { expect, test } from "vitest";
import { objectId } from "../semantic-engine";
import { postgresSchema } from ".";

const commerceSql = `
  CREATE TABLE public.customers (
    id uuid NOT NULL,
    email text,
    CONSTRAINT customers_pkey PRIMARY KEY (id),
    CONSTRAINT customers_email_key UNIQUE (email)
  );

  CREATE TABLE sales.orders (
    id bigint NOT NULL,
    customer_id uuid NOT NULL,
    CONSTRAINT orders_customer_fkey
      FOREIGN KEY (customer_id) REFERENCES public.customers (id)
  );

  CREATE INDEX orders_customer_idx
    ON sales.orders (customer_id);
`;

function fixedIdSource(): () => ReturnType<typeof objectId> {
  let next = 0;
  return () => objectId(`object-${++next}`);
}

test("importSql includes objectRanges covering CREATE TABLE customers", async () => {
  const result = await postgresSchema.importSql({
    sql: commerceSql,
    nextId: fixedIdSource(),
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const customers = Object.values(result.value.snapshot.objects).find(
    (object) => object.kind === "table" && object.name === "customers",
  );
  expect(customers).toBeDefined();
  const range = result.value.objectRanges.find(
    (entry) => entry.objectId === customers!.id,
  );
  expect(range).toBeDefined();
  expect(range!.from).toBeLessThan(range!.to);
  expect(commerceSql.slice(range!.from, range!.to)).toContain("customers");
});

test("imports supported tables, keys, foreign keys, and indexes", async () => {
  const result = await postgresSchema.importSql({
    sql: commerceSql,
    nextId: fixedIdSource(),
  });

  expect(result.ok).toBe(true);
  if (!result.ok) return;

  const objects = Object.values(result.value.snapshot.objects);
  expect(objects.map((object) => object.kind)).toEqual([
    "table",
    "column",
    "column",
    "primary-key",
    "unique-constraint",
    "table",
    "column",
    "column",
    "foreign-key",
    "index",
  ]);

  expect(objects).toMatchObject([
    {
      id: "object-1",
      kind: "table",
      namespace: "public",
      name: "customers",
      columnIds: ["object-2", "object-3"],
    },
    {
      id: "object-2",
      kind: "column",
      namespace: "public",
      name: "id",
      parentId: "object-1",
      dataType: "uuid",
      nullable: false,
      position: 0,
    },
    {
      id: "object-3",
      kind: "column",
      namespace: "public",
      name: "email",
      parentId: "object-1",
      dataType: "text",
      nullable: true,
      position: 1,
    },
    {
      id: "object-4",
      kind: "primary-key",
      namespace: "public",
      name: "customers_pkey",
      parentId: "object-1",
      columnIds: ["object-2"],
    },
    {
      id: "object-5",
      kind: "unique-constraint",
      namespace: "public",
      name: "customers_email_key",
      parentId: "object-1",
      columnIds: ["object-3"],
    },
    {
      id: "object-6",
      kind: "table",
      namespace: "sales",
      name: "orders",
      columnIds: ["object-7", "object-8"],
    },
    {
      id: "object-7",
      kind: "column",
      namespace: "sales",
      name: "id",
      parentId: "object-6",
      dataType: "bigint",
      nullable: false,
      position: 0,
    },
    {
      id: "object-8",
      kind: "column",
      namespace: "sales",
      name: "customer_id",
      parentId: "object-6",
      dataType: "uuid",
      nullable: false,
      position: 1,
    },
    {
      id: "object-9",
      kind: "foreign-key",
      namespace: "sales",
      name: "orders_customer_fkey",
      parentId: "object-6",
      columnIds: ["object-8"],
      referencedTableId: "object-1",
      referencedColumnIds: ["object-2"],
    },
    {
      id: "object-10",
      kind: "index",
      namespace: "sales",
      name: "orders_customer_idx",
      parentId: "object-6",
      columnIds: ["object-8"],
      unique: false,
    },
  ]);
});

test("reports PostgreSQL syntax errors with their zero-based position", async () => {
  const result = await postgresSchema.importSql({
    sql: "CREATE TABLE broken (",
    nextId: fixedIdSource(),
  });

  expect(result).toEqual({
    ok: false,
    problems: [
      {
        kind: "sql-syntax",
        message: "syntax error at end of input",
        position: 21,
      },
    ],
  });
});

test("reports parser syntax positions in UTF-16 units after astral text", async () => {
  const result = await postgresSchema.importSql({
    sql: "-- 😀\nSELECT * FROM ;",
    nextId: fixedIdSource(),
  });

  expect(result).toEqual({
    ok: false,
    problems: [
      {
        kind: "sql-syntax",
        message: 'syntax error at or near ";"',
        position: 20,
      },
    ],
  });
});

test("rejects CREATE VIEW at its exact statement path", async () => {
  const result = await postgresSchema.importSql({
    sql: "CREATE VIEW customer_names AS SELECT name FROM customers;",
    nextId: fixedIdSource(),
  });

  expect(result).toEqual({
    ok: false,
    problems: [
      {
        kind: "unsupported-construct",
        path: "stmts[0].stmt.ViewStmt",
        construct: "ViewStmt",
      },
    ],
  });
});

test("does not allocate IDs when any statement is unsupported", async () => {
  let calls = 0;
  const result = await postgresSchema.importSql({
    sql: "CREATE TABLE customers (id integer); CREATE VIEW v AS SELECT 1;",
    nextId: () => {
      calls += 1;
      return objectId(`object-${calls}`);
    },
  });

  expect(result.ok).toBe(false);
  expect(calls).toBe(0);
});

test.each([
  {
    label: "an added column",
    sql: "CREATE TABLE t (id integer); ALTER TABLE t ADD COLUMN name text;",
    construct: "AT_AddColumn",
  },
  {
    label: "an added unique constraint",
    sql: "CREATE TABLE t (id integer); ALTER TABLE t ADD CONSTRAINT t_id_key UNIQUE (id);",
    construct: "ALTER TABLE constraint other than foreign key",
  },
])("keeps ALTER TABLE support limited to emitted foreign keys: $label", async ({ sql, construct }) => {
  let calls = 0;
  const result = await postgresSchema.importSql({
    sql,
    nextId: () => objectId(`object-${++calls}`),
  });

  expect(result.ok).toBe(false);
  expect(calls).toBe(0);
  if (!result.ok) {
    expect(result.problems).toContainEqual(
      expect.objectContaining({
        kind: "unsupported-construct",
        construct,
      }),
    );
  }
});

test("normalizes every supported built-in type and timestamp spelling", async () => {
  const result = await postgresSchema.importSql({
    sql: `CREATE TABLE values_by_type (
      integer_value integer,
      bigint_value bigint,
      text_value text,
      boolean_value boolean,
      uuid_value uuid,
      date_value date,
      timestamp_value timestamp,
      timestamp_without_value timestamp without time zone,
      timestamptz_value timestamptz,
      timestamp_with_value timestamp with time zone
    );`,
    nextId: fixedIdSource(),
  });

  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(
    Object.values(result.value.snapshot.objects)
      .filter((object) => object.kind === "column")
      .map((column) => column.dataType),
  ).toEqual([
    "integer",
    "bigint",
    "text",
    "boolean",
    "uuid",
    "date",
    "timestamp",
    "timestamp",
    "timestamptz",
    "timestamptz",
  ]);
});

test.each([
  {
    label: "default expression",
    sql: "CREATE TABLE t (a integer DEFAULT 1);",
    path: "stmts[0].stmt.CreateStmt.tableElts[0].ColumnDef.constraints[0].Constraint",
    construct: "CONSTR_DEFAULT",
  },
  {
    label: "generated column",
    sql: "CREATE TABLE t (a integer GENERATED ALWAYS AS (1) STORED);",
    path: "stmts[0].stmt.CreateStmt.tableElts[0].ColumnDef.constraints[0].Constraint",
    construct: "CONSTR_GENERATED",
  },
  {
    label: "check constraint",
    sql: "CREATE TABLE t (a integer, CHECK (a > 0));",
    path: "stmts[0].stmt.CreateStmt.tableElts[1].Constraint",
    construct: "CONSTR_CHECK",
  },
  {
    label: "non-built-in type",
    sql: "CREATE TABLE t (a custom_type);",
    path: "stmts[0].stmt.CreateStmt.tableElts[0].ColumnDef.typeName",
    construct: "non-built-in data type",
  },
  {
    label: "partial index",
    sql: "CREATE TABLE t (a integer); CREATE INDEX i ON t (a) WHERE a > 0;",
    path: "stmts[1].stmt.IndexStmt.whereClause",
    construct: "partial index",
  },
  {
    label: "expression index",
    sql: "CREATE TABLE t (a text); CREATE INDEX i ON t ((lower(a)));",
    path: "stmts[1].stmt.IndexStmt.indexParams[0].IndexElem.expr",
    construct: "expression index",
  },
  {
    label: "include index",
    sql: "CREATE TABLE t (a integer, b integer); CREATE INDEX i ON t (a) INCLUDE (b);",
    path: "stmts[1].stmt.IndexStmt.indexIncludingParams",
    construct: "include columns",
  },
  {
    label: "index storage option",
    sql: "CREATE TABLE t (a integer); CREATE INDEX i ON t (a) WITH (fillfactor=70);",
    path: "stmts[1].stmt.IndexStmt.options",
    construct: "index storage parameters",
  },
  {
    label: "foreign-key action",
    sql: "CREATE TABLE p (id integer PRIMARY KEY); CREATE TABLE c (pid integer REFERENCES p(id) ON DELETE CASCADE);",
    path: "stmts[1].stmt.CreateStmt.tableElts[0].ColumnDef.constraints[0].Constraint.fk_del_action",
    construct: "foreign-key delete action",
  },
])("rejects $label at its exact AST path", async ({ sql, path, construct }) => {
  const result = await postgresSchema.importSql({
    sql,
    nextId: fixedIdSource(),
  });

  expect(result).toEqual({
    ok: false,
    problems: [{ kind: "unsupported-construct", path, construct }],
  });
});

test.each([
  {
    label: "temporary table",
    sql: "CREATE TEMP TABLE t (a integer);",
    path: "stmts[0].stmt.CreateStmt.relation.relpersistence",
    construct: "non-permanent table",
  },
  {
    label: "conditional table creation",
    sql: "CREATE TABLE IF NOT EXISTS t (a integer);",
    path: "stmts[0].stmt.CreateStmt.if_not_exists",
    construct: "IF NOT EXISTS",
  },
  {
    label: "table inheritance",
    sql: "CREATE TABLE t (a integer) INHERITS (parent);",
    path: "stmts[0].stmt.CreateStmt.inhRelations",
    construct: "table inheritance",
  },
  {
    label: "table partitioning",
    sql: "CREATE TABLE t (a integer) PARTITION BY RANGE (a);",
    path: "stmts[0].stmt.CreateStmt.partspec",
    construct: "table partitioning",
  },
  {
    label: "table storage parameters",
    sql: "CREATE TABLE t (a integer) WITH (fillfactor=70);",
    path: "stmts[0].stmt.CreateStmt.options",
    construct: "table storage parameters",
  },
  {
    label: "column collation",
    sql: "CREATE TABLE t (a text COLLATE en_US);",
    path: "stmts[0].stmt.CreateStmt.tableElts[0].ColumnDef.collClause",
    construct: "column collation",
  },
  {
    label: "constraint deferrability",
    sql: "CREATE TABLE t (a integer, PRIMARY KEY (a) DEFERRABLE);",
    path: "stmts[0].stmt.CreateStmt.tableElts[1].Constraint.deferrable",
    construct: "deferrable constraint",
  },
  {
    label: "NULLS NOT DISTINCT uniqueness",
    sql: "CREATE TABLE t (a integer, UNIQUE NULLS NOT DISTINCT (a));",
    path: "stmts[0].stmt.CreateStmt.tableElts[1].Constraint.nulls_not_distinct",
    construct: "NULLS NOT DISTINCT",
  },
  {
    label: "foreign-key match mode",
    sql: "CREATE TABLE p (id integer PRIMARY KEY); CREATE TABLE c (pid integer, FOREIGN KEY (pid) REFERENCES p (id) MATCH FULL);",
    path: "stmts[1].stmt.CreateStmt.tableElts[1].Constraint.fk_matchtype",
    construct: "foreign-key match mode",
  },
  {
    label: "non-btree access method",
    sql: "CREATE TABLE t (a integer); CREATE INDEX i ON t USING hash (a);",
    path: "stmts[1].stmt.IndexStmt.accessMethod",
    construct: "non-btree index access method",
  },
  {
    label: "index ordering",
    sql: "CREATE TABLE t (a integer); CREATE INDEX i ON t (a DESC);",
    path: "stmts[1].stmt.IndexStmt.indexParams[0].IndexElem.ordering",
    construct: "index column ordering",
  },
  {
    label: "concurrent index creation",
    sql: "CREATE TABLE t (a integer); CREATE INDEX CONCURRENTLY i ON t (a);",
    path: "stmts[1].stmt.IndexStmt.concurrent",
    construct: "CONCURRENTLY",
  },
])("fully consumes and rejects $label", async ({ sql, path, construct }) => {
  let calls = 0;
  const result = await postgresSchema.importSql({
    sql,
    nextId: () => objectId(`object-${++calls}`),
  });

  expect(result).toEqual({
    ok: false,
    problems: [{ kind: "unsupported-construct", path, construct }],
  });
  expect(calls).toBe(0);
});

test("turns a missing referenced table into a validation problem without throwing", async () => {
  const result = await postgresSchema.importSql({
    sql: "CREATE TABLE child (parent_id integer, CONSTRAINT child_parent_fkey FOREIGN KEY (parent_id) REFERENCES missing (id));",
    nextId: fixedIdSource(),
  });

  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.problems[0]?.kind).toBe("invalid-imported-schema");
});

test("reports the precise invalid reference for a missing target column", async () => {
  const result = await postgresSchema.importSql({
    sql: "CREATE TABLE parent (id integer); CREATE TABLE child (parent_id integer, CONSTRAINT child_parent_fkey FOREIGN KEY (parent_id) REFERENCES parent (missing_id));",
    nextId: fixedIdSource(),
  });

  expect(result).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-imported-schema",
        problems: [
          {
            kind: "invalid-reference",
            objectId: "object-5",
            referencedId:
              'unresolved:column:["public","parent","missing_id"]',
          },
        ],
      },
    ],
  });
});

test("returns the same snapshot for repeated input and fixed IDs", async () => {
  const first = await postgresSchema.importSql({
    sql: commerceSql,
    nextId: fixedIdSource(),
  });
  const second = await postgresSchema.importSql({
    sql: commerceSql,
    nextId: fixedIdSource(),
  });

  expect(first).toEqual(second);
});

test("supports inline constraints, unique indexes, and forward references", async () => {
  const result = await postgresSchema.importSql({
    sql: `
      CREATE TABLE child (
        id integer PRIMARY KEY,
        code text UNIQUE,
        parent_id bigint REFERENCES parent (id)
      );
      CREATE TABLE parent (id bigint PRIMARY KEY);
      CREATE UNIQUE INDEX child_code_idx ON child (code);
    `,
    nextId: fixedIdSource(),
  });

  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const objects = Object.values(result.value.snapshot.objects);
  expect(objects.map((object) => object.kind)).toEqual([
    "table",
    "column",
    "column",
    "column",
    "primary-key",
    "unique-constraint",
    "foreign-key",
    "table",
    "column",
    "primary-key",
    "index",
  ]);
  expect(objects[1]).toMatchObject({ nullable: false });
  expect(objects[8]).toMatchObject({ nullable: false });
  expect(objects[6]).toMatchObject({
    referencedTableId: "object-8",
    referencedColumnIds: ["object-9"],
  });
  expect(objects[10]).toMatchObject({ unique: true });
});

test("collects every unsupported construct in stable AST traversal order", async () => {
  const importUnsupported = () =>
    postgresSchema.importSql({
      sql: `
        CREATE TABLE t (a custom_type DEFAULT 1);
        CREATE INDEX i ON t (a) WHERE a > 0;
      `,
      nextId: fixedIdSource(),
    });

  const first = await importUnsupported();
  const second = await importUnsupported();
  expect(first).toEqual({
    ok: false,
    problems: [
      {
        kind: "unsupported-construct",
        path: "stmts[0].stmt.CreateStmt.tableElts[0].ColumnDef.typeName",
        construct: "non-built-in data type",
      },
      {
        kind: "unsupported-construct",
        path: "stmts[0].stmt.CreateStmt.tableElts[0].ColumnDef.constraints[0].Constraint",
        construct: "CONSTR_DEFAULT",
      },
      {
        kind: "unsupported-construct",
        path: "stmts[1].stmt.IndexStmt.whereClause",
        construct: "partial index",
      },
    ],
  });
  expect(second).toEqual(first);
});

test.each([
  {
    sql: "CREATE TABLE t (a integer CONSTRAINT nn NOT NULL);",
    constraintName: "nn",
  },
  {
    sql: "CREATE TABLE t (a integer CONSTRAINT nullable NULL);",
    constraintName: "nullable",
  },
])(
  "rejects named column nullability constraint $constraintName",
  async ({ sql }) => {
    let calls = 0;
    const result = await postgresSchema.importSql({
      sql,
      nextId: () => objectId(`object-${++calls}`),
    });

    expect(result).toEqual({
      ok: false,
      problems: [
        {
          kind: "unsupported-construct",
          path: "stmts[0].stmt.CreateStmt.tableElts[0].ColumnDef.constraints[0].Constraint.conname",
          construct: "named nullability constraint",
        },
      ],
    });
    expect(calls).toBe(0);
  },
);

test("resolves an omitted foreign-key target column list from a forward primary key", async () => {
  const result = await postgresSchema.importSql({
    sql: `
      CREATE TABLE child (parent_id integer REFERENCES parent);
      CREATE TABLE parent (id integer PRIMARY KEY);
    `,
    nextId: fixedIdSource(),
  });

  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.snapshot.objects[objectId("object-3")]).toMatchObject({
    kind: "foreign-key",
    referencedTableId: "object-4",
    referencedColumnIds: ["object-5"],
  });
});

test("reports an omitted foreign-key target when the table has no primary key", async () => {
  const result = await postgresSchema.importSql({
    sql: `
      CREATE TABLE child (parent_id integer REFERENCES parent);
      CREATE TABLE parent (id integer);
    `,
    nextId: fixedIdSource(),
  });

  expect(result).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-imported-schema",
        problems: [
          {
            kind: "invalid-schema-invariant",
            rule: "foreign-key-target-not-unique",
            objectIds: ["object-3", "object-4"],
          },
        ],
      },
    ],
  });
});

test("rejects imported foreign keys whose endpoint types differ", async () => {
  const result = await postgresSchema.importSql({
    sql: `
      CREATE TABLE child (parent_id integer REFERENCES parent (id));
      CREATE TABLE parent (id text PRIMARY KEY);
    `,
    nextId: fixedIdSource(),
  });

  expect(result).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-imported-schema",
        problems: [
          {
            kind: "invalid-schema-invariant",
            rule: "foreign-key-type-mismatch",
            objectIds: ["object-3", "object-2", "object-5"],
          },
        ],
      },
    ],
  });
});

test("reports an omitted foreign-key target when the table has ambiguous primary keys", async () => {
  const result = await postgresSchema.importSql({
    sql: `
      CREATE TABLE child (parent_id integer REFERENCES parent);
      CREATE TABLE parent (
        first_id integer,
        second_id integer,
        CONSTRAINT parent_first_pkey PRIMARY KEY (first_id),
        CONSTRAINT parent_second_pkey PRIMARY KEY (second_id)
      );
    `,
    nextId: fixedIdSource(),
  });

  expect(result).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-imported-schema",
        problems: [
          {
            kind: "invalid-schema-invariant",
            rule: "multiple-primary-keys",
            objectIds: ["object-4", "object-7", "object-8"],
          },
          {
            kind: "invalid-schema-invariant",
            rule: "foreign-key-target-not-unique",
            objectIds: ["object-3", "object-4"],
          },
        ],
      },
    ],
  });
});

test("derives deterministic names for colliding unnamed indexes", async () => {
  const result = await postgresSchema.importSql({
    sql: `
      CREATE TABLE t (a integer);
      CREATE INDEX ON t (a);
      CREATE INDEX ON t (a);
    `,
    nextId: fixedIdSource(),
  });

  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(
    Object.values(result.value.snapshot.objects)
      .filter((object) => object.kind === "index")
      .map((index) => index.name),
  ).toEqual(["t_a_idx", "t_a_idx1"]);
});

test("reports a later explicit index collision with an earlier generated name", async () => {
  const result = await postgresSchema.importSql({
    sql: `
      CREATE TABLE t (a integer);
      CREATE INDEX ON t (a);
      CREATE INDEX t_a_idx ON t (a);
    `,
    nextId: fixedIdSource(),
  });

  expect(result).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-imported-schema",
        problems: [
          {
            kind: "invalid-schema-invariant",
            rule: "relation-name-collision",
            objectIds: ["object-3", "object-4"],
          },
        ],
      },
    ],
  });
});

test("clips generated index names to 63 UTF-8 bytes while preserving labels", async () => {
  const tableName = "表".repeat(15);
  const columnName = "😀".repeat(15);
  const sql = `
    CREATE TABLE "${tableName}" ("${columnName}" integer);
    CREATE INDEX ON "${tableName}" ("${columnName}");
    CREATE INDEX ON "${tableName}" ("${columnName}");
  `;

  const first = await postgresSchema.importSql({
    sql,
    nextId: fixedIdSource(),
  });
  const second = await postgresSchema.importSql({
    sql,
    nextId: fixedIdSource(),
  });

  expect(first).toEqual(second);
  expect(first.ok).toBe(true);
  if (!first.ok) return;
  const names = Object.values(first.value.snapshot.objects)
    .filter((object) => object.kind === "index")
    .map((index) => index.name);
  expect(names).toEqual([
    `${"表".repeat(9)}_${"😀".repeat(7)}_idx`,
    `${"表".repeat(9)}_${"😀".repeat(7)}_idx1`,
  ]);
  expect(names.every((name) => new TextEncoder().encode(name).length <= 63)).toBe(
    true,
  );
  expect(names.every((name) => !name.includes("�"))).toBe(true);
});

test.each([
  { sql: "\0CREATE TABLE t (a integer);", position: 0 },
  { sql: "CREATE TABLE t\0 (a integer);", position: 14 },
  { sql: "😀\0CREATE TABLE t (a integer);", position: 2 },
])("rejects an embedded NUL at position $position before parsing", async ({ sql, position }) => {
  let calls = 0;
  const result = await postgresSchema.importSql({
    sql,
    nextId: () => objectId(`object-${++calls}`),
  });

  expect(result).toEqual({
    ok: false,
    problems: [
      {
        kind: "sql-syntax",
        message: "SQL contains an embedded NUL byte",
        position,
      },
    ],
  });
  expect(calls).toBe(0);
});

test("rejects repeated supplied object identities before registry assembly", async () => {
  const result = await postgresSchema.importSql({
    sql: "CREATE TABLE t (a integer);",
    nextId: () => objectId("repeated"),
  });

  expect(result).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-imported-schema",
        problems: [
          { kind: "duplicate-object-identity", objectId: "repeated" },
        ],
      },
    ],
  });
});

test("safely imports prototype-sensitive supplied identities", async () => {
  const ids = [objectId("__proto__"), objectId("constructor")];
  const result = await postgresSchema.importSql({
    sql: "CREATE TABLE t (a integer);",
    nextId: () => ids.shift()!,
  });

  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(Object.getPrototypeOf(result.value.snapshot.objects)).toBeNull();
  expect(Object.keys(result.value.snapshot.objects)).toEqual([
    "__proto__",
    "constructor",
  ]);
  expect(result.value.snapshot.objects[objectId("__proto__")]).toMatchObject({
    kind: "table",
    columnIds: ["constructor"],
  });
});

test("uses one ordered allocator for generated constraint names", async () => {
  const result = await postgresSchema.importSql({
    sql: `
      CREATE TABLE parent (id integer PRIMARY KEY);
      CREATE TABLE child (
        id integer PRIMARY KEY,
        code integer UNIQUE,
        parent_id integer,
        UNIQUE (code),
        FOREIGN KEY (parent_id) REFERENCES parent,
        FOREIGN KEY (parent_id) REFERENCES parent
      );
    `,
    nextId: fixedIdSource(),
  });

  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(
    Object.values(result.value.snapshot.objects)
      .filter(
        (object) =>
          object.kind === "primary-key" ||
          object.kind === "unique-constraint" ||
          object.kind === "foreign-key",
      )
      .map((constraint) => constraint.name),
  ).toEqual([
    "parent_pkey",
    "child_pkey",
    "child_code_key",
    "child_code_key1",
    "child_parent_id_fkey",
    "child_parent_id_fkey1",
  ]);
});

test("clips every generated constraint kind to PostgreSQL's UTF-8 limit", async () => {
  const tableName = "表".repeat(15);
  const columnName = "😀".repeat(15);
  const result = await postgresSchema.importSql({
    sql: `
      CREATE TABLE parent (id integer PRIMARY KEY);
      CREATE TABLE "${tableName}" (
        "${columnName}" integer PRIMARY KEY,
        "${columnName}u" integer UNIQUE,
        "${columnName}f" integer REFERENCES parent
      );
    `,
    nextId: fixedIdSource(),
  });

  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const names = Object.values(result.value.snapshot.objects)
    .filter(
      (object) =>
        object.kind === "primary-key" ||
        object.kind === "unique-constraint" ||
        object.kind === "foreign-key",
    )
    .map((constraint) => constraint.name);
  expect(names.slice(1).map((name) => name.match(/_(pkey|key|fkey)$/)?.[1])).toEqual([
    "pkey",
    "key",
    "fkey",
  ]);
  expect(names.every((name) => new TextEncoder().encode(name).length <= 63)).toBe(
    true,
  );
});

test("reports explicit constraint-name collisions with a schema invariant", async () => {
  const result = await postgresSchema.importSql({
    sql: `
      CREATE TABLE parent (id integer PRIMARY KEY);
      CREATE TABLE child (
        code integer,
        parent_id integer,
        CONSTRAINT duplicate UNIQUE (code),
        CONSTRAINT duplicate FOREIGN KEY (parent_id) REFERENCES parent
      );
    `,
    nextId: fixedIdSource(),
  });

  expect(result).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-imported-schema",
        problems: [
          {
            kind: "invalid-schema-invariant",
            rule: "constraint-name-collision",
            objectIds: ["object-7", "object-8"],
          },
        ],
      },
    ],
  });
});

test("reports an explicit foreign key whose target tuple is not unique", async () => {
  const result = await postgresSchema.importSql({
    sql: `
      CREATE TABLE parent (id integer);
      CREATE TABLE child (parent_id integer REFERENCES parent (id));
    `,
    nextId: fixedIdSource(),
  });

  expect(result).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-imported-schema",
        problems: [
          {
            kind: "invalid-schema-invariant",
            rule: "foreign-key-target-not-unique",
            objectIds: ["object-5", "object-1"],
          },
        ],
      },
    ],
  });
});

test.each([
  {
    label: "composite unique constraint",
    sql: `
      CREATE TABLE parent (a integer, b integer, UNIQUE (a, b));
      CREATE TABLE child (a integer, b integer, FOREIGN KEY (a, b) REFERENCES parent (a, b));
    `,
  },
  {
    label: "forward unique index",
    sql: `
      CREATE TABLE parent (id integer);
      CREATE TABLE child (parent_id integer REFERENCES parent (id));
      CREATE UNIQUE INDEX parent_id_idx ON parent (id);
    `,
  },
  {
    label: "self reference",
    sql: `
      CREATE TABLE node (
        id integer UNIQUE,
        parent_id integer REFERENCES node (id)
      );
    `,
  },
])("accepts foreign keys targeting a $label", async ({ sql }) => {
  const result = await postgresSchema.importSql({
    sql,
    nextId: fixedIdSource(),
  });

  expect(result.ok).toBe(true);
});

test.each([
  {
    label: "unique constraint",
    sql: `
      CREATE TABLE parent (a integer, b integer, UNIQUE (a, b));
      CREATE TABLE child (x integer, y integer, FOREIGN KEY (x, y) REFERENCES parent (b, a));
    `,
    foreignKeyId: "object-8",
    referencedColumnIds: ["object-3", "object-2"],
  },
  {
    label: "forward unique index",
    sql: `
      CREATE TABLE parent (a integer, b integer);
      CREATE TABLE child (x integer, y integer, FOREIGN KEY (x, y) REFERENCES parent (b, a));
      CREATE UNIQUE INDEX parent_ab_idx ON parent (a, b);
    `,
    foreignKeyId: "object-7",
    referencedColumnIds: ["object-3", "object-2"],
  },
])(
  "accepts a reversed composite $label target and preserves the declared reference order",
  async ({ sql, foreignKeyId, referencedColumnIds }) => {
    const result = await postgresSchema.importSql({
      sql,
      nextId: fixedIdSource(),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.snapshot.objects[objectId(foreignKeyId)]).toMatchObject({
      kind: "foreign-key",
      referencedColumnIds: referencedColumnIds.map(objectId),
    });
  },
);
