import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import TitleBar from "../../src/ui/shell/layout/TitleBar";
import { SHELL_SHORTCUT_LIST } from "../../src/ui/shell/keyboard/shellShortcuts";
import { renderWithProviders } from "../support/render";

const commandPaletteShortcut =
  SHELL_SHORTCUT_LIST.find((entry) => entry.id === "toggle-quick-open")?.keys[0] ?? "";

describe("title bar", () => {
  it("puts File, Edit, View, Help on the same row as the window controls", async () => {
    const popupAppMenu = vi.fn(async () => undefined);
    const minimizeWindow = vi.fn(async () => undefined);
    const toggleMaximizeWindow = vi.fn(async () => undefined);
    const closeWindow = vi.fn(async () => undefined);
    const onToggleSidebar = vi.fn();

    renderWithProviders(
      <TitleBar
        sidebarVisible
        onToggleSidebar={onToggleSidebar}
        onOpenCommandPalette={() => undefined}
      />,
      {
        bridgeOverrides: {
          popupAppMenu,
          minimizeWindow,
          toggleMaximizeWindow,
          closeWindow,
        },
      },
    );

    const titleBar = await screen.findByTestId("title-bar");
    const mark = screen.getByRole("img", { name: "Dyno" });
    const file = screen.getByRole("button", { name: "File" });
    const edit = screen.getByRole("button", { name: "Edit" });
    const view = screen.getByRole("button", { name: "View" });
    const help = screen.getByRole("button", { name: "Help" });
    const minimize = screen.getByRole("button", { name: "Minimize" });
    const maximize = screen.getByRole("button", { name: "Maximize" });
    const close = screen.getByRole("button", { name: "Close" });

    expect(titleBar).toContainElement(mark);
    expect(titleBar).toContainElement(file);
    expect(
      mark.compareDocumentPosition(file) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(titleBar).toContainElement(edit);
    expect(titleBar).toContainElement(view);
    expect(titleBar).toContainElement(help);
    expect(titleBar).toContainElement(minimize);
    expect(titleBar).toContainElement(maximize);
    expect(titleBar).toContainElement(close);
    expect(
      file.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    fireEvent.click(file);
    expect(popupAppMenu).toHaveBeenCalledWith("file", expect.any(Number), expect.any(Number));

    fireEvent.click(screen.getByRole("button", { name: "Hide sidebar" }));
    expect(onToggleSidebar).toHaveBeenCalledTimes(1);

    // Window controls keep the arrow cursor; other buttons show the hand.
    for (const control of [minimize, maximize, close]) expect(control).toHaveClass("cursor-default");
    expect(file).not.toHaveClass("cursor-default");

    fireEvent.click(minimize);
    fireEvent.click(maximize);
    fireEvent.click(close);
    expect(minimizeWindow).toHaveBeenCalledTimes(1);
    expect(toggleMaximizeWindow).toHaveBeenCalledTimes(1);
    expect(closeWindow).toHaveBeenCalledTimes(1);
  });

  it("shows Restore after the window reports it is maximized", async () => {
    const { bridge } = renderWithProviders(
      <TitleBar
        sidebarVisible={false}
        onToggleSidebar={() => undefined}
        onOpenCommandPalette={() => undefined}
      />,
      {
        bridgeOverrides: {
          isWindowMaximized: async () => true,
        },
      },
    );

    expect(await screen.findByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show sidebar" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    act(() => {
      bridge.emitWindowMaximizedChanged(false);
    });
    expect(screen.getByRole("button", { name: "Maximize" })).toBeInTheDocument();
  });

  it("opens the command palette from the centered Dyno label", async () => {
    const onOpenCommandPalette = vi.fn();
    const toggleMaximizeWindow = vi.fn(async () => undefined);

    renderWithProviders(
      <TitleBar
        sidebarVisible
        onToggleSidebar={() => undefined}
        onOpenCommandPalette={onOpenCommandPalette}
      />,
      {
        bridgeOverrides: {
          toggleMaximizeWindow,
        },
      },
    );

    const titleBar = await screen.findByTestId("title-bar");
    const label = screen.getByRole("button", { name: "Open command palette" });

    expect(titleBar).toHaveClass("app-drag", "relative");
    expect(label).toHaveTextContent("Dyno");
    expect(label).toHaveClass("app-no-drag", "absolute", "left-1/2", "-translate-x-1/2", "cursor-pointer");
    expect(label).toHaveAttribute("title", `Open command palette (${commandPaletteShortcut})`);
    expect(titleBar).toContainElement(label);

    fireEvent.click(label);
    expect(onOpenCommandPalette).toHaveBeenCalledTimes(1);

    fireEvent.doubleClick(label);
    expect(toggleMaximizeWindow).not.toHaveBeenCalled();
  });
});
