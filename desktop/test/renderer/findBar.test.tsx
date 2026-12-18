import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import Layout from "../../src/ui/shell/layout/Layout";
import { TabProvider } from "../../src/ui/shell/tabs/TabContext";
import { PrimaryActionProvider } from "../../src/ui/shared/keyboard";
import { SHELL_SHORTCUT_LIST } from "../../src/ui/shell/keyboard/shellShortcuts";
import { isolateForFind } from "../../src/ui/shell/find/isolateForFind";
import { renderWithProviders } from "../support/render";

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => vi.stubGlobal("ResizeObserver", TestResizeObserver));
afterEach(() => vi.restoreAllMocks());
afterAll(() => vi.unstubAllGlobals());

type FindCall = { text: string; forward: boolean; findNext: boolean };

async function renderShell() {
  const finds: FindCall[] = [];
  const stops: string[] = [];
  let nextId = 0;
  const view = renderWithProviders(
    <PrimaryActionProvider>
      <TabProvider>
        <Layout />
      </TabProvider>
    </PrimaryActionProvider>,
    {
      bridgeOverrides: {
        findInPage: async (text, options) => {
          finds.push({ text, ...options });
          nextId += 1;
          return nextId;
        },
        stopFindInPage: async (action) => {
          stops.push(action);
        },
      },
    },
  );
  await screen.findByRole("navigation", { name: "Tools" });
  const emit = (activeMatchOrdinal: number, matches: number, finalUpdate = true) =>
    act(() => view.bridge.emitFoundInPage({ requestId: nextId, activeMatchOrdinal, matches, finalUpdate }));
  return { ...view, finds, stops, emit };
}

const last = <T,>(items: T[]): T | undefined => items[items.length - 1];
const findInput = () => screen.getByRole("textbox", { name: "Find in tab" });

describe("find in tab", () => {
  it("lists Ctrl+F among the shell shortcuts", () => {
    expect(SHELL_SHORTCUT_LIST).toContainEqual({
      id: "find-in-tab",
      label: "Find in the active tab",
      keys: ["Ctrl+F"],
    });
  });

  it("opens with focus, counts matches, and steps through them", async () => {
    const { finds, emit } = await renderShell();
    expect(screen.queryByRole("search", { name: "Find in tab" })).not.toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    expect(findInput()).toHaveFocus();

    fireEvent.change(findInput(), { target: { value: "account" } });
    await waitFor(() => expect(finds).toEqual([{ text: "account", forward: true, findNext: true }]));
    emit(1, 3);
    expect(screen.getByText("1 of 3")).toBeInTheDocument();

    fireEvent.keyDown(findInput(), { key: "Enter" });
    expect(last(finds)).toEqual({ text: "account", forward: true, findNext: false });
    emit(2, 3);
    expect(screen.getByText("2 of 3")).toBeInTheDocument();

    fireEvent.keyDown(findInput(), { key: "Enter", shiftKey: true });
    expect(last(finds)).toEqual({ text: "account", forward: false, findNext: false });

    fireEvent.keyDown(document.body, { key: "F3" });
    expect(last(finds)).toEqual({ text: "account", forward: true, findNext: false });
    fireEvent.keyDown(document.body, { key: "F3", shiftKey: true });
    expect(last(finds)).toEqual({ text: "account", forward: false, findNext: false });

    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(last(finds)).toEqual({ text: "account", forward: true, findNext: false });
    fireEvent.click(screen.getByRole("button", { name: "Previous match" }));
    expect(last(finds)).toEqual({ text: "account", forward: false, findNext: false });

    emit(0, 0);
    expect(screen.getByText("No results")).toBeInTheDocument();
  });

  it("searches only the active tab by making the rest of the window inert until the result", async () => {
    const { finds, emit } = await renderShell();
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    fireEvent.change(findInput(), { target: { value: "account" } });
    await waitFor(() => expect(finds).toHaveLength(1));

    const strip = screen.getByRole("tablist", { name: "Open tabs" });
    const bar = screen.getByRole("search", { name: "Find in tab", hidden: true });
    const pane = document.querySelector<HTMLElement>('[data-tab-pane="welcome"]')!;
    expect(strip.closest("[inert]")).not.toBeNull();
    expect(bar.closest("[inert]")).not.toBeNull();
    expect(pane.closest("[inert]")).toBeNull();

    emit(1, 2);
    expect(document.querySelector("[inert]")).toBeNull();
    expect(findInput()).toHaveFocus();
  });

  it("selects the text when Ctrl+F is pressed again", async () => {
    await renderShell();
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    fireEvent.change(findInput(), { target: { value: "account" } });
    const input = findInput() as HTMLInputElement;
    input.setSelectionRange(7, 7);
    fireEvent.click(screen.getByRole("tablist", { name: "Open tabs" }));
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    expect(input).toHaveFocus();
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 7]);
  });

  it("closes on Escape and clears the highlights", async () => {
    const { finds, stops, emit } = await renderShell();
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    fireEvent.change(findInput(), { target: { value: "account" } });
    await waitFor(() => expect(finds).toHaveLength(1));
    emit(1, 3);

    fireEvent.keyDown(findInput(), { key: "Escape" });
    expect(screen.queryByRole("search", { name: "Find in tab" })).not.toBeInTheDocument();
    expect(stops).toEqual(["clearSelection"]);
    expect(document.querySelector("[inert]")).toBeNull();
  });

  it("closes from the Close button", async () => {
    const { stops, finds } = await renderShell();
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    fireEvent.change(findInput(), { target: { value: "account" } });
    await waitFor(() => expect(finds).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Close find" }));
    expect(screen.queryByRole("search", { name: "Find in tab" })).not.toBeInTheDocument();
    expect(stops).toEqual(["clearSelection"]);
  });

  it("clears the highlights and the count when the active tab changes", async () => {
    const { finds, stops, emit } = await renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Build, run, and refine FetchXML queries" }));
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    fireEvent.change(findInput(), { target: { value: "account" } });
    await waitFor(() => expect(finds).toHaveLength(1));
    emit(1, 3);
    expect(screen.getByText("1 of 3")).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "Tab", ctrlKey: true });
    expect(stops).toEqual(["clearSelection"]);
    expect(screen.queryByText("1 of 3")).not.toBeInTheDocument();
    // The query stays, and Enter searches the new tab from the top.
    expect(findInput()).toHaveValue("account");
    fireEvent.keyDown(findInput(), { key: "Enter" });
    expect(last(finds)).toEqual({ text: "account", forward: true, findNext: true });

    emit(1, 1);
    fireEvent.keyDown(document.body, { key: "w", ctrlKey: true });
    expect(stops).toEqual(["clearSelection", "clearSelection"]);
    expect(screen.queryByText("1 of 1")).not.toBeInTheDocument();
  });

  it("does not open while an app modal is open", async () => {
    await renderShell();
    fireEvent.keyDown(document.body, { key: ",", code: "Comma", ctrlKey: true });
    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    expect(screen.queryByRole("search", { name: "Find in tab", hidden: true })).not.toBeInTheDocument();
  });
});

describe("isolateForFind", () => {
  it("makes every sibling on the way to the body inert and undoes only its own changes", () => {
    document.body.innerHTML = `
      <div id="chrome">Title</div>
      <div id="root">
        <nav id="sidebar">Tools</nav>
        <main id="main">
          <div id="bar"><input /></div>
          <div id="content"><div id="pane">Account</div><div id="other" inert>Other</div></div>
        </main>
      </div>`;
    const restore = isolateForFind(document.getElementById("pane")!);
    expect(["chrome", "sidebar", "bar", "other"].every((id) => document.getElementById(id)!.hasAttribute("inert"))).toBe(
      true,
    );
    expect(["root", "main", "content", "pane"].some((id) => document.getElementById(id)!.hasAttribute("inert"))).toBe(
      false,
    );

    restore();
    expect(["chrome", "sidebar", "bar"].some((id) => document.getElementById(id)!.hasAttribute("inert"))).toBe(false);
    expect(document.getElementById("other")).toHaveAttribute("inert");
    document.body.innerHTML = "";
  });
});
