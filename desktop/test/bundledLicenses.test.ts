import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { describeLicense, packageFolders } from "../bundledLicenses";

const modules = fileURLToPath(new URL("../node_modules", import.meta.url)).replaceAll("\\", "/");

describe("licenses of the bundled packages", () => {
  it("finds each package once, from plain, scoped, virtual and query ids", () => {
    expect(
      packageFolders([
        `${modules}/react/index.js`,
        `\0${modules}/react/jsx-runtime.js?commonjs-module`,
        `${modules}/@codemirror/view/dist/index.js`,
        "\0vite/preload-helper.js",
        "C:/dyno/src/ui/main.tsx",
      ]),
    ).toEqual([`${modules}/react`, `${modules}/@codemirror/view`]);
  });

  it("reads the package's name, version and license text", () => {
    const { title, text } = describeLicense(`${modules}/react`);
    expect(title).toMatch(/^react \d+\.\d+\.\d+ \(MIT\)$/);
    expect(text).toContain("Permission is hereby granted");
  });
});
