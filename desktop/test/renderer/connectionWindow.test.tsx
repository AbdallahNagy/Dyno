import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DesktopBridge } from "../../src/ui/platform/desktopBridge";
import ConnectionWindow from "../../src/ui/shell/connection-windows/ConnectionWindow";
import { createFakeDesktopBridge, installDesktopBridge } from "../support/desktopBridge";

const DOMAIN_ERROR = "Enter the domain, or sign in as DOMAIN\\user or user@domain.";

function setup(prefill: string | null = null) {
  const saveConnectionData = vi.fn<DesktopBridge["saveConnectionData"]>(async () => ({ success: true }));
  installDesktopBridge(createFakeDesktopBridge({ saveConnectionData, takeAddConnectionPrefill: async () => prefill }));
  render(<ConnectionWindow />);
  return saveConnectionData;
}

const field = (label: string) => screen.getByLabelText(label);
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
const connect = () => fireEvent.click(screen.getByRole("button", { name: "Connect" }));

describe("Add connection required fields", () => {
  it.each(["", "   "])("blocks Connect when the server URL is %j", (serverUrl) => {
    const save = setup();
    type("Server URL", serverUrl);
    expect(field("Server URL")).not.toHaveAttribute("aria-invalid", "true");

    connect();

    expect(field("Server URL")).toHaveAccessibleDescription("Enter the server URL.");
    expect(field("Server URL")).toHaveAttribute("aria-invalid", "true");
    expect(save).not.toHaveBeenCalled();
    // Still ready to try again, not stuck on "Authenticating…".
    expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();
  });

  it("connects online with only a server URL, once its error has cleared", async () => {
    const save = setup();
    connect();
    type("Server URL", "contoso.crm.dynamics.com");
    expect(screen.queryByText("Enter the server URL.")).not.toBeInTheDocument();
    expect(field("Server URL")).not.toHaveAttribute("aria-invalid", "true");

    connect();
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({ crmType: "online", serverUrl: "contoso.crm.dynamics.com" }),
    );
  });

  it("shows an error under each empty on-premises field only after Connect", () => {
    const save = setup();
    choose("On-Premise");
    type("Server URL", "https://crm.contoso.local/Org");
    expect(screen.queryByText(/^Enter the/)).not.toBeInTheDocument();

    connect();

    expect(field("Username / Email")).toHaveAccessibleDescription("Enter the username or email.");
    expect(field("Password")).toHaveAccessibleDescription("Enter the password.");
    expect(save).not.toHaveBeenCalled();

    type("Username / Email", "user@contoso.com");
    expect(screen.queryByText("Enter the username or email.")).not.toBeInTheDocument();
    expect(screen.getByText("Enter the password.")).toBeInTheDocument();
    connect();
    expect(save).not.toHaveBeenCalled();
  });

  it("needs a domain for a plain username", async () => {
    const save = setup();
    choose("On-Premise");
    type("Server URL", "https://crm.contoso.local/Org");
    type("Username / Email", "user");
    type("Password", "pass");
    connect();
    expect(field("Domain")).toHaveAccessibleDescription(DOMAIN_ERROR);
    expect(save).not.toHaveBeenCalled();

    type("Domain", "CONTOSO");
    expect(screen.queryByText(DOMAIN_ERROR)).not.toBeInTheDocument();
    connect();
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ username: "user", domain: "CONTOSO" })));
  });

  it.each(["CONTOSO\\user", "user@contoso.com"])("connects as %s with an empty domain", async (username) => {
    const save = setup();
    choose("On-Premise");
    type("Server URL", "https://crm.contoso.local/Org");
    type("Username / Email", username);
    type("Password", " pass ");
    connect();
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        crmType: "onpremise",
        serverUrl: "https://crm.contoso.local/Org",
        authMode: "ad",
        username,
        password: " pass ",
        domain: "",
      }),
    );
  });

  it("drops the on-premises errors when switching back to Online", async () => {
    const save = setup();
    choose("On-Premise");
    type("Server URL", "contoso.crm.dynamics.com");
    connect();
    expect(screen.getByText("Enter the password.")).toBeInTheDocument();

    choose("Online");
    expect(screen.queryByText(/^Enter the/)).not.toBeInTheDocument();
    connect();
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  });

  it("counts a server URL from a dyno:// link as filled", async () => {
    const save = setup("https://contoso.crm.dynamics.com");
    await screen.findByDisplayValue("https://contoso.crm.dynamics.com");
    connect();
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({ crmType: "online", serverUrl: "https://contoso.crm.dynamics.com" }),
    );
  });
});
