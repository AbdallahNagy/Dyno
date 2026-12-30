import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeWholeFile } from "../../src/electron/writeWholeFile";

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof fs>();
  return { ...real, open: vi.fn(real.open), writeFile: vi.fn(real.writeFile) };
});

const onWindows = process.platform === "win32";
let folder: string;
let path: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "dyno-write-"));
  path = join(folder, "a.sql");
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));
const failure = (code: string) => Object.assign(new Error(code), { code });

describe("writeWholeFile", () => {
  it("makes a new file, and writes longer and shorter content to it", async () => {
    for (const text of ["one", "one and more", "1", ""]) {
      await writeWholeFile(path, Buffer.from(text));
      expect(readFileSync(path, "utf8")).toBe(text);
    }
    expect(readdirSync(folder)).toEqual(["a.sql"]);
  });

  it("gives a file its old content back when the disk gets full", async () => {
    writeFileSync(path, "old content");
    const file = await fs.open(path, "r+");
    const write = file.write.bind(file) as (bytes: Buffer, from: number, length: number, at: number) => ReturnType<typeof file.write>;
    vi.spyOn(file, "write")
      .mockImplementationOnce(((bytes: Buffer) => write(bytes, 0, 5, 0)) as never)
      .mockRejectedValueOnce(failure("ENOSPC"));
    vi.mocked(fs.open).mockResolvedValueOnce(file);

    await expect(writeWholeFile(path, Buffer.from("new and much longer content"))).rejects.toThrow("ENOSPC");
    expect(readFileSync(path, "utf8")).toBe("old content");
  });

  it("says that a file may be damaged when the drive is gone", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    writeFileSync(path, "old content");
    const file = await fs.open(path, "r+");
    vi.spyOn(file, "write").mockRejectedValue(failure("EIO"));
    const close = file.close.bind(file);
    vi.spyOn(file, "close").mockImplementationOnce(async () => {
      await close();
      throw failure("EIO");
    });
    vi.mocked(fs.open).mockResolvedValueOnce(file);
    await expect(writeWholeFile(path, Buffer.from("new"))).rejects.toThrow("a.sql was only written in part and may be damaged. Use Save as… to write it again.");
  });

  it("leaves no half of a new file", async () => {
    vi.mocked(fs.writeFile).mockImplementationOnce(async () => {
      writeFileSync(path, "ha");
      throw failure("ENOSPC");
    });
    await expect(writeWholeFile(path, Buffer.from("half"))).rejects.toThrow("ENOSPC");
    expect(readdirSync(folder)).toEqual([]);
  });

  it("does not write to a read-only file", async () => {
    writeFileSync(path, "old");
    chmodSync(path, 0o444);
    await expect(writeWholeFile(path, Buffer.from("new"))).rejects.toThrow(/EPERM|EACCES/);
    chmodSync(path, 0o666);
    expect(readFileSync(path, "utf8")).toBe("old");
  });

  it("writes to a file with the longest name Windows takes", async () => {
    path = join(folder, `${"a".repeat(251)}.sql`);
    await writeWholeFile(path, Buffer.from("one"));
    await writeWholeFile(path, Buffer.from("two"));
    expect(readFileSync(path, "utf8")).toBe("two");
  });

  it.runIf(onWindows)("keeps the file's own permissions", async () => {
    writeFileSync(path, "old");
    // Everyone may read this file, and nothing comes from the folder any more.
    execFileSync("icacls", [path, "/inheritance:d", "/grant", "*S-1-1-0:(R)"], { stdio: "pipe" });
    const permissions = () => {
      const saved = join(folder, "permissions.txt");
      execFileSync("icacls", [path, "/save", saved], { stdio: "pipe" });
      return readFileSync(saved, "utf16le");
    };
    const before = permissions();
    expect(before).toMatch(/D:P.*;;;WD\)/);
    await writeWholeFile(path, Buffer.from("new"));
    expect(permissions()).toBe(before);
    expect(readFileSync(path, "utf8")).toBe("new");
  });
});
