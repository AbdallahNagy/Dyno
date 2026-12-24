import { describe, expect, it } from "vitest";
import { devServerPort, devServerUrl } from "../../src/electron/utils";

describe("devServerUrl", () => {
  it("uses 5123 when DYNO_DEV_PORT is not set", () => {
    expect(devServerUrl({})).toBe("http://localhost:5123");
  });

  it("uses DYNO_DEV_PORT so a second dev Dyno can run", () => {
    expect(devServerUrl({ DYNO_DEV_PORT: "5207" })).toBe("http://localhost:5207");
  });

  it("ignores a value that is not a port", () => {
    expect(devServerUrl({ DYNO_DEV_PORT: "abc" })).toBe("http://localhost:5123");
    expect(devServerUrl({ DYNO_DEV_PORT: "70000" })).toBe("http://localhost:5123");
  });
});

describe("devServerPort", () => {
  it("gives Vite the same port the dev window loads", () => {
    for (const DYNO_DEV_PORT of [undefined, "5207", "abc", "70000", "0", "5123.5"]) {
      expect(devServerUrl({ DYNO_DEV_PORT })).toBe(`http://localhost:${devServerPort({ DYNO_DEV_PORT })}`);
    }
    expect(devServerPort({ DYNO_DEV_PORT: "70000" })).toBe(5123);
  });
});
