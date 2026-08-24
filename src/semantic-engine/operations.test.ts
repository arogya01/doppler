import { describe, expect, test } from "vitest";

import {
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import {
  createSemanticEngine,
  objectId,
  validateSchemaOperationData,
  validateSchemaSnapshot,
  type SchemaSnapshot,
  type ValidatedSchemaSnapshot,
} from ".";

function mustValidate(snapshot: SchemaSnapshot): ValidatedSchemaSnapshot {
  const result = validateSchemaSnapshot(snapshot);

  if (!result.ok) {
    throw new Error("Expected fixture to be a valid Schema Snapshot");
  }

  return result.value;
}

const tableCustomers = objectId("table_customers");
const columnId = objectId("column_id");
const columnEmail = objectId("column_email");
const indexEmail = objectId("index_email");

const customersSnapshot = mustValidate({
  formatVersion: 1,
  objects: {
    [tableCustomers]: {
      id: tableCustomers,
      kind: "table",
      namespace: "public",
      name: "customers",
      columnIds: [columnId, columnEmail],
    },
    [columnId]: {
      id: columnId,
      kind: "column",
      namespace: "public",
      name: "id",
      parentId: tableCustomers,
      dataType: "bigint",
      nullable: false,
      position: 0,
    },
    [columnEmail]: {
      id: columnEmail,
      kind: "column",
      namespace: "public",
      name: "email",
      parentId: tableCustomers,
      dataType: "text",
      nullable: false,
      position: 1,
    },
    [indexEmail]: {
      id: indexEmail,
      kind: "index",
      namespace: "public",
      name: "customers_email_idx",
      parentId: tableCustomers,
      columnIds: [columnEmail],
      unique: true,
    },
  },
});

const tableOrders = objectId("table_orders");
const columnOrderCustomerId = objectId("column_order_customer_id");
const foreignKeyOrderCustomer = objectId("foreign_key_order_customer");

const referencingSnapshot = mustValidate({
  formatVersion: 1,
  objects: {
    ...customersSnapshot.objects,
    [tableOrders]: {
      id: tableOrders,
      kind: "table",
      namespace: "public",
      name: "orders",
      columnIds: [columnOrderCustomerId],
    },
    [columnOrderCustomerId]: {
      id: columnOrderCustomerId,
      kind: "column",
      namespace: "public",
      name: "customer_id",
      parentId: tableOrders,
      dataType: "bigint",
      nullable: false,
      position: 0,
    },
    [foreignKeyOrderCustomer]: {
      id: foreignKeyOrderCustomer,
      kind: "foreign-key",
      namespace: "public",
      name: "orders_customer_id_fkey",
      parentId: tableOrders,
      columnIds: [columnOrderCustomerId],
      referencedTableId: tableCustomers,
      referencedColumnIds: [columnId],
    },
  },
});

describe("schema operations", () => {
  test("runtime-validates exact plain Schema Operation data", () => {
    expect(
      validateSchemaOperationData(objectKindRegistry, {
        kind: "rename-object",
        objectId: columnEmail,
        name: "email_address",
      }),
    ).toEqual({
      ok: true,
      value: {
        kind: "rename-object",
        objectId: columnEmail,
        name: "email_address",
      },
    });

    for (const value of [
      null,
      { kind: "unknown", objectId: columnEmail },
      { kind: "remove-object" },
      { kind: "remove-object", objectId: columnEmail, extra: true },
      { kind: "change-column", objectId: columnEmail, dataType: "jsonb" },
      {
        kind: "add-index",
        tableId: tableCustomers,
        index: { id: indexEmail, kind: "index" },
      },
    ]) {
      expect(() => validateSchemaOperationData(objectKindRegistry, value)).not.toThrow();
      expect(validateSchemaOperationData(objectKindRegistry, value).ok).toBe(false);
    }
  });
  test("renames one identity without changing the input snapshot", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const before = structuredClone(customersSnapshot);
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation: {
        kind: "rename-object",
        objectId: columnEmail,
        name: "email_address",
      },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.snapshot.objects[columnEmail]?.name).toBe(
      "email_address",
    );
    expect(result.value.snapshot.objects[columnEmail]).not.toBe(
      customersSnapshot.objects[columnEmail],
    );
    expect(result.value.snapshot.objects[tableCustomers]).toBe(
      customersSnapshot.objects[tableCustomers],
    );
    expect(result.value.snapshot.objects[indexEmail]).toBe(
      customersSnapshot.objects[indexEmail],
    );
    expect(customersSnapshot).toEqual(before);
  });

  test("rejects a rename that creates a duplicate Object Address", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation: {
        kind: "rename-object",
        objectId: columnEmail,
        name: "id",
      },
    });

    expect(result).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-address",
          objectId: columnId,
          reason: "duplicate-object-address",
        },
      ],
    });
  });

  test("rejects an index whose referenced column is missing", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const indexMissingColumn = objectId("index_missing_column");
    const missingColumn = objectId("column_missing");
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation: {
        kind: "add-index",
        tableId: tableCustomers,
        index: {
          id: indexMissingColumn,
          kind: "index",
          namespace: "public",
          name: "customers_missing_idx",
          parentId: tableCustomers,
          columnIds: [missingColumn],
          unique: false,
        },
      },
    });

    expect(result).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-reference",
          objectId: indexMissingColumn,
          referencedId: missingColumn,
        },
      ],
    });
  });

  test("adds a valid index without cloning existing records", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const newIndexId = objectId("index_customer_id");
    const operation = {
      kind: "add-index",
      tableId: tableCustomers,
      index: {
        id: newIndexId,
        kind: "index",
        namespace: "public",
        name: "customers_id_idx",
        parentId: tableCustomers,
        columnIds: [columnId],
        unique: false,
      },
    } as const;
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.snapshot.objects[newIndexId]).toBe(operation.index);
    expect(result.value.snapshot.objects[tableCustomers]).toBe(
      customersSnapshot.objects[tableCustomers],
    );
    expect(result.value.snapshot.objects[columnId]).toBe(
      customersSnapshot.objects[columnId],
    );
  });

  test("rejects an add operation that reuses an existing Object Identity", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation: {
        kind: "add-index",
        tableId: tableCustomers,
        index: {
          id: indexEmail,
          kind: "index",
          namespace: "public",
          name: "customers_id_idx",
          parentId: tableCustomers,
          columnIds: [columnId],
          unique: false,
        },
      },
    });

    expect(result).toEqual({
      ok: false,
      problems: [
        {
          kind: "duplicate-object-identity",
          objectId: indexEmail,
        },
      ],
    });
  });

  test("uses registered kind-property validation before accepting a result", () => {
    const newIndexId = objectId("index_registry_validated");
    const registry = {
      ...objectKindRegistry,
      index: {
        ...objectKindRegistry.index,
        validateProperties: (object) =>
          object.id === newIndexId
            ? [
                {
                  kind: "invalid-address",
                  objectId: object.id,
                  reason: "duplicate-column-reference",
                } as const,
              ]
            : objectKindRegistry.index.validateProperties(object),
      },
    } satisfies ObjectKindRegistry;
    const engine = createSemanticEngine(registry);
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation: {
        kind: "add-index",
        tableId: tableCustomers,
        index: {
          id: newIndexId,
          kind: "index",
          namespace: "public",
          name: "customers_registry_validated_idx",
          parentId: tableCustomers,
          columnIds: [columnId],
          unique: false,
        },
      },
    });

    expect(result).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-address",
          objectId: newIndexId,
          reason: "duplicate-column-reference",
        },
      ],
    });
  });

  test("uses registered references before accepting a result", () => {
    const newIndexId = objectId("index_registry_reference");
    const policyReference = objectId("column_policy_reference");
    const registry = {
      ...objectKindRegistry,
      index: {
        ...objectKindRegistry.index,
        referencedIds: (object) =>
          object.id === newIndexId
            ? [...object.columnIds, policyReference]
            : objectKindRegistry.index.referencedIds(object),
      },
    } satisfies ObjectKindRegistry;
    const engine = createSemanticEngine(registry);
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation: {
        kind: "add-index",
        tableId: tableCustomers,
        index: {
          id: newIndexId,
          kind: "index",
          namespace: "public",
          name: "customers_registry_reference_idx",
          parentId: tableCustomers,
          columnIds: [columnId],
          unique: false,
        },
      },
    });

    expect(result).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-reference",
          objectId: newIndexId,
          referencedId: policyReference,
        },
      ],
    });
  });

  test("uses registered dependency validation before accepting a result", () => {
    const newIndexId = objectId("index_dependency_policy");
    const policyReference = objectId("column_dependency_policy");
    const registry = {
      ...objectKindRegistry,
      index: {
        ...objectKindRegistry.index,
        validateDependencies: (object, snapshot) =>
          object.id === newIndexId
            ? [
                {
                  kind: "invalid-reference",
                  objectId: object.id,
                  referencedId: policyReference,
                } as const,
              ]
            : objectKindRegistry.index.validateDependencies(object, snapshot),
      },
    } satisfies ObjectKindRegistry;
    const engine = createSemanticEngine(registry);
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation: {
        kind: "add-index",
        tableId: tableCustomers,
        index: {
          id: newIndexId,
          kind: "index",
          namespace: "public",
          name: "customers_dependency_policy_idx",
          parentId: tableCustomers,
          columnIds: [columnId],
          unique: false,
        },
      },
    });

    expect(result).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-reference",
          objectId: newIndexId,
          referencedId: policyReference,
        },
        {
          kind: "invalid-dependency-declaration",
          objectId: newIndexId,
          dependencyId: policyReference,
          dependencyKind: "reference",
          reason: "missing-declaration",
        },
      ],
    });
  });

  test("returns a failure when the selected handler rejects an operation", () => {
    const tableRejected = objectId("table_rejected");
    const registry = {
      ...objectKindRegistry,
      table: {
        ...objectKindRegistry.table,
        applyOperation: () => ({ status: "not-applicable" }),
      },
    } satisfies ObjectKindRegistry;
    const engine = createSemanticEngine(registry);
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation: {
        kind: "add-table",
        table: {
          id: tableRejected,
          kind: "table",
          namespace: "public",
          name: "rejected",
          columnIds: [],
        },
      },
    });

    expect(result).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-schema-operation",
          objectId: tableRejected,
          reason: "handler-not-applicable",
        },
      ],
    });
  });

  test("removes an owner and all of its owned descendants", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const before = structuredClone(customersSnapshot);
    const operation = {
      kind: "remove-object",
      objectId: tableCustomers,
    } as const;
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation,
    });

    expect(result).toEqual({
      ok: true,
      value: {
        operation,
        snapshot: { formatVersion: 1, objects: {} },
      },
    });
    expect(customersSnapshot).toEqual(before);
  });

  test("preserves external references and reports them as invalid", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const before = structuredClone(referencingSnapshot);
    const result = engine.applyOperation({
      snapshot: referencingSnapshot,
      operation: {
        kind: "remove-object",
        objectId: tableCustomers,
      },
    });

    expect(result).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-reference",
          objectId: foreignKeyOrderCustomer,
          referencedId: tableCustomers,
        },
        {
          kind: "invalid-reference",
          objectId: foreignKeyOrderCustomer,
          referencedId: columnId,
        },
      ],
    });
    expect(referencingSnapshot).toEqual(before);
  });

  test("adds a table while reusing unchanged records", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const tableAuditLog = objectId("table_audit_log");
    const operation = {
      kind: "add-table",
      table: {
        id: tableAuditLog,
        kind: "table",
        namespace: "public",
        name: "audit_log",
        columnIds: [],
      },
    } as const;
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.operation).toBe(operation);
    expect(result.value.snapshot.objects[tableAuditLog]).toBe(operation.table);
    expect(result.value.snapshot.objects[tableCustomers]).toBe(
      customersSnapshot.objects[tableCustomers],
    );
  });

  test("adds a column at its declared position and clones only shifted records", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const columnPhone = objectId("column_phone");
    const operation = {
      kind: "add-column",
      tableId: tableCustomers,
      column: {
        id: columnPhone,
        kind: "column",
        namespace: "public",
        name: "phone",
        parentId: tableCustomers,
        dataType: "text",
        nullable: true,
        position: 1,
      },
    } as const;
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.snapshot.objects[tableCustomers]).toMatchObject({
      columnIds: [columnId, columnPhone, columnEmail],
    });
    expect(result.value.snapshot.objects[columnPhone]).toBe(operation.column);
    expect(result.value.snapshot.objects[columnId]).toBe(
      customersSnapshot.objects[columnId],
    );
    expect(result.value.snapshot.objects[columnEmail]).not.toBe(
      customersSnapshot.objects[columnEmail],
    );
    expect(result.value.snapshot.objects[columnEmail]).toMatchObject({
      position: 2,
    });
  });

  test("reports an embedded owner that disagrees with the operation owner", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const columnMismatchedOwner = objectId("column_mismatched_owner");
    const result = engine.applyOperation({
      snapshot: referencingSnapshot,
      operation: {
        kind: "add-column",
        tableId: tableCustomers,
        column: {
          id: columnMismatchedOwner,
          kind: "column",
          namespace: "public",
          name: "mismatched_owner",
          parentId: tableOrders,
          dataType: "text",
          nullable: true,
          position: 2,
        },
      },
    });

    expect(result).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-schema-operation",
          objectId: columnMismatchedOwner,
          reason: "owner-mismatch",
        },
      ],
    });
  });

  test("changes only the requested column properties", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const operation = {
      kind: "change-column",
      objectId: columnEmail,
      dataType: "uuid",
      nullable: true,
    } as const;
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.snapshot.objects[columnEmail]).toMatchObject({
      dataType: "uuid",
      nullable: true,
    });
    expect(result.value.snapshot.objects[columnEmail]).not.toBe(
      customersSnapshot.objects[columnEmail],
    );
    expect(result.value.snapshot.objects[tableCustomers]).toBe(
      customersSnapshot.objects[tableCustomers],
    );
    expect(result.value.snapshot.objects[indexEmail]).toBe(
      customersSnapshot.objects[indexEmail],
    );
  });

  test("rejects an operation targeting the wrong Database Object kind", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation: {
        kind: "change-column",
        objectId: tableCustomers,
        nullable: true,
      },
    });

    expect(result).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-schema-operation",
          objectId: tableCustomers,
          reason: "wrong-target-kind",
        },
      ],
    });
  });

  test("removes a column from its owner and repositions later columns", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const result = engine.applyOperation({
      snapshot: customersSnapshot,
      operation: { kind: "remove-object", objectId: columnId },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.snapshot.objects[columnId]).toBeUndefined();
    expect(result.value.snapshot.objects[tableCustomers]).toMatchObject({
      columnIds: [columnEmail],
    });
    expect(result.value.snapshot.objects[columnEmail]).toMatchObject({
      position: 0,
    });
    expect(result.value.snapshot.objects[indexEmail]).toBe(
      customersSnapshot.objects[indexEmail],
    );
  });
});
