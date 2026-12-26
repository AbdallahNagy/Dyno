import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Layout from "../../src/ui/shell/layout/Layout";
import { TabProvider } from "../../src/ui/shell/tabs/TabContext";
import { PrimaryActionProvider } from "../../src/ui/shared/keyboard";
import { SHELL_SHORTCUT_LIST } from "../../src/ui/shell/keyboard/shellShortcuts";
import { FIND_ACTIVE_HIGHLIGHT, FIND_HIGHLIGHT, findMatches } from "../../src/ui/shell/find/findMatches";
import { renderWithProviders } from "../support/render";

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

class TestHighlight {
  readonly ranges: Range[];
  priority = 0;
  constructor(...ranges: Range[]) {
    this.ranges = ranges;
  }
}

const highlights = new Map<string, TestHighlight>();

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  vi.stubGlobal("Highlight", TestHighlight);
  vi.stubGlobal("CSS", { highlights });
});
beforeEach(() => highlights.clear());
afterEach(() => vi.restoreAllMocks());
afterAll(() => vi.unstubAllGlobals());

async function renderShell() {
  const view = renderWithProviders(
    <PrimaryActionProvider>
      <TabProvider>
        <Layout />
      </TabProvider>
    </PrimaryActionProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /^Browse every table/ }));
  return view;
}

const firstPane = () => document.querySelector<HTMLElement>('[data-tab-pane^="attribute-explorer"]')!;
const findInput = () => screen.getByRole("textbox", { name: "Find in tab" }) as HTMLInputElement;
const status = () => within(screen.getByRole("search", { name: "Find in tab" })).getByRole("status");
const activeText = () => highlights.get(FIND_ACTIVE_HIGHLIGHT)?.ranges[0]?.startContainer.parentElement?.id;

/** Adds three matches for "zebra" to the first tab. */
function addZebras(pane = firstPane()) {
  const block = document.createElement("div");
  block.innerHTML = `<p id="z1">Zebra crossing</p><p id="z2">zebra</p><p id="z3">ZEBRA</p>`;
  pane.appendChild(block);
  return block;
}

async function openAndType(text: string) {
  fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
  fireEvent.change(findInput(), { target: { value: text } });
}

describe("find in tab", () => {
  it("lists Ctrl+F among the shell shortcuts", () => {
    expect(SHELL_SHORTCUT_LIST).toContainEqual({
      id: "find-in-tab",
      label: "Find in the active tab",
      keys: ["Ctrl+F"],
    });
  });

  it("opens with focus, counts matches, and steps through them", async () => {
    await renderShell();
    addZebras();
    expect(screen.queryByRole("search", { name: "Find in tab" })).not.toBeInTheDocument();

    await openAndType("zebra");
    expect(await screen.findByText("1 of 3")).toBeInTheDocument();
    expect(highlights.get(FIND_HIGHLIGHT)?.ranges).toHaveLength(3);
    expect(activeText()).toBe("z1");

    fireEvent.keyDown(findInput(), { key: "Enter" });
    expect(status()).toHaveTextContent("2 of 3");
    expect(activeText()).toBe("z2");

    fireEvent.keyDown(findInput(), { key: "Enter", shiftKey: true });
    fireEvent.keyDown(findInput(), { key: "Enter", shiftKey: true });
    expect(status()).toHaveTextContent("3 of 3");

    fireEvent.keyDown(document.body, { key: "F3" });
    expect(status()).toHaveTextContent("1 of 3");
    fireEvent.keyDown(document.body, { key: "F3", shiftKey: true });
    expect(status()).toHaveTextContent("3 of 3");

    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(status()).toHaveTextContent("1 of 3");
    fireEvent.click(screen.getByRole("button", { name: "Previous match" }));
    expect(status()).toHaveTextContent("3 of 3");

    fireEvent.change(findInput(), { target: { value: "zebra-not-here" } });
    expect(await screen.findByText("No results")).toBeInTheDocument();
    expect(highlights.size).toBe(0);
  });

  it("keeps focus and the typed text in the input while it searches", async () => {
    await renderShell();
    addZebras();
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    for (const value of ["z", "ze", "zeb", "zebr", "zebra"]) {
      fireEvent.change(findInput(), { target: { value } });
      expect(findInput()).toHaveFocus();
    }
    expect(await screen.findByText("1 of 3")).toBeInTheDocument();
    expect(findInput()).toHaveFocus();
    expect(findInput()).toHaveValue("zebra");
    expect(document.querySelector("[inert]")).toBeNull();
  });

  it("keeps focus in the input when the Clear button empties it", async () => {
    await renderShell();
    addZebras();
    await openAndType("zebra");
    expect(await screen.findByText("1 of 3")).toBeInTheDocument();

    const clearButton = screen.getByRole("button", { name: "Clear search" });
    // A mouse press on the button must not take focus from the input.
    expect(fireEvent.mouseDown(clearButton)).toBe(false);
    fireEvent.click(clearButton);
    expect(findInput()).toHaveValue("");
    expect(findInput()).toHaveFocus();
    expect(highlights.size).toBe(0);
  });

  it("follows content that changes while the bar is open", async () => {
    await renderShell();
    const block = addZebras();
    await openAndType("zebra");
    expect(await screen.findByText("1 of 3")).toBeInTheDocument();

    act(() => {
      block.insertAdjacentHTML("beforeend", "<p>zebra again</p>");
    });
    expect(await screen.findByText("1 of 4")).toBeInTheDocument();
  });

  it("selects the text when Ctrl+F is pressed again", async () => {
    await renderShell();
    await openAndType("account");
    const input = findInput();
    input.setSelectionRange(7, 7);
    fireEvent.click(screen.getByRole("tablist", { name: "Open tabs" }));
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    expect(input).toHaveFocus();
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 7]);
  });

  it("closes on Escape and clears the highlights", async () => {
    await renderShell();
    addZebras();
    await openAndType("zebra");
    expect(await screen.findByText("1 of 3")).toBeInTheDocument();

    fireEvent.keyDown(findInput(), { key: "Escape" });
    expect(screen.queryByRole("search", { name: "Find in tab" })).not.toBeInTheDocument();
    expect(highlights.size).toBe(0);
  });

  it("closes from the Close button", async () => {
    await renderShell();
    addZebras();
    await openAndType("zebra");
    expect(await screen.findByText("1 of 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close find" }));
    expect(screen.queryByRole("search", { name: "Find in tab" })).not.toBeInTheDocument();
    expect(highlights.size).toBe(0);
  });

  it("searches the new active tab when the tab changes", async () => {
    await renderShell();
    addZebras();
    await openAndType("zebra");
    expect(await screen.findByText("1 of 3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Build, run, and refine FetchXML queries" }));
    expect(await screen.findByText("No results")).toBeInTheDocument();
    expect(findInput()).toHaveValue("zebra");

    fireEvent.keyDown(document.body, { key: "w", ctrlKey: true });
    expect(await screen.findByText("1 of 3")).toBeInTheDocument();
  });

  it("does not open while an app modal is open", async () => {
    await renderShell();
    fireEvent.keyDown(document.body, { key: ",", code: "Comma", ctrlKey: true });
    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    expect(screen.queryByRole("search", { name: "Find in tab", hidden: true })).not.toBeInTheDocument();
  });
});

describe("findMatches", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("finds every case-insensitive match in visible text only", () => {
    document.body.innerHTML = `
      <div id="scope">
        <p id="a">Account, account</p>
        <p id="hidden">account</p>
        <textarea>account</textarea>
        <input value="account" />
        <p>acc<b>ount</b></p>
      </div>
      <p>account outside</p>`;
    const hidden = document.getElementById("hidden")!;
    const original = Element.prototype.checkVisibility;
    Element.prototype.checkVisibility = function (this: Element) {
      return this !== hidden;
    };

    const ranges = findMatches(document.getElementById("scope")!, "ACCOUNT");
    Element.prototype.checkVisibility = original;
    expect(ranges.map((range) => [range.startContainer.parentElement?.id, range.startOffset])).toEqual([
      ["a", 0],
      ["a", 9],
    ]);
    expect(findMatches(document.getElementById("scope")!, "")).toEqual([]);
  });
});
