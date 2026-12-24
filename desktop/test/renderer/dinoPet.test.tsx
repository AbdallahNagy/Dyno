import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { watchConnection } from "../../src/dino-run/pet/connection";
import { findLedge } from "../../src/dino-run/pet/ledge";
import { ConnectionsProvider } from "../../src/ui/shared/connections";
import ActivityBar from "../../src/ui/shell/layout/ActivityBar";
import { SettingsProvider } from "../../src/ui/shell/settings/SettingsProvider";
import { TabProvider } from "../../src/ui/shell/tabs/TabContext";
import { createFakeDesktopBridge, describedConnection } from "../support/desktopBridge";
import { renderWithProviders } from "../support/render";

function renderSidebar(collapsed: boolean) {
  renderWithProviders(
    <TabProvider>
      <ConnectionsProvider>
        <SettingsProvider>
          <ActivityBar collapsed={collapsed} />
        </SettingsProvider>
      </ConnectionsProvider>
    </TabProvider>,
  );
}

describe("where the dino lives", () => {
  it("is the top of the connection footer in the open sidebar", async () => {
    renderSidebar(false);
    const footer = (await screen.findByRole("button", { name: "Not connected" })).parentElement as HTMLElement;
    footer.getBoundingClientRect = () => new DOMRect(0, 700, 180, 40);
    screen.getByRole("navigation", { name: "Tools" }).getBoundingClientRect = () => new DOMRect(0, 32, 220, 708);

    expect(findLedge()).toEqual({ y: 700, left: 0, right: 220 });
  });

  it("is nowhere when the sidebar is collapsed to icons", async () => {
    renderSidebar(true);
    await screen.findByRole("button", { name: "Not connected" });

    expect(findLedge()).toBeNull();
  });
});

describe("what the dino knows of the connection", () => {
  it("only whether there is one and whether it is production", async () => {
    const bridge = createFakeDesktopBridge({
      listConnections: async () => [
        describedConnection("dev", "Contoso", "Dev", "https://contoso-dev.crm4.dynamics.com"),
        describedConnection("prod", "Contoso", "Production", "https://contoso.crm4.dynamics.com"),
      ],
      getActiveConnectionId: async () => "dev",
    });
    const onChange = vi.fn();
    watchConnection(bridge, onChange);
    await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith("normal", "dev"));

    bridge.emitConnectionStatusUpdate("prod");
    expect(onChange).toHaveBeenLastCalledWith("production", "prod");
    bridge.emitConnectionStatusUpdate(null);
    expect(onChange).toHaveBeenLastCalledWith("none", null);
  });
});
