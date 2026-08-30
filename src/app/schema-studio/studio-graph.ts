import {
  buildDependencyGraph,
  type DatabaseObject,
  type ObjectId,
  type SchemaSnapshot,
  type SemanticChange,
  type TableObject,
} from "../../semantic-engine";
import { objectOwnerId } from "../../semantic-engine/model";

export type StudioChangeMark = "added" | "changed" | "removed";

export interface StudioOwnedRow {
  readonly objectId: ObjectId;
  readonly name: string;
  readonly kind: DatabaseObject["kind"];
  readonly change: StudioChangeMark | undefined;
}

export interface StudioTableNode {
  readonly objectId: ObjectId;
  readonly namespace: string;
  readonly name: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly change: StudioChangeMark | undefined;
  readonly rows: readonly StudioOwnedRow[];
}

export interface StudioEdge {
  readonly objectId: ObjectId;
  readonly name: string;
  readonly fromTableId: ObjectId;
  readonly toTableId: ObjectId;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly change: StudioChangeMark | undefined;
}

export interface StudioGraph {
  readonly nodes: readonly StudioTableNode[];
  readonly edges: readonly StudioEdge[];
  readonly width: number;
  readonly height: number;
}

const NODE_WIDTH = 228;
const HEADER_HEIGHT = 28;
const ROW_HEIGHT = 18;
const H_GAP = 80;
const V_GAP = 36;
const MARGIN = 24;

export function changeMark(kind: SemanticChange["kind"]): StudioChangeMark {
  if (kind === "added") return "added";
  if (kind === "removed") return "removed";
  return "changed";
}

export function changeLabel(mark: StudioChangeMark): "Added" | "Changed" | "Removed" {
  if (mark === "added") return "Added";
  if (mark === "removed") return "Removed";
  return "Changed";
}

function changeByObject(
  changes: readonly SemanticChange[],
): ReadonlyMap<ObjectId, StudioChangeMark> {
  const map = new Map<ObjectId, StudioChangeMark>();
  for (const change of changes) {
    map.set(change.objectId, changeMark(change.kind));
  }
  return map;
}

function tablesIn(snapshot: SchemaSnapshot): TableObject[] {
  return Object.values(snapshot.objects).filter(
    (object): object is TableObject => object.kind === "table",
  );
}

function ownedRowsForTable(
  tableId: ObjectId,
  snapshots: readonly SchemaSnapshot[],
  marks: ReadonlyMap<ObjectId, StudioChangeMark>,
): StudioOwnedRow[] {
  const byId = new Map<ObjectId, StudioOwnedRow>();
  for (const snapshot of snapshots) {
    for (const object of Object.values(snapshot.objects)) {
      if (objectOwnerId(object) !== tableId) continue;
      if (object.kind === "foreign-key") continue;
      if (byId.has(object.id)) continue;
      byId.set(object.id, {
        objectId: object.id,
        name: object.name,
        kind: object.kind,
        change: marks.get(object.id),
      });
    }
  }
  const rows = [...byId.values()];
  const columns = rows
    .filter((row) => row.kind === "column")
    .sort((left, right) => left.name.localeCompare(right.name) || left.objectId.localeCompare(right.objectId));
  const others = rows
    .filter((row) => row.kind !== "column")
    .sort((left, right) => left.name.localeCompare(right.name) || left.objectId.localeCompare(right.objectId));
  return [...columns, ...others];
}

function foreignKeysIn(
  snapshots: readonly SchemaSnapshot[],
): readonly {
  readonly objectId: ObjectId;
  readonly name: string;
  readonly fromTableId: ObjectId;
  readonly toTableId: ObjectId;
}[] {
  const byId = new Map<
    ObjectId,
    {
      readonly objectId: ObjectId;
      readonly name: string;
      readonly fromTableId: ObjectId;
      readonly toTableId: ObjectId;
    }
  >();
  for (const snapshot of snapshots) {
    for (const object of Object.values(snapshot.objects)) {
      if (object.kind !== "foreign-key" || byId.has(object.id)) continue;
      byId.set(object.id, {
        objectId: object.id,
        name: object.name,
        fromTableId: object.parentId,
        toTableId: object.referencedTableId,
      });
    }
  }
  return [...byId.values()];
}

function tableRanks(
  tableIds: readonly ObjectId[],
  edges: readonly { readonly fromTableId: ObjectId; readonly toTableId: ObjectId }[],
  snapshot: SchemaSnapshot,
): ReadonlyMap<ObjectId, number> {
  const ids = new Set(tableIds);
  const dependencies = new Map<ObjectId, ObjectId[]>();
  for (const id of tableIds) dependencies.set(id, []);
  for (const edge of edges) {
    if (!ids.has(edge.fromTableId) || !ids.has(edge.toTableId)) continue;
    if (edge.fromTableId === edge.toTableId) continue;
    dependencies.get(edge.fromTableId)!.push(edge.toTableId);
  }
  const graph = buildDependencyGraph(snapshot);
  const creationIndex = new Map<ObjectId, number>();
  if (graph.ok) {
    const ordered = graph.value.creationOrder();
    if (ordered.ok) {
      ordered.value.forEach((id, index) => creationIndex.set(id, index));
    }
  }
  const ranks = new Map<ObjectId, number>();
  const visiting = new Set<ObjectId>();
  const rankOf = (id: ObjectId): number => {
    const cached = ranks.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const deps = dependencies.get(id) ?? [];
    const rank =
      deps.length === 0 ? 0 : Math.max(...deps.map((dependency) => rankOf(dependency))) + 1;
    visiting.delete(id);
    ranks.set(id, rank);
    return rank;
  };
  const sorted = [...tableIds].sort((left, right) => {
    const leftIndex = creationIndex.get(left) ?? 0;
    const rightIndex = creationIndex.get(right) ?? 0;
    return leftIndex - rightIndex || left.localeCompare(right);
  });
  for (const id of sorted) rankOf(id);
  return ranks;
}

function compareTables(left: TableObject, right: TableObject): number {
  return (
    left.namespace.localeCompare(right.namespace) ||
    left.name.localeCompare(right.name) ||
    left.id.localeCompare(right.id)
  );
}

export function focusedTableIds(
  focusTableId: ObjectId,
  edges: readonly { readonly fromTableId: ObjectId; readonly toTableId: ObjectId }[],
): ReadonlySet<ObjectId> {
  const visible = new Set<ObjectId>([focusTableId]);
  const pending = [focusTableId];
  while (pending.length > 0) {
    const current = pending.pop()!;
    for (const edge of edges) {
      if (edge.fromTableId !== current || visible.has(edge.toTableId)) continue;
      visible.add(edge.toTableId);
      pending.push(edge.toTableId);
    }
  }
  return visible;
}

export function buildStudioGraph(input: {
  readonly primary: SchemaSnapshot | null;
  readonly comparison: SchemaSnapshot | null;
  readonly changes: readonly SemanticChange[];
  readonly focusTableId: ObjectId | null;
}): StudioGraph {
  const snapshots = [input.primary, input.comparison].filter(
    (snapshot): snapshot is SchemaSnapshot => snapshot !== null,
  );
  if (snapshots.length === 0) {
    return { nodes: [], edges: [], width: MARGIN * 2, height: MARGIN * 2 };
  }
  const marks = changeByObject(input.changes);
  const byId = new Map<ObjectId, { table: TableObject; snapshot: SchemaSnapshot }>();
  for (const snapshot of snapshots) {
    for (const table of tablesIn(snapshot)) {
      if (!byId.has(table.id)) byId.set(table.id, { table, snapshot });
    }
  }
  const foreignKeys = foreignKeysIn(snapshots);
  const visibleIds =
    input.focusTableId === null
      ? new Set(byId.keys())
      : focusedTableIds(input.focusTableId, foreignKeys);
  const tables = [...byId.values()]
    .filter(({ table }) => visibleIds.has(table.id))
    .map(({ table }) => table)
    .sort(compareTables);
  const ranks = tableRanks(
    tables.map((table) => table.id),
    foreignKeys,
    input.primary ?? snapshots[0]!,
  );
  const namespaces = [...new Set(tables.map((table) => table.namespace))].sort();
  const nodes: StudioTableNode[] = [];
  let namespaceY = MARGIN;
  let maxX = MARGIN;
  for (const namespace of namespaces) {
    const group = tables.filter((table) => table.namespace === namespace);
    const rankBuckets = new Map<number, TableObject[]>();
    for (const table of group) {
      const rank = ranks.get(table.id) ?? 0;
      const bucket = rankBuckets.get(rank) ?? [];
      bucket.push(table);
      rankBuckets.set(rank, bucket);
    }
    let groupHeight = 0;
    for (const [rank, bucket] of [...rankBuckets.entries()].sort(
      (left, right) => left[0] - right[0],
    )) {
      let y = namespaceY;
      for (const table of bucket.sort(compareTables)) {
        const rows = ownedRowsForTable(table.id, snapshots, marks);
        const height = HEADER_HEIGHT + rows.length * ROW_HEIGHT + 8;
        const x = MARGIN + rank * (NODE_WIDTH + H_GAP);
        nodes.push({
          objectId: table.id,
          namespace: table.namespace,
          name: table.name,
          label: `${table.namespace}.${table.name}`,
          x,
          y,
          width: NODE_WIDTH,
          height,
          change: marks.get(table.id),
          rows,
        });
        y += height + V_GAP;
        maxX = Math.max(maxX, x + NODE_WIDTH);
      }
      groupHeight = Math.max(groupHeight, y - namespaceY);
    }
    namespaceY += groupHeight + V_GAP;
  }
  const nodeById = new Map(nodes.map((node) => [node.objectId, node]));
  const edges: StudioEdge[] = [];
  for (const foreignKey of foreignKeys) {
    const from = nodeById.get(foreignKey.fromTableId);
    const to = nodeById.get(foreignKey.toTableId);
    if (!from || !to) continue;
    edges.push({
      objectId: foreignKey.objectId,
      name: foreignKey.name,
      fromTableId: foreignKey.fromTableId,
      toTableId: foreignKey.toTableId,
      x1: from.x,
      y1: from.y + HEADER_HEIGHT / 2,
      x2: to.x + to.width,
      y2: to.y + HEADER_HEIGHT / 2,
      change: marks.get(foreignKey.objectId),
    });
  }
  return {
    nodes,
    edges,
    width: Math.max(maxX + MARGIN, 320),
    height: Math.max(namespaceY, 240),
  };
}


