import { desktopBridge } from "../../../platform/desktopBridge";
import { parseSavedQueries, type SavedQueries, type SavedQuery } from "../model/queries";

/** The queries of an earlier tab. One without changes shows its file as it is now. */
export async function restoreQueries(data: unknown): Promise<SavedQueries | null> {
  const saved = parseSavedQueries(data);
  return saved && { ...saved, queries: await Promise.all(saved.queries.map(refresh)) };
}

async function refresh(query: SavedQuery): Promise<SavedQuery> {
  // Changes made here stay. Saving them checks whether the file is still the same.
  if (!query.fileId || query.text !== query.savedText) return query;
  const file = await desktopBridge.reopenTextFile(query.fileId);
  // The file is gone, so this is now the only copy.
  if (!file) return { ...query, fileId: null, savedText: "" };
  return { ...query, name: file.name, fileId: file.id, text: file.content, savedText: file.content };
}
