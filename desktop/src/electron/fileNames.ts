const MAX_FILE_NAME_LENGTH = 150;

/** The last segment of a suggested name, without characters Windows refuses. */
export function plainFileName(name: string): string {
  const last = name.split(/[\\/]/).pop() ?? "";
  return last.replace(/[<>:"|?*\p{Cc}]/gu, "_").trim().slice(0, MAX_FILE_NAME_LENGTH) || "export.txt";
}
