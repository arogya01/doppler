import { describe, expect, test } from "vitest";

import {
  objectKindRegistry,
  type ObjectKindRegistry,
} from "../object-kinds/registry";
import { renderSnapshot } from "../postgres-schema";
import {
  conflictId,
  createSemanticEngine,
  mergeConflictId,
  objectId,
  type ColumnObject,
  type IndexObject,
  type ObjectId,
  type SchemaSnapshot,
  type TableObject,
} from ".";

const tableCustomers = objectId("table_customers");
const columnEmail = objectId("column_email");
const indexEmail = objectId("index_email");

function columnAt(snapshot: SchemaSnapshot, id: ObjectId): ColumnObject {
  const object = snapshot.objects[id];
  if (object?.kind !== "column") throw new Error("Expected column fixture");
  return object;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function withColumn(
  snapshot: SchemaSnapshot,
  patch: Partial<ColumnObject>,
): SchemaSnapshot {
  return {
    formatVersion: 1,
    objects: {
      ...snapshot.objects,
      [columnEmail]: { ...columnAt(snapshot, columnEmail), ...patch },
    },
  };
}

function withoutIndex(snapshot: SchemaSnapshot, id: ObjectId): SchemaSnapshot {
  const objects = { ...snapshot.objects };
  delete objects[id];
  return { formatVersion: 1, objects };
}

const base: SchemaSnapshot = {
  formatVersion: 1,
  objects: {
    [tableCustomers]: {
      id: tableCustomers,
      kind: "table",
      namespace: "public",
      name: "customers",
      columnIds: [columnEmail],
    },
    [columnEmail]: {
      id: columnEmail,
      kind: "column",
      namespace: "public",
      name: "email",
      parentId: tableCustomers,
      dataType: "text",
      nullable: false,
      position: 0,
    },
  },
};

const renamedEmail: SchemaSnapshot = {
  formatVersion: 1,
  objects: {
    ...base.objects,
    [columnEmail]: { ...columnAt(base, columnEmail), name: "email_address" },
  },
};

const indexedEmail: SchemaSnapshot = {
  formatVersion: 1,
  objects: {
    ...base.objects,
    [indexEmail]: {
      id: indexEmail,
      kind: "index",
      namespace: "public",
      name: "customers_email_idx",
      parentId: tableCustomers,
      columnIds: [columnEmail],
      unique: false,
    },
  },
};

describe("proof-based three-way merge", () => {
  test("does not attach an unrelated common deletion to a same-address creation conflict", () => {
    const legacyTable = objectId("table_legacy");
    const legacyColumn = objectId("column_legacy_id");
    const leftTable = objectId("table_accounts_left");
    const leftColumn = objectId("column_accounts_left_id");
    const rightTable = objectId("table_accounts_right");
    const rightColumn = objectId("column_accounts_right_id");
    const legacyBase: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [legacyTable]: { id: legacyTable, kind: "table", namespace: "public", name: "legacy", columnIds: [legacyColumn] },
        [legacyColumn]: { id: legacyColumn, kind: "column", namespace: "public", name: "id", parentId: legacyTable, dataType: "uuid", nullable: false, position: 0 },
      },
    };
    const replacement = (tableId: ObjectId, columnId: ObjectId): SchemaSnapshot => ({
      formatVersion: 1,
      objects: {
        [tableId]: { id: tableId, kind: "table", namespace: "public", name: "accounts", columnIds: [columnId] },
        [columnId]: { id: columnId, kind: "column", namespace: "public", name: "id", parentId: tableId, dataType: "uuid", nullable: false, position: 0 },
      },
    });
    const left = replacement(leftTable, leftColumn);
    const right = replacement(rightTable, rightColumn);
    const engine = createSemanticEngine(objectKindRegistry);
    const result = engine.analyzeMerge({
      base: legacyBase,
      left,
      right,
      resolutions: [],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.proofs.map(({ rule }) => rule.code).sort()).toEqual([
      "identical-two-sided-change",
      "independent-creations-same-address",
    ]);
    expect(result.value.conflicts).toHaveLength(1);
    expect(result.value.conflicts[0]?.rule.code).toBe(
      "independent-creations-same-address",
    );

    const keepBase = engine.analyzeMerge({
      base: legacyBase,
      left,
      right,
      resolutions: [{
        kind: "keep-base",
        conflictId: result.value.conflicts[0]!.id,
      }],
    });
    expect(keepBase).toMatchObject({ ok: true, value: { conflicts: [] } });
    if (!keepBase.ok) return;
    expect(keepBase.value.proposedSnapshot).toEqual({
      formatVersion: 1,
      objects: {},
    });
  });

  test("resolves an ambiguous owner replacement with its complete selected subtree", () => {
    const oldTable = objectId("table_legacy_accounts");
    const oldColumn = objectId("column_legacy_accounts_id");
    const oldPk = objectId("pk_legacy_accounts");
    const leftTable = objectId("table_accounts_successor_left");
    const leftColumn = objectId("column_accounts_successor_left");
    const leftPk = objectId("pk_accounts_successor_left");
    const rightTable = objectId("table_accounts_successor_right");
    const rightColumn = objectId("column_accounts_successor_right");
    const rightPk = objectId("pk_accounts_successor_right");
    const ownerBase: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [oldTable]: { id: oldTable, kind: "table", namespace: "public", name: "legacy_accounts", columnIds: [oldColumn] },
        [oldColumn]: { id: oldColumn, kind: "column", namespace: "public", name: "legacy_id", parentId: oldTable, dataType: "uuid", nullable: false, position: 0 },
        [oldPk]: { id: oldPk, kind: "primary-key", namespace: "public", name: "legacy_accounts_pkey", parentId: oldTable, columnIds: [oldColumn] },
      },
    };
    const successor = (
      tableId: ObjectId,
      columnId: ObjectId,
      pkId: ObjectId,
      columnName: string,
      pkName: string,
    ): SchemaSnapshot => ({
      formatVersion: 1,
      objects: {
        [tableId]: { id: tableId, kind: "table", namespace: "public", name: "accounts", columnIds: [columnId] },
        [columnId]: { id: columnId, kind: "column", namespace: "public", name: columnName, parentId: tableId, dataType: "uuid", nullable: false, position: 0 },
        [pkId]: { id: pkId, kind: "primary-key", namespace: "public", name: pkName, parentId: tableId, columnIds: [columnId] },
      },
    });
    const left = successor(
      leftTable,
      leftColumn,
      leftPk,
      "account_id",
      "accounts_primary_left",
    );
    const right = successor(
      rightTable,
      rightColumn,
      rightPk,
      "id",
      "accounts_primary_right",
    );
    const engine = createSemanticEngine(objectKindRegistry);
    const unresolved = engine.analyzeMerge({
      base: ownerBase,
      left,
      right,
      resolutions: [],
    });

    expect(unresolved.ok).toBe(true);
    if (!unresolved.ok) return;
    expect(unresolved.value.conflicts).toHaveLength(1);
    expect(unresolved.value.proofs).toHaveLength(1);
    expect(unresolved.value.conflicts[0]).toMatchObject({
      rule: { code: "ambiguous-identity-after-lineage-loss" },
      objectIds: [oldTable, leftTable, rightTable].sort(),
    });

    const resolve = (kind: "use-left" | "use-right") =>
      engine.analyzeMerge({
        base: ownerBase,
        left,
        right,
        resolutions: [{
          kind,
          conflictId: unresolved.value.conflicts[0]!.id,
        }],
      });
    expect(resolve("use-left")).toMatchObject({
      ok: true,
      value: { conflicts: [], proposedSnapshot: left },
    });
    expect(resolve("use-right")).toMatchObject({
      ok: true,
      value: { conflicts: [], proposedSnapshot: right },
    });
  });

  test("carries branch-added external dependents with a lineage successor lifecycle", () => {
    const oldTable = objectId("table_legacy_accounts_external");
    const oldColumn = objectId("column_legacy_accounts_external_id");
    const oldPk = objectId("pk_legacy_accounts_external");
    const ordersTable = objectId("table_orders_external");
    const ordersAccountColumn = objectId("column_orders_external_account_id");
    const leftTable = objectId("table_accounts_external_left");
    const leftColumn = objectId("column_accounts_external_left_id");
    const leftPk = objectId("pk_accounts_external_left");
    const leftFk = objectId("fk_orders_accounts_external_left");
    const rightTable = objectId("table_accounts_external_right");
    const rightColumn = objectId("column_accounts_external_right_id");
    const rightPk = objectId("pk_accounts_external_right");
    const rightFk = objectId("fk_orders_accounts_external_right");
    const externalBase: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [oldTable]: {
          id: oldTable,
          kind: "table",
          namespace: "public",
          name: "legacy_accounts",
          columnIds: [oldColumn],
        },
        [oldColumn]: {
          id: oldColumn,
          kind: "column",
          namespace: "public",
          name: "id",
          parentId: oldTable,
          dataType: "uuid",
          nullable: false,
          position: 0,
        },
        [oldPk]: {
          id: oldPk,
          kind: "primary-key",
          namespace: "public",
          name: "legacy_accounts_pkey",
          parentId: oldTable,
          columnIds: [oldColumn],
        },
        [ordersTable]: {
          id: ordersTable,
          kind: "table",
          namespace: "public",
          name: "orders",
          columnIds: [ordersAccountColumn],
        },
        [ordersAccountColumn]: {
          id: ordersAccountColumn,
          kind: "column",
          namespace: "public",
          name: "account_id",
          parentId: ordersTable,
          dataType: "uuid",
          nullable: false,
          position: 0,
        },
      },
    };
    const successor = (input: {
      readonly tableId: ObjectId;
      readonly columnId: ObjectId;
      readonly pkId: ObjectId;
      readonly fkId: ObjectId;
      readonly columnName: string;
    }): SchemaSnapshot => ({
      formatVersion: 1,
      objects: {
        [ordersTable]: externalBase.objects[ordersTable]!,
        [ordersAccountColumn]: externalBase.objects[ordersAccountColumn]!,
        [input.tableId]: {
          id: input.tableId,
          kind: "table",
          namespace: "public",
          name: "accounts",
          columnIds: [input.columnId],
        },
        [input.columnId]: {
          id: input.columnId,
          kind: "column",
          namespace: "public",
          name: input.columnName,
          parentId: input.tableId,
          dataType: "uuid",
          nullable: false,
          position: 0,
        },
        [input.pkId]: {
          id: input.pkId,
          kind: "primary-key",
          namespace: "public",
          name: `accounts_${input.columnName}_pkey`,
          parentId: input.tableId,
          columnIds: [input.columnId],
        },
        [input.fkId]: {
          id: input.fkId,
          kind: "foreign-key",
          namespace: "public",
          name: "orders_account_fkey",
          parentId: ordersTable,
          columnIds: [ordersAccountColumn],
          referencedTableId: input.tableId,
          referencedColumnIds: [input.columnId],
        },
      },
    });
    const left = successor({
      tableId: leftTable,
      columnId: leftColumn,
      pkId: leftPk,
      fkId: leftFk,
      columnName: "account_id",
    });
    const right = successor({
      tableId: rightTable,
      columnId: rightColumn,
      pkId: rightPk,
      fkId: rightFk,
      columnName: "id",
    });
    const engine = createSemanticEngine(objectKindRegistry);
    const unresolved = engine.analyzeMerge({
      base: externalBase,
      left,
      right,
      resolutions: [],
    });

    expect(unresolved.ok).toBe(true);
    if (!unresolved.ok) return;
    expect(unresolved.value.conflicts).toHaveLength(1);
    expect(unresolved.value.proofs).toHaveLength(1);
    expect(unresolved.value.conflicts[0]).toMatchObject({
      rule: { code: "ambiguous-identity-after-lineage-loss" },
      objectIds: [oldTable, leftTable, rightTable].sort(),
    });
    expect(unresolved.value.validation).toEqual([
      { code: "proposed-snapshot-valid", ok: true, problems: [] },
    ]);

    const resolve = (kind: "use-left" | "use-right") =>
      engine.analyzeMerge({
        base: externalBase,
        left,
        right,
        resolutions: [
          {
            kind,
            conflictId: unresolved.value.conflicts[0]!.id,
          },
        ],
      });
    const useLeft = resolve("use-left");
    const useRight = resolve("use-right");
    expect(useLeft).toMatchObject({
      ok: true,
      value: { conflicts: [], proposedSnapshot: left },
    });
    expect(useRight).toMatchObject({
      ok: true,
      value: { conflicts: [], proposedSnapshot: right },
    });
    if (useLeft.ok) {
      expect(useLeft.value.proposedSnapshot.objects[leftFk]).toBeDefined();
      expect(useLeft.value.proposedSnapshot.objects[rightFk]).toBeUndefined();
    }
    if (useRight.ok) {
      expect(useRight.value.proposedSnapshot.objects[rightFk]).toBeDefined();
      expect(useRight.value.proposedSnapshot.objects[leftFk]).toBeUndefined();
    }

    const swapped = engine.analyzeMerge({
      base: externalBase,
      left: right,
      right: left,
      resolutions: [],
    });
    expect(swapped).toMatchObject({
      ok: true,
      value: {
        conflicts: [{
          id: unresolved.value.conflicts[0]!.id,
          rule: { code: "ambiguous-identity-after-lineage-loss" },
        }],
        proofs: [{ rule: { code: "ambiguous-identity-after-lineage-loss" } }],
        validation: [{ code: "proposed-snapshot-valid", ok: true }],
      },
    });
  });

  test("collects a two-hop replacement lifecycle to a deterministic fixed point", () => {
    const legacyTable = objectId("table_legacy_accounts_two_hop");
    const legacyId = objectId("column_legacy_accounts_two_hop_id");
    const legacyPk = objectId("pk_legacy_accounts_two_hop");
    const twoHopBase: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [legacyTable]: {
          id: legacyTable,
          kind: "table",
          namespace: "public",
          name: "legacy_accounts",
          columnIds: [legacyId],
        },
        [legacyId]: {
          id: legacyId,
          kind: "column",
          namespace: "public",
          name: "id",
          parentId: legacyTable,
          dataType: "uuid",
          nullable: false,
          position: 0,
        },
        [legacyPk]: {
          id: legacyPk,
          kind: "primary-key",
          namespace: "public",
          name: "legacy_accounts_pkey",
          parentId: legacyTable,
          columnIds: [legacyId],
        },
      },
    };
    const replacement = (side: "left" | "right") => {
      const accountTable = objectId(`table_accounts_two_hop_${side}`);
      const accountId = objectId(`column_accounts_two_hop_${side}_id`);
      const accountPk = objectId(`pk_accounts_two_hop_${side}`);
      const projectTable = objectId(`table_projects_two_hop_${side}`);
      const projectId = objectId(`column_projects_two_hop_${side}_id`);
      const projectAccountId = objectId(
        `column_projects_two_hop_${side}_account_id`,
      );
      const projectPk = objectId(`pk_projects_two_hop_${side}`);
      const projectAccountFk = objectId(
        `fk_z_projects_accounts_two_hop_${side}`,
      );
      const taskTable = objectId(`table_tasks_two_hop_${side}`);
      const taskId = objectId(`column_tasks_two_hop_${side}_id`);
      const taskProjectId = objectId(
        `column_tasks_two_hop_${side}_project_id`,
      );
      const taskPk = objectId(`pk_tasks_two_hop_${side}`);
      const taskProjectFk = objectId(
        `fk_a_tasks_projects_two_hop_${side}`,
      );
      const snapshot: SchemaSnapshot = {
        formatVersion: 1,
        objects: {
          [accountTable]: {
            id: accountTable,
            kind: "table",
            namespace: "public",
            name: "accounts",
            columnIds: [accountId],
          },
          [accountId]: {
            id: accountId,
            kind: "column",
            namespace: "public",
            name: side === "left" ? "account_id" : "id",
            parentId: accountTable,
            dataType: "uuid",
            nullable: false,
            position: 0,
          },
          [accountPk]: {
            id: accountPk,
            kind: "primary-key",
            namespace: "public",
            name: `accounts_${side}_pkey`,
            parentId: accountTable,
            columnIds: [accountId],
          },
          [projectTable]: {
            id: projectTable,
            kind: "table",
            namespace: "public",
            name: "projects",
            columnIds: [projectId, projectAccountId],
          },
          [projectId]: {
            id: projectId,
            kind: "column",
            namespace: "public",
            name: "id",
            parentId: projectTable,
            dataType: "uuid",
            nullable: false,
            position: 0,
          },
          [projectAccountId]: {
            id: projectAccountId,
            kind: "column",
            namespace: "public",
            name: "account_id",
            parentId: projectTable,
            dataType: "uuid",
            nullable: false,
            position: 1,
          },
          [projectPk]: {
            id: projectPk,
            kind: "primary-key",
            namespace: "public",
            name: `projects_${side}_pkey`,
            parentId: projectTable,
            columnIds: [projectId],
          },
          [projectAccountFk]: {
            id: projectAccountFk,
            kind: "foreign-key",
            namespace: "public",
            name: `projects_account_${side}_fkey`,
            parentId: projectTable,
            columnIds: [projectAccountId],
            referencedTableId: accountTable,
            referencedColumnIds: [accountId],
          },
          [taskTable]: {
            id: taskTable,
            kind: "table",
            namespace: "public",
            name: "tasks",
            columnIds: [taskId, taskProjectId],
          },
          [taskId]: {
            id: taskId,
            kind: "column",
            namespace: "public",
            name: "id",
            parentId: taskTable,
            dataType: "uuid",
            nullable: false,
            position: 0,
          },
          [taskProjectId]: {
            id: taskProjectId,
            kind: "column",
            namespace: "public",
            name: "project_id",
            parentId: taskTable,
            dataType: "uuid",
            nullable: false,
            position: 1,
          },
          [taskPk]: {
            id: taskPk,
            kind: "primary-key",
            namespace: "public",
            name: `tasks_${side}_pkey`,
            parentId: taskTable,
            columnIds: [taskId],
          },
          [taskProjectFk]: {
            id: taskProjectFk,
            kind: "foreign-key",
            namespace: "public",
            name: `tasks_project_${side}_fkey`,
            parentId: taskTable,
            columnIds: [taskProjectId],
            referencedTableId: projectTable,
            referencedColumnIds: [projectId],
          },
        },
      };
      return { accountTable, snapshot };
    };
    const left = replacement("left");
    const right = replacement("right");
    const engine = createSemanticEngine(objectKindRegistry);
    const unresolved = engine.analyzeMerge({
      base: twoHopBase,
      left: left.snapshot,
      right: right.snapshot,
      resolutions: [],
    });

    expect(unresolved.ok).toBe(true);
    if (!unresolved.ok) return;
    expect(unresolved.value.conflicts).toHaveLength(1);
    expect(unresolved.value.proofs).toHaveLength(1);
    expect(unresolved.value.conflicts[0]).toMatchObject({
      objectIds: [legacyTable, left.accountTable, right.accountTable].sort(),
      rule: { code: "ambiguous-identity-after-lineage-loss" },
    });
    expect(unresolved.value.validation).toEqual([
      { code: "proposed-snapshot-valid", ok: true, problems: [] },
    ]);

    const resolve = (kind: "use-left" | "use-right") =>
      engine.analyzeMerge({
        base: twoHopBase,
        left: left.snapshot,
        right: right.snapshot,
        resolutions: [
          {
            kind,
            conflictId: unresolved.value.conflicts[0]!.id,
          },
        ],
      });
    const useLeft = resolve("use-left");
    const useRight = resolve("use-right");
    expect(useLeft.ok).toBe(true);
    expect(useRight.ok).toBe(true);
    if (useLeft.ok) {
      expect(useLeft.value.conflicts).toEqual([]);
      expect(useLeft.value.proposedSnapshot).toEqual(left.snapshot);
    }
    if (useRight.ok) {
      expect(useRight.value.conflicts).toEqual([]);
      expect(useRight.value.proposedSnapshot).toEqual(right.snapshot);
    }

    const swapped = engine.analyzeMerge({
      base: twoHopBase,
      left: right.snapshot,
      right: left.snapshot,
      resolutions: [],
    });
    expect(swapped).toMatchObject({
      ok: true,
      value: {
        conflicts: [{ id: unresolved.value.conflicts[0]!.id }],
        proofs: [{ rule: { code: "ambiguous-identity-after-lineage-loss" } }],
        validation: [{ code: "proposed-snapshot-valid", ok: true }],
      },
    });
    if (swapped.ok) {
      const swappedUseLeft = engine.analyzeMerge({
        base: twoHopBase,
        left: right.snapshot,
        right: left.snapshot,
        resolutions: [
          {
            kind: "use-left",
            conflictId: swapped.value.conflicts[0]!.id,
          },
        ],
      });
      expect(swappedUseLeft.ok).toBe(true);
      if (swappedUseLeft.ok) {
        expect(swappedUseLeft.value.conflicts).toEqual([]);
        expect(swappedUseLeft.value.proposedSnapshot).toEqual(right.snapshot);
      }
    }
  });

  test("keeps lineage-loss successors as distinct identities behind an explicit conflict", () => {
    const leftSuccessorId = objectId("column_contact_left");
    const rightSuccessorId = objectId("column_contact_right");
    const successor = (id: ObjectId): SchemaSnapshot => ({
      formatVersion: 1,
      objects: {
        [tableCustomers]: {
          ...(base.objects[tableCustomers] as TableObject),
          columnIds: [id],
        },
        [id]: {
          id,
          kind: "column",
          namespace: "public",
          name: "contact_email",
          parentId: tableCustomers,
          dataType: "text",
          nullable: false,
          position: 0,
        },
      },
    });
    const result = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: successor(leftSuccessorId),
      right: successor(rightSuccessorId),
      resolutions: [],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.conflicts).toHaveLength(1);
    expect(result.value.conflicts[0]).toMatchObject({
      objectIds: [columnEmail, leftSuccessorId, rightSuccessorId].sort(),
      rule: {
        code: "ambiguous-identity-after-lineage-loss",
        summary:
          "Both branches remove one known identity and introduce different unlinked successors at the same address.",
      },
    });
    expect(result.value.proofs[0]).toMatchObject({
      outcome: "conflict",
      status: "unresolved",
      objectIds: [columnEmail, leftSuccessorId, rightSuccessorId].sort(),
      conclusion:
        "Lineage does not prove either new identity continues the removed identity; a reviewer must choose without heuristic pairing.",
    });
    const proof = result.value.proofs[0]!;
    expect(
      [...new Set(proof.baseFacts.flatMap(({ objectIds }) => objectIds))].sort(),
    ).toEqual(expect.arrayContaining(
      [columnEmail, leftSuccessorId, rightSuccessorId].sort(),
    ));
    expect(
      [...new Set(proof.leftIntent.flatMap(({ objectIds }) => objectIds))].sort(),
    ).toEqual([columnEmail, leftSuccessorId, tableCustomers].sort());
    expect(
      [...new Set(proof.rightIntent.flatMap(({ objectIds }) => objectIds))].sort(),
    ).toEqual([columnEmail, rightSuccessorId, tableCustomers].sort());
    expect(
      proof.baseFacts
        .filter(({ code }) => code === "identity-candidate-evidence")
    ).toEqual([]);
    const candidateEvidence = (facts: typeof proof.leftIntent) =>
      facts
        .filter(({ code }) => code === "identity-candidate-evidence")
        .map(({ objectIds, details }) => ({
          objectIds,
          eligible: details.eligible,
          sharedNameTokens: details.sharedNameTokens,
        }));
    expect(candidateEvidence(proof.leftIntent)).toEqual([
      {
        objectIds: [columnEmail, leftSuccessorId],
        eligible: true,
        sharedNameTokens: ["email"],
      },
    ]);
    expect(candidateEvidence(proof.rightIntent)).toEqual([
      {
        objectIds: [columnEmail, rightSuccessorId],
        eligible: true,
        sharedNameTokens: ["email"],
      },
    ]);
    expect(result.value.leftDiff.changes).not.toContainEqual(
      expect.objectContaining({ kind: "renamed" }),
    );
    expect(result.value.rightDiff.changes).not.toContainEqual(
      expect.objectContaining({ kind: "renamed" }),
    );
  });

  test("automatically combines a rename with an index that references the same identity", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const result = engine.analyzeMerge({
      base,
      left: renamedEmail,
      right: indexedEmail,
      resolutions: [],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.conflicts).toEqual([]);
    expect(result.value.proposedSnapshot.objects[columnEmail]).toMatchObject({
      name: "email_address",
    });
    expect(result.value.proposedSnapshot.objects[indexEmail]).toBeDefined();
    expect(result.value.proofs).toContainEqual(
      expect.objectContaining({
        outcome: "automatic",
        objectIds: [columnEmail, indexEmail],
        rule: {
          code: "rename-with-dependent-addition",
          summary: "Both intentions can survive.",
        },
        dependencyPath: [indexEmail, columnEmail],
      }),
    );
  });

  test("does not let the signature rule hide another change to the renamed identity", () => {
    const right: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...indexedEmail.objects,
        [columnEmail]: {
          ...columnAt(indexedEmail, columnEmail),
          nullable: true,
        },
      },
    };
    const result = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: renamedEmail,
      right,
      resolutions: [],
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        conflicts: [],
        proposedSnapshot: {
          objects: {
            [columnEmail]: { name: "email_address", nullable: true },
            [indexEmail]: { name: "customers_email_idx" },
          },
        },
      },
    });
  });

  test("uses the one-sided, identical, and disjoint-property rules", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const oneSided = engine.analyzeMerge({
      base,
      left: withColumn(base, { nullable: true }),
      right: base,
      resolutions: [],
    });
    const identical = engine.analyzeMerge({
      base,
      left: withColumn(base, { nullable: true }),
      right: withColumn(base, { nullable: true }),
      resolutions: [],
    });
    const disjoint = engine.analyzeMerge({
      base,
      left: withColumn(base, { nullable: true }),
      right: withColumn(base, { dataType: "bigint" }),
      resolutions: [],
    });

    expect(oneSided).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: {
          objects: { [columnEmail]: { nullable: true } },
        },
        conflicts: [],
        proofs: [{ rule: { code: "one-sided-change" } }],
      },
    });
    expect(identical).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: {
          objects: { [columnEmail]: { nullable: true } },
        },
        conflicts: [],
        proofs: [{ rule: { code: "identical-two-sided-change" } }],
      },
    });
    expect(disjoint).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: {
          objects: {
            [columnEmail]: { nullable: true, dataType: "bigint" },
          },
        },
        conflicts: [],
        proofs: [{ rule: { code: "disjoint-property-changes" } }],
      },
    });
  });

  test("composes overlapping automatic owner, member, and index decisions without loss", () => {
    const columnName = objectId("column_component_name");
    const componentBase: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...base.objects,
        [indexEmail]: {
          id: indexEmail,
          kind: "index",
          namespace: "public",
          name: "customers_lookup_idx",
          parentId: tableCustomers,
          columnIds: [columnEmail],
          unique: false,
        },
      },
    };
    const newColumn: ColumnObject = {
      id: columnName,
      kind: "column",
      namespace: "public",
      name: "name",
      parentId: tableCustomers,
      dataType: "text",
      nullable: false,
      position: 1,
    };
    const left: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [columnName]: newColumn,
        [indexEmail]: {
          ...(componentBase.objects[indexEmail] as IndexObject),
          columnIds: [columnEmail, columnName],
        },
        [columnEmail]: componentBase.objects[columnEmail]!,
        [tableCustomers]: {
          ...(componentBase.objects[tableCustomers] as TableObject),
          columnIds: [columnEmail, columnName],
        },
      },
    };
    const reorderedLeft: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [tableCustomers]: left.objects[tableCustomers]!,
        [columnEmail]: left.objects[columnEmail]!,
        [indexEmail]: left.objects[indexEmail]!,
        [columnName]: left.objects[columnName]!,
      },
    };
    const right: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...componentBase.objects,
        [indexEmail]: {
          ...(componentBase.objects[indexEmail] as IndexObject),
          unique: true,
        },
      },
    };
    const engine = createSemanticEngine(objectKindRegistry);
    const forward = engine.analyzeMerge({
      base: componentBase,
      left,
      right,
      resolutions: [],
    });
    const reordered = engine.analyzeMerge({
      base: componentBase,
      left: reorderedLeft,
      right,
      resolutions: [],
    });
    const swapped = engine.analyzeMerge({
      base: componentBase,
      left: right,
      right: left,
      resolutions: [],
    });

    expect(forward.ok && reordered.ok && swapped.ok).toBe(true);
    if (!forward.ok || !reordered.ok || !swapped.ok) return;
    expect(forward.value.conflicts).toEqual([]);
    expect(forward.value.proposedSnapshot.objects[tableCustomers]).toMatchObject({
      columnIds: [columnEmail, columnName],
    });
    expect(forward.value.proposedSnapshot.objects[columnName]).toEqual(
      newColumn,
    );
    expect(forward.value.proposedSnapshot.objects[indexEmail]).toMatchObject({
      columnIds: [columnEmail, columnName],
      unique: true,
    });
    expect(forward.value.proofs).toHaveLength(1);
    expect(forward.value.proofs[0]).toMatchObject({
      outcome: "automatic",
      status: "automatic",
      objectIds: [columnName, indexEmail, tableCustomers].sort(),
    });
    expect(reordered.value).toEqual(forward.value);
    expect(swapped.value.proposedSnapshot).toEqual(
      forward.value.proposedSnapshot,
    );
    expect(swapped.value.proofs.map(({ proofKey }) => proofKey)).toEqual(
      forward.value.proofs.map(({ proofKey }) => proofKey),
    );
  });

  test("plans a thousand overlapping automatic index edits without quadratic component scans", () => {
    const addedColumn = objectId("column_scale_added");
    const scaleObjects: Record<ObjectId, SchemaSnapshot["objects"][ObjectId]> = {
      ...base.objects,
    };
    const indexIds: ObjectId[] = [];
    for (let index = 0; index < 1_000; index += 1) {
      const id = objectId(`index_scale_${String(index).padStart(4, "0")}`);
      indexIds.push(id);
      scaleObjects[id] = {
        id,
        kind: "index",
        namespace: "public",
        name: `customers_scale_${index}_idx`,
        parentId: tableCustomers,
        columnIds: [columnEmail],
        unique: false,
      };
    }
    const scaleBase: SchemaSnapshot = { formatVersion: 1, objects: scaleObjects };
    const leftObjects = { ...scaleObjects };
    leftObjects[tableCustomers] = {
      ...(scaleObjects[tableCustomers] as TableObject),
      columnIds: [columnEmail, addedColumn],
    };
    leftObjects[addedColumn] = {
      id: addedColumn,
      kind: "column",
      namespace: "public",
      name: "scale_added",
      parentId: tableCustomers,
      dataType: "text",
      nullable: false,
      position: 1,
    };
    const rightObjects = { ...scaleObjects };
    for (const id of indexIds) {
      leftObjects[id] = {
        ...(scaleObjects[id] as IndexObject),
        columnIds: [columnEmail, addedColumn],
      };
      rightObjects[id] = {
        ...(scaleObjects[id] as IndexObject),
        unique: true,
      };
    }

    const startedAt = performance.now();
    const result = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base: scaleBase,
      left: { formatVersion: 1, objects: leftObjects },
      right: { formatVersion: 1, objects: rightObjects },
      resolutions: [],
    });
    const elapsedMs = performance.now() - startedAt;

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.conflicts).toEqual([]);
    expect(result.value.proofs).toHaveLength(1);
    expect(result.value.proposedSnapshot.objects[tableCustomers]).toMatchObject({
      columnIds: [columnEmail, addedColumn],
    });
    for (const id of indexIds) {
      expect(result.value.proposedSnapshot.objects[id]).toMatchObject({
        columnIds: [columnEmail, addedColumn],
        unique: true,
      });
    }
    expect(elapsedMs).toBeLessThan(1_000);
  }, 15_000);

  test("delegates existing-object property merging to its registered handler", () => {
    let calls = 0;
    const registry = {
      ...objectKindRegistry,
      column: {
        ...objectKindRegistry.column,
        merge: (baseColumn, _leftColumn, _rightColumn) => {
          calls += 1;
          return {
            object: { ...baseColumn, nullable: true, dataType: "bigint" },
            outcome: "automatic" as const,
            classification: "custom-test" as const,
            rule: {
              code: "disjoint-property-changes",
              summary: "The changed properties do not compete.",
            },
            leftOnlyProperties: ["nullable"],
            rightOnlyProperties: ["dataType"],
            identicalProperties: [],
            conflictingProperties: [],
          };
        },
      },
    } satisfies ObjectKindRegistry;
    const result = createSemanticEngine(registry).analyzeMerge({
      base,
      left: withColumn(base, { nullable: true }),
      right: withColumn(base, { dataType: "bigint" }),
      resolutions: [],
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: {
          objects: {
            [columnEmail]: { nullable: true, dataType: "bigint" },
          },
        },
      },
    });
    expect(calls).toBe(1);
  });

  test("keeps Base for incompatible property edits and supports semantic choices", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const input = {
      base,
      left: withColumn(base, { dataType: "bigint" as const }),
      right: withColumn(base, { dataType: "uuid" as const }),
      resolutions: [],
    };
    const unresolved = engine.analyzeMerge(input);
    expect(unresolved).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: {
          objects: { [columnEmail]: { dataType: "text" } },
        },
        conflicts: [
          {
            id: mergeConflictId("same-property", [columnEmail]),
            rule: { code: "same-property" },
          },
        ],
        proofs: [{ outcome: "conflict", rule: { code: "same-property" } }],
      },
    });

    const useRight = engine.analyzeMerge({
      ...input,
      resolutions: [
        {
          kind: "use-right",
          conflictId: mergeConflictId("same-property", [columnEmail]),
        },
      ],
    });
    expect(useRight).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: {
          objects: { [columnEmail]: { dataType: "uuid" } },
        },
        conflicts: [],
        proofs: [
          {
            outcome: "conflict",
            status: "resolved",
            resolution: { kind: "use-right" },
          },
        ],
        changeCards: [{ outcome: "conflict", status: "resolved" }],
      },
    });
  });

  test("supports keep-base and guided operations for a competing rename", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const conflict = mergeConflictId("competing-rename", [columnEmail]);
    const input = {
      base,
      left: withColumn(base, { name: "primary_email" }),
      right: withColumn(base, { name: "login_email" }),
    };

    expect(
      engine.analyzeMerge({
        ...input,
        resolutions: [{ kind: "keep-base", conflictId: conflict }],
      }),
    ).toMatchObject({
      ok: true,
      value: {
        conflicts: [],
        proposedSnapshot: { objects: { [columnEmail]: { name: "email" } } },
        proofs: [
          {
            outcome: "conflict",
            status: "resolved",
            resolution: { kind: "keep-base", conflictId: conflict },
            conclusion: "The conflict is resolved by keep-base.",
          },
        ],
      },
    });
    expect(
      engine.analyzeMerge({
        ...input,
        resolutions: [
          {
            kind: "guided",
            conflictId: conflict,
            operations: [
              {
                kind: "rename-object",
                objectId: columnEmail,
                name: "contact_email",
              },
            ],
          },
        ],
      }),
    ).toMatchObject({
      ok: true,
      value: {
        conflicts: [],
        proposedSnapshot: {
          objects: { [columnEmail]: { name: "contact_email" } },
        },
        proofs: [
          {
            outcome: "conflict",
            status: "resolved",
            resolution: {
              kind: "guided",
              conflictId: conflict,
              operations: [
                {
                  kind: "rename-object",
                  objectId: columnEmail,
                  name: "contact_email",
                },
              ],
            },
            conclusion: "The conflict is resolved by guided.",
          },
        ],
      },
    });

    const resolved = engine.analyzeMerge({
      ...input,
      resolutions: [{ kind: "keep-base", conflictId: conflict }],
    });
    if (resolved.ok) {
      const lockedOutcomes: readonly ("automatic" | "conflict")[] =
        resolved.value.proofs.map(({ outcome }) => outcome);
      expect(lockedOutcomes).toEqual(["conflict"]);
    }
  });

  test("rejects stale and duplicate conflict resolutions", () => {
    const stale = conflictId("conflict|stale");
    const engine = createSemanticEngine(objectKindRegistry);
    expect(
      engine.analyzeMerge({ base, left: renamedEmail, right: base, resolutions: [
        { kind: "keep-base", conflictId: stale },
      ] }),
    ).toEqual({
      ok: false,
      problems: [
        { kind: "invalid-conflict-resolution", conflictId: stale, reason: "stale-conflict" },
      ],
    });

    const competing = mergeConflictId("competing-rename", [columnEmail]);
    expect(
      engine.analyzeMerge({
        base,
        left: withColumn(base, { name: "one" }),
        right: withColumn(base, { name: "two" }),
        resolutions: [
          { kind: "keep-base", conflictId: competing },
          { kind: "use-left", conflictId: competing },
        ],
      }),
    ).toEqual({
      ok: false,
      problems: [
        { kind: "invalid-conflict-resolution", conflictId: competing, reason: "duplicate-resolution" },
      ],
    });

  });

  test("rejects empty and semantically no-op guided resolutions", () => {
    const conflict = mergeConflictId("competing-rename", [columnEmail]);
    const input = {
      base,
      left: withColumn(base, { name: "primary_email" }),
      right: withColumn(base, { name: "login_email" }),
    };
    const engine = createSemanticEngine(objectKindRegistry);

    expect(
      engine.analyzeMerge({
        ...input,
        resolutions: [{ kind: "guided", conflictId: conflict, operations: [] }],
      }),
    ).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-conflict-resolution",
          conflictId: conflict,
          path: ["resolutions", 0, "operations"],
          reason: "empty-guided-resolution",
        },
      ],
    });

    expect(
      engine.analyzeMerge({
        ...input,
        resolutions: [
          {
            kind: "guided",
            conflictId: conflict,
            operations: [
              { kind: "rename-object", objectId: columnEmail, name: "email" },
            ],
          },
        ],
      }),
    ).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-conflict-resolution",
          conflictId: conflict,
          reason: "no-op-guided-resolution",
        },
      ],
    });

    expect(
      engine.analyzeMerge({
        ...input,
        resolutions: [
          {
            kind: "guided",
            conflictId: conflict,
            operations: [
              {
                kind: "rename-object",
                objectId: tableCustomers,
                name: "renamed_customers",
              },
            ],
          },
        ],
      }),
    ).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-conflict-resolution",
          conflictId: conflict,
          reason: "irrelevant-guided-resolution",
        },
      ],
    });

    expect(
      engine.analyzeMerge({
        ...input,
        resolutions: [
          {
            kind: "guided",
            conflictId: conflict,
            operations: [
              {
                kind: "change-column",
                objectId: columnEmail,
                nullable: true,
              },
            ],
          },
        ],
      }),
    ).toEqual({
      ok: false,
      problems: [
        {
          kind: "invalid-conflict-resolution",
          conflictId: conflict,
          reason: "irrelevant-guided-resolution",
        },
      ],
    });
  });

  test("never throws when a merge snapshot is a hostile proxy", () => {
    const hostile = new Proxy(base, {
      ownKeys: () => {
        throw new Error("hostile ownKeys trap");
      },
    });
    const engine = createSemanticEngine(objectKindRegistry);

    expect(() =>
      engine.analyzeMerge({
        base: hostile,
        left: base,
        right: base,
        resolutions: [],
      }),
    ).not.toThrow();
    expect(
      engine.analyzeMerge({
        base: hostile,
        left: base,
        right: base,
        resolutions: [],
      }),
    ).toMatchObject({
      ok: false,
      problems: [
        { kind: "invalid-schema-shape", reason: "uninspectable-value" },
      ],
    });
  });

  test("conflicts on drop-versus-modify", () => {
    const indexBase = indexedEmail;
    const left = withoutIndex(indexBase, indexEmail);
    const right: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...indexBase.objects,
        [indexEmail]: {
          ...indexBase.objects[indexEmail]!,
          name: "customers_email_lookup_idx",
        },
      },
    };
    const result = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base: indexBase,
      left,
      right,
      resolutions: [],
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: { objects: { [indexEmail]: { name: "customers_email_idx" } } },
        conflicts: [{ rule: { code: "drop-versus-modify" } }],
      },
    });
  });

  test("pairs a table removal with an overlapping descendant removal as one lifecycle conflict", () => {
    const columnName = objectId("column_name");
    const lifecycleBase: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...base.objects,
        [tableCustomers]: {
          ...(base.objects[tableCustomers] as TableObject),
          columnIds: [columnEmail, columnName],
        },
        [columnName]: {
          id: columnName,
          kind: "column",
          namespace: "public",
          name: "name",
          parentId: tableCustomers,
          dataType: "text",
          nullable: false,
          position: 1,
        },
      },
    };
    const dropTable: SchemaSnapshot = { formatVersion: 1, objects: {} };
    const dropEmail: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [tableCustomers]: {
          ...(lifecycleBase.objects[tableCustomers] as TableObject),
          columnIds: [columnName],
        },
        [columnName]: {
          ...(lifecycleBase.objects[columnName] as ColumnObject),
          position: 0,
        },
      },
    };
    const engine = createSemanticEngine(objectKindRegistry);
    const forward = engine.analyzeMerge({
      base: lifecycleBase,
      left: dropTable,
      right: dropEmail,
      resolutions: [],
    });
    const swapped = engine.analyzeMerge({
      base: lifecycleBase,
      left: dropEmail,
      right: dropTable,
      resolutions: [],
    });

    expect(forward.ok && swapped.ok).toBe(true);
    if (!forward.ok || !swapped.ok) return;
    const conflicts = forward.value.conflicts.filter(
      ({ rule }) => rule.code === "drop-versus-modify",
    );
    expect(conflicts).toHaveLength(1);
    expect(new Set(conflicts[0]!.objectIds).size).toBe(
      conflicts[0]!.objectIds.length,
    );
    expect(conflicts[0]!.objectIds).toEqual(
      [columnEmail, columnName, tableCustomers].sort(),
    );
    expect(
      forward.value.proofs.filter(({ objectIds }) =>
        objectIds.some((id) => id === tableCustomers || id === columnEmail),
      ),
    ).toHaveLength(1);
    expect(swapped.value.conflicts).toEqual(forward.value.conflicts);
    expect(swapped.value.proposedSnapshot).toEqual(
      forward.value.proposedSnapshot,
    );
    expect(swapped.value.proofs.map(({ proofKey }) => proofKey)).toEqual(
      forward.value.proofs.map(({ proofKey }) => proofKey),
    );

    const conflict = conflicts[0]!;
    const useDropTable = engine.analyzeMerge({
      base: lifecycleBase,
      left: dropTable,
      right: dropEmail,
      resolutions: [{ kind: "use-left", conflictId: conflict.id }],
    });
    const useDropEmail = engine.analyzeMerge({
      base: lifecycleBase,
      left: dropTable,
      right: dropEmail,
      resolutions: [{ kind: "use-right", conflictId: conflict.id }],
    });
    expect(useDropTable).toMatchObject({
      ok: true,
      value: { conflicts: [], proposedSnapshot: { objects: {} } },
    });
    expect(useDropEmail).toMatchObject({
      ok: true,
      value: {
        conflicts: [],
        proposedSnapshot: {
          objects: {
            [tableCustomers]: { columnIds: [columnName] },
            [columnName]: { parentId: tableCustomers },
          },
        },
      },
    });
    if (useDropEmail.ok) {
      expect(
        useDropEmail.value.proposedSnapshot.objects[columnEmail],
      ).toBeUndefined();
    }
  });

  test("keeps disjoint removal closures independent and symmetric", () => {
    const tableOrders = objectId("table_orders_disjoint");
    const columnOrderId = objectId("column_order_id_disjoint");
    const disjointBase: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...base.objects,
        [tableOrders]: {
          id: tableOrders,
          kind: "table",
          namespace: "public",
          name: "orders",
          columnIds: [columnOrderId],
        },
        [columnOrderId]: {
          id: columnOrderId,
          kind: "column",
          namespace: "public",
          name: "id",
          parentId: tableOrders,
          dataType: "bigint",
          nullable: false,
          position: 0,
        },
      },
    };
    const drop = (
      tableId: ObjectId,
      columnId: ObjectId,
    ): SchemaSnapshot => {
      const objects = { ...disjointBase.objects };
      delete objects[tableId];
      delete objects[columnId];
      return { formatVersion: 1, objects };
    };
    const left = drop(tableCustomers, columnEmail);
    const right = drop(tableOrders, columnOrderId);
    const engine = createSemanticEngine(objectKindRegistry);
    const forward = engine.analyzeMerge({
      base: disjointBase,
      left,
      right,
      resolutions: [],
    });
    const swapped = engine.analyzeMerge({
      base: disjointBase,
      left: right,
      right: left,
      resolutions: [],
    });

    expect(forward.ok && swapped.ok).toBe(true);
    if (!forward.ok || !swapped.ok) return;
    expect(forward.value.conflicts).toEqual([]);
    expect(forward.value.proposedSnapshot.objects).toEqual({});
    expect(forward.value.proofs).toHaveLength(2);
    expect(swapped.value.proposedSnapshot).toEqual(
      forward.value.proposedSnapshot,
    );
    expect(swapped.value.proofs.map(({ proofKey }) => proofKey)).toEqual(
      forward.value.proofs.map(({ proofKey }) => proofKey),
    );
  });

  test("groups removed reference dependents into one symmetric lifecycle", () => {
    const referenceBase = indexedEmail;
    const dropColumnAndIndex: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [tableCustomers]: {
          ...(base.objects[tableCustomers] as TableObject),
          columnIds: [],
        },
      },
    };
    const renameIndex: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...referenceBase.objects,
        [indexEmail]: {
          ...referenceBase.objects[indexEmail]!,
          name: "customers_email_lookup_idx",
        },
      },
    };
    const engine = createSemanticEngine(objectKindRegistry);
    const forward = engine.analyzeMerge({
      base: referenceBase,
      left: dropColumnAndIndex,
      right: renameIndex,
      resolutions: [],
    });
    const swapped = engine.analyzeMerge({
      base: referenceBase,
      left: renameIndex,
      right: dropColumnAndIndex,
      resolutions: [],
    });

    expect(forward.ok && swapped.ok).toBe(true);
    if (!forward.ok || !swapped.ok) return;
    expect(forward.value.conflicts).toHaveLength(1);
    expect(forward.value.conflicts[0]).toMatchObject({
      rule: { code: "drop-versus-modify" },
      objectIds: [columnEmail, indexEmail].sort(),
    });
    expect(forward.value.validation[0]).toMatchObject({ ok: true });
    expect(swapped.value.conflicts).toEqual(forward.value.conflicts);
    expect(swapped.value.proofs.map(({ proofKey }) => proofKey)).toEqual(
      forward.value.proofs.map(({ proofKey }) => proofKey),
    );

    const conflict = forward.value.conflicts[0]!;
    const useLeft = engine.analyzeMerge({
      base: referenceBase,
      left: dropColumnAndIndex,
      right: renameIndex,
      resolutions: [{ kind: "use-left", conflictId: conflict.id }],
    });
    const useRight = engine.analyzeMerge({
      base: referenceBase,
      left: dropColumnAndIndex,
      right: renameIndex,
      resolutions: [{ kind: "use-right", conflictId: conflict.id }],
    });
    expect(useLeft).toMatchObject({
      ok: true,
      value: { conflicts: [], proposedSnapshot: dropColumnAndIndex },
    });
    expect(useRight).toMatchObject({
      ok: true,
      value: { conflicts: [], proposedSnapshot: renameIndex },
    });
  });

  test("conflicts on a drop opposed by a new dependency and shows its shortest path", () => {
    const droppingColumn: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        [tableCustomers]: {
          ...(base.objects[tableCustomers] as TableObject),
          columnIds: [],
        },
      },
    };
    const result = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: droppingColumn,
      right: indexedEmail,
      resolutions: [],
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        proposedSnapshot: {
          objects: {
            [columnEmail]: { name: "email" },
          },
        },
        conflicts: [
          {
            objectIds: [columnEmail, indexEmail],
            rule: { code: "drop-versus-new-dependency" },
          },
        ],
        proofs: [
          expect.objectContaining({
            outcome: "conflict",
            dependencyPath: [indexEmail, columnEmail],
          }),
        ],
      },
    });
    if (result.ok) expect(result.value.proposedSnapshot.objects[indexEmail]).toBeUndefined();

    const conflict = mergeConflictId("drop-versus-new-dependency", [
      columnEmail,
      indexEmail,
    ]);
    const useLeft = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: droppingColumn,
      right: indexedEmail,
      resolutions: [{ kind: "use-left", conflictId: conflict }],
    });
    const useRight = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: droppingColumn,
      right: indexedEmail,
      resolutions: [{ kind: "use-right", conflictId: conflict }],
    });
    expect(useLeft).toMatchObject({
      ok: true,
      value: {
        conflicts: [],
        proposedSnapshot: {
          objects: { [tableCustomers]: { columnIds: [] } },
        },
      },
    });
    if (useLeft.ok) {
      expect(useLeft.value.proposedSnapshot.objects[columnEmail]).toBeUndefined();
      expect(useLeft.value.proposedSnapshot.objects[indexEmail]).toBeUndefined();
    }
    expect(useRight).toMatchObject({
      ok: true,
      value: {
        conflicts: [],
        proposedSnapshot: {
          objects: {
            [columnEmail]: { name: "email" },
            [indexEmail]: { name: "customers_email_idx" },
          },
        },
      },
    });
  });

  test("conflicts when independent creations claim one address", () => {
    const leftId = objectId("index_left");
    const rightId = objectId("index_right");
    const addIndex = (id: ObjectId): SchemaSnapshot => ({
      formatVersion: 1,
      objects: {
        ...base.objects,
        [id]: {
          id,
          kind: "index",
          namespace: "public",
          name: "customers_email_idx",
          parentId: tableCustomers,
          columnIds: [columnEmail],
          unique: false,
        },
      },
    });
    const result = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: addIndex(leftId),
      right: addIndex(rightId),
      resolutions: [],
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        conflicts: [
          {
            objectIds: [leftId, rightId],
            rule: { code: "independent-creations-same-address" },
          },
        ],
      },
    });
    if (result.ok) {
      expect(result.value.proposedSnapshot.objects[leftId]).toBeUndefined();
      expect(result.value.proposedSnapshot.objects[rightId]).toBeUndefined();
    }
  });

  test("reserves complete owned closures for independent owners at one address", () => {
    const leftTable = objectId("table_same_address_left");
    const rightTable = objectId("table_same_address_right");
    const leftColumn = objectId("column_same_address_left");
    const rightColumn = objectId("column_same_address_right");
    const empty: SchemaSnapshot = { formatVersion: 1, objects: {} };
    const branch = (
      tableId: ObjectId,
      columnId: ObjectId,
      columnName: string,
    ): SchemaSnapshot => ({
      formatVersion: 1,
      objects: {
        [tableId]: {
          id: tableId,
          kind: "table",
          namespace: "public",
          name: "accounts",
          columnIds: [columnId],
        },
        [columnId]: {
          id: columnId,
          kind: "column",
          namespace: "public",
          name: columnName,
          parentId: tableId,
          dataType: "text",
          nullable: false,
          position: 0,
        },
      },
    });
    const left = branch(leftTable, leftColumn, "left_value");
    const right = branch(rightTable, rightColumn, "right_value");
    const engine = createSemanticEngine(objectKindRegistry);
    const unresolved = engine.analyzeMerge({
      base: empty,
      left,
      right,
      resolutions: [],
    });

    expect(unresolved.ok).toBe(true);
    if (!unresolved.ok) return;
    expect(unresolved.value.conflicts).toHaveLength(1);
    expect(unresolved.value.conflicts[0]).toMatchObject({
      rule: { code: "independent-creations-same-address" },
      objectIds: [leftColumn, rightColumn, leftTable, rightTable].sort(),
    });
    expect(unresolved.value.validation).toEqual([
      { code: "proposed-snapshot-valid", ok: true, problems: [] },
    ]);
    const conflict = unresolved.value.conflicts[0]!;
    const useLeft = engine.analyzeMerge({
      base: empty,
      left,
      right,
      resolutions: [{ kind: "use-left", conflictId: conflict.id }],
    });
    const useRight = engine.analyzeMerge({
      base: empty,
      left,
      right,
      resolutions: [{ kind: "use-right", conflictId: conflict.id }],
    });
    expect(useLeft).toMatchObject({
      ok: true,
      value: { conflicts: [], proposedSnapshot: left },
    });
    expect(useRight).toMatchObject({
      ok: true,
      value: { conflicts: [], proposedSnapshot: right },
    });
  });

  test("reserves member identities named by a conflicting owner property", () => {
    const leftColumn = objectId("column_member_left");
    const rightColumn = objectId("column_member_right");
    const branch = (columnId: ObjectId, name: string): SchemaSnapshot => ({
      formatVersion: 1,
      objects: {
        [tableCustomers]: {
          ...(base.objects[tableCustomers] as TableObject),
          columnIds: [columnEmail, columnId],
        },
        [columnEmail]: base.objects[columnEmail]!,
        [columnId]: {
          id: columnId,
          kind: "column",
          namespace: "public",
          name,
          parentId: tableCustomers,
          dataType: "text",
          nullable: true,
          position: 1,
        },
      },
    });
    const left = branch(leftColumn, "left_member");
    const right = branch(rightColumn, "right_member");
    const engine = createSemanticEngine(objectKindRegistry);
    const unresolved = engine.analyzeMerge({ base, left, right, resolutions: [] });

    expect(unresolved.ok).toBe(true);
    if (!unresolved.ok) return;
    expect(unresolved.value.conflicts).toHaveLength(1);
    expect(unresolved.value.conflicts[0]).toMatchObject({
      rule: { code: "same-property" },
      objectIds: [leftColumn, rightColumn, tableCustomers].sort(),
    });
    expect(unresolved.value.validation[0]).toMatchObject({ ok: true });
    expect(unresolved.value.proofs).toHaveLength(1);
    expect(unresolved.value.proofs[0]).toMatchObject({
      outcome: "conflict",
      status: "unresolved",
      objectIds: [leftColumn, rightColumn, tableCustomers].sort(),
    });
    const conflict = unresolved.value.conflicts[0]!;
    const useLeft = engine.analyzeMerge({
      base,
      left,
      right,
      resolutions: [{ kind: "use-left", conflictId: conflict.id }],
    });
    const useRight = engine.analyzeMerge({
      base,
      left,
      right,
      resolutions: [{ kind: "use-right", conflictId: conflict.id }],
    });
    expect(useLeft).toMatchObject({
      ok: true,
      value: { conflicts: [], proposedSnapshot: left },
    });
    expect(useRight).toMatchObject({
      ok: true,
      value: { conflicts: [], proposedSnapshot: right },
    });
  });

  test("collapses multiple overlapping conflicts into one conservative component", () => {
    const leftColumn = objectId("column_overlap_left");
    const rightColumn = objectId("column_overlap_right");
    const branch = (
      columnId: ObjectId,
      columnName: string,
      indexName: string,
    ): SchemaSnapshot => ({
      formatVersion: 1,
      objects: {
        [tableCustomers]: {
          ...(indexedEmail.objects[tableCustomers] as TableObject),
          columnIds: [columnEmail, columnId],
        },
        [columnEmail]: indexedEmail.objects[columnEmail]!,
        [columnId]: {
          id: columnId,
          kind: "column",
          namespace: "public",
          name: columnName,
          parentId: tableCustomers,
          dataType: "text",
          nullable: false,
          position: 1,
        },
        [indexEmail]: {
          ...(indexedEmail.objects[indexEmail] as IndexObject),
          name: indexName,
          columnIds: [columnEmail, columnId],
        },
      },
    });
    const left = branch(leftColumn, "left_value", "left_lookup_idx");
    const right = branch(rightColumn, "right_value", "right_lookup_idx");
    const engine = createSemanticEngine(objectKindRegistry);
    const unresolved = engine.analyzeMerge({
      base: indexedEmail,
      left,
      right,
      resolutions: [],
    });
    const swapped = engine.analyzeMerge({
      base: indexedEmail,
      left: right,
      right: left,
      resolutions: [],
    });

    expect(unresolved.ok && swapped.ok).toBe(true);
    if (!unresolved.ok || !swapped.ok) return;
    expect(unresolved.value.conflicts).toHaveLength(1);
    expect(unresolved.value.proofs).toHaveLength(1);
    expect(unresolved.value.conflicts[0]).toMatchObject({
      rule: { code: "overlapping-change" },
      objectIds: [
        leftColumn,
        rightColumn,
        indexEmail,
        tableCustomers,
      ].sort(),
    });
    expect(swapped.value.conflicts).toEqual(unresolved.value.conflicts);
    const conflict = unresolved.value.conflicts[0]!;
    expect(
      engine.analyzeMerge({
        base: indexedEmail,
        left,
        right,
        resolutions: [{ kind: "use-left", conflictId: conflict.id }],
      }),
    ).toMatchObject({ ok: true, value: { conflicts: [], proposedSnapshot: left } });
    expect(
      engine.analyzeMerge({
        base: indexedEmail,
        left,
        right,
        resolutions: [{ kind: "use-right", conflictId: conflict.id }],
      }),
    ).toMatchObject({ ok: true, value: { conflicts: [], proposedSnapshot: right } });
  });

  test("turns whole-proposal validation failures into explicit conflicts", () => {
    const leftId = objectId("index_left_invalid_combination");
    const rightId = objectId("index_right_invalid_combination");
    const withIndex = (id: ObjectId, name: string): SchemaSnapshot => ({
      formatVersion: 1,
      objects: {
        ...base.objects,
        [id]: {
          id,
          kind: "index",
          namespace: "public",
          name,
          parentId: tableCustomers,
          columnIds: [columnEmail],
          unique: false,
        },
      },
    });
    const registry = {
      ...objectKindRegistry,
      table: {
        ...objectKindRegistry.table,
        validateDependencies: (table, snapshot) => {
          const indexCount = Object.values(snapshot.objects).filter(
            (object) => object.kind === "index",
          ).length;
          return indexCount > 1
            ? [{ kind: "invalid-reference" as const, objectId: table.id, referencedId: leftId }]
            : [];
        },
      },
    } satisfies ObjectKindRegistry;
    const result = createSemanticEngine(registry).analyzeMerge({
      base,
      left: withIndex(leftId, "left_idx"),
      right: withIndex(rightId, "right_idx"),
      resolutions: [],
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        conflicts: [{ rule: { code: "invalid-proposed-snapshot" } }],
        validation: [{ ok: false, code: "proposed-snapshot-invalid" }],
      },
    });
  });

  test("rejects multiple primary keys through the pure semantic invariant gate", () => {
    const leftKey = objectId("primary_key_left");
    const rightKey = objectId("primary_key_right");
    const withPrimaryKey = (id: ObjectId, name: string): SchemaSnapshot => ({
      formatVersion: 1,
      objects: {
        ...base.objects,
        [id]: {
          id,
          kind: "primary-key",
          namespace: "public",
          name,
          parentId: tableCustomers,
          columnIds: [columnEmail],
        },
      },
    });
    const engine = createSemanticEngine(objectKindRegistry);
    const unresolved = engine.analyzeMerge({
      base,
      left: withPrimaryKey(leftKey, "customers_left_pkey"),
      right: withPrimaryKey(rightKey, "customers_right_pkey"),
      resolutions: [],
    });
    expect(unresolved).toMatchObject({
      ok: true,
      value: {
        conflicts: [{ rule: { code: "invalid-proposed-snapshot" } }],
        validation: [
          {
            ok: false,
            problems: [
              {
                kind: "invalid-schema-invariant",
                rule: "multiple-primary-keys",
                objectIds: [tableCustomers, leftKey, rightKey],
              },
            ],
          },
        ],
      },
    });
  });

  test("gates merged foreign keys on unique targets and compatible endpoint types", () => {
    const uniqueEmail = objectId("unique_email_for_merge_gate");
    const tableOrders = objectId("table_orders_for_merge_gate");
    const columnOrderEmail = objectId("column_order_email_for_merge_gate");
    const foreignKey = objectId("foreign_key_for_merge_gate");
    const invariantBase: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...base.objects,
        [uniqueEmail]: {
          id: uniqueEmail,
          kind: "unique-constraint",
          namespace: "public",
          name: "customers_email_key",
          parentId: tableCustomers,
          columnIds: [columnEmail],
        },
        [tableOrders]: {
          id: tableOrders,
          kind: "table",
          namespace: "public",
          name: "orders",
          columnIds: [columnOrderEmail],
        },
        [columnOrderEmail]: {
          id: columnOrderEmail,
          kind: "column",
          namespace: "public",
          name: "customer_email",
          parentId: tableOrders,
          dataType: "text",
          nullable: false,
          position: 0,
        },
      },
    };
    const withForeignKey: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...invariantBase.objects,
        [foreignKey]: {
          id: foreignKey,
          kind: "foreign-key",
          namespace: "public",
          name: "orders_customer_email_fkey",
          parentId: tableOrders,
          columnIds: [columnOrderEmail],
          referencedTableId: tableCustomers,
          referencedColumnIds: [columnEmail],
        },
      },
    };
    const withoutUnique = withoutIndex(invariantBase, uniqueEmail);
    const changedTargetType = withColumn(invariantBase, {
      dataType: "bigint",
    });
    const engine = createSemanticEngine(objectKindRegistry);
    const missingProvider = engine.analyzeMerge({
      base: invariantBase,
      left: withoutUnique,
      right: withForeignKey,
      resolutions: [],
    });
    const mismatchedTypes = engine.analyzeMerge({
      base: invariantBase,
      left: changedTargetType,
      right: withForeignKey,
      resolutions: [],
    });

    expect(missingProvider).toMatchObject({
      ok: true,
      value: {
        conflicts: [{ rule: { code: "invalid-proposed-snapshot" } }],
        validation: [
          {
            ok: false,
            problems: [
              {
                kind: "invalid-schema-invariant",
                rule: "foreign-key-target-not-unique",
              },
            ],
          },
        ],
      },
    });
    expect(mismatchedTypes).toMatchObject({
      ok: true,
      value: {
        conflicts: [{ rule: { code: "invalid-proposed-snapshot" } }],
        validation: [
          {
            ok: false,
            problems: [
              {
                kind: "invalid-schema-invariant",
                rule: "foreign-key-type-mismatch",
              },
            ],
          },
        ],
      },
    });
  });

  test("is symmetric, byte-deterministic, and detached from deeply frozen inputs", () => {
    const frozenBase = deepFreeze(structuredClone(base));
    const frozenLeft = deepFreeze(structuredClone(withColumn(base, { nullable: true })));
    const frozenRight = deepFreeze(structuredClone(withColumn(base, { dataType: "bigint" })));
    const engine = createSemanticEngine(objectKindRegistry);
    const forward = engine.analyzeMerge({
      base: frozenBase,
      left: frozenLeft,
      right: frozenRight,
      resolutions: [],
    });
    const repeated = engine.analyzeMerge({
      base: frozenBase,
      left: frozenLeft,
      right: frozenRight,
      resolutions: [],
    });
    const swapped = engine.analyzeMerge({
      base: frozenBase,
      left: frozenRight,
      right: frozenLeft,
      resolutions: [],
    });

    expect(JSON.stringify(repeated)).toBe(JSON.stringify(forward));
    expect(forward.ok && swapped.ok).toBe(true);
    if (!forward.ok || !swapped.ok) return;
    expect(swapped.value.proposedSnapshot).toEqual(forward.value.proposedSnapshot);
    expect(swapped.value.conflicts).toEqual(forward.value.conflicts);
    expect(swapped.value.proofs.map((proof) => proof.proofKey)).toEqual(
      forward.value.proofs.map((proof) => proof.proofKey),
    );
    expect(renderSnapshot(swapped.value.proposedSnapshot)).toEqual(
      renderSnapshot(forward.value.proposedSnapshot),
    );
    for (const card of forward.value.changeCards) {
      expect(
        forward.value.proofs.some(
          (proof) => proof.proofKey === card.proofKey,
        ),
      ).toBe(true);
    }
    for (const proof of forward.value.proofs) {
      expect(proof.validation).toEqual(forward.value.validation);
    }
    expect(forward.value.base).not.toBe(frozenBase);
    expect(forward.value.base.objects[columnEmail]).not.toBe(
      frozenBase.objects[columnEmail],
    );
    const mutableResult = forward.value.proposedSnapshot as {
      objects: Record<ObjectId, { name: string }>;
    };
    mutableResult.objects[columnEmail]!.name = "mutated_output";
    expect(frozenBase.objects[columnEmail]!.name).toBe("email");
  });

  test("keeps conflict identity and outcome symmetric when branch labels swap", () => {
    const forward = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: withColumn(base, { dataType: "bigint" }),
      right: withColumn(base, { dataType: "uuid" }),
      resolutions: [],
    });
    const swapped = createSemanticEngine(objectKindRegistry).analyzeMerge({
      base,
      left: withColumn(base, { dataType: "uuid" }),
      right: withColumn(base, { dataType: "bigint" }),
      resolutions: [],
    });
    expect(forward.ok && swapped.ok).toBe(true);
    if (!forward.ok || !swapped.ok) return;
    expect(swapped.value.proposedSnapshot).toEqual(forward.value.proposedSnapshot);
    expect(swapped.value.conflicts).toEqual(forward.value.conflicts);
    expect(swapped.value.proofs.map(({ leftIntent, rightIntent, ...proof }) => ({
      ...proof,
      peerIntentions: [leftIntent, rightIntent]
        .map((facts) => JSON.stringify(facts))
        .sort(),
    }))).toEqual(
      forward.value.proofs.map(({ leftIntent, rightIntent, ...proof }) => ({
        ...proof,
        peerIntentions: [leftIntent, rightIntent]
          .map((facts) => JSON.stringify(facts))
          .sort(),
      })),
    );
  });

  test("uses collision-safe stable conflict identifiers", () => {
    expect(
      mergeConflictId("same-property", [objectId("a|b"), objectId("c")]),
    ).not.toBe(
      mergeConflictId("same-property", [objectId("a"), objectId("b|c")]),
    );
    expect(mergeConflictId("same-property", [columnEmail])).toBe(
      mergeConflictId("same-property", [columnEmail]),
    );
  });

  test("coalesces owner removal and its closure into one lifecycle decision", () => {
    const primaryKey = objectId("primary_key_customers");
    const uniqueEmail = objectId("unique_customers_email");
    const baseIndex = objectId("index_customers_email");
    const tableOrders = objectId("table_orders");
    const columnOrderEmail = objectId("column_order_email");
    const foreignKey = objectId("foreign_key_orders_customer_email");
    const ownedBase: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...base.objects,
        [primaryKey]: {
          id: primaryKey,
          kind: "primary-key",
          namespace: "public",
          name: "customers_pkey",
          parentId: tableCustomers,
          columnIds: [columnEmail],
        },
        [uniqueEmail]: {
          id: uniqueEmail,
          kind: "unique-constraint",
          namespace: "public",
          name: "customers_email_key",
          parentId: tableCustomers,
          columnIds: [columnEmail],
        },
        [baseIndex]: {
          id: baseIndex,
          kind: "index",
          namespace: "public",
          name: "customers_email_idx",
          parentId: tableCustomers,
          columnIds: [columnEmail],
          unique: false,
        },
      },
    };
    const dropped: SchemaSnapshot = { formatVersion: 1, objects: {} };
    const dependent: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...ownedBase.objects,
        [tableOrders]: {
          id: tableOrders,
          kind: "table",
          namespace: "public",
          name: "orders",
          columnIds: [columnOrderEmail],
        },
        [columnOrderEmail]: {
          id: columnOrderEmail,
          kind: "column",
          namespace: "public",
          name: "customer_email",
          parentId: tableOrders,
          dataType: "text",
          nullable: false,
          position: 0,
        },
        [foreignKey]: {
          id: foreignKey,
          kind: "foreign-key",
          namespace: "public",
          name: "orders_customer_email_fkey",
          parentId: tableOrders,
          columnIds: [columnOrderEmail],
          referencedTableId: tableCustomers,
          referencedColumnIds: [columnEmail],
        },
      },
    };
    const engine = createSemanticEngine(objectKindRegistry);
    const automaticDrop = engine.analyzeMerge({
      base: ownedBase,
      left: dropped,
      right: ownedBase,
      resolutions: [],
    });
    expect(automaticDrop.ok).toBe(true);
    if (!automaticDrop.ok) return;
    expect(automaticDrop.value.proofs).toHaveLength(1);
    expect(automaticDrop.value.proofs[0]).toMatchObject({
      rule: { code: "one-sided-change" },
      objectIds: [
        columnEmail,
        baseIndex,
        primaryKey,
        tableCustomers,
        uniqueEmail,
      ].sort(),
    });

    const unresolved = engine.analyzeMerge({
      base: ownedBase,
      left: dropped,
      right: dependent,
      resolutions: [],
    });
    expect(unresolved.ok).toBe(true);
    if (!unresolved.ok) return;
    expect(
      unresolved.value.conflicts.filter(
        (entry) => entry.rule.code === "drop-versus-new-dependency",
      ),
    ).toHaveLength(1);
    expect(
      unresolved.value.proofs.filter((proof) =>
        [columnEmail, baseIndex, primaryKey, uniqueEmail].some(
          (id) =>
            proof.rule.code === "one-sided-change" &&
            proof.objectIds.includes(id),
        ),
      ),
    ).toEqual([]);

    const dependencyConflict = unresolved.value.conflicts.find(
      (entry) => entry.rule.code === "drop-versus-new-dependency",
    )!;
    const useLeft = engine.analyzeMerge({
      base: ownedBase,
      left: dropped,
      right: dependent,
      resolutions: [
        { kind: "use-left", conflictId: dependencyConflict.id },
      ],
    });
    const useRight = engine.analyzeMerge({
      base: ownedBase,
      left: dropped,
      right: dependent,
      resolutions: [
        { kind: "use-right", conflictId: dependencyConflict.id },
      ],
    });
    expect(useLeft).toMatchObject({ ok: true, value: { conflicts: [], validation: [{ ok: true }] } });
    expect(useRight).toMatchObject({ ok: true, value: { conflicts: [], validation: [{ ok: true }] } });
    if (useLeft.ok) {
      for (const id of [tableCustomers, columnEmail, primaryKey, uniqueEmail, baseIndex, foreignKey]) {
        expect(useLeft.value.proposedSnapshot.objects[id]).toBeUndefined();
      }
      expect(useLeft.value.proposedSnapshot.objects[tableOrders]).toBeDefined();
    }
    if (useRight.ok) {
      for (const id of [tableCustomers, columnEmail, primaryKey, uniqueEmail, baseIndex, foreignKey]) {
        expect(useRight.value.proposedSnapshot.objects[id]).toBeDefined();
      }
    }
  });

  test("turns a combined handler-declared dependency cycle into a proof conflict", () => {
    const indexA = objectId("index_cycle_a");
    const indexB = objectId("index_cycle_b");
    const cycleBase: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...base.objects,
        [indexA]: {
          id: indexA,
          kind: "index",
          namespace: "public",
          name: "cycle_a_idx",
          parentId: tableCustomers,
          columnIds: [columnEmail],
          unique: false,
        },
        [indexB]: {
          id: indexB,
          kind: "index",
          namespace: "public",
          name: "cycle_b_idx",
          parentId: tableCustomers,
          columnIds: [columnEmail],
          unique: false,
        },
      },
    };
    const registry = {
      ...objectKindRegistry,
      index: {
        ...objectKindRegistry.index,
        referencedIds: (index) => [
          ...objectKindRegistry.index.referencedIds(index),
          ...(index.unique ? [index.id === indexA ? indexB : indexA] : []),
        ],
      },
    } satisfies ObjectKindRegistry;
    const result = createSemanticEngine(registry).analyzeMerge({
      base: cycleBase,
      left: {
        formatVersion: 1,
        objects: { ...cycleBase.objects, [indexA]: { ...cycleBase.objects[indexA]!, unique: true } },
      },
      right: {
        formatVersion: 1,
        objects: { ...cycleBase.objects, [indexB]: { ...cycleBase.objects[indexB]!, unique: true } },
      },
      resolutions: [],
    });
    expect(result).toMatchObject({
      ok: true,
      value: {
        conflicts: [{ rule: { code: "invalid-proposed-snapshot" } }],
        validation: [{ ok: false, problems: [{ kind: "dependency-cycle" }] }],
      },
    });
    if (result.ok) {
      expect(new Set(result.value.proofs.map(({ proofKey }) => proofKey)).size)
        .toBe(result.value.proofs.length);
      for (const conflict of result.value.conflicts) {
        expect(
          result.value.proofs.filter(
            ({ proofKey }) => proofKey === conflict.proofKey,
          ),
        ).toHaveLength(1);
      }
    }
  });

  test("rejects malformed resolution data without throwing", () => {
    const engine = createSemanticEngine(objectKindRegistry);
    const malformedInputs = [
      [null],
      [{ kind: "mystery", conflictId: "conflict" }],
      [{ kind: "keep-base", conflictId: "", extra: true }],
      [{ kind: "guided", conflictId: "conflict", operations: [{ kind: "remove-object" }] }],
    ];
    for (const resolutions of malformedInputs) {
      expect(() =>
        engine.analyzeMerge({
          base,
          left: withColumn(base, { dataType: "bigint" }),
          right: withColumn(base, { dataType: "uuid" }),
          resolutions: resolutions as never,
        }),
      ).not.toThrow();
      expect(
        engine.analyzeMerge({
          base,
          left: withColumn(base, { dataType: "bigint" }),
          right: withColumn(base, { dataType: "uuid" }),
          resolutions: resolutions as never,
        }),
      ).toMatchObject({
        ok: false,
        problems: [{ kind: "invalid-conflict-resolution" }],
      });
    }
  });

  test("returns fresh proposal evidence with no cross-field or cross-call aliases", () => {
    const input = {
      base,
      left: withColumn(base, { dataType: "bigint" as const }),
      right: withColumn(base, { dataType: "uuid" as const }),
      resolutions: [],
    };
    const engine = createSemanticEngine(objectKindRegistry);
    const first = engine.analyzeMerge(input);
    const second = engine.analyzeMerge(input);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    const firstMutable = first.value as unknown as {
      validation: Array<{ problems: unknown[] }>;
      proofs: Array<{ objectIds: string[]; rule: { summary: string } }>;
      changeCards: Array<{ objectIds: string[] }>;
      conflicts: Array<{ objectIds: string[]; rule: { summary: string } }>;
      resolutions: unknown[];
      proposedSnapshot: { objects: Record<string, { name: string }> };
    };
    expect(first.value.proofs[0]!.objectIds).not.toBe(
      first.value.changeCards[0]!.objectIds,
    );
    expect(first.value.proofs[0]!.rule).not.toBe(
      first.value.conflicts[0]!.rule,
    );
    firstMutable.validation[0]!.problems.push({ mutated: true });
    firstMutable.proofs[0]!.objectIds.push("mutated");
    firstMutable.proofs[0]!.rule.summary = "mutated";
    expect(first.value.changeCards[0]!.objectIds).not.toContain("mutated");
    expect(first.value.conflicts[0]!.rule.summary).not.toBe("mutated");
    firstMutable.changeCards[0]!.objectIds.push("mutated");
    firstMutable.conflicts[0]!.objectIds.push("mutated");
    firstMutable.conflicts[0]!.rule.summary = "mutated";
    firstMutable.resolutions.push({ mutated: true });
    firstMutable.proposedSnapshot.objects[columnEmail]!.name = "mutated";

    expect(second).toEqual(engine.analyzeMerge(input));
  });

  test("uses a custom handler's deterministic merge rule without coordinator edits", () => {
    const registry = {
      ...objectKindRegistry,
      column: {
        ...objectKindRegistry.column,
        merge: (baseColumn, leftColumn, rightColumn) => ({
          object: {
            ...baseColumn,
            nullable: leftColumn.nullable,
            dataType: rightColumn.dataType,
          },
          outcome: "automatic" as const,
          classification: "custom-safe-combination" as const,
          rule: {
            code: "custom-safe-widening",
            summary: "The extension proves this combination.",
          },
          leftOnlyProperties: ["nullable"],
          rightOnlyProperties: ["dataType"],
          identicalProperties: [],
          conflictingProperties: [],
        }),
      },
    } satisfies ObjectKindRegistry;
    const result = createSemanticEngine(registry).analyzeMerge({
      base,
      left: withColumn(base, { nullable: true }),
      right: withColumn(base, { dataType: "bigint" }),
      resolutions: [],
    });
    expect(result).toMatchObject({
      ok: true,
      value: {
        conflicts: [],
        proofs: [
          {
            outcome: "automatic",
            rule: {
              code: "custom-safe-widening",
              summary: "The extension proves this combination.",
            },
          },
        ],
      },
    });
  });

  test("uses a custom handler's semantic invariant claim without coordinator edits", () => {
    const leftIndex = objectId("index_custom_invariant_left");
    const rightIndex = objectId("index_custom_invariant_right");
    const withIndex = (id: ObjectId, name: string): SchemaSnapshot => ({
      formatVersion: 1,
      objects: {
        ...base.objects,
        [id]: {
          id,
          kind: "index",
          namespace: "public",
          name,
          parentId: tableCustomers,
          columnIds: [columnEmail],
          unique: false,
        },
      },
    });
    const registry = {
      ...objectKindRegistry,
      table: {
        ...objectKindRegistry.table,
        semanticInvariantClaims: (table, snapshot) => {
          const indexIds = Object.values(snapshot.objects)
            .filter((object) => object.kind === "index")
            .map(({ id }) => id)
            .sort();
          return indexIds.length > 1
            ? [
                {
                  kind: "violation" as const,
                  problem: {
                    kind: "invalid-schema-invariant" as const,
                    rule: "custom-index-budget" as const,
                    objectIds: [table.id, ...indexIds],
                  },
                },
              ]
            : [];
        },
      },
    } satisfies ObjectKindRegistry;

    const result = createSemanticEngine(registry).analyzeMerge({
      base,
      left: withIndex(leftIndex, "custom_left_idx"),
      right: withIndex(rightIndex, "custom_right_idx"),
      resolutions: [],
    });
    expect(result).toMatchObject({
      ok: true,
      value: {
        conflicts: [{ rule: { code: "invalid-proposed-snapshot" } }],
        validation: [
          {
            ok: false,
            problems: [
              {
                kind: "invalid-schema-invariant",
                rule: "custom-index-budget",
                objectIds: [tableCustomers, leftIndex, rightIndex],
              },
            ],
          },
        ],
      },
    });
  });

  test("keeps an invalid-proposal conflict when guided resolution creates a dependency cycle", () => {
    const columnOther = objectId("column_other");
    const table = base.objects[tableCustomers] as TableObject;
    const cycleBase: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...base.objects,
        [tableCustomers]: { ...table, columnIds: [columnEmail, columnOther] },
        [columnOther]: {
          id: columnOther,
          kind: "column",
          namespace: "public",
          name: "other",
          parentId: tableCustomers,
          dataType: "text",
          nullable: false,
          position: 1,
        },
      },
    };
    const registry = {
      ...objectKindRegistry,
      column: {
        ...objectKindRegistry.column,
        referencedIds: (column) =>
          column.id === columnEmail && column.dataType === "bigint"
            ? [columnOther]
            : column.id === columnOther && column.nullable
              ? [columnEmail]
              : [],
      },
    } satisfies ObjectKindRegistry;
    const left = withColumn(cycleBase, { dataType: "bigint" });
    const right: SchemaSnapshot = {
      formatVersion: 1,
      objects: {
        ...withColumn(cycleBase, { dataType: "uuid" }).objects,
        [columnOther]: {
          ...(cycleBase.objects[columnOther] as ColumnObject),
          nullable: true,
        },
      },
    };
    const propertyConflict = mergeConflictId("same-property", [columnEmail]);
    const result = createSemanticEngine(registry).analyzeMerge({
      base: cycleBase,
      left,
      right,
      resolutions: [
        {
          kind: "guided",
          conflictId: propertyConflict,
          operations: [
            { kind: "change-column", objectId: columnEmail, dataType: "bigint" },
          ],
        },
      ],
    });
    expect(result).toMatchObject({
      ok: true,
      value: {
        conflicts: [{ rule: { code: "invalid-proposed-snapshot" } }],
        validation: [{ ok: false, problems: [{ kind: "dependency-cycle" }] }],
      },
    });
  });
});
