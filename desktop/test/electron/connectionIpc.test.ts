import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  acquireTokenInteractive: vi.fn(),
  validateDataverseConnection: vi.fn(),
  validateOnPremisesConnection: vi.fn(),
}));

vi.mock("electron", () => ({
  BrowserWindow: { fromWebContents: () => null, getAllWindows: () => [] },
}));
vi.mock("../../src/electron/auth.js", () => ({
  acquireTokenForAudience: vi.fn(),
  acquireTokenInteractive: mocks.acquireTokenInteractive,
  acquireTokenSilentOrInteractive: vi.fn(),
  getAccountByHomeId: vi.fn(),
  removeAccount: vi.fn(),
}));
vi.mock("../../src/electron/connectionValidation.js", () => ({
  registerOnPremisesConnection: vi.fn(),
  unregisterOnPremisesConnection: vi.fn(),
  validateDataverseConnection: mocks.validateDataverseConnection,
  validateOnPremisesConnection: mocks.validateOnPremisesConnection,
}));
vi.mock("../../src/electron/secureCredentials.js", () => ({
  encryptCredential: (value: string) => `encrypted:${value}`,
  decryptCredential: (value: string) => value,
}));

import { registerConnectionIpc } from "../../src/electron/connectionIpc";

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;

function setup() {
  const handlers = new Map<string, Handler>();
  const openWindow = vi.fn(() => ({ on: vi.fn(), isDestroyed: () => false }));
  registerConnectionIpc({
    ipcMain: { handle: (channel: string, handler: Handler) => void handlers.set(channel, handler) },
    sidecar: { baseUrl: "http://127.0.0.1:5000", secret: "secret" },
    openWindow,
  } as never);
  return { save: (data: unknown) => handlers.get("save-connection-data")!({ sender: {} }, data), openWindow };
}

const onPremises = {
  crmType: "onpremise",
  serverUrl: "https://crm.contoso.local/Org",
  authMode: "ad",
  username: "CONTOSO\\user",
  password: "pass",
  domain: "",
};

describe("save-connection-data", () => {
  beforeEach(() => {
    mocks.acquireTokenInteractive.mockResolvedValue({ accessToken: "token", account: null });
    mocks.validateDataverseConnection.mockResolvedValue({ connected: true });
    mocks.validateOnPremisesConnection.mockResolvedValue({ connected: true });
  });

  it.each([
    ["an empty online server URL", { crmType: "online", serverUrl: "" }, "Enter the server URL."],
    ["a blank online server URL", { crmType: "online", serverUrl: "  " }, "Enter the server URL."],
    ["a blank on-premises server URL", { ...onPremises, serverUrl: " " }, "Enter the server URL."],
    ["a blank username", { ...onPremises, username: " " }, "Enter the username or email."],
    ["an empty password", { ...onPremises, password: "" }, "Enter the password."],
  ])("refuses %s without signing in or calling the sidecar", async (_name, data, error) => {
    const { save, openWindow } = setup();
    expect(await save(data)).toEqual({ success: false, error });
    expect(mocks.acquireTokenInteractive).not.toHaveBeenCalled();
    expect(mocks.validateDataverseConnection).not.toHaveBeenCalled();
    expect(mocks.validateOnPremisesConnection).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("signs in online with a server URL", async () => {
    const { save } = setup();
    expect(await save({ crmType: "online", serverUrl: " contoso.crm.dynamics.com " })).toEqual({ success: true });
    expect(mocks.acquireTokenInteractive).toHaveBeenCalledWith("https://contoso.crm.dynamics.com");
  });

  it("validates complete on-premises credentials, keeping spaces in the password", async () => {
    const { save } = setup();
    expect(await save({ ...onPremises, password: "  " })).toEqual({ success: true });
    expect(mocks.validateOnPremisesConnection).toHaveBeenCalledWith(
      expect.objectContaining({ username: "CONTOSO\\user", password: "  ", domain: "" }),
    );
  });
});
