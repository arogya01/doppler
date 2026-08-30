import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
} from "react";
import type { WorkspaceView } from "../../project-workspace/commands";
import type { ObjectId, RevisionId, SemanticChange } from "../../semantic-engine";
import {
  buildSchemaTree,
  changeObjectLabel,
  changeTypeLabel,
  type SchemaTreeNode,
} from "./schema-tree";

type Workbench = Extract<WorkspaceView, { kind: "workbench" }>;

interface ExplorerProps {
  readonly view: Workbench;
  readonly selectedNodeId: string | null;
  readonly selectedRevisionId: RevisionId | null;
  readonly onSelectNode: (nodeId: string, objectId: ObjectId | null) => void;
  readonly onSelectRevision: (revisionId: RevisionId) => void;
}

function TreeNode({
  node,
  selectedNodeId,
  focusedNodeId,
  expandedNodeIds,
  registerNode,
  onSelectNode,
  onFocusNode,
  onKeyDown,
}: {
  readonly node: SchemaTreeNode;
  readonly selectedNodeId: string | null;
  readonly focusedNodeId: string | null;
  readonly expandedNodeIds: ReadonlySet<string>;
  readonly registerNode: (nodeId: string, element: HTMLLIElement | null) => void;
  readonly onSelectNode: (nodeId: string, objectId: ObjectId | null) => void;
  readonly onFocusNode: (nodeId: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLLIElement>, nodeId: string) => void;
}) {
  const selected = node.id === selectedNodeId;
  const expanded = expandedNodeIds.has(node.id);
  return (
    <li
      ref={(element) => registerNode(node.id, element)}
      role="treeitem"
      aria-label={node.label}
      aria-level={node.level}
      aria-selected={selected}
      aria-expanded={node.children.length > 0 ? expanded : undefined}
      tabIndex={node.id === focusedNodeId ? 0 : -1}
      onFocus={() => onFocusNode(node.id)}
      onKeyDown={(event) => onKeyDown(event, node.id)}
      onClick={(event) => {
        event.stopPropagation();
        onFocusNode(node.id);
        event.currentTarget.focus();
        onSelectNode(node.id, node.objectId);
      }}
    >
      <span className="workbench-tree-label">{node.label}</span>
      {node.children.length > 0 && expanded ? (
        <ul role="group" className="workbench-tree-group">
          {node.children.map((child) => (
            <TreeNode
              key={child.id}
              node={child}
              selectedNodeId={selectedNodeId}
              focusedNodeId={focusedNodeId}
              expandedNodeIds={expandedNodeIds}
              registerNode={registerNode}
              onSelectNode={onSelectNode}
              onFocusNode={onFocusNode}
              onKeyDown={onKeyDown}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

interface VisibleTreeNode {
  readonly node: SchemaTreeNode;
  readonly parentId: string | null;
}

function expandableNodeIds(nodes: readonly SchemaTreeNode[]): Set<string> {
  const ids = new Set<string>();
  for (const node of nodes) {
    if (node.children.length === 0) continue;
    ids.add(node.id);
    for (const childId of expandableNodeIds(node.children)) ids.add(childId);
  }
  return ids;
}

function visibleTreeNodes(
  nodes: readonly SchemaTreeNode[],
  expandedNodeIds: ReadonlySet<string>,
  parentId: string | null = null,
): readonly VisibleTreeNode[] {
  const visible: VisibleTreeNode[] = [];
  for (const node of nodes) {
    visible.push({ node, parentId });
    if (expandedNodeIds.has(node.id)) {
      visible.push(...visibleTreeNodes(node.children, expandedNodeIds, node.id));
    }
  }
  return visible;
}

export function Explorer({
  view,
  selectedNodeId,
  selectedRevisionId,
  onSelectNode,
  onSelectRevision,
}: ExplorerProps) {
  const snapshot = view.analysis.candidateSnapshot;
  const tree = useMemo(() => (snapshot ? buildSchemaTree(snapshot) : []), [snapshot]);
  const changes = view.analysis.workingChanges?.changes ?? [];
  const [expandedNodeIds, setExpandedNodeIds] = useState<ReadonlySet<string>>(
    () => expandableNodeIds(tree),
  );
  const visibleNodes = useMemo(
    () => visibleTreeNodes(tree, expandedNodeIds),
    [tree, expandedNodeIds],
  );
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(
    () => selectedNodeId ?? visibleNodes[0]?.node.id ?? null,
  );
  const [nodeElements] = useState(() => new Map<string, HTMLLIElement>());

  useEffect(() => {
    if (visibleNodes.some(({ node }) => node.id === focusedNodeId)) return;
    const selectedVisible = visibleNodes.find(
      ({ node }) => node.id === selectedNodeId,
    );
    setFocusedNodeId(selectedVisible?.node.id ?? visibleNodes[0]?.node.id ?? null);
  }, [focusedNodeId, selectedNodeId, visibleNodes]);

  const registerNode = useCallback(
    (nodeId: string, element: HTMLLIElement | null) => {
      if (element) nodeElements.set(nodeId, element);
      else nodeElements.delete(nodeId);
    },
    [nodeElements],
  );

  const focusNode = useCallback((nodeId: string) => {
    setFocusedNodeId(nodeId);
    nodeElements.get(nodeId)?.focus();
  }, [nodeElements]);

  function setExpanded(nodeId: string, expanded: boolean) {
    setExpandedNodeIds((current) => {
      const next = new Set(current);
      if (expanded) next.add(nodeId);
      else next.delete(nodeId);
      return next;
    });
  }

  function onTreeKeyDown(
    event: KeyboardEvent<HTMLLIElement>,
    nodeId: string,
  ) {
    event.stopPropagation();
    const index = visibleNodes.findIndex(({ node }) => node.id === nodeId);
    if (index < 0) return;
    const current = visibleNodes[index];
    if (!current) return;
    const hasChildren = current.node.children.length > 0;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (index < visibleNodes.length - 1) {
          const next = visibleNodes[index + 1];
          if (next) focusNode(next.node.id);
        }
        return;
      case "ArrowUp":
        event.preventDefault();
        if (index > 0) {
          const previous = visibleNodes[index - 1];
          if (previous) focusNode(previous.node.id);
        }
        return;
      case "Home":
        event.preventDefault();
        if (visibleNodes[0]) focusNode(visibleNodes[0].node.id);
        return;
      case "End": {
        event.preventDefault();
        const last = visibleNodes.at(-1);
        if (last) focusNode(last.node.id);
        return;
      }
      case "ArrowRight": {
        event.preventDefault();
        if (!hasChildren) return;
        if (!expandedNodeIds.has(nodeId)) {
          setExpanded(nodeId, true);
          return;
        }
        const firstChild = current.node.children[0];
        if (firstChild) focusNode(firstChild.id);
        return;
      }
      case "ArrowLeft":
        event.preventDefault();
        if (hasChildren && expandedNodeIds.has(nodeId)) {
          setExpanded(nodeId, false);
          return;
        }
        if (current.parentId) focusNode(current.parentId);
        return;
      case "Enter":
      case " ":
        event.preventDefault();
        onSelectNode(current.node.id, current.node.objectId);
        return;
    }
  }

  return (
    <>
      <section
        className="workbench-explorer-section"
        aria-labelledby="working-changes-heading"
      >
        <h3 id="working-changes-heading" className="workbench-section-label">
          Working Changes
        </h3>
        {changes.length === 0 ? (
          <p className="workbench-empty">No working changes.</p>
        ) : (
          <ul className="workbench-change-list">
            {changes.map((change: SemanticChange, index) => (
              <li key={`${change.kind}:${change.objectId}:${index}`}>
                <button
                  type="button"
                  className="workbench-list-button"
                  onClick={() => onSelectNode(change.objectId, change.objectId)}
                >
                  <span>{changeObjectLabel(change, snapshot)}</span>
                  <span className="workbench-change-type">
                    {changeTypeLabel(change.kind)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section
        className="workbench-explorer-section"
        aria-labelledby="schema-objects-heading"
      >
        <h3 id="schema-objects-heading" className="workbench-section-label">
          Schema
        </h3>
        {tree.length === 0 ? (
          <p className="workbench-empty">Schema objects appear after SQL parses.</p>
        ) : (
          <ul role="tree" aria-label="Schema" className="workbench-tree">
            {tree.map((node) => (
              <TreeNode
                key={node.id}
                node={node}
                selectedNodeId={selectedNodeId}
                focusedNodeId={focusedNodeId}
                expandedNodeIds={expandedNodeIds}
                registerNode={registerNode}
                onSelectNode={onSelectNode}
                onFocusNode={setFocusedNodeId}
                onKeyDown={onTreeKeyDown}
              />
            ))}
          </ul>
        )}
      </section>
      <section
        className="workbench-explorer-section"
        aria-labelledby="revisions-heading"
      >
        <h3 id="revisions-heading" className="workbench-section-label">
          Revisions
        </h3>
        <ul className="workbench-revision-list">
          {view.recentRevisions.map((revision) => (
            <li key={revision.id}>
              <button
                type="button"
                className="workbench-list-button"
                aria-pressed={selectedRevisionId === revision.id}
                onClick={() => onSelectRevision(revision.id)}
              >
                {revision.message}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
