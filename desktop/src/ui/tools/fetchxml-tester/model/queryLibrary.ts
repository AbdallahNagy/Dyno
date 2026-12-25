import { formatXml, readPrimaryEntityName, XmlFormatError } from "./formatXml";
import type { QueryCollection, QueryLibrary, SavedQuery } from "./types";

export const QUERY_LIBRARY_STORAGE_KEY = "dyno.fetchxml-tester.library";
export const QUERY_LIBRARY_CHANGED_EVENT = "dyno:fetchxml-tester-library-changed";
export const QUERY_NAME_MAX_LENGTH = 80;
export const COLLECTION_NAME_MAX_LENGTH = 80;

export interface QueryStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface SaveQueryInput {
  fetchXml: string;
  name: string;
  description: string;
  connectionId: string;
  environment: string;
  collectionId: string | null;
}

export type LibraryResult =
  | { ok: true; library: QueryLibrary }
  | { ok: false; error: string };

export function emptyLibrary(): QueryLibrary {
  return { collections: [], queries: [] };
}

export function loadLibrary(store: QueryStore): QueryLibrary {
  const raw = store.getItem(QUERY_LIBRARY_STORAGE_KEY);
  if (!raw) return emptyLibrary();

  try {
    const parsed = JSON.parse(raw) as unknown;
    return readLibrary(parsed);
  } catch {
    return emptyLibrary();
  }
}

export function writeLibrary(store: QueryStore, library: QueryLibrary): void {
  store.setItem(QUERY_LIBRARY_STORAGE_KEY, JSON.stringify({
    version: 1,
    collections: library.collections,
    queries: library.queries,
  }));
}

export function saveQuery(
  library: QueryLibrary,
  input: SaveQueryInput,
  options: { id?: string; savedAt?: string } = {},
): LibraryResult {
  const name = normalizeName(input.name, QUERY_NAME_MAX_LENGTH);
  if (!name) return { ok: false, error: "Enter a name for this query." };

  const collectionId = input.collectionId;
  if (collectionId && !library.collections.some((collection) => collection.id === collectionId)) {
    return { ok: false, error: "That collection is no longer in the library." };
  }

  let formatted: string;
  try {
    formatted = formatXml(input.fetchXml);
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

  const duplicate = library.queries.find(
    (query) => query.collectionId === collectionId && normalizeFetchXml(query.fetchXml) === formatted,
  );
  const next: SavedQuery = {
    id: duplicate?.id ?? options.id ?? crypto.randomUUID(),
    name,
    table,
    description: input.description.trim(),
    environment: input.environment,
    connectionId: input.connectionId,
    fetchXml: formatted,
    savedAt: options.savedAt ?? new Date().toISOString(),
    collectionId,
    order: duplicate?.order ?? nextOrder(library.queries, collectionId),
  };

  const queries = duplicate
    ? library.queries.map((query) => (query.id === duplicate.id ? next : query))
    : [...library.queries, next];

  return { ok: true, library: { ...library, queries } };
}

export function deleteQuery(library: QueryLibrary, id: string): QueryLibrary {
  const target = library.queries.find((query) => query.id === id);
  if (!target) return library;
  return {
    ...library,
    queries: compactOrders(
      library.queries.filter((query) => query.id !== id),
      target.collectionId,
    ),
  };
}

export function createCollection(
  library: QueryLibrary,
  name: string,
  options: { id?: string } = {},
): LibraryResult {
  const trimmed = normalizeName(name, COLLECTION_NAME_MAX_LENGTH);
  if (!trimmed) return { ok: false, error: "Enter a name for this collection." };
  if (collectionNameTaken(library, trimmed)) {
    return { ok: false, error: "A collection with that name already exists." };
  }

  return {
    ok: true,
    library: {
      ...library,
      collections: [...library.collections, { id: options.id ?? crypto.randomUUID(), name: trimmed }],
    },
  };
}

export function renameCollection(library: QueryLibrary, id: string, name: string): LibraryResult {
  const trimmed = normalizeName(name, COLLECTION_NAME_MAX_LENGTH);
  if (!trimmed) return { ok: false, error: "Enter a name for this collection." };
  if (!library.collections.some((collection) => collection.id === id)) {
    return { ok: false, error: "That collection is no longer in the library." };
  }
  if (collectionNameTaken(library, trimmed, id)) {
    return { ok: false, error: "A collection with that name already exists." };
  }

  return {
    ok: true,
    library: {
      ...library,
      collections: library.collections.map((collection) =>
        collection.id === id ? { ...collection, name: trimmed } : collection,
      ),
    },
  };
}

/** Deletes a collection and moves its queries to Ungrouped. */
export function deleteCollection(library: QueryLibrary, id: string): QueryLibrary {
  if (!library.collections.some((collection) => collection.id === id)) return library;

  let queries = library.queries;
  const moving = queriesInGroup(queries, id);
  for (const query of moving) {
    queries = moveQuery({ ...library, queries }, query.id, null).queries;
  }

  return {
    collections: library.collections.filter((collection) => collection.id !== id),
    queries,
  };
}

export function moveQuery(
  library: QueryLibrary,
  queryId: string,
  collectionId: string | null,
): QueryLibrary {
  const target = library.queries.find((query) => query.id === queryId);
  if (!target) return library;
  if (collectionId && !library.collections.some((collection) => collection.id === collectionId)) {
    return library;
  }
  if (target.collectionId === collectionId) return library;

  const moved: SavedQuery = {
    ...target,
    collectionId,
    order: nextOrder(library.queries, collectionId),
  };
  const queries = compactOrders(
    library.queries.map((query) => (query.id === queryId ? moved : query)),
    target.collectionId,
  );
  return { ...library, queries };
}

export function reorderQuery(
  library: QueryLibrary,
  queryId: string,
  toIndex: number,
): QueryLibrary {
  const target = library.queries.find((query) => query.id === queryId);
  if (!target) return library;

  const group = queriesInGroup(library.queries, target.collectionId);
  const fromIndex = group.findIndex((query) => query.id === queryId);
  if (fromIndex < 0) return library;

  const clamped = Math.max(0, Math.min(toIndex, group.length - 1));
  if (clamped === fromIndex) return library;

  const nextGroup = [...group];
  const [moved] = nextGroup.splice(fromIndex, 1);
  if (!moved) return library;
  nextGroup.splice(clamped, 0, moved);

  const orderById = new Map(nextGroup.map((query, index) => [query.id, index]));
  return {
    ...library,
    queries: library.queries.map((query) => {
      const order = orderById.get(query.id);
      return order === undefined ? query : { ...query, order };
    }),
  };
}

export function filterQueries(
  library: QueryLibrary,
  options: {
    connectionId: string;
    allEnvironments: boolean;
    search: string;
  },
): SavedQuery[] {
  const search = options.search.trim().toLowerCase();
  const collectionNames = new Map(library.collections.map((collection) => [collection.id, collection.name]));

  return library.queries.filter((query) => {
    if (!options.allEnvironments && query.connectionId !== options.connectionId) return false;
    if (!search) return true;
    const collectionName = query.collectionId ? collectionNames.get(query.collectionId) ?? "" : "Ungrouped";
    return [query.name, query.table, query.description, query.fetchXml, query.environment, collectionName]
      .join("\n")
      .toLowerCase()
      .includes(search);
  });
}

export function queriesInGroup(
  queries: readonly SavedQuery[],
  collectionId: string | null,
): SavedQuery[] {
  return queries
    .filter((query) => query.collectionId === collectionId)
    .sort((left, right) => left.order - right.order || left.name.localeCompare(right.name));
}

export function collectionNameTaken(
  library: QueryLibrary,
  name: string,
  exceptId?: string,
): boolean {
  const needle = name.trim().toLowerCase();
  return library.collections.some(
    (collection) => collection.id !== exceptId && collection.name.toLowerCase() === needle,
  );
}

export function uniqueCollectionName(library: QueryLibrary, base: string): string {
  const trimmed = normalizeName(base, COLLECTION_NAME_MAX_LENGTH) || "Collection";
  if (!collectionNameTaken(library, trimmed)) return trimmed;
  for (let index = 2; index < 1000; index += 1) {
    const suffix = ` (${index})`;
    const candidate = `${trimmed.slice(0, COLLECTION_NAME_MAX_LENGTH - suffix.length)}${suffix}`;
    if (!collectionNameTaken(library, candidate)) return candidate;
  }
  return `${trimmed.slice(0, COLLECTION_NAME_MAX_LENGTH - 13)} ${crypto.randomUUID().slice(0, 8)}`;
}

function readLibrary(value: unknown): QueryLibrary {
  if (!value || typeof value !== "object") return emptyLibrary();
  const record = value as Record<string, unknown>;
  if (record.version !== 1 || !Array.isArray(record.collections) || !Array.isArray(record.queries)) {
    return emptyLibrary();
  }

  const collections = record.collections.filter(isQueryCollection);
  const collectionIds = new Set(collections.map((collection) => collection.id));
  const queries = record.queries
    .filter(isSavedQuery)
    .map((query) => (
      query.collectionId && !collectionIds.has(query.collectionId)
        ? { ...query, collectionId: null }
        : query
    ));

  return { collections, queries: compactAllOrders(queries) };
}

function isQueryCollection(value: unknown): value is QueryCollection {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === "string" && typeof record.name === "string" && record.name.trim().length > 0;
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
    && typeof record.order === "number"
    && Number.isFinite(record.order);
}

function normalizeName(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

function normalizeFetchXml(fetchXml: string): string {
  try {
    return formatXml(fetchXml);
  } catch {
    return fetchXml.trim();
  }
}

function nextOrder(queries: readonly SavedQuery[], collectionId: string | null): number {
  const group = queries.filter((query) => query.collectionId === collectionId);
  if (group.length === 0) return 0;
  return Math.max(...group.map((query) => query.order)) + 1;
}

function compactOrders(queries: readonly SavedQuery[], collectionId: string | null): SavedQuery[] {
  const ordered = queriesInGroup(queries, collectionId);
  const orderById = new Map(ordered.map((query, index) => [query.id, index]));
  return queries.map((query) => {
    const order = orderById.get(query.id);
    return order === undefined ? query : { ...query, order };
  });
}

function compactAllOrders(queries: readonly SavedQuery[]): SavedQuery[] {
  const collectionIds = new Set(queries.map((query) => query.collectionId));
  let next = [...queries];
  for (const collectionId of collectionIds) {
    next = compactOrders(next, collectionId);
  }
  return next;
}
