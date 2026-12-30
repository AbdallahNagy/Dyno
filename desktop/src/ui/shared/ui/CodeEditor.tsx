import { useEffect, useState, type Ref } from "react";
import { cn } from "./cn";
import { loadedCodeEditor, preloadCodeEditor } from "./loadCodeEditor";

/** One thing the user may insert while typing. */
export interface CodeSuggestion {
  /** What is inserted. */
  text: string;
  /** What the list shows, when it differs from the text. */
  label?: string;
  /** Shown after the label, such as a display name. */
  detail?: string | null;
  /** Shown at the end of the row, such as "Table". */
  kind: string;
}

export interface CodeSuggestions {
  items: CodeSuggestion[];
  /** How many characters before the cursor an accepted suggestion replaces. */
  replaceLength: number;
}

export interface CodeSelection {
  text: string;
  /** The line the selection starts on, counted from 1. */
  line: number;
}

/** What a tool can do to the editor beyond setting its value. */
export interface CodeEditorHandle {
  focus(): void;
  /** Moves the cursor to a line, scrolls to it, and focuses the editor. */
  goToLine(line: number): void;
  /** Adds text at the end after a blank line, and selects it. One undo removes it. */
  append(text: string): void;
  /**
   * Puts a word in place of the selection, or at the cursor, with a space where it would touch another word.
   * `cursorBack` leaves the cursor that many characters before its end.
   */
  insertWord(word: string, cursorBack?: number): void;
  /** Replaces the whole text. One undo brings it back. */
  replaceAll(text: string): void;
}

export interface CodeEditorProps {
  ref?: Ref<CodeEditorHandle>;
  value: string;
  onChange?: (value: string) => void;
  /** Runs on Ctrl+Enter (Cmd+Enter on macOS), for example to execute a query. */
  onSubmit?: () => void;
  /** Fixed while the editor is shown. XML by default. */
  language?: "xml" | "sql";
  /** The selected text, or null when nothing is selected. */
  onSelectionChange?: (selection: CodeSelection | null) => void;
  /**
   * Suggestions for the text before `position`, while typing and on Ctrl+Space. The signal aborts when the text
   * changes. A rejection shows as "Suggestions are unavailable." with the error's message.
   */
  suggest?: (text: string, position: number, signal: AbortSignal) => Promise<CodeSuggestions>;
  /** Shown when suggestions take a moment, such as "Loading tables…". */
  suggestingLabel?: string;
  /** Marks a line that failed, counted from 1. */
  errorLine?: number | null;
  /** Focuses the editor as soon as it is ready. */
  autoFocus?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  "aria-label"?: string;
  lineNumbers?: boolean;
  /** Adds collapse and expand arrows for indented blocks, such as formatted JSON or XML. */
  folding?: boolean;
  className?: string;
}

/**
 * Code editor for FetchXML, other markup and SQL (CodeMirrorEditor.tsx). The
 * CodeMirror code loads on first use; until then a same-sized frame is shown.
 */
export function CodeEditor(props: CodeEditorProps) {
  const [Loaded, setLoaded] = useState(loadedCodeEditor);

  useEffect(() => {
    if (Loaded) return;
    let active = true;
    void preloadCodeEditor().then((component) => {
      if (active) setLoaded(() => component);
    });
    return () => {
      active = false;
    };
  }, [Loaded]);

  if (Loaded) return <Loaded {...props} />;

  // Same frame as the editor, so the layout does not jump when it loads.
  return (
    <div
      aria-busy="true"
      aria-label={props["aria-label"]}
      className={cn("min-h-0 rounded-sm border border-line bg-canvas", props.className)}
    />
  );
}
