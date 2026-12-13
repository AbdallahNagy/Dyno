import assert from "node:assert/strict";
import { test } from "node:test";
import { sha512Base64, updateLatestYml } from "./refresh-update-info.mjs";

const latest = `version: 2.3.0
files:
  - url: Dyno-Setup.exe
    sha512: OLDHASH==
    size: 100
path: Dyno-Setup.exe
sha512: OLDHASH==
releaseDate: '2026-12-11T17:40:00.000Z'
`;

test("updateLatestYml replaces every hash and size and keeps the rest", () => {
  const updated = updateLatestYml(latest, { sha512: "NEW+/hash==", size: 4242 });
  assert.equal(
    updated,
    `version: 2.3.0
files:
  - url: Dyno-Setup.exe
    sha512: NEW+/hash==
    size: 4242
path: Dyno-Setup.exe
sha512: NEW+/hash==
releaseDate: '2026-12-11T17:40:00.000Z'
`,
  );
});

test("sha512Base64 is base64, the format electron-updater checks", () => {
  assert.equal(
    sha512Base64(Buffer.from("dyno")),
    "z7EeQzGeveSrS1KBIr4nZaei7zRwRHvj4pgUZOVrTFWOpNZ10FIBCX/a0Lec1rIlcxrfIR6aShHUJluOr7ALVQ==",
  );
});
