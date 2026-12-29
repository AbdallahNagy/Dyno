import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(repoRoot, path), "utf8");

describe("third-party notices", () => {
  const notices = read("THIRD-PARTY-NOTICES.txt");

  it("ship with every installer", () => {
    const { extraResources } = JSON.parse(read("desktop/electron-builder.json")) as { extraResources: unknown[] };

    expect(extraResources).toContainEqual({ from: "../THIRD-PARTY-NOTICES.txt", to: "THIRD-PARTY-NOTICES.txt" });
  });

  it("cover the version of the SQL engine the sidecar uses", () => {
    const version = /MarkMpn\.Sql4Cds\.Engine" Version="\[([\d.]+)\]"/.exec(read("api/Dyno/Dyno.Api/Dyno.Api.csproj"))?.[1];

    expect(version).toBeTruthy();
    expect(notices).toContain(`MarkMpn.Sql4Cds.Engine) ${version}`);
    expect(notices).toContain("Copyright (c) 2020 Mark Carrington");
  });
});
