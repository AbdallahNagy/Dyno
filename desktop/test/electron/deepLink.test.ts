import { describe, expect, it, vi } from "vitest";
import {
  createDeepLinkHandler,
  findConnectionForOrg,
  findDeepLinkArgument,
  parseDeepLink,
  urlKey,
} from "../../src/electron/deepLink";

const org = "https://contoso.crm4.dynamics.com";
const link = (query: string) => `dyno://open?${query}`;

describe("parseDeepLink", () => {
  it("reads an open link and normalizes the org", () => {
    expect(parseDeepLink(link(`org=${encodeURIComponent(org)}&table=account`))).toEqual({
      org,
      table: "account",
      toolId: "attribute-explorer",
    });
    expect(parseDeepLink(link("org=https://Contoso.CRM4.dynamics.com/&table=new_project"))).toEqual({
      org,
      table: "new_project",
      toolId: "attribute-explorer",
    });
    expect(parseDeepLink(`dyno://open/?table=account&org=${org}`)).toEqual({
      org,
      table: "account",
      toolId: "attribute-explorer",
    });
  });

  it("keeps an on-premises org segment", () => {
    expect(parseDeepLink(link("org=https://crm.contoso.com/Sales&table=account"))).toEqual({
      org: "https://crm.contoso.com/sales",
      table: "account",
      toolId: "attribute-explorer",
    });
  });

  it("reads a FetchXML tool link with a view", () => {
    const view = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    expect(
      parseDeepLink(link(`org=${org}&table=account&tool=fetchxml-builder&view=${view}&viewType=savedquery`)),
    ).toEqual({
      org,
      table: "account",
      toolId: "fetchxml-builder",
      view: { id: view, kind: "system" },
    });
    expect(
      parseDeepLink(link(`org=${org}&table=account&tool=fetchxml-tester&view={${view.toUpperCase()}}&viewType=userquery`)),
    ).toEqual({
      org,
      table: "account",
      toolId: "fetchxml-tester",
      view: { id: view, kind: "personal" },
    });
  });

  it.each([
    ["not a string", 42],
    ["another scheme", `https://open?org=${org}&table=account`],
    ["another action", `dyno://run?org=${org}&table=account`],
    ["a path", `dyno://open/tools?org=${org}&table=account`],
    ["a fragment", `${link(`org=${org}&table=account`)}#x`],
    ["credentials", `dyno://user@open?org=${org}&table=account`],
    ["no table", link(`org=${org}`)],
    ["no org", link("table=account")],
    ["an extra parameter", link(`org=${org}&table=account&run=1`)],
    ["a repeated parameter", link(`org=${org}&table=account&table=contact`)],
    ["an unknown tool", link(`org=${org}&table=account&tool=attribute-explorer`)],
    ["a view without a type", link(`org=${org}&table=account&tool=fetchxml-builder&view=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`)],
    ["a view type without a view", link(`org=${org}&table=account&tool=fetchxml-builder&viewType=savedquery`)],
    ["a view on Attribute Explorer", link(`org=${org}&table=account&view=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee&viewType=savedquery`)],
    ["a bad view id", link(`org=${org}&table=account&tool=fetchxml-builder&view=not-a-guid&viewType=savedquery`)],
    ["a bad view type", link(`org=${org}&table=account&tool=fetchxml-tester&view=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee&viewType=1039`)],
    ["an http org", link("org=http://contoso.crm.dynamics.com&table=account")],
    ["a javascript org", link("org=javascript:alert(1)&table=account")],
    ["an org with credentials", link("org=https://a:b@contoso.crm.dynamics.com&table=account")],
    ["an org with a query", link(`org=${encodeURIComponent(`${org}/?x=1`)}&table=account`)],
    ["an org with a deep path", link("org=https://crm.contoso.com/a/b&table=account")],
    ["an org without a dot", link("org=https://localhost&table=account")],
    ["an uppercase table", link(`org=${org}&table=Account`)],
    ["a table with symbols", link(`org=${org}&table=account;drop`)],
    ["a table starting with a digit", link(`org=${org}&table=1account`)],
    ["a very long link", link(`org=${org}&table=${"a".repeat(3000)}`)],
  ])("rejects %s", (_name, value) => {
    expect(parseDeepLink(value)).toBeNull();
  });
});

describe("findDeepLinkArgument", () => {
  it("finds the link among Windows start-up arguments", () => {
    expect(findDeepLinkArgument(["Dyno.exe", "--flag", "dyno://open?org=x&table=y"])).toBe("dyno://open?org=x&table=y");
    expect(findDeepLinkArgument(["Dyno.exe", "--flag"])).toBeNull();
  });
});

describe("findConnectionForOrg", () => {
  const connections = [
    { id: "a", envUrl: "https://contoso.crm4.dynamics.com/" },
    { id: "b", envUrl: "https://CONTOSO.crm4.dynamics.com" },
    { id: "c", envUrl: "https://fabrikam.crm.dynamics.com" },
  ];

  it("matches the URL regardless of case and trailing slash", () => {
    expect(findConnectionForOrg(connections, org, null)).toBe("a");
    expect(urlKey("not a url")).toBeNull();
  });

  it("prefers the active connection when several match", () => {
    expect(findConnectionForOrg(connections, org, "b")).toBe("b");
    expect(findConnectionForOrg(connections, org, "c")).toBe("a");
  });

  it("returns null when nothing matches", () => {
    expect(findConnectionForOrg(connections, "https://other.crm.dynamics.com", null)).toBeNull();
  });
});

describe("createDeepLinkHandler", () => {
  function setup(activeId: string | null = null) {
    let active = activeId;
    const deps = {
      listConnections: () => [
        { id: "dev", envUrl: "https://dev.crm.dynamics.com" },
        { id: "prod", envUrl: org },
      ],
      activeConnectionId: () => active,
      setActiveConnection: vi.fn((id: string) => {
        active = id;
      }),
      openAddConnection: vi.fn(),
      focusMainWindow: vi.fn(),
      notifyMainWindow: vi.fn(),
    };
    return { deps, handler: createDeepLinkHandler(deps) };
  }

  it("makes the matching connection active and hands out the request once", () => {
    const { deps, handler } = setup("dev");
    expect(handler.handle(link(`org=${org}&table=account`))).toBe(true);

    expect(deps.focusMainWindow).toHaveBeenCalledOnce();
    expect(deps.setActiveConnection).toHaveBeenCalledWith("prod");
    expect(deps.notifyMainWindow).toHaveBeenCalledOnce();
    expect(handler.take()).toEqual({ toolId: "attribute-explorer", connectionId: "prod", table: "account" });
    expect(handler.take()).toBeNull();
  });

  it("hands out a FetchXML request with the launched view", () => {
    const { handler } = setup("prod");
    const view = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    expect(handler.handle(link(`org=${org}&table=account&tool=fetchxml-tester&view=${view}&viewType=userquery`))).toBe(true);
    expect(handler.take()).toEqual({
      toolId: "fetchxml-tester",
      connectionId: "prod",
      table: "account",
      view: { id: view, kind: "personal" },
    });
    expect(handler.take()).toBeNull();
  });

  it("leaves an already active connection alone", () => {
    const { deps, handler } = setup("prod");
    handler.handle(link(`org=${org}&table=contact`));
    expect(deps.setActiveConnection).not.toHaveBeenCalled();
    expect(handler.take()).toMatchObject({ connectionId: "prod", table: "contact" });
  });

  it("opens Add connection with the org when no connection matches", () => {
    const { deps, handler } = setup("dev");
    expect(handler.handle(link("org=https://new.crm.dynamics.com&table=account"))).toBe(true);

    expect(deps.openAddConnection).toHaveBeenCalledWith("https://new.crm.dynamics.com");
    expect(deps.setActiveConnection).not.toHaveBeenCalled();
    expect(deps.notifyMainWindow).not.toHaveBeenCalled();
    expect(handler.take()).toBeNull();
  });

  it("ignores a link it does not accept", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { deps, handler } = setup();
    expect(handler.handle("dyno://open?org=http://x.com&table=account")).toBe(false);
    expect(deps.focusMainWindow).not.toHaveBeenCalled();
    expect(deps.openAddConnection).not.toHaveBeenCalled();
    expect(handler.take()).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]?.[0])).toBe("Rejected dyno://open link");
    expect(String(warn.mock.calls[0]?.[0])).not.toContain("http://x.com");
    warn.mockRestore();
  });
});
