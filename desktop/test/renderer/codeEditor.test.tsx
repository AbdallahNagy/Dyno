import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { CodeEditor, type CodeEditorHandle, type CodeSuggestions } from "../../src/ui/shared/ui";
import {
  codeEditorValue,
  selectedInCodeEditor,
  selectInCodeEditor,
  setCodeEditorValue,
  typeInCodeEditor,
  undoInCodeEditor,
} from "../support/codeEditor";

describe("CodeEditor", () => {
  it("is a labelled textbox that reports edits", () => {
    const onChange = vi.fn();
    render(<CodeEditor aria-label="FetchXML" value="<fetch />" onChange={onChange} />);

    const editor = screen.getByRole("textbox", { name: "FetchXML" });
    expect(codeEditorValue(editor)).toBe("<fetch />");

    setCodeEditorValue(editor, "<fetch top='5' />");
    expect(onChange).toHaveBeenLastCalledWith("<fetch top='5' />");
  });

  it("applies a new value from props without echoing it to onChange", () => {
    const onChange = vi.fn();
    const { rerender } = render(<CodeEditor aria-label="FetchXML" value="a" onChange={onChange} />);
    rerender(<CodeEditor aria-label="FetchXML" value="b" onChange={onChange} />);

    expect(codeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }))).toBe("b");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("stays in sync with controlled state", () => {
    function Harness() {
      const [value, setValue] = useState("");
      return (
        <>
          <CodeEditor aria-label="FetchXML" value={value} onChange={setValue} />
          <output>{value}</output>
        </>
      );
    }
    render(<Harness />);
    setCodeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }), "<fetch>");
    expect(screen.getByRole("status")).toHaveTextContent("<fetch>");
  });

  it("marks a read-only editor", () => {
    render(<CodeEditor aria-label="Generated FetchXML" value="<fetch />" readOnly />);
    expect(screen.getByRole("textbox", { name: "Generated FetchXML" })).toHaveAttribute(
      "aria-readonly",
      "true",
    );
  });
});

describe("CodeEditor loading", () => {
  it("shows a busy frame until the editor code loads, then the editor", async () => {
    vi.resetModules();
    const { CodeEditor: FreshCodeEditor } = await import("../../src/ui/shared/ui/CodeEditor");
    render(<FreshCodeEditor aria-label="FetchXML" value="<fetch />" className="h-32" />);

    const frame = screen.getByLabelText("FetchXML");
    expect(frame).toHaveAttribute("aria-busy", "true");
    expect(frame).toHaveClass("h-32");

    await waitFor(() =>
      expect(codeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }))).toBe("<fetch />"),
    );
    expect(screen.queryByLabelText("FetchXML", { selector: "[aria-busy]" })).not.toBeInTheDocument();
  });

  it("shows collapse arrows only when folding is on", async () => {
    const value = "{\n  \"a\": 1\n}";
    const { container, rerender } = render(<CodeEditor aria-label="JSON" value={value} readOnly />);
    await screen.findByRole("textbox", { name: "JSON" });
    expect(container.querySelector(".cm-foldGutter")).toBeNull();

    rerender(<CodeEditor aria-label="JSON" value={value} readOnly folding />);
    await waitFor(() => expect(container.querySelector(".cm-foldGutter")).not.toBeNull());
  });
});

describe("CodeEditor for SQL", () => {
  const sql = () => screen.getByRole("textbox", { name: "SQL" });

  it("colors SQL with the theme tokens, and leaves XML as it was", async () => {
    const { container } = render(<CodeEditor aria-label="SQL" language="sql" value="SELECT 'x', 1 -- note" />);
    const styled = (text: string) => [...container.querySelectorAll("span")].find((span) => span.textContent === text);
    // On a busy computer the editor colors the rest of the text a moment later.
    await waitFor(() => expect(new Set(["SELECT", "'x'", "1", "-- note"].map((text) => styled(text)?.className)).size).toBe(4));
    expect(styled("SELECT")?.className).toBeTruthy();

    render(<CodeEditor aria-label="XML" value="SELECT 1" />);
    expect(screen.getByRole("textbox", { name: "XML" }).querySelector("span")).toBeNull();
  });

  it("reports the selected text with the line it starts on", () => {
    const onSelectionChange = vi.fn();
    render(<CodeEditor aria-label="SQL" language="sql" value={"SELECT 1\nSELECT 2"} onSelectionChange={onSelectionChange} />);

    selectInCodeEditor(sql(), 9, 17);
    expect(onSelectionChange).toHaveBeenLastCalledWith({ text: "SELECT 2", line: 2 });

    selectInCodeEditor(sql(), 3, 3);
    expect(onSelectionChange).toHaveBeenLastCalledWith(null);
  });

  it("marks the line that failed", () => {
    const { container, rerender } = render(<CodeEditor aria-label="SQL" language="sql" value={"a\nb"} errorLine={2} />);
    expect(container.querySelector(".cm-line.cm-errorLine")).toHaveTextContent("b");

    rerender(<CodeEditor aria-label="SQL" language="sql" value={"a\nb"} errorLine={null} />);
    expect(container.querySelector(".cm-errorLine")).toBeNull();
  });

  it("goes to a line, and adds text that one undo removes", () => {
    const ref = createRef<CodeEditorHandle>();
    render(<CodeEditor ref={ref} aria-label="SQL" language="sql" value={"SELECT 1\n"} autoFocus />);
    expect(sql()).toHaveFocus();

    act(() => ref.current!.append("SELECT 2\r\nFROM x"));
    expect(codeEditorValue(sql())).toBe("SELECT 1\n\nSELECT 2\nFROM x");
    expect(selectedInCodeEditor(sql())).toBe("SELECT 2\nFROM x");

    undoInCodeEditor(sql());
    expect(codeEditorValue(sql())).toBe("SELECT 1\n");

    act(() => ref.current!.goToLine(99));
    typeInCodeEditor(sql(), "x");
    expect(codeEditorValue(sql())).toBe("SELECT 1\nx");
  });

  it("inserts a word with spaces where it would touch another, and replaces the text in one step", () => {
    const ref = createRef<CodeEditorHandle>();
    render(<CodeEditor ref={ref} aria-label="SQL" language="sql" value="SELECT a.x,y" />);

    selectInCodeEditor(sql(), 9, 10);
    act(() => ref.current!.insertWord("name"));
    expect(codeEditorValue(sql())).toBe("SELECT a.name,y");
    expect(sql()).toHaveFocus();
    selectInCodeEditor(sql(), 14, 14);
    act(() => ref.current!.insertWord("f()", 1));
    expect(codeEditorValue(sql())).toBe("SELECT a.name, f() y");
    typeInCodeEditor(sql(), "7");
    expect(codeEditorValue(sql())).toBe("SELECT a.name, f(7) y");

    act(() => ref.current!.replaceAll("SELECT\r\n1"));
    expect(codeEditorValue(sql())).toBe("SELECT\n1");
    undoInCodeEditor(sql());
    expect(codeEditorValue(sql())).toBe("SELECT a.name, f(7) y");
  });

  it("suggests while typing and inserts the choice", async () => {
    const suggest = vi.fn(async (): Promise<CodeSuggestions> => ({
      items: [
        { text: "account", detail: "Account", kind: "Table" },
        { text: "[order]", label: "order", detail: "Order", kind: "Table" },
      ],
      replaceLength: 3,
    }));
    render(<CodeEditor aria-label="SQL" language="sql" value="" suggest={suggest} />);

    typeInCodeEditor(sql(), "SELECT * FROM ");
    typeInCodeEditor(sql(), "acc");

    const list = await screen.findByRole("listbox");
    expect(list).toHaveTextContent("accountAccountTable");
    expect(list).toHaveTextContent("orderOrderTable");
    expect(suggest).toHaveBeenCalledTimes(1);
    expect(suggest).toHaveBeenLastCalledWith("SELECT * FROM acc", 17, expect.any(AbortSignal));

    // The list ignores keys for a moment, so a key meant for the text does not pick something.
    await new Promise((resolve) => setTimeout(resolve, 100));
    fireEvent.keyDown(sql(), { key: "Tab" });
    expect(codeEditorValue(sql())).toBe("SELECT * FROM account");
  });

  it("does not offer only what is already typed", async () => {
    const suggest = vi.fn(async (): Promise<CodeSuggestions> => ({ items: [{ text: "account", kind: "Table" }], replaceLength: 7 }));
    render(<CodeEditor aria-label="SQL" language="sql" value="" suggest={suggest} />);

    typeInCodeEditor(sql(), "SELECT * FROM account");
    await waitFor(() => expect(suggest).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("closes the suggestions when the text is submitted", async () => {
    const suggest = async (): Promise<CodeSuggestions> => ({ items: [{ text: "account", kind: "Table" }], replaceLength: 3 });
    const onSubmit = vi.fn();
    render(<CodeEditor aria-label="SQL" language="sql" value="" suggest={suggest} onSubmit={onSubmit} />);

    typeInCodeEditor(sql(), "SELECT * FROM acc");
    await screen.findByRole("listbox");
    fireEvent.keyDown(sql(), { key: "Enter", ctrlKey: true });

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(codeEditorValue(sql())).toBe("SELECT * FROM acc");
  });

  it("says when suggestions are loading or unavailable", async () => {
    let fail: (error: Error) => void = () => undefined;
    const suggest = () => new Promise<CodeSuggestions>((_, reject) => (fail = reject));
    const { container } = render(
      <CodeEditor aria-label="SQL" language="sql" value="" suggest={suggest} suggestingLabel="Loading tables…" />,
    );
    const status = () => container.ownerDocument.querySelector(".cm-suggestionStatus");

    typeInCodeEditor(sql(), "SELECT * FROM acc");
    await waitFor(() => expect(status()).toHaveTextContent("Loading tables…"));

    act(() => fail(new Error("Offline")));
    await waitFor(() => expect(status()).toHaveTextContent("Suggestions are unavailable.Offline"));

    fireEvent.keyDown(sql(), { key: "Escape" });
    expect(status()).toBeNull();
  });
});
