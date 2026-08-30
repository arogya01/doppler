import { useMemo, useRef, useState, type PointerEvent, type WheelEvent } from "react";
import type {
  ObjectId,
  SchemaSnapshot,
  SemanticChange,
} from "../../semantic-engine";
import {
  buildStudioGraph,
  changeLabel,
  type StudioChangeMark,
} from "./studio-graph";

export type SchemaStudioMode =
  | "workbench"
  | "proposed-vs-target"
  | "ancestor"
  | "target"
  | "source"
  | "proposed";

interface SchemaStudioProps {
  readonly mode?: SchemaStudioMode;
  readonly head?: SchemaSnapshot | null;
  readonly candidate?: SchemaSnapshot | null;
  readonly ancestor?: SchemaSnapshot | null;
  readonly target?: SchemaSnapshot | null;
  readonly source?: SchemaSnapshot | null;
  readonly proposed?: SchemaSnapshot | null;
  readonly changes?: readonly SemanticChange[];
  readonly selectedObjectId?: ObjectId | null;
  readonly onSelectObject?: (objectId: ObjectId) => void;
}

const ZOOM_FACTOR = 1.2;
const PAN_THRESHOLD = 3;

function formatZoom(step: number): string {
  const value = ZOOM_FACTOR ** step;
  return String(Number(value.toFixed(4)));
}

function snapshotsFor(
  focus: SchemaStudioMode,
  props: SchemaStudioProps,
): {
  readonly primary: SchemaSnapshot | null;
  readonly comparison: SchemaSnapshot | null;
} {
  switch (focus) {
    case "workbench":
      return {
        primary: props.candidate ?? props.head ?? null,
        comparison: props.candidate ? props.head ?? null : null,
      };
    case "proposed-vs-target":
      return {
        primary: props.proposed ?? null,
        comparison: props.target ?? null,
      };
    case "ancestor":
      return { primary: props.ancestor ?? null, comparison: null };
    case "target":
      return { primary: props.target ?? null, comparison: null };
    case "source":
      return { primary: props.source ?? null, comparison: null };
    case "proposed":
      return { primary: props.proposed ?? null, comparison: null };
  }
}

export function SchemaStudio({
  mode = "workbench",
  head = null,
  candidate = null,
  ancestor = null,
  target = null,
  source = null,
  proposed = null,
  changes = [],
  selectedObjectId = null,
  onSelectObject,
}: SchemaStudioProps) {
  const [focus, setFocus] = useState<SchemaStudioMode>(mode);
  const [zoomStep, setZoomStep] = useState(0);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [focusTableId, setFocusTableId] = useState<ObjectId | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    panX: number;
    panY: number;
    moved: boolean;
  } | null>(null);
  const zoom = ZOOM_FACTOR ** zoomStep;
  const snapshots = snapshotsFor(focus, {
    mode,
    head,
    candidate,
    ancestor,
    target,
    source,
    proposed,
  });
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
  const showSnapshotControls = mode !== "workbench";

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
    return value ? (value as ObjectId) : null;
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    dragRef.current = {
      pointerId: event.pointerId,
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
    dragRef.current = null;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.moved) return;
    const objectId = objectIdFromTarget(event.target);
    if (objectId) onSelectObject?.(objectId);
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
              aria-pressed={focus === "proposed-vs-target"}
              onClick={() => setFocus("proposed-vs-target")}
            >
              Proposed vs target
            </button>
            {ancestor ? (
              <button
                type="button"
                aria-pressed={focus === "ancestor"}
                onClick={() => setFocus("ancestor")}
              >
                Ancestor
              </button>
            ) : null}
            {target ? (
              <button
                type="button"
                aria-pressed={focus === "target"}
                onClick={() => setFocus("target")}
              >
                Target
              </button>
            ) : null}
            {source ? (
              <button
                type="button"
                aria-pressed={focus === "source"}
                onClick={() => setFocus("source")}
              >
                Source
              </button>
            ) : null}
            {proposed ? (
              <button
                type="button"
                aria-pressed={focus === "proposed"}
                onClick={() => setFocus("proposed")}
              >
                Proposed
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <div
        className="schema-studio-graph"
        aria-label="Schema Studio"
        tabIndex={0}
        data-mode={focus}
        data-zoom={formatZoom(zoomStep)}
        data-pan-x={String(panX)}
        data-pan-y={String(panY)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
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
          role="presentation"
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
}: {
  readonly row: {
    readonly objectId: ObjectId;
    readonly name: string;
    readonly change: StudioChangeMark | undefined;
  };
  readonly y: number;
  readonly width: number;
  readonly selected: boolean;
}) {
  return (
    <g
      data-object-id={row.objectId}
      data-change={row.change}
      data-selected={selected ? "true" : undefined}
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
