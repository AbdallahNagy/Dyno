import { useEffect, useImperativeHandle, useRef } from "react";
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from "@codemirror/commands";
import { MSSQL } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";
import { bracketMatching, HighlightStyle, indentOnInput, LanguageSupport, syntaxHighlighting } from "@codemirror/language";
import { Annotation, Compartment, EditorState, type Extension, RangeSet } from "@codemirror/state";
import {
  Decoration,
  drawSelection,
  EditorView,
  gutterLineClass,
  GutterMarker,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder as placeholderText,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useFieldControl } from "./useFieldControl";
import { cn } from "./cn";
import { indentFolding } from "./codeFolding";
import { codeSuggestions } from "./codeSuggestions";
import type { CodeEditorProps, CodeSelection } from "./CodeEditor";

// Colors come from the theme tokens, so the editor follows the dark and light themes.
const editorTheme = EditorView.theme({
  "&": {
    color: "var(--color-fg)",
    backgroundColor: "var(--color-canvas)",
    fontSize: "var(--text-xs)",
    height: "100%",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.25rem" },
  ".cm-content": { caretColor: "var(--color-fg-strong)", padding: "8px 0" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--color-fg-strong)" },
  // The long selector is CodeMirror's own for a focused editor. A shorter one loses to it, and its light violet
  // makes the text unreadable in the dark theme.
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "color-mix(in srgb, var(--color-accent) 35%, transparent)",
  },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--color-hover) 50%, transparent)" },
  // The active line is drawn over the selection and would pale it.
  "&.cm-hasSelection .cm-activeLine": { backgroundColor: "transparent" },
  ".cm-gutters": {
    backgroundColor: "var(--color-canvas)",
    color: "var(--color-fg-muted)",
    borderRight: "1px solid var(--color-line)",
  },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--color-fg)" },
  ".cm-placeholder": { color: "var(--color-fg-muted)" },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "var(--color-accent-soft)" },
  ".cm-line.cm-errorLine": { backgroundColor: "var(--color-danger-soft)" },
  ".cm-gutterElement.cm-errorLine": { color: "var(--color-danger)" },
});

/** Marks changes that came from the `value` prop, so they are not echoed to onChange. */
const external = Annotation.define<boolean>();

const xmlHighlight = HighlightStyle.define([
  { tag: [tags.tagName, tags.angleBracket], color: "var(--color-accent-text)" },
  { tag: tags.attributeName, color: "var(--color-alt)" },
  { tag: [tags.attributeValue, tags.string], color: "var(--color-ok)" },
  { tag: tags.comment, color: "var(--color-fg-muted)", fontStyle: "italic" },
  { tag: tags.invalid, color: "var(--color-danger)" },
]);

const sqlHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.bool, tags.null], color: "var(--color-accent-text)" },
  { tag: tags.string, color: "var(--color-ok)" },
  { tag: tags.number, color: "var(--color-alt)" },
  { tag: tags.comment, color: "var(--color-fg-muted)", fontStyle: "italic" },
]);

const errorLineDecoration = Decoration.line({ class: "cm-errorLine" });
const errorLineMarker = new (class extends GutterMarker {
  elementClass = "cm-errorLine";
})();

function markErrorLine(number: number): Extension {
  const startOf = (state: EditorState) => (number >= 1 && number <= state.doc.lines ? state.doc.line(number).from : null);
  return [
    EditorView.decorations.compute(["doc"], (state) => {
      const from = startOf(state);
      return from === null ? Decoration.none : Decoration.set(errorLineDecoration.range(from));
    }),
    gutterLineClass.compute(["doc"], (state) => {
      const from = startOf(state);
      return from === null ? RangeSet.empty : RangeSet.of(errorLineMarker.range(from));
    }),
  ];
}

function selectionOf(state: EditorState): CodeSelection | null {
  const { from, to, empty } = state.selection.main;
  return empty ? null : { text: state.sliceDoc(from, to), line: state.doc.lineAt(from).number };
}

/**
 * The CodeMirror implementation behind CodeEditor. Load it through CodeEditor,
 * which imports this module only when an editor is first shown.
 *
 * Code editor (CodeMirror 6) for FetchXML, other markup and SQL. Has syntax
 * highlighting, undo history, auto-closing tags, and Tab to indent; Escape
 * then Tab moves focus out of the editor.
 */
export default function CodeMirrorEditor({
  ref,
  value,
  onChange,
  onSubmit,
  language = "xml",
  onSelectionChange,
  suggest,
  suggestingLabel,
  errorLine = null,
  autoFocus = false,
  readOnly = false,
  placeholder,
  "aria-label": ariaLabel,
  lineNumbers: showLineNumbers = true,
  folding = false,
  className,
}: CodeEditorProps) {
  const field = useFieldControl();
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const callbacks = useRef({ onChange, onSubmit, onSelectionChange, suggest });
  callbacks.current = { onChange, onSubmit, onSelectionChange, suggest };
  const config = useRef(new Compartment());

  const configuration: Extension = [
    EditorState.readOnly.of(readOnly),
    showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : [],
    folding ? indentFolding() : [],
    errorLine ? markErrorLine(errorLine) : [],
    readOnly ? [] : highlightActiveLine(),
    placeholder ? placeholderText(placeholder) : [],
    EditorView.contentAttributes.of({
      ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
      ...(field.id ? { id: field.id } : {}),
      ...(field["aria-describedby"] ? { "aria-describedby": field["aria-describedby"] } : {}),
      ...(field["aria-invalid"] ? { "aria-invalid": "true" } : {}),
      ...(readOnly ? { "aria-readonly": "true" } : {}),
    }),
  ];

  useEffect(() => {
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          language === "sql"
            ? [new LanguageSupport(MSSQL.language), syntaxHighlighting(sqlHighlight)]
            : [xml(), syntaxHighlighting(xmlHighlight)],
          editorTheme,
          EditorView.editorAttributes.of((view) => (view.state.selection.main.empty ? null : { class: "cm-hasSelection" })),
          // Before the general keys, so Tab and Enter accept a suggestion while the list is open.
          suggest ? codeSuggestions((...args) => callbacks.current.suggest!(...args), suggestingLabel) : [],
          keymap.of([
            {
              key: "Mod-Enter",
              run: () => {
                if (!callbacks.current.onSubmit) return false;
                callbacks.current.onSubmit();
                return true;
              },
            },
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged || update.selectionSet) {
              callbacks.current.onSelectionChange?.(selectionOf(update.state));
            }
            if (!update.docChanged) return;
            if (update.transactions.some((tr) => tr.annotation(external))) return;
            callbacks.current.onChange?.(update.state.doc.toString());
          }),
          config.current.of(configuration),
        ],
      }),
    });
    viewRef.current = view;
    if (autoFocus) view.focus();
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The view is created once; later prop changes are applied by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => viewRef.current?.focus(),
      goToLine: (number) => {
        const view = viewRef.current;
        if (!view) return;
        const line = view.state.doc.line(Math.min(Math.max(number, 1), view.state.doc.lines));
        view.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: "center" }),
        });
        view.focus();
      },
      append: (text) => {
        const view = viewRef.current;
        if (!view) return;
        const existing = view.state.doc.toString();
        const from = existing.trimEnd().length;
        const gap = from === 0 ? "" : "\n\n";
        // As a document, so that Windows line ends count as the one character they become.
        const added = view.state.toText(gap + text);
        view.dispatch({
          changes: { from, to: existing.length, insert: added },
          selection: { anchor: from + gap.length, head: from + added.length },
          annotations: isolateHistory.of("full"),
          userEvent: "input.paste",
          scrollIntoView: true,
        });
      },
      insertWord: (word, cursorBack = 0) => {
        const view = viewRef.current;
        if (!view) return;
        const { from, to } = view.state.selection.main;
        const before = view.state.sliceDoc(Math.max(0, from - 1), from);
        const after = view.state.sliceDoc(to, to + 1);
        // After "(", "." or a line start the word follows directly.
        const start = before === "" || /[\s(.[]/.test(before) ? "" : " ";
        const end = /[\w[@#]/.test(after) ? " " : "";
        view.dispatch({
          changes: { from, to, insert: start + word + end },
          selection: { anchor: from + start.length + word.length - cursorBack },
          annotations: isolateHistory.of("full"),
          userEvent: "input.paste",
          scrollIntoView: true,
        });
        view.focus();
      },
      replaceAll: (text) => {
        const view = viewRef.current;
        if (!view) return;
        const { doc, selection } = view.state;
        const replacement = view.state.toText(text);
        if (replacement.eq(doc)) return;
        const line = Math.min(doc.lineAt(selection.main.head).number, replacement.lines);
        view.dispatch({
          changes: { from: 0, to: doc.length, insert: replacement },
          selection: { anchor: replacement.line(line).from },
          annotations: isolateHistory.of("full"),
          userEvent: "input.paste",
          scrollIntoView: true,
        });
        view.focus();
      },
    }),
    [],
  );

  // Apply a value set from outside, such as loading a saved query.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        annotations: external.of(true),
      });
    }
  }, [value]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: config.current.reconfigure(configuration) });
    // `configuration` is rebuilt from these inputs on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, placeholder, ariaLabel, showLineNumbers, folding, errorLine, field.id, field["aria-describedby"], field["aria-invalid"]]);

  return (
    <div
      ref={hostRef}
      data-code-editor=""
      className={cn(
        "min-h-0 overflow-hidden rounded-sm border border-line focus-within:border-focus",
        field["aria-invalid"] && "border-danger",
        className,
      )}
    />
  );
}
