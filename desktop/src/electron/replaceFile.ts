import { randomUUID } from "node:crypto";
import { realpath, rename, rm, writeFile } from "node:fs/promises";

/** A folder where only the file itself may be written, or a file that another program holds open. */
const NEEDS_WRITING_IN_PLACE = ["EACCES", "EPERM", "EBUSY"];

/** Writes beside the file and renames over it, so that a crash or a full disk leaves the old file whole. */
export async function replaceFile(path: string, content: Buffer): Promise<void> {
  // A link stays a link: what it points to is replaced.
  const target = await realpath(path).catch(() => path);
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content);
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    if (!NEEDS_WRITING_IN_PLACE.includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    await writeFile(target, content);
  }
}
