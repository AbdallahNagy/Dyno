import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ConnectionWindow from "../../src/ui/shell/connection-windows/ConnectionWindow";
import { createFakeDesktopBridge, installDesktopBridge } from "../support/desktopBridge";

describe("Add connection from a dyno:// link", () => {
  it("fills in the server URL it was opened with, and a later one", async () => {
    let announce: (serverUrl: string) => void = () => undefined;
    installDesktopBridge(
      createFakeDesktopBridge({
        takeAddConnectionPrefill: async () => "https://contoso.crm.dynamics.com",
        onAddConnectionPrefill: (callback) => {
          announce = callback;
          return () => undefined;
        },
      }),
    );
    render(<ConnectionWindow />);

    const input = screen.getByRole("textbox", { name: /Server URL/ });
    expect(await screen.findByDisplayValue("https://contoso.crm.dynamics.com")).toBe(input);

    act(() => announce("https://fabrikam.crm.dynamics.com"));
    expect(input).toHaveValue("https://fabrikam.crm.dynamics.com");
  });
});
