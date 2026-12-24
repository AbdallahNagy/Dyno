import { describe, expect, it } from "vitest";
import {
  validateConnectionForm,
  type ConnectionFormData,
} from "../../src/ui/shell/connection-windows/connectionForm";

const online: ConnectionFormData = {
  crmType: "online",
  authMode: "ad",
  serverUrl: "contoso.crm.dynamics.com",
  username: "",
  password: "",
  domain: "",
};
const onPremises: ConnectionFormData = {
  ...online,
  crmType: "onpremise",
  serverUrl: "https://crm.contoso.local/Org",
  username: "user",
  password: "pass",
  domain: "CONTOSO",
};

describe("validateConnectionForm", () => {
  it("needs only a server URL online", () => {
    expect(validateConnectionForm(online)).toEqual({});
  });

  it.each(["", "   "])("rejects the server URL %j for both connection types", (serverUrl) => {
    expect(validateConnectionForm({ ...online, serverUrl })).toEqual({ serverUrl: "Enter the server URL." });
    expect(validateConnectionForm({ ...onPremises, serverUrl })).toEqual({ serverUrl: "Enter the server URL." });
  });

  it("accepts a complete on-premises form", () => {
    expect(validateConnectionForm(onPremises)).toEqual({});
  });

  it("reports every empty on-premises field at once", () => {
    const errors = validateConnectionForm({ ...online, crmType: "onpremise", serverUrl: "" });
    expect(Object.keys(errors).sort()).toEqual(["password", "serverUrl", "username"]);
  });

  it("rejects a whitespace-only username", () => {
    expect(validateConnectionForm({ ...onPremises, username: "  " })).toEqual({
      username: "Enter the username or email.",
    });
  });

  it("does not trim the password", () => {
    expect(validateConnectionForm({ ...onPremises, password: "" })).toEqual({ password: "Enter the password." });
    expect(validateConnectionForm({ ...onPremises, password: "  " })).toEqual({});
  });

  it.each(["", "  "])("needs a domain for a plain username, not %j", (domain) => {
    expect(validateConnectionForm({ ...onPremises, domain })).toEqual({
      domain: "Enter the domain, or sign in as DOMAIN\\user or user@domain.",
    });
  });

  it.each(["CONTOSO\\user", "user@contoso.com"])("allows an empty domain for %s", (username) => {
    expect(validateConnectionForm({ ...onPremises, username, domain: "" })).toEqual({});
  });
});
