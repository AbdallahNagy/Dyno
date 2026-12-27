import { formatXml, readPrimaryEntityName, XmlFormatError } from "./formatXml";
import type { QueryCollection, QueryLibraryState, SavedQuery } from "./types";

export const QUERY_LIBRARY_STORAGE_KEY = "dyno.fetchxml-tester.library";
export const QUERY_LIBRARY_SCHEMA_VERSION = 1;
export const QUERY_LIBRARY_CHANGED_EVENT = "dyno:fetchxml-tester-library-changed";

export const QUERY_NAME_MAX_LENGTH = 100;
export const COLLECTION_NAME_MAX_LENGTH = 100;

export interface QueryStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type LibraryResult =
  | { ok: true; library: QueryLibraryState }
  | { ok: false; error: string };

export type SaveQueryResult =
  | { ok: true; library: QueryLibraryState; query: SavedQuery }
  | { ok: false; error: string };

export interface QueryDetails {
  name: string;
  description: string;
  collectionId: string | null;
  /** Creates this collection for the query, instead of using `collectionId`. */
  newCollectionName?: string;
}

export interface SaveQueryInput extends QueryDetails {
  fetchXml: string;
  connectionId: string;
  environment: string;
}

export const EMPTY_LIBRARY: QueryLibraryState = { collections: [], queries: [] };

// ---------------------------------------------------------------------------
// Storage

export function loadLibrary(store: QueryStore): QueryLibraryState {
  const raw = store.getItem(QUERY_LIBRARY_STORAGE_KEY);
  return raw === null ? EMPTY_LIBRARY : parseLibrary(raw);
}

export function writeLibrary(store: QueryStore, library: QueryLibraryState): void {
  store.setItem(QUERY_LIBRARY_STORAGE_KEY, JSON.stringify({
    version: QUERY_LIBRARY_SCHEMA_VERSION,
    collections: library.collections,
    queries: library.queries,
  }));
}

function parseLibrary(raw: string): QueryLibraryState {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return EMPTY_LIBRARY;
    const record = parsed as Record<string, unknown>;
    if (record.version !== QUERY_LIBRARY_SCHEMA_VERSION) return EMPTY_LIBRARY;
    const collections = Array.isArray(record.collections)
      ? record.collections.filter(isCollection)
      : [];
    const collectionIds = new Set(collections.map((collection) => collection.id));
    const queries = Array.isArray(record.queries)
      ? record.queries.filter(isSavedQuery).map((query) => (
        query.collectionId && !collectionIds.has(query.collectionId)
          ? { ...query, collectionId: null }
          : query
      ))
      : [];
    return { collections, queries: renumber(queries) };
  } catch {
    return EMPTY_LIBRARY;
  }
}

/** A name for a query that has none: the first line of its description, or its table. */
export function defaultQueryName(description: string, table: string): string {
  const firstLine = description.split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (!firstLine) return table;
  return firstLine.length > QUERY_NAME_MAX_LENGTH
    ? `${firstLine.slice(0, QUERY_NAME_MAX_LENGTH - 1).trimEnd()}…`
    : firstLine;
}

// ---------------------------------------------------------------------------
// Queries

/**
 * Saves the editor's query. `replaceId` updates that query and `asNew` always
 * adds one. Otherwise a query with the same FetchXML in the collection is updated.
 */
export function saveQuery(
  current: QueryLibraryState,
  input: SaveQueryInput,
  options: { id?: string; savedAt?: string; replaceId?: string; asNew?: boolean } = {},
): SaveQueryResult {
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Enter a name for the query." };
  const prepared = prepareFetchXml(input.fetchXml);
  if (!prepared.ok) return prepared;
  const target = resolveCollection(current, input);
  if (!target.ok) return target;
  const { library, collectionId } = target;

  const savedAt = options.savedAt ?? new Date().toISOString();
  const fields = {
    name,
    table: prepared.table,
    description: input.description.trim(),
    environment: input.environment,
    connectionId: input.connectionId,
    fetchXml: prepared.fetchXml,
    savedAt,
  };

  const replaced = options.asNew ? undefined : library.queries.find((query) => (
    options.replaceId
      ? query.id === options.replaceId
      : query.collectionId === collectionId && normalizeFetchXml(query.fetchXml) === prepared.fetchXml
  ));

  if (replaced) {
    const moved = replaced.collectionId !== collectionId;
    const query: SavedQuery = {
      ...replaced,
      ...fields,
      collectionId,
      order: moved ? nextOrder(library.queries, collectionId) : replaced.order,
    };
    const queries = library.queries.map((existing) => (existing.id === replaced.id ? query : existing));
    return { ok: true, library: { ...library, queries: renumber(queries) }, query };
  }

  const query: SavedQuery = {
    id: options.id ?? crypto.randomUUID(),
    ...fields,
    collectionId,
    order: nextOrder(library.queries, collectionId),
  };
  return { ok: true, library: { ...library, queries: [...library.queries, query] }, query };
}

export function updateQueryDetails(
  before: QueryLibraryState,
  id: string,
  details: QueryDetails,
): LibraryResult {
  const current = before.queries.find((query) => query.id === id);
  if (!current) return { ok: false, error: "The query no longer exists." };
  const name = details.name.trim();
  if (!name) return { ok: false, error: "Enter a name for the query." };
  const target = resolveCollection(before, details);
  if (!target.ok) return target;
  const { library, collectionId } = target;

  const moved = current.collectionId !== collectionId;
  const next: SavedQuery = {
    ...current,
    name,
    description: details.description.trim(),
    collectionId,
    order: moved ? nextOrder(library.queries, collectionId) : current.order,
  };
  const queries = library.queries.map((query) => (query.id === id ? next : query));
  return { ok: true, library: { ...library, queries: renumber(queries) } };
}

/** The collection a query goes to, creating it when it is new. The library is unchanged on an error. */
function resolveCollection(
  library: QueryLibraryState,
  { collectionId, newCollectionName }: QueryDetails,
): { ok: true; library: QueryLibraryState; collectionId: string | null } | { ok: false; error: string } {
  if (newCollectionName !== undefined) {
    const created = createCollection(library, newCollectionName);
    return created.ok ? { ok: true, library: created.library, collectionId: created.collection.id } : created;
  }
  if (collectionId && !findCollection(library, collectionId)) {
    return { ok: false, error: "The collection no longer exists." };
  }
  return { ok: true, library, collectionId };
}

export function deleteQuery(library: QueryLibraryState, id: string): QueryLibraryState {
  return { ...library, queries: renumber(library.queries.filter((query) => query.id !== id)) };
}

/** Moves a query next to another one, into that query's collection. */
export function moveQuery(
  library: QueryLibraryState,
  id: string,
  targetId: string,
  position: "before" | "after",
): QueryLibraryState {
  if (id === targetId) return library;
  const moving = library.queries.find((query) => query.id === id);
  const target = library.queries.find((query) => query.id === targetId);
  if (!moving || !target) return library;

  const collectionId = target.collectionId;
  const siblings = queriesInCollection(library, collectionId).filter((query) => query.id !== id);
  const targetIndex = siblings.findIndex((query) => query.id === targetId);
  const insertAt = position === "before" ? targetIndex : targetIndex + 1;
  siblings.splice(insertAt, 0, { ...moving, collectionId });

  const orders = new Map(siblings.map((query, index) => [query.id, index]));
  const queries = library.queries.map((query) => {
    const order = orders.get(query.id);
    return order === undefined ? query : { ...query, collectionId, order };
  });
  return { ...library, queries: renumber(queries) };
}

/** Moves a query to the end of a collection, or to Ungrouped. */
export function moveQueryToCollection(
  library: QueryLibraryState,
  id: string,
  collectionId: string | null,
): QueryLibraryState {
  const current = library.queries.find((query) => query.id === id);
  if (!current || current.collectionId === collectionId) return library;
  if (collectionId && !findCollection(library, collectionId)) return library;
  const order = nextOrder(library.queries, collectionId);
  const queries = library.queries.map((query) => (
    query.id === id ? { ...query, collectionId, order } : query
  ));
  return { ...library, queries: renumber(queries) };
}

/** A collection's queries in run order. Ungrouped queries come newest first. */
export function queriesInCollection(
  library: QueryLibraryState,
  collectionId: string | null,
): SavedQuery[] {
  const members = library.queries.filter((query) => query.collectionId === collectionId);
  return collectionId === null ? members.sort(byNewest) : members.sort(byOrder);
}

// ---------------------------------------------------------------------------
// Collections

export function createCollection(
  library: QueryLibraryState,
  name: string,
  options: { id?: string; createdAt?: string } = {},
): { ok: true; library: QueryLibraryState; collection: QueryCollection } | { ok: false; error: string } {
  const checked = checkCollectionName(library, name, null);
  if (!checked.ok) return checked;
  const collection: QueryCollection = {
    id: options.id ?? crypto.randomUUID(),
    name: checked.name,
    createdAt: options.createdAt ?? new Date().toISOString(),
  };
  return {
    ok: true,
    library: { ...library, collections: [...library.collections, collection] },
    collection,
  };
}

export function renameCollection(library: QueryLibraryState, id: string, name: string): LibraryResult {
  if (!findCollection(library, id)) return { ok: false, error: "The collection no longer exists." };
  const checked = checkCollectionName(library, name, id);
  if (!checked.ok) return checked;
  return {
    ok: true,
    library: {
      ...library,
      collections: library.collections.map((collection) => (
        collection.id === id ? { ...collection, name: checked.name } : collection
      )),
    },
  };
}

/** Removes a collection. Its queries move to Ungrouped so nothing is lost. */
export function deleteCollection(library: QueryLibraryState, id: string): QueryLibraryState {
  return {
    collections: library.collections.filter((collection) => collection.id !== id),
    queries: library.queries.map((query) => (
      query.collectionId === id ? { ...query, collectionId: null } : query
    )),
  };
}

export function findCollection(library: QueryLibraryState, id: string): QueryCollection | undefined {
  return library.collections.find((collection) => collection.id === id);
}

export function findCollectionByName(
  library: QueryLibraryState,
  name: string,
): QueryCollection | undefined {
  const key = name.trim().toLocaleLowerCase();
  return library.collections.find((collection) => collection.name.toLocaleLowerCase() === key);
}

/** "Name", or "Name (2)", "Name (3)"… when that is taken. Long names are cut to fit the number. */
export function uniqueCollectionName(library: QueryLibraryState, name: string): string {
  const base = name.trim();
  if (!findCollectionByName(library, base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const ending = ` (${suffix})`;
    const candidate = `${base.slice(0, COLLECTION_NAME_MAX_LENGTH - ending.length).trimEnd()}${ending}`;
    if (!findCollectionByName(library, candidate)) return candidate;
  }
}

function checkCollectionName(
  library: QueryLibraryState,
  name: string,
  ownId: string | null,
): { ok: true; name: string } | { ok: false; error: string } {
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: "Enter a name for the collection." };
  if (trimmed.length > COLLECTION_NAME_MAX_LENGTH) {
    return { ok: false, error: `Collection names can be at most ${COLLECTION_NAME_MAX_LENGTH} characters.` };
  }
  const clash = findCollectionByName(library, trimmed);
  if (clash && clash.id !== ownId) {
    return { ok: false, error: `A collection named "${clash.name}" already exists.` };
  }
  return { ok: true, name: trimmed };
}

// ---------------------------------------------------------------------------
// Filtering

export interface LibraryGroupRow {
  query: SavedQuery;
  /** 1-based run order inside a collection; null in Ungrouped. */
  step: number | null;
}

export interface LibraryGroup {
  collection: QueryCollection | null;
  rows: LibraryGroupRow[];
  /** Queries in the collection before the environment and search filters. */
  total: number;
}

/** Collections by name, then Ungrouped, each holding the queries that pass the filters. */
export function groupLibrary(
  library: QueryLibraryState,
  options: {
    connectionId: string;
    allEnvironments: boolean;
    search: string;
  },
): LibraryGroup[] {
  const search = options.search.trim().toLowerCase();
  const inEnvironment = (query: SavedQuery) => options.allEnvironments
    || !query.connectionId
    || query.connectionId === options.connectionId;
  const matches = (query: SavedQuery) => [
    query.name,
    query.table,
    query.description,
    query.fetchXml,
    query.environment,
  ].join("\n").toLowerCase().includes(search);

  const collections = [...library.collections].sort((left, right) => (
    left.name.localeCompare(right.name, undefined, { sensitivity: "base" })
  ));
  const groups: LibraryGroup[] = [];
  for (const collection of [...collections, null]) {
    const members = queriesInCollection(library, collection?.id ?? null);
    const collectionMatches = Boolean(search && collection?.name.toLowerCase().includes(search));
    const rows = members
      .map((query, index) => ({ query, step: collection ? index + 1 : null }))
      .filter(({ query }) => inEnvironment(query) && (!search || collectionMatches || matches(query)));
    const keep = search
      ? rows.length > 0 || collectionMatches
      : collection !== null || rows.length > 0;
    if (keep) groups.push({ collection, rows, total: members.length });
  }
  return groups;
}

// ---------------------------------------------------------------------------
// Helpers

export function prepareFetchXml(
  fetchXml: string,
): { ok: true; fetchXml: string; table: string } | { ok: false; error: string } {
  let formatted: string;
  try {
    formatted = formatXml(fetchXml);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof XmlFormatError ? error.message : "Please check the input XML.",
    };
  }
  const table = readPrimaryEntityName(formatted);
  if (!table) {
    return { ok: false, error: "FetchXML must include an <entity> name before it can be saved." };
  }
  return { ok: true, fetchXml: formatted, table };
}

export function normalizeFetchXml(fetchXml: string): string {
  try {
    return formatXml(fetchXml);
  } catch {
    return fetchXml.trim();
  }
}

function nextOrder(queries: readonly SavedQuery[], collectionId: string | null): number {
  return queries.filter((query) => query.collectionId === collectionId).length;
}

/** Gives each collection's queries the orders 0, 1, 2… keeping their relative order. */
function renumber(queries: SavedQuery[]): SavedQuery[] {
  const byCollection = new Map<string | null, SavedQuery[]>();
  for (const query of queries) {
    const members = byCollection.get(query.collectionId) ?? [];
    members.push(query);
    byCollection.set(query.collectionId, members);
  }
  const orders = new Map<string, number>();
  for (const [collectionId, members] of byCollection) {
    members.sort(collectionId === null ? byNewest : byOrder)
      .forEach((query, index) => orders.set(query.id, index));
  }
  return queries.map((query) => {
    const order = orders.get(query.id) ?? 0;
    return query.order === order ? query : { ...query, order };
  });
}

function byNewest(left: { savedAt: string }, right: { savedAt: string }): number {
  return right.savedAt.localeCompare(left.savedAt);
}

function byOrder(left: SavedQuery, right: SavedQuery): number {
  return left.order - right.order;
}

function isSavedQuery(value: unknown): value is SavedQuery {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === "string"
    && typeof record.name === "string"
    && typeof record.table === "string"
    && typeof record.description === "string"
    && typeof record.environment === "string"
    && typeof record.connectionId === "string"
    && typeof record.fetchXml === "string"
    && typeof record.savedAt === "string"
    && (record.collectionId === null || typeof record.collectionId === "string")
    && typeof record.order === "number";
}

function isCollection(value: unknown): value is QueryCollection {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === "string"
    && typeof record.name === "string"
    && typeof record.createdAt === "string";
}
