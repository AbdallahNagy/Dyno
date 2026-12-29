import { DEFAULT_ROW_LIMIT, HIGHEST_ROW_LIMIT } from "./text";

/** One open query, without its results. */
export interface SavedQuery {
  name: string;
  /** Null until the query is saved as a file, or when it was not opened from one. */
  fileId: string | null;
  /** The version of the file that the query is based on. Empty when there is none. */
  fileVersion: string;
  text: string;
  /** The text that counts as saved. Any other text shows as unsaved changes. */
  savedText: string;
  rowLimit: number;
}

export interface SavedQueries {
  queries: SavedQuery[];
  /** Position of the query that shows. */
  active: number;
}

/** How the queries are kept for the next time the tool opens. */
interface StoredQueries {
  version: 1;
  /** A saved text that is the same as the text is left out, because it can be large. */
  queries: (Omit<SavedQuery, "savedText"> & { savedText?: string })[];
  active: number;
}

const MOST_NAME_CHARACTERS = 100;
const NUMBERED = /^Query (\d+)(\.sql)?$/i;

export function blankQuery(name: string): SavedQuery {
  return { name, fileId: null, fileVersion: "", text: "", savedText: "", rowLimit: DEFAULT_ROW_LIMIT };
}

/** Whether nothing would be lost without this query. A name someone chose counts as something. */
export function isBlankQuery({ name, fileId, text, savedText }: Pick<SavedQuery, "name" | "fileId" | "text" | "savedText">): boolean {
  return !text.trim() && text === savedText && fileId === null && NUMBERED.test(name);
}

/** "Query 1", or the lowest number that no open query has. */
export function nextQueryName(names: readonly string[]): string {
  const taken = new Set(names.map((name) => Number(NUMBERED.exec(name)?.[1])));
  let number = 1;
  while (taken.has(number)) number++;
  return `Query ${number}`;
}

/** The name someone typed, or null when it is empty. */
export function cleanQueryName(typed: string): string | null {
  return typed.replace(/\s+/g, " ").trim().slice(0, MOST_NAME_CHARACTERS) || null;
}

/** Null when nothing is worth keeping. */
export function toSavedQueries(queries: SavedQuery[], active: number): StoredQueries | null {
  if (queries.every(isBlankQuery)) return null;
  return {
    version: 1,
    queries: queries.map(({ savedText, ...query }) => (savedText === query.text ? query : { ...query, savedText })),
    active: Math.max(active, 0),
  };
}

/** Reads what `toSavedQueries` wrote, or null when it is anything else. */
export function parseSavedQueries(data: unknown): SavedQueries | null {
  const saved = data as { version?: unknown; queries?: unknown; active?: unknown } | null;
  if (saved?.version !== 1 || !Array.isArray(saved.queries) || saved.queries.length === 0) return null;
  const queries: SavedQuery[] = [];
  for (const query of saved.queries as (Partial<SavedQuery> | null)[]) {
    if (typeof query?.name !== "string" || typeof query.text !== "string") return null;
    const limit = query.rowLimit;
    queries.push({
      name: query.name,
      fileId: typeof query.fileId === "string" ? query.fileId : null,
      fileVersion: typeof query.fileVersion === "string" ? query.fileVersion : "",
      text: query.text,
      savedText: typeof query.savedText === "string" ? query.savedText : query.text,
      rowLimit: Number.isInteger(limit) && limit! >= 1 && limit! <= HIGHEST_ROW_LIMIT ? limit! : DEFAULT_ROW_LIMIT,
    });
  }
  const active = Number.isInteger(saved.active) && queries[saved.active as number] ? (saved.active as number) : 0;
  return { queries, active };
}
