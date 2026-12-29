import { desktopBridge } from "../../../platform/desktopBridge";
import { parseSavedQueries, type SavedQueries, type SavedQuery } from "../model/queries";

/** A file on a network drive that is away can take Windows much longer than anyone wants to wait for the tool. */
const LONGEST_WAIT_MS = 5_000;

/** The queries of an earlier tab. One without changes shows its file as it is now. */
export async function restoreQueries(data: unknown): Promise<SavedQueries | null> {
  const saved = parseSavedQueries(data);
  return saved && { ...saved, queries: await Promise.all(saved.queries.map(refresh)) };
}

async function refresh(query: SavedQuery): Promise<SavedQuery> {
  // Changes made here stay. Saving them checks whether the file is still the same.
  if (!query.fileId || query.text !== query.savedText) return query;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<"unknown">((resolve) => (timer = setTimeout(resolve, LONGEST_WAIT_MS, "unknown")));
  const file = await Promise.race([desktopBridge.reopenTextFile(query.fileId).catch(() => "unknown" as const), tooLong]);
  clearTimeout(timer);
  // Nobody knows what the file holds now, so the query stays as it was.
  if (file === "unknown") return query;
  // The file is gone, so this is now the only copy.
  if (!file) return { ...query, savedText: "" };
  return { ...query, name: file.name, fileId: file.id, fileVersion: file.version, text: file.content, savedText: file.content };
}
