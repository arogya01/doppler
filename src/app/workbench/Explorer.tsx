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
  onSelectNode,
}: {
  readonly node: SchemaTreeNode;
  readonly selectedNodeId: string | null;
  readonly onSelectNode: (nodeId: string, objectId: ObjectId | null) => void;
}) {
  const selected = node.id === selectedNodeId;
  return (
    <li
      role="treeitem"
      aria-label={node.label}
      aria-level={node.level}
      aria-selected={selected}
      aria-expanded={node.children.length > 0 ? true : undefined}
      onClick={(event) => {
        event.stopPropagation();
        onSelectNode(node.id, node.objectId);
      }}
    >
      <span className="workbench-tree-label">{node.label}</span>
      {node.children.length > 0 ? (
        <ul role="group" className="workbench-tree-group">
          {node.children.map((child) => (
            <TreeNode
              key={child.id}
              node={child}
              selectedNodeId={selectedNodeId}
              onSelectNode={onSelectNode}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function Explorer({
  view,
  selectedNodeId,
  selectedRevisionId,
  onSelectNode,
  onSelectRevision,
}: ExplorerProps) {
  const snapshot = view.analysis.candidateSnapshot;
  const tree = snapshot ? buildSchemaTree(snapshot) : [];
  const changes = view.analysis.workingChanges?.changes ?? [];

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
                onSelectNode={onSelectNode}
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
