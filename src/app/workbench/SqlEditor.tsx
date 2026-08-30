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
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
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
  readonly savedSelection: EditorSelection | null;
  readonly baseSql: string;
  readonly snapshot: SchemaSnapshot | null;
  readonly onChange: (sql: string, selection: EditorSelection) => void;
  readonly editorRef?: Ref<SqlEditorHandle>;
}

export type SqlEditorLocation =
  | {
      readonly kind: "range";
      readonly from: number;
      readonly to: number;
    }
  | { readonly kind: "object"; readonly objectId: ObjectId };

export interface SqlEditorHandle {
  readonly focusLocation: (location: SqlEditorLocation) => void;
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

function clampedRange(
  from: number,
  to: number,
  documentLength: number,
): { readonly from: number; readonly to: number } {
  const clampedFrom = Math.min(documentLength, Math.max(0, Math.trunc(from)));
  const clampedTo = Math.min(documentLength, Math.max(clampedFrom, Math.trunc(to)));
  return { from: clampedFrom, to: clampedTo };
}

function selectRange(
  view: EditorView,
  from: number,
  to: number,
  scrollIntoView: boolean,
) {
  const range = clampedRange(from, to, view.state.doc.length);
  view.dispatch({
    selection: { anchor: range.from, head: range.to },
    scrollIntoView,
  });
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
  savedSelection,
  baseSql,
  snapshot,
  onChange,
  editorRef,
}: SqlEditorProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const applyingRef = useRef(false);
  const onChangeRef = useRef(onChange);
  const diagnosticsRef = useRef(diagnostics);
  const snapshotRef = useRef(snapshot);
  const baseSqlRef = useRef(baseSql);
  const objectRangesRef = useRef(objectRanges);
  const restoredInitialStateRef = useRef(false);
  const [readOnlyCompartment] = useState(() => new Compartment());

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    diagnosticsRef.current = diagnostics;
  }, [diagnostics]);

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  useEffect(() => {
    baseSqlRef.current = baseSql;
  }, [baseSql]);

  useEffect(() => {
    objectRangesRef.current = objectRanges;
  }, [objectRanges]);

  useImperativeHandle(
    editorRef,
    () => ({
      focusLocation(location) {
        const view = viewRef.current;
        if (!view) return;
        applyingRef.current = true;
        if (location.kind === "range") {
          selectRange(view, location.from, location.to, true);
        } else {
          const range = objectRangesRef.current.find(
            (entry) => entry.objectId === location.objectId,
          );
          if (range) selectRange(view, range.from, range.to, true);
        }
        applyingRef.current = false;
        view.focus();
      },
    }),
    [],
  );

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
          readOnlyCompartment.of([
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
    function onEditorScroll() {
      if (applyingRef.current) return;
      onChangeRef.current(
        view.state.doc.toString(),
        selectionFromView(view),
      );
    }
    window.addEventListener("keydown", onFindKey);
    view.scrollDOM.addEventListener("scroll", onEditorScroll, {
      passive: true,
    });
    return () => {
      window.removeEventListener("keydown", onFindKey);
      view.scrollDOM.removeEventListener("scroll", onEditorScroll);
      view.destroy();
      viewRef.current = null;
      restoredInitialStateRef.current = false;
    };
    // Created once; sql/readOnly are synced through effects.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartment.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        EditorView.contentAttributes.of({
          "aria-label": "schema.sql",
          "aria-readonly": readOnly ? "true" : "false",
        }),
      ]),
    });
  }, [readOnly, readOnlyCompartment]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const documentChanged = view.state.doc.toString() !== sql;
    const shouldRestore = !restoredInitialStateRef.current || documentChanged;
    if (!documentChanged && !shouldRestore) return;
    applyingRef.current = true;
    if (documentChanged) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: sql },
      });
    }
    if (shouldRestore && savedSelection) {
      selectRange(view, savedSelection.from, savedSelection.to, false);
      view.scrollDOM.scrollTop = savedSelection.scrollTop;
    }
    applyingRef.current = false;
    restoredInitialStateRef.current = true;
  }, [savedSelection, sql]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !selectedObjectId) return;
    const range = objectRanges.find((entry) => entry.objectId === selectedObjectId);
    if (!range) return;
    applyingRef.current = true;
    selectRange(view, range.from, range.to, true);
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
