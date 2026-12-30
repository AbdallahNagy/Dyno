import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * The installer leaves out devDependencies and the packages electron-builder.json excludes. A main-process import of
 * one of them works in development and in the smoke tests, but crashes the installed app at startup.
 */
const desktopDir = fileURLToPath(new URL("../..", import.meta.url));
const readJson = (name: string) => JSON.parse(readFileSync(new URL(`../../${name}`, import.meta.url), "utf8"));

const lockPackages = readJson("package-lock.json").packages as Record<string, { dev?: boolean }>;
const excluded = (readJson("electron-builder.json").files as string[])
  .map((pattern) => /^!(node_modules\/.+)\/\*\*$/.exec(pattern)?.[1])
  .filter((folder) => folder !== undefined);

/** `debug` tries to load it for colored output and carries on without it. */
const OPTIONAL = ["node_modules/supports-color"];

/** "node_modules/a/node_modules/@b/c/index.js" -> "node_modules/a/node_modules/@b/c" */
const packageFolder = (file: string) => /^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/.exec(file)?.[0];

describe("packages the main process loads", () => {
  let loaded: string[];

  beforeAll(async () => {
    const { metafile } = await build({
      absWorkingDir: desktopDir,
      entryPoints: ["dist-electron/main.js"],
      bundle: true,
      write: false,
      metafile: true,
      platform: "node",
      format: "esm",
      external: ["electron"],
      logLevel: "error",
    });
    loaded = [...new Set(Object.keys(metafile.inputs).map(packageFolder))].filter((folder) => folder !== undefined);
  }, 30_000);

  it("finds the main process's packages", () => {
    expect(loaded).toContain("node_modules/electron-updater");
    expect(loaded).toContain("node_modules/@sentry/node");
  });

  it("are all production dependencies", () => {
    const missing = loaded.filter((folder) => !lockPackages[folder] || lockPackages[folder].dev);
    expect(missing.filter((folder) => !OPTIONAL.includes(folder))).toEqual([]);
  });

  it("are not excluded from the installer", () => {
    expect(excluded).toContain("node_modules/sentry");
    expect(loaded.filter((folder) => excluded.includes(folder))).toEqual([]);
  });
});
