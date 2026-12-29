import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { replaceFile } from "../../src/electron/replaceFile";

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof fs>();
  return { ...real, rename: vi.fn(real.rename), writeFile: vi.fn(real.writeFile) };
});

let folder: string;
let path: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "dyno-replace-"));
  path = join(folder, "a.sql");
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));
const failure = (code: string) => Object.assign(new Error(code), { code });

describe("replaceFile", () => {
  it("writes a new file and replaces an old one, and leaves nothing else behind", async () => {
    await replaceFile(path, Buffer.from("one"));
    await replaceFile(path, Buffer.from("two"));
    expect(readFileSync(path, "utf8")).toBe("two");
    expect(readdirSync(folder)).toEqual(["a.sql"]);
  });

  it("keeps the old file when the disk is full", async () => {
    writeFileSync(path, "old");
    vi.mocked(fs.writeFile).mockRejectedValueOnce(failure("ENOSPC"));
    await expect(replaceFile(path, Buffer.from("new"))).rejects.toThrow("ENOSPC");
    expect(readFileSync(path, "utf8")).toBe("old");
    expect(readdirSync(folder)).toEqual(["a.sql"]);
  });

  it("writes in place where the file cannot be replaced", async () => {
    writeFileSync(path, "old");
    vi.mocked(fs.rename).mockRejectedValueOnce(failure("EPERM"));
    await replaceFile(path, Buffer.from("new"));
    expect(readFileSync(path, "utf8")).toBe("new");
    expect(readdirSync(folder)).toEqual(["a.sql"]);
  });

  it("does not write to a read-only file", async () => {
    writeFileSync(path, "old");
    chmodSync(path, 0o444);
    // Only Windows refuses to replace a read-only file, and Windows is what Dyno runs on.
    if (process.platform === "win32") await expect(replaceFile(path, Buffer.from("new"))).rejects.toThrow(/EPERM|EACCES/);
    chmodSync(path, 0o666);
    if (process.platform === "win32") expect(readFileSync(path, "utf8")).toBe("old");
    expect(readdirSync(folder)).toEqual(["a.sql"]);
  });
});
