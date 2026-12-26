import { act, fireEvent, screen } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import Layout from "../../src/ui/shell/layout/Layout";
import { TabProvider } from "../../src/ui/shell/tabs/TabContext";
import { useTabs } from "../../src/ui/shell/tabs/useTabs";
import { legacyConnection, type DesktopBridgeOverrides } from "../support/desktopBridge";
import { renderWithProviders } from "../support/render";

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function CloseAllTabs() {
  const { closeAllTabs } = useTabs();

  return (
    <button type="button" onClick={closeAllTabs}>
      Close all tabs
    </button>
  );
}

describe("empty workspace", () => {
  beforeAll(() => vi.stubGlobal("ResizeObserver", TestResizeObserver));
  afterAll(() => vi.unstubAllGlobals());

  async function renderShell(bridgeOverrides?: DesktopBridgeOverrides) {
    renderWithProviders(
      <TabProvider>
        <CloseAllTabs />
        <Layout />
      </TabProvider>,
      { bridgeOverrides },
    );
    // Let the saved connections load.
    await act(async () => undefined);
  }

  const row = (name: string) =>
    Array.from(screen.getByRole("group", { name: "Shortcuts" }).querySelectorAll("button")).find(
      (button) => button.firstElementChild?.textContent === name,
    ) as HTMLButtonElement;

  it("is what the app starts with, and what closing the last tab returns to", async () => {
    await renderShell();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(row("Search tools")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Build, run, and refine FetchXML queries" }));
    expect(screen.getByRole("tab", { name: "FetchXML Builder" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Shortcuts" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close all tabs" }));
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(row("Search tools")).toBeInTheDocument();
  });

  it("lists shortcuts and their keys", async () => {
    await renderShell();
    expect(row("Search tools")).toHaveTextContent("Ctrl+P");
    expect(row("Hide sidebar")).toHaveTextContent("Ctrl+B");
    expect(row("Open settings")).toHaveTextContent("Ctrl+,");
    expect(screen.getByRole("button", { name: "Search tools" })).toHaveAttribute("aria-keyshortcuts", "Control+P");
  });

  it("opens the command palette", async () => {
    await renderShell();
    fireEvent.click(row("Search tools"));
    expect(screen.getByRole("dialog", { name: "Open tool" })).toBeInTheDocument();
  });

  it("hides and shows the sidebar, and names what the next click does", async () => {
    await renderShell();
    expect(screen.getByRole("searchbox", { name: "Search tools" })).toBeInTheDocument();

    fireEvent.click(row("Hide sidebar"));
    expect(screen.queryByRole("searchbox", { name: "Search tools" })).not.toBeInTheDocument();

    fireEvent.click(row("Show sidebar"));
    expect(screen.getByRole("searchbox", { name: "Search tools" })).toBeInTheDocument();
    expect(row("Hide sidebar")).toBeInTheDocument();
  });

  it("offers to add a connection only when none is saved", async () => {
    const createConnectionWindow = vi.fn(async () => undefined);
    await renderShell({ createConnectionWindow });
    fireEvent.click(row("Add connection"));
    expect(createConnectionWindow).toHaveBeenCalledOnce();
  });

  it("does not offer to add a connection once one is saved", async () => {
    await renderShell({ listConnections: async () => [legacyConnection("Dev", "https://dev.crm.dynamics.com")] });
    expect(row("Add connection")).toBeUndefined();
    expect(row("Search tools")).toBeInTheDocument();
  });

  it("does not offer to add a connection while the saved ones load", async () => {
    await renderShell({ listConnections: () => new Promise(() => undefined) });
    expect(row("Add connection")).toBeUndefined();
  });

  it("opens Settings", async () => {
    await renderShell();
    fireEvent.click(row("Open settings"));
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
  });
});
