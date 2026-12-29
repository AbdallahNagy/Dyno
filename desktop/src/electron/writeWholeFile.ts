import { open, rm, writeFile } from "node:fs/promises";
import { basename } from "node:path";

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

/**
 * Writes a file as a whole. An existing one is written in place, not replaced by a new one, because that would drop its
 * own permissions. When writing fails, such as on a full disk, it gets its old content back. That fits, because
 * the file never becomes shorter before the new content is in it.
 */
export async function writeWholeFile(path: string, content: Buffer): Promise<void> {
  const file = await open(path, "r+").catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });
  if (!file) {
    try {
      return await writeFile(path, content, { flag: "wx" });
    } catch (error) {
      // Half of a new file is of no use. One that something else made in the meantime stays.
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") await rm(path, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  const fill = async (bytes: Buffer) => {
    for (let at = 0; at < bytes.length; ) at += (await file.write(bytes, at, bytes.length - at, at)).bytesWritten;
    await file.truncate(bytes.length);
  };
  try {
    const old = await file.readFile();
    try {
      await fill(content);
    } catch (error) {
      await fill(old).catch(() => {
        console.error("Failed to give a file its old content back:", error);
        throw new Error(`${basename(path)} was only written in part and may be damaged. Use Save as… to write it again.`);
      });
      throw error;
    }
  } catch (error) {
    // What went wrong first is what the user must know.
    await file.close().catch(() => undefined);
    throw error;
  }
  await file.close();
}
