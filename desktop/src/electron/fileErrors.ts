/** What a failed file operation means to the user. The system's own message holds the whole path, so it is only logged. */
export function plainFileError(error: unknown, name: string): Error {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (!code) return error instanceof Error ? error : new Error(`${name} could not be used.`);
  console.error(`File operation on ${name} failed:`, error);
  switch (code) {
    case "ENOENT":
      return new Error(`${name} or its folder is not there.`);
    case "EACCES":
    case "EPERM":
    case "EROFS":
      return new Error(`${name} is read-only, or you have no access to it.`);
    case "EBUSY":
      return new Error(`Another program is using ${name}.`);
    case "ENOSPC":
      return new Error("The disk is full.");
    default:
      return new Error(`${name} could not be reached (${code}).`);
  }
}
