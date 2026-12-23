import { describe, expect, it } from "vitest";
import { createDevAutoAllow } from "../../../src/electron/mcp/devAutoAllow";

describe("auto-allow in development builds", () => {
  it("covers only the sandbox by default", () => {
    const allows = createDevAutoAllow({ isPackaged: false, env: {} });
    expect(allows("PL400 · dev")).toBe(true);
    expect(allows("PL400 · prod")).toBe(false);
    expect(allows("Contoso · dev")).toBe(false);
  });

  it("never applies to a packaged build, even when the variable is set", () => {
    const allows = createDevAutoAllow({ isPackaged: true, env: { DYNO_MCP_AUTO_ALLOW: "PL400 · dev" } });
    expect(allows("PL400 · dev")).toBe(false);
  });

  it("takes a list of names that replaces the default, ignoring case and punctuation", () => {
    const allows = createDevAutoAllow({ isPackaged: false, env: { DYNO_MCP_AUTO_ALLOW: "contoso test, Fabrikam · QC," } });
    expect(allows("Contoso · Test")).toBe(true);
    expect(allows("Fabrikam · qc")).toBe(true);
    expect(allows("PL400 · dev")).toBe(false);
    expect(allows("Contoso · Prod")).toBe(false);
  });

  it("has no wildcard, and an empty value turns it off", () => {
    for (const value of ["", " , ", "*"]) {
      const allows = createDevAutoAllow({ isPackaged: false, env: { DYNO_MCP_AUTO_ALLOW: value } });
      expect(allows("PL400 · dev")).toBe(false);
      expect(allows("·")).toBe(false);
    }
  });
});
