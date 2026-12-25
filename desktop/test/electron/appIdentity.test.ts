import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { APP_USER_MODEL_ID } from "../../src/electron/appIdentity";

describe("app identity", () => {
  it("matches the appId the installer gives the Start Menu shortcut", () => {
    const config = JSON.parse(readFileSync(fileURLToPath(new URL("../../electron-builder.json", import.meta.url)), "utf-8"));
    expect(APP_USER_MODEL_ID).toBe(config.appId);
  });
});
