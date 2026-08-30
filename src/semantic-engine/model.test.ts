import { expect, expectTypeOf, test } from "vitest";
import {
  branchId,
  conflictId,
  objectAddress,
  objectAddressParts,
  objectId,
  projectId,
  proposalId,
  revisionId,
  validateSchemaSnapshot,
  type DatabaseObject,
  type ForeignKeyObject,
  type ObjectId,
  type SchemaSnapshot,
  type SemanticProblem,
  type SemanticResult,
  type TableObject,
  type ValidatedSchemaSnapshot,
} from "./index";

function mustValidate(snapshot: SchemaSnapshot): ValidatedSchemaSnapshot {
  const result = validateSchemaSnapshot(snapshot);

  if (!result.ok) {
    throw new Error(
      `Expected a valid snapshot, got ${result.problems.length} problems`,
    );
  }

  return result.value;
}

test("validation brands a valid snapshot without copying or mutating it", () => {
  const tableId = objectId("table_customers");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({ ok: true, value: snapshot });
});

test("validation rejects an unsupported runtime object kind before branding", () => {
  const viewId = objectId("view_customer_emails");
  const snapshot = {
    formatVersion: 1,
    objects: {
      [viewId]: {
        id: viewId,
        kind: "view",
        namespace: "public",
        name: "customer_emails",
      },
    },
  } as unknown as SchemaSnapshot;

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [{ kind: "unsupported-object-kind", objectId: viewId }],
  });
});

test("validation rejects a correctly positioned column in another namespace", () => {
  const tableId = objectId("table_customers");
  const columnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "accounts",
        name: "customers",
        columnIds: [columnId],
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "namespace-mismatch",
      },
    ],
  });
});

test("validation returns every problem in deterministic pass order", () => {
  const tableId = objectId("table_customers");
  const columnId = objectId("column_email");
  const orphanId = objectId("column_orphan");
  const missingTableId = objectId("table_missing");
  const mismatchedRegistryId = objectId("z_registry_entry");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [mismatchedRegistryId]: {
        id: objectId("table_other"),
        kind: "table",
        namespace: "public",
        name: "other",
        columnIds: [],
      },
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [columnId, columnId],
      },
      [orphanId]: {
        id: orphanId,
        kind: "column",
        namespace: "public",
        parentId: missingTableId,
        name: "orphan",
        dataType: "text",
        nullable: false,
        position: 0,
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: mismatchedRegistryId,
        reason: "registry-key-mismatch",
      },
      { kind: "missing-object", objectId: missingTableId },
      {
        kind: "invalid-address",
        objectId: tableId,
        reason: "duplicate-table-column",
      },
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "column-position-mismatch",
      },
    ],
  });
});

test("validation rejects a table column-list entry that is missing", () => {
  const tableId = objectId("table_customers");
  const missingColumnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [missingColumnId],
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: missingColumnId,
        reason: "listed-column-missing",
      },
    ],
  });
});

test("validation rejects a table column-list entry that is not a column", () => {
  const tableId = objectId("table_customers");
  const indexId = objectId("index_customers_email");
  const columnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [indexId, columnId],
      },
      [indexId]: {
        id: indexId,
        kind: "index",
        namespace: "public",
        parentId: tableId,
        name: "customers_email_idx",
        columnIds: [columnId],
        unique: false,
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 1,
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: indexId,
        reason: "listed-child-not-column",
      },
    ],
  });
});

test("validation rejects a listed column owned by another table", () => {
  const customersId = objectId("table_customers");
  const accountsId = objectId("table_accounts");
  const columnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [customersId]: {
        id: customersId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [columnId],
      },
      [accountsId]: {
        id: accountsId,
        kind: "table",
        namespace: "public",
        name: "accounts",
        columnIds: [],
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: accountsId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "listed-column-parent-mismatch",
      },
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "column-not-listed",
      },
    ],
  });
});

test("validation rejects an unlisted column and a wrong position", () => {
  const tableId = objectId("table_customers");
  const listedId = objectId("column_email");
  const unlistedId = objectId("column_name");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [listedId],
      },
      [listedId]: {
        id: listedId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 1,
      },
      [unlistedId]: {
        id: unlistedId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "name",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: listedId,
        reason: "column-position-mismatch",
      },
      {
        kind: "invalid-address",
        objectId: unlistedId,
        reason: "column-not-listed",
      },
    ],
  });
});

test("validation reports non-table ownership and cycles without throwing", () => {
  const firstId = objectId("column_first");
  const secondId = objectId("column_second");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [firstId]: {
        id: firstId,
        kind: "column",
        namespace: "public",
        parentId: secondId,
        name: "first",
        dataType: "text",
        nullable: false,
        position: 0,
      },
      [secondId]: {
        id: secondId,
        kind: "column",
        namespace: "public",
        parentId: firstId,
        name: "second",
        dataType: "text",
        nullable: false,
        position: 1,
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: firstId,
        reason: "direct-owner-not-table",
      },
      {
        kind: "invalid-address",
        objectId: firstId,
        reason: "ownership-cycle",
      },
      {
        kind: "invalid-address",
        objectId: secondId,
        reason: "direct-owner-not-table",
      },
      {
        kind: "invalid-address",
        objectId: secondId,
        reason: "ownership-cycle",
      },
    ],
  });
});

test("validation rejects a registry key that differs from object identity", () => {
  const registryId = objectId("table_customers");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [registryId]: {
        id: objectId("table_accounts"),
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: registryId,
        reason: "registry-key-mismatch",
      },
    ],
  });
});

test("validation reports a missing ownership parent", () => {
  const columnId = objectId("column_email");
  const parentId = objectId("table_customers");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [{ kind: "missing-object", objectId: parentId }],
  });
});

test("validation rejects a duplicate table column entry", () => {
  const tableId = objectId("table_customers");
  const columnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [columnId, columnId],
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: tableId,
        reason: "duplicate-table-column",
      },
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "column-position-mismatch",
      },
    ],
  });
});

test("validation rejects a column whose position differs from its list index", () => {
  const tableId = objectId("table_customers");
  const columnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [columnId],
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 1,
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "column-position-mismatch",
      },
    ],
  });
});

test("validation rejects a column absent from its owner list", () => {
  const tableId = objectId("table_customers");
  const columnId = objectId("column_email");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "column-not-listed",
      },
    ],
  });
});

test("validation rejects an owned object whose direct parent is not a table", () => {
  const tableId = objectId("table_customers");
  const indexId = objectId("index_customers_email");
  const columnId = objectId("column_email");
  const validColumnId = objectId("column_valid");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [validColumnId],
      },
      [indexId]: {
        id: indexId,
        kind: "index",
        namespace: "public",
        parentId: tableId,
        name: "customers_email_idx",
        columnIds: [validColumnId],
        unique: false,
      },
      [validColumnId]: {
        id: validColumnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "valid",
        dataType: "text",
        nullable: false,
        position: 0,
      },
      [columnId]: {
        id: columnId,
        kind: "column",
        namespace: "public",
        parentId: indexId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: columnId,
        reason: "direct-owner-not-table",
      },
    ],
  });
});

const tableId = objectId("table_customers");
const localColumnId = objectId("column_customer_account_id");
const referencedTableId = objectId("table_accounts");
const referencedColumnId = objectId("column_account_id");

function localReferenceObject(
  kind: "primary-key" | "unique-constraint" | "index",
  id: ObjectId,
  columnIds: readonly ObjectId[],
): DatabaseObject {
  const base = {
    id,
    namespace: "public",
    parentId: tableId,
    name: `${kind}_customers`,
    columnIds,
  } as const;

  switch (kind) {
    case "primary-key":
      return { ...base, kind };
    case "unique-constraint":
      return { ...base, kind };
    case "index":
      return { ...base, kind, unique: false };
  }
}

test.each(["primary-key", "unique-constraint", "index"] as const)(
  "validation rejects an empty %s column reference list",
  (kind) => {
    const object = localReferenceObject(
      kind,
      objectId(`${kind}_customers`),
      [],
    );
    const snapshot: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [tableId]: {
          id: tableId,
          kind: "table",
          namespace: "public",
          name: "customers",
          columnIds: [],
        },
        [object.id]: object,
      },
    };

    expect(validateSchemaSnapshot(snapshot)).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-address",
          objectId: object.id,
          reason: "empty-column-reference-list",
        },
      ],
    });
  },
);

test.each(["primary-key", "unique-constraint", "index"] as const)(
  "validation rejects duplicate and invalid %s column references in stable order",
  (kind) => {
    const otherTableId = objectId("table_other");
    const otherColumnId = objectId("column_other");
    const missingColumnId = objectId("column_missing");
    const object = localReferenceObject(
      kind,
      objectId(`${kind}_customers`),
      [missingColumnId, tableId, otherColumnId, otherColumnId],
    );
    const snapshot: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [tableId]: {
          id: tableId,
          kind: "table",
          namespace: "public",
          name: "customers",
          columnIds: [],
        },
        [otherTableId]: {
          id: otherTableId,
          kind: "table",
          namespace: "public",
          name: "other",
          columnIds: [otherColumnId],
        },
        [otherColumnId]: {
          id: otherColumnId,
          kind: "column",
          namespace: "public",
          parentId: otherTableId,
          name: "other_id",
          dataType: "uuid",
          nullable: false,
          position: 0,
        },
        [object.id]: object,
      },
    };

    expect(validateSchemaSnapshot(snapshot)).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-address",
          objectId: object.id,
          reason: "duplicate-column-reference",
        },
        {
          kind: "invalid-reference",
          objectId: object.id,
          referencedId: missingColumnId,
        },
        {
          kind: "invalid-reference",
          objectId: object.id,
          referencedId: tableId,
        },
        {
          kind: "invalid-reference",
          objectId: object.id,
          referencedId: otherColumnId,
        },
      ],
    });
  },
);

test("validation rejects malformed foreign-key references in stable order", () => {
  const foreignKeyId = objectId("foreign_key_customers_account");
  const missingColumnId = objectId("column_missing");
  const otherTableId = objectId("table_other");
  const otherColumnId = objectId("column_other");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [localColumnId],
      },
      [localColumnId]: {
        id: localColumnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "account_id",
        dataType: "uuid",
        nullable: false,
        position: 0,
      },
      [referencedTableId]: {
        id: referencedTableId,
        kind: "table",
        namespace: "public",
        name: "accounts",
        columnIds: [referencedColumnId],
      },
      [referencedColumnId]: {
        id: referencedColumnId,
        kind: "column",
        namespace: "public",
        parentId: referencedTableId,
        name: "id",
        dataType: "uuid",
        nullable: false,
        position: 0,
      },
      [otherTableId]: {
        id: otherTableId,
        kind: "table",
        namespace: "public",
        name: "other",
        columnIds: [otherColumnId],
      },
      [otherColumnId]: {
        id: otherColumnId,
        kind: "column",
        namespace: "public",
        parentId: otherTableId,
        name: "id",
        dataType: "uuid",
        nullable: false,
        position: 0,
      },
      [foreignKeyId]: {
        id: foreignKeyId,
        kind: "foreign-key",
        namespace: "public",
        parentId: tableId,
        name: "customers_account_fkey",
        columnIds: [missingColumnId, tableId, otherColumnId],
        referencedTableId,
        referencedColumnIds: [missingColumnId, tableId, localColumnId],
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-reference",
        objectId: foreignKeyId,
        referencedId: missingColumnId,
      },
      {
        kind: "invalid-reference",
        objectId: foreignKeyId,
        referencedId: tableId,
      },
      {
        kind: "invalid-reference",
        objectId: foreignKeyId,
        referencedId: otherColumnId,
      },
      {
        kind: "invalid-reference",
        objectId: foreignKeyId,
        referencedId: localColumnId,
      },
    ],
  });
});

test("validation rejects a foreign key whose referenced table is not a table", () => {
  const foreignKeyId = objectId("foreign_key_customers_account");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [localColumnId],
      },
      [localColumnId]: {
        id: localColumnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "account_id",
        dataType: "uuid",
        nullable: false,
        position: 0,
      },
      [foreignKeyId]: {
        id: foreignKeyId,
        kind: "foreign-key",
        namespace: "public",
        parentId: tableId,
        name: "customers_account_fkey",
        columnIds: [localColumnId],
        referencedTableId: localColumnId,
        referencedColumnIds: [localColumnId],
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-reference",
        objectId: foreignKeyId,
        referencedId: localColumnId,
      },
    ],
  });
});

test("validation rejects a foreign key whose referenced table is missing", () => {
  const foreignKeyId = objectId("foreign_key_customers_account");
  const missingTableId = objectId("table_missing");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [localColumnId],
      },
      [localColumnId]: {
        id: localColumnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "account_id",
        dataType: "uuid",
        nullable: false,
        position: 0,
      },
      [foreignKeyId]: {
        id: foreignKeyId,
        kind: "foreign-key",
        namespace: "public",
        parentId: tableId,
        name: "customers_account_fkey",
        columnIds: [localColumnId],
        referencedTableId: missingTableId,
        referencedColumnIds: [localColumnId],
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-reference",
        objectId: foreignKeyId,
        referencedId: missingTableId,
      },
    ],
  });
});

test("validation rejects foreign-key list shape violations", () => {
  const foreignKeyId = objectId("foreign_key_customers_account");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [localColumnId],
      },
      [localColumnId]: {
        id: localColumnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "account_id",
        dataType: "uuid",
        nullable: false,
        position: 0,
      },
      [referencedTableId]: {
        id: referencedTableId,
        kind: "table",
        namespace: "public",
        name: "accounts",
        columnIds: [referencedColumnId],
      },
      [referencedColumnId]: {
        id: referencedColumnId,
        kind: "column",
        namespace: "public",
        parentId: referencedTableId,
        name: "id",
        dataType: "uuid",
        nullable: false,
        position: 0,
      },
      [foreignKeyId]: {
        id: foreignKeyId,
        kind: "foreign-key",
        namespace: "public",
        parentId: tableId,
        name: "customers_account_fkey",
        columnIds: [localColumnId, localColumnId],
        referencedTableId,
        referencedColumnIds: [],
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: foreignKeyId,
        reason: "duplicate-column-reference",
      },
      {
        kind: "invalid-address",
        objectId: foreignKeyId,
        reason: "empty-referenced-column-list",
      },
      {
        kind: "invalid-address",
        objectId: foreignKeyId,
        reason: "foreign-key-column-count-mismatch",
      },
    ],
  });
});

test("validation rejects duplicate referenced foreign-key columns", () => {
  const foreignKeyId = objectId("foreign_key_customers_account");
  const secondLocalColumnId = objectId("column_customer_region_id");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [localColumnId, secondLocalColumnId],
      },
      [localColumnId]: {
        id: localColumnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "account_id",
        dataType: "uuid",
        nullable: false,
        position: 0,
      },
      [secondLocalColumnId]: {
        id: secondLocalColumnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "region_id",
        dataType: "uuid",
        nullable: false,
        position: 1,
      },
      [referencedTableId]: {
        id: referencedTableId,
        kind: "table",
        namespace: "public",
        name: "accounts",
        columnIds: [referencedColumnId],
      },
      [referencedColumnId]: {
        id: referencedColumnId,
        kind: "column",
        namespace: "public",
        parentId: referencedTableId,
        name: "id",
        dataType: "uuid",
        nullable: false,
        position: 0,
      },
      [foreignKeyId]: {
        id: foreignKeyId,
        kind: "foreign-key",
        namespace: "public",
        parentId: tableId,
        name: "customers_account_fkey",
        columnIds: [localColumnId, secondLocalColumnId],
        referencedTableId,
        referencedColumnIds: [referencedColumnId, referencedColumnId],
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: foreignKeyId,
        reason: "duplicate-referenced-column-reference",
      },
    ],
  });
});

test("validation accepts a self-referencing foreign key", () => {
  const foreignKeyId = objectId("foreign_key_customers_parent");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [localColumnId],
      },
      [localColumnId]: {
        id: localColumnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "parent_id",
        dataType: "uuid",
        nullable: true,
        position: 0,
      },
      [foreignKeyId]: {
        id: foreignKeyId,
        kind: "foreign-key",
        namespace: "public",
        parentId: tableId,
        name: "customers_parent_fkey",
        columnIds: [localColumnId],
        referencedTableId: tableId,
        referencedColumnIds: [localColumnId],
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({ ok: true, value: snapshot });
});

test("validation rejects duplicate table semantic addresses deterministically", () => {
  const firstId = objectId("table_a");
  const secondId = objectId("table_b");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [secondId]: {
        id: secondId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
      [firstId]: {
        id: firstId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: secondId,
        reason: "duplicate-object-address",
      },
    ],
  });
});

test("validation rejects duplicate owned semantic addresses deterministically", () => {
  const firstId = objectId("index_a");
  const secondId = objectId("index_b");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [localColumnId],
      },
      [localColumnId]: {
        id: localColumnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
      [secondId]: {
        id: secondId,
        kind: "index",
        namespace: "public",
        parentId: tableId,
        name: "customers_email_idx",
        columnIds: [localColumnId],
        unique: false,
      },
      [firstId]: {
        id: firstId,
        kind: "index",
        namespace: "public",
        parentId: tableId,
        name: "customers_email_idx",
        columnIds: [localColumnId],
        unique: true,
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: secondId,
        reason: "duplicate-object-address",
      },
    ],
  });
});

test("validation rejects the later cross-kind owned address collision", () => {
  const firstId = objectId("index_a");
  const secondId = objectId("unique_b");
  const sharedName = "customers_email_key";
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [localColumnId],
      },
      [localColumnId]: {
        id: localColumnId,
        kind: "column",
        namespace: "public",
        parentId: tableId,
        name: "email",
        dataType: "text",
        nullable: false,
        position: 0,
      },
      [secondId]: {
        id: secondId,
        kind: "unique-constraint",
        namespace: "public",
        parentId: tableId,
        name: sharedName,
        columnIds: [localColumnId],
      },
      [firstId]: {
        id: firstId,
        kind: "index",
        namespace: "public",
        parentId: tableId,
        name: sharedName,
        columnIds: [localColumnId],
        unique: true,
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: secondId,
        reason: "duplicate-object-address",
      },
    ],
  });
});

test("reports an unsupported raw owner without dereferencing missing declarations", () => {
  const ownerId = objectId("view_owner");
  const childId = objectId("column_child");
  const snapshot = {
    formatVersion: 1,
    objects: {
      [ownerId]: {
        id: ownerId,
        kind: "view",
        namespace: "public",
        name: "owner",
      },
      [childId]: {
        id: childId,
        kind: "column",
        namespace: "public",
        name: "child",
        parentId: ownerId,
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  } as unknown as SchemaSnapshot;

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      { kind: "unsupported-object-kind", objectId: ownerId },
      {
        kind: "invalid-address",
        objectId: childId,
        reason: "direct-owner-not-table",
      },
    ],
  });
});

test("classifies malformed raw registry values without handler crashes", () => {
  const table = objectId("table_valid");
  const arrayId = objectId("raw_array");
  const nullId = objectId("raw_null");
  const primitiveId = objectId("raw_primitive");
  const snapshot = {
    formatVersion: 1,
    objects: {
      [table]: {
        id: table,
        kind: "table",
        namespace: "public",
        name: "valid",
        columnIds: [],
      },
      [arrayId]: [],
      [nullId]: null,
      [primitiveId]: 42,
    },
  } as unknown as SchemaSnapshot;

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      { kind: "unsupported-object-kind", objectId: arrayId },
      { kind: "unsupported-object-kind", objectId: nullId },
      { kind: "unsupported-object-kind", objectId: primitiveId },
    ],
  });
});

test("deduplicates repeated missing table-column facts in first-seen order", () => {
  const table = objectId("table_users");
  const missing = objectId("column_missing");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [table]: {
        id: table,
        kind: "table",
        namespace: "public",
        name: "users",
        columnIds: [missing, missing],
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: table,
        reason: "duplicate-table-column",
      },
      {
        kind: "invalid-address",
        objectId: missing,
        reason: "listed-column-missing",
      },
    ],
  });
});

test("deduplicates overlapping position facts without collapsing distinct columns", () => {
  const table = objectId("table_users");
  const first = objectId("column_first");
  const second = objectId("column_second");
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [table]: {
        id: table,
        kind: "table",
        namespace: "public",
        name: "users",
        columnIds: [first, second],
      },
      [first]: {
        id: first,
        kind: "column",
        namespace: "public",
        name: "first",
        parentId: table,
        dataType: "text",
        nullable: false,
        position: 1,
      },
      [second]: {
        id: second,
        kind: "column",
        namespace: "public",
        name: "second",
        parentId: table,
        dataType: "text",
        nullable: false,
        position: 0,
      },
    },
  };

  expect(validateSchemaSnapshot(snapshot)).toEqual({
    ok: false,
    problems: [
      {
        kind: "invalid-address",
        objectId: first,
        reason: "column-position-mismatch",
      },
      {
        kind: "invalid-address",
        objectId: second,
        reason: "column-position-mismatch",
      },
    ],
  });
});

const ownedObjects = [
  {
    id: objectId("column_email"),
    kind: "column",
    namespace: "public",
    parentId: tableId,
    name: "email",
    dataType: "text",
    nullable: false,
    position: 0,
  },
  {
    id: objectId("primary_key_customers"),
    kind: "primary-key",
    namespace: "public",
    parentId: tableId,
    name: "customers_pkey",
    columnIds: [localColumnId],
  },
  {
    id: objectId("unique_customers_email"),
    kind: "unique-constraint",
    namespace: "public",
    parentId: tableId,
    name: "customers_email_key",
    columnIds: [localColumnId],
  },
  {
    id: objectId("foreign_key_customers_account"),
    kind: "foreign-key",
    namespace: "public",
    parentId: tableId,
    name: "customers_account_fkey",
    columnIds: [localColumnId],
    referencedTableId,
    referencedColumnIds: [referencedColumnId],
  },
  {
    id: objectId("index_customers_email"),
    kind: "index",
    namespace: "public",
    parentId: tableId,
    name: "customers_email_idx",
    columnIds: [localColumnId],
    unique: false,
  },
] as const satisfies readonly Exclude<DatabaseObject, TableObject>[];

test.each(ownedObjects)("derives a $kind address through its table", (owned) => {
  const isColumn = owned.kind === "column";
  const isForeignKey = owned.kind === "foreign-key";
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: isColumn ? [owned.id] : [localColumnId],
      },
      ...(!isColumn && {
        [localColumnId]: {
          id: localColumnId,
          kind: "column" as const,
          namespace: "public",
          parentId: tableId,
          name: "account_id",
          dataType: "uuid" as const,
          nullable: false,
          position: 0,
        },
      }),
      ...(isForeignKey && {
        [referencedTableId]: {
          id: referencedTableId,
          kind: "table" as const,
          namespace: "public",
          name: "accounts",
          columnIds: [referencedColumnId],
        },
        [referencedColumnId]: {
          id: referencedColumnId,
          kind: "column" as const,
          namespace: "public",
          parentId: referencedTableId,
          name: "id",
          dataType: "uuid" as const,
          nullable: false,
          position: 0,
        },
      }),
      [owned.id]: owned,
    },
  };

  expect(objectAddress(mustValidate(snapshot), owned.id)).toEqual({
    ok: true,
    value: ["public", "customers", owned.name],
  });
});

test("derives a table address from a validated snapshot", () => {
  const snapshot = mustValidate({
    formatVersion: 1,
    objects: {
      [tableId]: {
        id: tableId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [],
      },
    },
  });

  expect(objectAddress(snapshot, tableId)).toEqual({
    ok: true,
    value: ["public", "customers"],
  });
});

test("address parts derive owned-object addresses before snapshot validation", () => {
  const parentId = objectId("table_address_parts");
  const childId = objectId("column_address_parts");
  const child: DatabaseObject = {
    id: childId,
    kind: "column",
    namespace: "public",
    name: "email",
    parentId,
    dataType: "text",
    nullable: false,
    position: 0,
  };
  const snapshot: SchemaSnapshot = {
    formatVersion: 1,
    objects: {
      [parentId]: {
        id: parentId,
        kind: "table",
        namespace: "public",
        name: "customers",
        columnIds: [childId],
      },
      [childId]: child,
    },
  };

  expect(objectAddressParts(snapshot, child)).toEqual([
    "public",
    "customers",
    "email",
  ]);
});

test("address reports a requested ID absent from a validated snapshot", () => {
  const snapshot = mustValidate({ formatVersion: 1, objects: {} });
  const missingId = objectId("missing_object");

  expect(objectAddress(snapshot, missingId)).toEqual({
    ok: false,
    problems: [{ kind: "missing-object", objectId: missingId }],
  });
});

test("address treats inherited prototype IDs as missing", () => {
  const snapshot = mustValidate({ formatVersion: 1, objects: {} });
  const inheritedId = objectId("toString");

  expect(objectAddress(snapshot, inheritedId)).toEqual({
    ok: false,
    problems: [{ kind: "missing-object", objectId: inheritedId }],
  });
});

test.each([
  ["objectId", objectId],
  ["revisionId", revisionId],
  ["branchId", branchId],
  ["projectId", projectId],
  ["proposalId", proposalId],
  ["conflictId", conflictId],
])("%s rejects a whitespace-only value", (_name, factory) => {
  expect(() => factory(" \t\n ")).toThrow("ID must not be empty");
});

test("exports an opaque validated snapshot and readonly collections", () => {
  expectTypeOf<ReturnType<typeof validateSchemaSnapshot>>().toEqualTypeOf<
    SemanticResult<ValidatedSchemaSnapshot>
  >();
  expectTypeOf<Parameters<typeof objectAddress>[0]>().toEqualTypeOf<
    ValidatedSchemaSnapshot
  >();
  expectTypeOf<SchemaSnapshot>().not.toMatchTypeOf<ValidatedSchemaSnapshot>();
  expectTypeOf<SchemaSnapshot["objects"]>().toEqualTypeOf<
    Readonly<Record<ObjectId, DatabaseObject>>
  >();
  expectTypeOf<TableObject["columnIds"]>().toEqualTypeOf<
    readonly ObjectId[]
  >();
  expectTypeOf<ForeignKeyObject["referencedColumnIds"]>().toEqualTypeOf<
    readonly ObjectId[]
  >();
  expectTypeOf<
    Extract<SemanticResult<never>, { ok: false }>["problems"]
  >().toEqualTypeOf<readonly SemanticProblem[]>();
  expectTypeOf<ReturnType<typeof objectAddress>>().toEqualTypeOf<
    SemanticResult<readonly string[]>
  >();
});
