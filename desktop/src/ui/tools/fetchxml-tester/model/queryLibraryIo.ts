import { formatXml, readPrimaryEntityName, XmlFormatError } from "./formatXml";
import {
  collectionNameTaken,
  createCollection,
  saveQuery,
  uniqueCollectionName,
  type LibraryResult,
} from "./queryLibrary";
import type { QueryLibrary, SavedQuery } from "./types";

export const COLLECTION_FILE_FORMAT = "dyno.fetchxml-collection";
export const COLLECTION_FILE_VERSION = 1;

export type ClashAction = "merge" | "rename" | "replace";

export interface CollectionFileQuery {
  name: string;
  description: string;
  fetchXml: string;
}

export interface CollectionFile {
  format: typeof COLLECTION_FILE_FORMAT;
  version: typeof COLLECTION_FILE_VERSION;
  collections: Array<{ name: string; queries: CollectionFileQuery[] }>;
  ungrouped: CollectionFileQuery[];
}

export interface ImportPreviewCollection {
  name: string;
  queryCount: number;
  clash: boolean;
}

export interface ImportPreview {
  file: CollectionFile;
  collections: ImportPreviewCollection[];
  ungroupedCount: number;
  queryCount: number;
}

export type ParseCollectionFileResult =
  | { ok: true; preview: ImportPreview }
  | { ok: false; error: string };

export function exportLibraryFile(
  library: QueryLibrary,
  collectionId?: string | null,
): CollectionFile {
  if (collectionId) {
    const collection = library.collections.find((item) => item.id === collectionId);
    return {
      format: COLLECTION_FILE_FORMAT,
      version: COLLECTION_FILE_VERSION,
      collections: collection
        ? [{ name: collection.name, queries: exportQueries(library.queries, collection.id) }]
        : [],
      ungrouped: [],
    };
  }

  return {
    format: COLLECTION_FILE_FORMAT,
    version: COLLECTION_FILE_VERSION,
    collections: library.collections.map((collection) => ({
      name: collection.name,
      queries: exportQueries(library.queries, collection.id),
    })),
    ungrouped: exportQueries(library.queries, null),
  };
}

export function serializeCollectionFile(file: CollectionFile): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}

export function parseCollectionFile(raw: string, library: QueryLibrary): ParseCollectionFileResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { ok: false, error: "The file is not valid JSON." };
  }

  if (!parsed || typeof parsed !== "object") {
    return { ok: false, error: "The file is not a Dyno FetchXML collection." };
  }

  const record = parsed as Record<string, unknown>;
  if (record.format !== COLLECTION_FILE_FORMAT) {
    return { ok: false, error: "The file is not a Dyno FetchXML collection." };
  }
  if (record.version !== COLLECTION_FILE_VERSION) {
    return { ok: false, error: "This collection file version is not supported." };
  }
  if (!Array.isArray(record.collections)) {
    return { ok: false, error: "The collection file is missing its collections." };
  }

  const collections: CollectionFile["collections"] = [];
  const seenNames = new Set<string>();
  for (const [index, value] of record.collections.entries()) {
    const collection = readFileCollection(value, index);
    if (!collection.ok) return collection;
    const key = collection.collection.name.toLowerCase();
    if (seenNames.has(key)) {
      return { ok: false, error: `The file has more than one collection named "${collection.collection.name}".` };
    }
    seenNames.add(key);
    collections.push(collection.collection);
  }

  const ungroupedSource = record.ungrouped === undefined ? [] : record.ungrouped;
  if (!Array.isArray(ungroupedSource)) {
    return { ok: false, error: "The ungrouped queries in this file are not valid." };
  }
  const ungrouped = readFileQueries(ungroupedSource, "Ungrouped");
  if (!ungrouped.ok) return ungrouped;

  const file: CollectionFile = {
    format: COLLECTION_FILE_FORMAT,
    version: COLLECTION_FILE_VERSION,
    collections,
    ungrouped: ungrouped.queries,
  };

  return {
    ok: true,
    preview: {
      file,
      collections: collections.map((collection) => ({
        name: collection.name,
        queryCount: collection.queries.length,
        clash: collectionNameTaken(library, collection.name),
      })),
      ungroupedCount: ungrouped.queries.length,
      queryCount: collections.reduce((sum, collection) => sum + collection.queries.length, 0) + ungrouped.queries.length,
    },
  };
}

export function applyImport(
  library: QueryLibrary,
  file: CollectionFile,
  clashActions: Record<string, ClashAction>,
  context: { connectionId: string; environment: string },
): LibraryResult {
  let next = library;

  for (const collection of file.collections) {
    const existing = next.collections.find(
      (item) => item.name.toLowerCase() === collection.name.toLowerCase(),
    );
    const action = existing ? clashActions[collection.name] ?? clashActions[existing.name] : undefined;
    if (existing && !action) {
      return { ok: false, error: `Choose how to import "${collection.name}".` };
    }

    if (existing && action === "replace") {
      next = {
        ...next,
        queries: next.queries.filter((query) => query.collectionId !== existing.id),
      };
      const imported = importQueries(next, collection.queries, existing.id, context);
      if (!imported.ok) return imported;
      next = imported.library;
      continue;
    }

    let targetId = existing?.id ?? null;
    if (!existing || action === "rename") {
      const created = createCollection(next, existing ? uniqueCollectionName(next, collection.name) : collection.name);
      if (!created.ok) return created;
      next = created.library;
      targetId = next.collections[next.collections.length - 1]?.id ?? null;
    }

    const imported = importQueries(next, collection.queries, targetId, context);
    if (!imported.ok) return imported;
    next = imported.library;
  }

  const ungrouped = importQueries(next, file.ungrouped, null, context);
  if (!ungrouped.ok) return ungrouped;
  return ungrouped;
}

export function suggestedExportName(collectionName?: string): string {
  const base = (collectionName ?? "fetchxml-library")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "fetchxml-library";
  return `${base}.json`;
}

function exportQueries(queries: readonly SavedQuery[], collectionId: string | null): CollectionFileQuery[] {
  return queries
    .filter((query) => query.collectionId === collectionId)
    .sort((left, right) => left.order - right.order)
    .map((query) => ({
      name: query.name,
      description: query.description,
      fetchXml: query.fetchXml,
    }));
}

function readFileCollection(
  value: unknown,
  index: number,
): { ok: true; collection: CollectionFile["collections"][number] } | { ok: false; error: string } {
  if (!value || typeof value !== "object") {
    return { ok: false, error: `Collection ${index + 1} is not valid.` };
  }
  const record = value as Record<string, unknown>;
  if (typeof record.name !== "string" || !record.name.trim()) {
    return { ok: false, error: `Collection ${index + 1} needs a name.` };
  }
  if (!Array.isArray(record.queries)) {
    return { ok: false, error: `Collection "${record.name.trim()}" is missing its queries.` };
  }
  const queries = readFileQueries(record.queries, record.name.trim());
  if (!queries.ok) return queries;
  return { ok: true, collection: { name: record.name.trim(), queries: queries.queries } };
}

function readFileQueries(
  values: unknown[],
  groupName: string,
): { ok: true; queries: CollectionFileQuery[] } | { ok: false; error: string } {
  const queries: CollectionFileQuery[] = [];
  for (const [index, value] of values.entries()) {
    if (!value || typeof value !== "object") {
      return { ok: false, error: `${groupName} query ${index + 1} is not valid.` };
    }
    const record = value as Record<string, unknown>;
    if (typeof record.name !== "string" || !record.name.trim()) {
      return { ok: false, error: `${groupName} query ${index + 1} needs a name.` };
    }
    if (typeof record.fetchXml !== "string") {
      return { ok: false, error: `"${record.name.trim()}" is missing FetchXML.` };
    }
    const description = typeof record.description === "string" ? record.description : "";
    try {
      const formatted = formatXml(record.fetchXml);
      if (!readPrimaryEntityName(formatted)) {
        return { ok: false, error: `"${record.name.trim()}" must include an <entity> name.` };
      }
      queries.push({ name: record.name.trim(), description, fetchXml: formatted });
    } catch (error) {
      const detail = error instanceof XmlFormatError ? error.message : "Please check the input XML.";
      return { ok: false, error: `"${record.name.trim()}" has invalid FetchXML. ${detail}` };
    }
  }
  return { ok: true, queries };
}

function importQueries(
  library: QueryLibrary,
  queries: readonly CollectionFileQuery[],
  collectionId: string | null,
  context: { connectionId: string; environment: string },
): LibraryResult {
  let next = library;
  for (const query of queries) {
    const saved = saveQuery(next, {
      fetchXml: query.fetchXml,
      name: query.name,
      description: query.description,
      connectionId: context.connectionId,
      environment: context.environment,
      collectionId,
    });
    if (!saved.ok) return saved;
    next = saved.library;
  }
  return { ok: true, library: next };
}
