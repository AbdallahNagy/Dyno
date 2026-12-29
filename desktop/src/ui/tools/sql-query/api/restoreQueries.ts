import { desktopBridge } from "../../../platform/desktopBridge";
import { parseSavedQueries, type SavedQueries, type SavedQuery } from "../model/queries";

/** A file on a network drive that is away can take Windows much longer than anyone wants to wait for the tool. */
const LONGEST_WAIT_MS = 5_000;

/** The queries of an earlier tab. One without changes shows its file as it is now, and changes made here stay. */
export async function restoreQueries(data: unknown): Promise<SavedQueries | null> {
  const saved = parseSavedQueries(data);
  return saved && { ...saved, queries: await Promise.all(saved.queries.map(refresh)) };
}

async function refresh(query: SavedQuery): Promise<SavedQuery> {
  if (!query.fileId) return query;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<"unknown">((resolve) => (timer = setTimeout(resolve, LONGEST_WAIT_MS, "unknown")));
  const file = await Promise.race([desktopBridge.reopenTextFile(query.fileId).catch(() => "unknown" as const), tooLong]);
  clearTimeout(timer);
  // Nobody knows what the file holds now, so the query stays as it was.
  if (file === "unknown") return query;
  // The file is gone, so this is now the only copy.
  if (!file) return { ...query, savedText: "" };
  // The same text in the file means that a save finished after the tab closed. Any other text stays for the user to
  // sort out: saving checks the version.
  if (query.text !== query.savedText && query.text !== file.content) return query;
  return { ...query, name: file.name, fileId: file.id, fileVersion: file.version, text: file.content, savedText: file.content };
}
