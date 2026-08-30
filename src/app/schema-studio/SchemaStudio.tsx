import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type WheelEvent,
} from "react";
import type {
  ObjectId,
  SchemaSnapshot,
  SemanticChange,
  ValidatedSchemaSnapshot,
} from "../../semantic-engine";
import {
  buildStudioGraph,
  changeLabel,
  type StudioChangeMark,
} from "./studio-graph";

type MergeReviewFocus =
  | "result-vs-target"
  | "base"
  | "target"
  | "source"
  | "result";

interface SchemaStudioSharedProps {
  readonly changes: readonly SemanticChange[];
  readonly selectedObjectId?: ObjectId | null;
  readonly onSelectObject?: (objectId: ObjectId) => void;
}

export type SchemaStudioProps = SchemaStudioSharedProps &
  (
    | {
        readonly mode: "workbench";
        readonly head: ValidatedSchemaSnapshot;
        readonly candidate: ValidatedSchemaSnapshot | null;
        readonly base?: never;
        readonly target?: never;
        readonly source?: never;
        readonly result?: never;
      }
    | {
        readonly mode: "merge-review";
        readonly base: ValidatedSchemaSnapshot;
        readonly target: ValidatedSchemaSnapshot;
        readonly source: ValidatedSchemaSnapshot;
        readonly result: SchemaSnapshot;
        readonly head?: never;
        readonly candidate?: never;
      }
  );

type MergeReviewProps = Extract<SchemaStudioProps, { readonly mode: "merge-review" }>;

const ZOOM_FACTOR = 1.2;
const PAN_THRESHOLD = 3;

function formatZoom(step: number): string {
  const value = ZOOM_FACTOR ** step;
  return String(Number(value.toFixed(4)));
}

function displayedFocus(
  focus: "workbench" | MergeReviewFocus,
): "workbench" | "proposed-vs-target" | "ancestor" | "target" | "source" | "proposed" {
  switch (focus) {
    case "workbench":
      return "workbench";
    case "result-vs-target":
      return "proposed-vs-target";
    case "base":
      return "ancestor";
    case "target":
    case "source":
      return focus;
    case "result":
      return "proposed";
  }
}

function mergeSnapshotsFor(
  focus: MergeReviewFocus,
  props: MergeReviewProps,
): {
  readonly primary: SchemaSnapshot;
  readonly comparison: SchemaSnapshot | null;
} {
  switch (focus) {
    case "result-vs-target":
      return {
        primary: props.result,
        comparison: props.target,
      };
    case "base":
      return { primary: props.base, comparison: null };
    case "target":
      return { primary: props.target, comparison: null };
    case "source":
      return { primary: props.source, comparison: null };
    case "result":
      return { primary: props.result, comparison: null };
  }
}

export function SchemaStudio(props: SchemaStudioProps) {
  const { changes, selectedObjectId = null, onSelectObject } = props;
  const [mergeFocus, setMergeFocus] =
    useState<MergeReviewFocus>("result-vs-target");
  const [zoomStep, setZoomStep] = useState(0);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [focusTableId, setFocusTableId] = useState<ObjectId | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    pressedObjectId: ObjectId | null;
    x: number;
    y: number;
    panX: number;
    panY: number;
    moved: boolean;
  } | null>(null);
  const zoom = ZOOM_FACTOR ** zoomStep;
  const focus = props.mode === "workbench" ? "workbench" : mergeFocus;
  const snapshots =
    props.mode === "workbench"
      ? {
          primary: props.candidate ?? props.head,
          comparison: props.candidate ? props.head : null,
        }
      : mergeSnapshotsFor(mergeFocus, props);
  const unfiltered = useMemo(
    () =>
      buildStudioGraph({
        primary: snapshots.primary,
        comparison: snapshots.comparison,
        changes,
        focusTableId: null,
      }),
    [snapshots.primary, snapshots.comparison, changes],
  );
  const graph = useMemo(
    () =>
      buildStudioGraph({
        primary: snapshots.primary,
        comparison: snapshots.comparison,
        changes,
        focusTableId,
      }),
    [snapshots.primary, snapshots.comparison, changes, focusTableId],
  );
  const showSnapshotControls = props.mode === "merge-review";

  function zoomBy(delta: number) {
    setZoomStep((step) => Math.min(8, Math.max(-8, step + delta)));
  }

  function resetCamera() {
    setZoomStep(0);
    setPanX(0);
    setPanY(0);
  }

  function objectIdFromTarget(targetNode: EventTarget | null): ObjectId | null {
    if (!(targetNode instanceof Element)) return null;
    const node = targetNode.closest("[data-object-id]");
    const value = node?.getAttribute("data-object-id");
    if (!value) return null;
    for (const edge of graph.edges) {
      if (edge.objectId === value) return edge.objectId;
    }
    for (const graphNode of graph.nodes) {
      if (graphNode.objectId === value) return graphNode.objectId;
      for (const row of graphNode.rows) {
        if (row.objectId === value) return row.objectId;
      }
    }
    return null;
  }

  function selectFromKeyboard(
    event: KeyboardEvent<SVGElement>,
    objectId: ObjectId,
  ) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    event.stopPropagation();
    onSelectObject?.(objectId);
  }

  function releaseDragCapture(
    currentTarget: HTMLDivElement,
    pointerId: number,
  ) {
    currentTarget.releasePointerCapture?.(pointerId);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    dragRef.current = {
      pointerId: event.pointerId,
      pressedObjectId: objectIdFromTarget(event.target),
      x: event.clientX,
      y: event.clientY,
      panX,
      panY,
      moved: false,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.abs(dx) > PAN_THRESHOLD || Math.abs(dy) > PAN_THRESHOLD) {
      drag.moved = true;
    }
    if (drag.moved) {
      setPanX(drag.panX + dx);
      setPanY(drag.panY + dy);
    }
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    releaseDragCapture(event.currentTarget, event.pointerId);
    if (drag.moved) return;
    if (drag.pressedObjectId) onSelectObject?.(drag.pressedObjectId);
  }

  function onPointerCancel(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    releaseDragCapture(event.currentTarget, event.pointerId);
  }

  function onWheel(event: WheelEvent<HTMLDivElement>) {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoomBy(event.deltaY < 0 ? 1 : -1);
  }

  return (
    <div className="schema-studio">
      <div className="schema-studio-toolbar">
        <div className="schema-studio-zoom" role="group" aria-label="Zoom">
          <button type="button" aria-label="Zoom in" onClick={() => zoomBy(1)}>
            Zoom in
          </button>
          <button type="button" aria-label="Zoom out" onClick={() => zoomBy(-1)}>
            Zoom out
          </button>
          <button type="button" aria-label="Reset zoom" onClick={resetCamera}>
            Reset zoom
          </button>
        </div>
        {unfiltered.nodes.length > 0 ? (
          <div className="schema-studio-filters" role="group" aria-label="Focus dependencies">
            {unfiltered.nodes.map((node) => (
              <button
                key={node.objectId}
                type="button"
                aria-pressed={focusTableId === node.objectId}
                onClick={() =>
                  setFocusTableId((current) =>
                    current === node.objectId ? null : node.objectId,
                  )
                }
              >
                Focus dependencies of {node.name}
              </button>
            ))}
          </div>
        ) : null}
        {showSnapshotControls ? (
          <div className="schema-studio-snapshots" role="group" aria-label="Schema Studio snapshots">
            <button
              type="button"
              aria-pressed={focus === "result-vs-target"}
              onClick={() => setMergeFocus("result-vs-target")}
            >
              Proposed vs target
            </button>
            <button
              type="button"
              aria-pressed={focus === "base"}
              onClick={() => setMergeFocus("base")}
            >
              Ancestor
            </button>
            <button
              type="button"
              aria-pressed={focus === "target"}
              onClick={() => setMergeFocus("target")}
            >
              Target
            </button>
            <button
              type="button"
              aria-pressed={focus === "source"}
              onClick={() => setMergeFocus("source")}
            >
              Source
            </button>
            <button
              type="button"
              aria-pressed={focus === "result"}
              onClick={() => setMergeFocus("result")}
            >
              Proposed
            </button>
          </div>
        ) : null}
      </div>
      <div
        className="schema-studio-graph"
        aria-label="Schema Studio"
        tabIndex={0}
        data-mode={displayedFocus(focus)}
        data-zoom={formatZoom(zoomStep)}
        data-pan-x={String(panX)}
        data-pan-y={String(panY)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onWheel={onWheel}
        onKeyDown={(event) => {
          if (event.key === "+" || event.key === "=") {
            event.preventDefault();
            zoomBy(1);
          } else if (event.key === "-" || event.key === "_") {
            event.preventDefault();
            zoomBy(-1);
          } else if (event.key === "0") {
            event.preventDefault();
            resetCamera();
          }
        }}
      >
        <svg
          className="schema-studio-svg"
          viewBox={`0 0 ${graph.width} ${graph.height}`}
          width="100%"
          height="100%"
          aria-label="Schema objects"
        >
          <g transform={`translate(${panX} ${panY}) scale(${zoom})`}>
            {graph.edges.map((edge) => (
              <path
                key={edge.objectId}
                data-edge={edge.name}
                data-object-id={edge.objectId}
                data-change={edge.change}
                d={`M ${edge.x1} ${edge.y1} C ${(edge.x1 + edge.x2) / 2} ${edge.y1}, ${(edge.x1 + edge.x2) / 2} ${edge.y2}, ${edge.x2} ${edge.y2}`}
                className="schema-studio-edge"
                role="button"
                tabIndex={0}
                aria-label={edge.name}
                onKeyDown={(event) => selectFromKeyboard(event, edge.objectId)}
              >
                <title>{edge.name}</title>
              </path>
            ))}
            {graph.nodes.map((node) => (
              <g
                key={node.objectId}
                className="schema-studio-node"
                data-table={node.name}
                data-object-id={node.objectId}
                data-change={node.change}
                data-selected={selectedObjectId === node.objectId ? "true" : undefined}
                transform={`translate(${node.x} ${node.y})`}
              >
                <rect
                  width={node.width}
                  height={node.height}
                  rx="0"
                  className="schema-studio-node-card"
                  role="button"
                  tabIndex={0}
                  aria-label={node.label}
                  onKeyDown={(event) =>
                    selectFromKeyboard(event, node.objectId)
                  }
                />
                <text x={10} y={18} className="schema-studio-node-title">
                  {node.label}
                </text>
                {node.change ? (
                  <text x={node.width - 10} y={18} textAnchor="end" className="schema-studio-change">
                    {changeLabel(node.change)}
                  </text>
                ) : null}
                {node.rows.map((row, index) => (
                  <OwnedRow
                    key={row.objectId}
                    row={row}
                    y={HEADER_OFFSET + index * 18}
                    width={node.width}
                    selected={selectedObjectId === row.objectId}
                    onSelectObject={onSelectObject}
                  />
                ))}
              </g>
            ))}
          </g>
        </svg>
      </div>
    </div>
  );
}

const HEADER_OFFSET = 30;

function OwnedRow({
  row,
  y,
  width,
  selected,
  onSelectObject,
}: {
  readonly row: {
    readonly objectId: ObjectId;
    readonly name: string;
    readonly change: StudioChangeMark | undefined;
  };
  readonly y: number;
  readonly width: number;
  readonly selected: boolean;
  readonly onSelectObject: ((objectId: ObjectId) => void) | undefined;
}) {
  return (
    <g
      data-object-id={row.objectId}
      data-change={row.change}
      data-selected={selected ? "true" : undefined}
      role="button"
      tabIndex={0}
      aria-label={row.name}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        onSelectObject?.(row.objectId);
      }}
    >
      {selected || row.change ? (
        <rect
          x={1}
          y={y - 13}
          width={width - 2}
          height={18}
          className="schema-studio-row-fill"
        />
      ) : null}
      <text x={10} y={y} className="schema-studio-row-name">
        {row.name}
      </text>
      {row.change ? (
        <text x={width - 10} y={y} textAnchor="end" className="schema-studio-change">
          {changeLabel(row.change)}
        </text>
      ) : null}
    </g>
  );
}
