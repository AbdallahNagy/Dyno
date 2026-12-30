import { act } from "@testing-library/react";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";

/**
 * CodeEditor renders CodeMirror, which is contenteditable rather than a
 * <textarea>, so fireEvent.change does not apply. These helpers read and
 * replace its text the way a user edit would.
 */
function viewFor(element: HTMLElement): EditorView {
  const view = EditorView.findFromDOM(element);
  if (!view) throw new Error("Element is not inside a CodeEditor.");
  return view;
}

export function codeEditorValue(element: HTMLElement): string {
  return viewFor(element).state.doc.toString();
}

export function setCodeEditorValue(element: HTMLElement, value: string): void {
  const view = viewFor(element);
  act(() => {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      userEvent: "input",
    });
  });
}

/** Types at the cursor, the way a key press does, so suggestions open. */
export function typeInCodeEditor(element: HTMLElement, text: string): void {
  const view = viewFor(element);
  act(() => {
    view.focus();
    view.dispatch({ ...view.state.replaceSelection(text), userEvent: "input.type" });
  });
}

export function selectInCodeEditor(element: HTMLElement, from: number, to: number): void {
  const view = viewFor(element);
  act(() => view.dispatch({ selection: { anchor: from, head: to } }));
}

export function selectedInCodeEditor(element: HTMLElement): string {
  const { state } = viewFor(element);
  return state.sliceDoc(state.selection.main.from, state.selection.main.to);
}

export function undoInCodeEditor(element: HTMLElement): void {
  act(() => void undo(viewFor(element)));
}
