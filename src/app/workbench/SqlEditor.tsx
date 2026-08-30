import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  startCompletion,
  type Completion,
} from "@codemirror/autocomplete";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { PostgreSQL, sql as postgresLanguage } from "@codemirror/lang-sql";
import {
  bracketMatching,
  defaultHighlightStyle,
  syntaxHighlighting,
} from "@codemirror/language";
import { linter, lintKeymap, type Diagnostic } from "@codemirror/lint";
import {
  closeSearchPanel,
  highlightSelectionMatches,
  openSearchPanel,
  search,
  SearchQuery,
  searchKeymap,
  setSearchQuery,
} from "@codemirror/search";
import { Compartment, EditorState, RangeSet } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  gutter,
  GutterMarker,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  ViewPlugin,
  type Panel,
  type ViewUpdate,
} from "@codemirror/view";
import { useEffect, useRef } from "react";
import type {
  EditorSelection,
  ObjectSqlRange,
  WorkingDiagnostic,
} from "../../project-workspace/working-buffer";
import type { ObjectId, SchemaSnapshot } from "../../semantic-engine";
import { supportedDataTypes } from "../../semantic-engine/model";

interface SqlEditorProps {
  readonly sql: string;
  readonly readOnly: boolean;
  readonly diagnostics: readonly WorkingDiagnostic[];
  readonly objectRanges: readonly ObjectSqlRange[];
  readonly selectedObjectId: ObjectId | null;
  readonly baseSql: string;
  readonly snapshot: SchemaSnapshot | null;
  readonly onChange: (sql: string, selection: EditorSelection) => void;
}

class ChangeMarker extends GutterMarker {
  constructor(readonly label: string) {
    super();
  }
  toDOM() {
    const mark = document.createElement("span");
    mark.className = "cm-change-mark";
    mark.setAttribute("aria-label", this.label);
    return mark;
  }
}

const addedMarker = new ChangeMarker("Added lines");
const removedMarker = new ChangeMarker("Removed lines");
const changedMarker = new ChangeMarker("Changed lines");

function lineDiffKinds(
  baseSql: string,
  currentSql: string,
): ReadonlyMap<number, "added" | "removed" | "changed"> {
  const baseLines = baseSql.split("\n");
  const currentLines = currentSql.split("\n");
  const kinds = new Map<number, "added" | "removed" | "changed">();
  const remaining = [...baseLines];
  currentLines.forEach((line, index) => {
    const found = remaining.indexOf(line);
    if (found === -1) {
      kinds.set(index, index < baseLines.length ? "changed" : "added");
      return;
    }
    remaining.splice(found, 1);
  });
  if (remaining.length > 0 && currentLines.length > 0) {
    const anchor = Math.max(0, currentLines.length - 1);
    if (!kinds.has(anchor)) kinds.set(anchor, "removed");
  }
  return kinds;
}

function completionOptions(snapshot: SchemaSnapshot | null): Completion[] {
  const labels = new Set<string>([...supportedDataTypes, "public"]);
  if (snapshot) {
    for (const object of Object.values(snapshot.objects)) {
      labels.add(object.namespace);
      labels.add(object.name);
    }
  }
  return [...labels].sort().map((label) => ({ label, type: "keyword" }));
}

function diagnosticsToLint(
  currentSql: string,
  diagnostics: readonly WorkingDiagnostic[],
): Diagnostic[] {
  return diagnostics.flatMap((diagnostic): Diagnostic[] => {
    if (diagnostic.kind === "sql-syntax") {
      const from = Math.min(Math.max(0, diagnostic.position), currentSql.length);
      return [
        {
          from,
          to: Math.min(currentSql.length, Math.max(from + 1, from)),
          severity: "error",
          message: diagnostic.message,
        },
      ];
    }
    const message =
      diagnostic.kind === "unsupported-sql"
        ? diagnostic.message
        : diagnostic.kind === "invalid-schema"
          ? "The candidate snapshot is invalid."
          : diagnostic.kind === "identity-question"
            ? "Unresolved identity question."
            : "Working buffer is out of date.";
    return [
      {
        from: 0,
        to: Math.min(currentSql.length, 1),
        severity: diagnostic.kind === "out-of-date" || diagnostic.kind === "identity-question"
          ? "warning"
          : "error",
        message,
      },
    ];
  });
}

function selectionFromView(view: EditorView): EditorSelection {
  return {
    from: view.state.selection.main.from,
    to: view.state.selection.main.to,
    scrollTop: view.scrollDOM.scrollTop,
  };
}

function createFindPanel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "cm-search-panel";
  const input = document.createElement("input");
  input.type = "search";
  input.setAttribute("aria-label", "Find");
  input.placeholder = "Find";
  input.addEventListener("input", () => {
    view.dispatch({
      effects: setSearchQuery.of(
        new SearchQuery({ search: input.value, caseSensitive: false }),
      ),
    });
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeSearchPanel(view);
    }
  });
  dom.append(input);
  return {
    dom,
    top: true,
    mount() {
      input.focus();
    },
  };
}

export function SqlEditor({
  sql,
  readOnly,
  diagnostics,
  objectRanges,
  selectedObjectId,
  baseSql,
  snapshot,
  onChange,
}: SqlEditorProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const applyingRef = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const diagnosticsRef = useRef(diagnostics);
  diagnosticsRef.current = diagnostics;
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const baseSqlRef = useRef(baseSql);
  baseSqlRef.current = baseSql;
  const readOnlyCompartment = useRef(new Compartment());

  useEffect(() => {
    if (!parentRef.current) return;
    const view = new EditorView({
      parent: parentRef.current,
      state: EditorState.create({
        doc: sql,
        extensions: [
          postgresLanguage({ dialect: PostgreSQL }),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          lineNumbers(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          bracketMatching(),
          closeBrackets(),
          history(),
          highlightSelectionMatches(),
          search({ top: true, createPanel: createFindPanel }),
          autocompletion({
            override: [
              (context) => {
                const word = context.matchBefore(/[\w"]*/);
                if (!word && !context.explicit) return null;
                return {
                  from: word?.from ?? context.pos,
                  options: completionOptions(snapshotRef.current),
                };
              },
            ],
            activateOnTyping: true,
          }),
          linter((lintView) =>
            diagnosticsToLint(
              lintView.state.doc.toString(),
              diagnosticsRef.current,
            ),
          ),
          gutter({
            class: "cm-changeGutter",
            markers(markerView) {
              const kinds = lineDiffKinds(
                baseSqlRef.current,
                markerView.state.doc.toString(),
              );
              const ranges = [];
              for (const [line, kind] of kinds) {
                if (line + 1 > markerView.state.doc.lines) continue;
                const start = markerView.state.doc.line(line + 1).from;
                const marker =
                  kind === "added"
                    ? addedMarker
                    : kind === "removed"
                      ? removedMarker
                      : changedMarker;
                ranges.push(marker.range(start));
              }
              return RangeSet.of(ranges, true);
            },
          }),
          ViewPlugin.fromClass(
            class {
              decorations;
              constructor(pluginView: EditorView) {
                this.decorations = this.compute(pluginView);
              }
              update(update: ViewUpdate) {
                if (update.docChanged) this.decorations = this.compute(update.view);
              }
              compute(pluginView: EditorView) {
                const kinds = lineDiffKinds(
                  baseSqlRef.current,
                  pluginView.state.doc.toString(),
                );
                const decorations = [];
                for (const [line, kind] of kinds) {
                  if (line + 1 > pluginView.state.doc.lines) continue;
                  const start = pluginView.state.doc.line(line + 1).from;
                  const className =
                    kind === "added"
                      ? "cm-addedLine"
                      : kind === "removed"
                        ? "cm-removedLine"
                        : "cm-changedLine";
                  decorations.push(Decoration.line({ class: className }).range(start));
                }
                return Decoration.set(decorations);
              }
            },
            { decorations: (value) => value.decorations },
          ),
          EditorView.lineWrapping,
          EditorView.theme({
            "&": { fontSize: "13px", height: "100%" },
            ".cm-scroller": { overflow: "auto" },
            ".cm-content": {
              fontFamily: '"Geist Mono", ui-monospace, monospace',
              lineHeight: "1.55",
            },
            ".cm-addedLine": { backgroundColor: "var(--sql-added)" },
            ".cm-removedLine": { backgroundColor: "var(--sql-removed)" },
            ".cm-changedLine": { backgroundColor: "var(--sql-changed)" },
          }),
          EditorView.contentAttributes.of({ "aria-label": "schema.sql" }),
          keymap.of([
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...historyKeymap,
            ...searchKeymap,
            ...completionKeymap,
            ...lintKeymap,
            indentWithTab,
            { key: "Mod-f", run: openSearchPanel },
            {
              key: "Space",
              run: (spaceView) => {
                startCompletion(spaceView);
                return false;
              },
            },
          ]),
          EditorView.updateListener.of((update: ViewUpdate) => {
            if (applyingRef.current) return;
            if (update.docChanged || update.selectionSet) {
              onChangeRef.current(
                update.state.doc.toString(),
                selectionFromView(update.view),
              );
            }
          }),
          readOnlyCompartment.current.of([
            EditorState.readOnly.of(readOnly),
            EditorView.editable.of(!readOnly),
            EditorView.contentAttributes.of({
              "aria-label": "schema.sql",
              "aria-readonly": readOnly ? "true" : "false",
            }),
          ]),
        ],
      }),
    });
    viewRef.current = view;
    function onFindKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        openSearchPanel(view);
      }
    }
    window.addEventListener("keydown", onFindKey);
    return () => {
      window.removeEventListener("keydown", onFindKey);
      view.destroy();
      viewRef.current = null;
    };
    // Created once; sql/readOnly are synced through effects.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartment.current.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        EditorView.contentAttributes.of({
          "aria-label": "schema.sql",
          "aria-readonly": readOnly ? "true" : "false",
        }),
      ]),
    });
  }, [readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.doc.toString() === sql) return;
    applyingRef.current = true;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: sql },
    });
    applyingRef.current = false;
  }, [sql]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !selectedObjectId) return;
    const range = objectRanges.find((entry) => entry.objectId === selectedObjectId);
    if (!range) return;
    const from = Math.max(0, Math.min(range.from, view.state.doc.length));
    const to = Math.max(from, Math.min(range.to, view.state.doc.length));
    applyingRef.current = true;
    view.dispatch({
      selection: { anchor: from, head: to },
      scrollIntoView: true,
    });
    applyingRef.current = false;
  }, [selectedObjectId, objectRanges]);

  const liveMessage = diagnostics
    .map((diagnostic) =>
      diagnostic.kind === "sql-syntax"
        ? diagnostic.message
        : diagnostic.kind === "unsupported-sql"
          ? diagnostic.message
          : diagnostic.kind,
    )
    .join(" ");

  return (
    <div className="workbench-sql-host">
      <div className="workbench-change-legend">
        <span className="sql-added-swatch" aria-label="Added lines">
          Added
        </span>
        <span className="sql-removed-swatch" aria-label="Removed lines">
          Removed
        </span>
        <span className="sql-changed-swatch" aria-label="Changed lines">
          Changed
        </span>
      </div>
      <div aria-live="polite" className="sr-only">
        {liveMessage}
      </div>
      <div ref={parentRef} className="workbench-sql-mount" />
    </div>
  );
}
