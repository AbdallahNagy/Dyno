import {
  COLLECTION_NAME_MAX_LENGTH,
  createCollection,
  defaultQueryName,
  findCollectionByName,
  normalizeFetchXml,
  prepareFetchXml,
  QUERY_NAME_MAX_LENGTH,
  queriesInCollection,
  uniqueCollectionName,
} from "./queryLibrary";
import type { QueryLibraryState, SavedQuery } from "./types";

export const COLLECTION_FILE_FORMAT = "dyno.fetchxml-collection";
export const COLLECTION_FILE_VERSION = 1;

/**
 * The shared file. It holds no connection or environment, so it can be
 * imported on another machine and run against any environment.
 */
export interface CollectionFile {
  format: typeof COLLECTION_FILE_FORMAT;
  version: typeof COLLECTION_FILE_VERSION;
  exportedAt: string;
  collections: CollectionFileCollection[];
  /** Queries outside any collection; only in a whole-library export. */
  ungrouped?: CollectionFileQuery[];
}

export interface CollectionFileCollection {
  name: string;
  /** In run order. */
  queries: CollectionFileQuery[];
}

export interface CollectionFileQuery {
  name: string;
  description: string;
  table: string;
  fetchXml: string;
}

// ---------------------------------------------------------------------------
// Export

/** One collection, or the whole library (every collection plus Ungrouped) when `collectionId` is omitted. */
export function exportCollectionFile(
  library: QueryLibraryState,
  options: { collectionId?: string; exportedAt?: string } = {},
): string {
  const collections = options.collectionId
    ? library.collections.filter((collection) => collection.id === options.collectionId)
    : library.collections;
  const file: CollectionFile = {
    format: COLLECTION_FILE_FORMAT,
    version: COLLECTION_FILE_VERSION,
    exportedAt: options.exportedAt ?? new Date().toISOString(),
    collections: collections.map((collection) => ({
      name: collection.name,
      queries: queriesInCollection(library, collection.id).map(toFileQuery),
    })),
  };
  if (!options.collectionId) file.ungrouped = queriesInCollection(library, null).map(toFileQuery);
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** "recognition-insight-deployment.fetchxml.json", or "fetchxml-library.json" for the whole library. */
export function exportFileName(collectionName?: string): string {
  if (!collectionName) return "fetchxml-library.json";
  const slug = collectionName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "collection"}.fetchxml.json`;
}

function toFileQuery(query: SavedQuery): CollectionFileQuery {
  return {
    name: query.name,
    description: query.description,
    table: query.table,
    fetchXml: query.fetchXml,
  };
}

// ---------------------------------------------------------------------------
// Import

export type ClashResolution = "merge" | "rename" | "replace";

export interface ImportQuery {
  name: string;
  description: string;
  table: string;
  fetchXml: string;
}

export interface ImportSkipped {
  name: string;
  reason: string;
}

export interface ImportCollectionPlan {
  name: string;
  queries: ImportQuery[];
  skipped: ImportSkipped[];
  /** The library's collection with the same name, if any. */
  existing: { id: string; name: string; queryCount: number } | null;
}

export interface ImportPlan {
  collections: ImportCollectionPlan[];
  ungrouped: { queries: ImportQuery[]; skipped: ImportSkipped[] };
}

export type ImportPlanResult = { ok: true; plan: ImportPlan } | { ok: false; error: string };

/** Reads a collection file and checks every query, without changing the library. */
export function planImport(library: QueryLibraryState, text: string): ImportPlanResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "The file is not valid JSON." };
  }
  if (!parsed || typeof parsed !== "object") return { ok: false, error: notACollectionFile };
  const file = parsed as Record<string, unknown>;
  if (file.format !== COLLECTION_FILE_FORMAT) return { ok: false, error: notACollectionFile };
  if (!Number.isInteger(file.version) || Number(file.version) < 1) return { ok: false, error: notACollectionFile };
  if (Number(file.version) > COLLECTION_FILE_VERSION) {
    return {
      ok: false,
      error: "The file was made by a newer version of Dyno. Update Dyno to import it.",
    };
  }
  if (!Array.isArray(file.collections)) return { ok: false, error: notACollectionFile };
  if (file.ungrouped !== undefined && !Array.isArray(file.ungrouped)) {
    return { ok: false, error: notACollectionFile };
  }

  const collections: ImportCollectionPlan[] = [];
  for (const [index, raw] of file.collections.entries()) {
    const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const name = typeof record.name === "string" && record.name.trim()
      ? record.name.trim().slice(0, COLLECTION_NAME_MAX_LENGTH).trimEnd()
      : `Imported collection ${index + 1}`;
    if (!Array.isArray(record.queries)) {
      return { ok: false, error: `The collection "${name}" has no list of queries.` };
    }
    // Two collections with one name in the same file land in one collection.
    const key = name.toLocaleLowerCase();
    const { queries, skipped } = readQueries(record.queries);
    const earlier = collections.find((collection) => collection.name.toLocaleLowerCase() === key);
    if (earlier) {
      earlier.queries.push(...queries);
      earlier.skipped.push(...skipped);
      continue;
    }
    const existing = findCollectionByName(library, name);
    collections.push({
      name,
      queries,
      skipped,
      existing: existing
        ? {
          id: existing.id,
          name: existing.name,
          queryCount: queriesInCollection(library, existing.id).length,
        }
        : null,
    });
  }

  const ungrouped = readQueries(file.ungrouped);
  if (collections.length === 0 && ungrouped.queries.length === 0 && ungrouped.skipped.length === 0) {
    return { ok: false, error: "The file has no collections or queries to import." };
  }
  return { ok: true, plan: { collections, ungrouped } };
}

export interface ImportSummary {
  added: number;
  /** Queries skipped because the target collection already had them. */
  duplicates: number;
  collections: number;
}

/**
 * Adds the plan to the library. A collection whose name is taken is merged
 * (new queries go to the end), replaced (its queries are deleted first), or
 * imported under a new name. Replacing with no valid queries keeps the
 * collection as it is. Imported queries belong to no environment.
 */
export function applyImport(
  library: QueryLibraryState,
  plan: ImportPlan,
  resolutions: readonly ClashResolution[],
  options: { now?: string; createId?: () => string } = {},
): { library: QueryLibraryState; summary: ImportSummary } {
  const now = options.now ?? new Date().toISOString();
  const createId = options.createId ?? (() => crypto.randomUUID());
  let next = library;
  const summary: ImportSummary = { added: 0, duplicates: 0, collections: 0 };

  plan.collections.forEach((collectionPlan, index) => {
    const existing = collectionPlan.existing
      ? next.collections.find((collection) => collection.id === collectionPlan.existing?.id)
      : undefined;
    const resolution = existing ? resolutions[index] ?? "merge" : null;

    let collectionId: string;
    if (existing && resolution !== "rename") {
      collectionId = existing.id;
      if (resolution === "replace" && collectionPlan.queries.length) {
        next = { ...next, queries: next.queries.filter((query) => query.collectionId !== existing.id) };
      }
    } else {
      const created = createCollection(next, uniqueCollectionName(next, collectionPlan.name), {
        id: createId(),
        createdAt: now,
      });
      if (!created.ok) return;
      next = created.library;
      collectionId = created.collection.id;
      summary.collections += 1;
    }
    next = addQueries(next, collectionId, collectionPlan.queries, summary, now, createId);
  });

  next = addQueries(next, null, plan.ungrouped.queries, summary, now, createId);
  return { library: next, summary };
}

/**
 * Adds queries to the end of a collection. Each query it already holds cancels
 * out one with the same FetchXML, so importing a file twice adds nothing, while
 * a step the file repeats (a check before and after) is kept.
 */
function addQueries(
  library: QueryLibraryState,
  collectionId: string | null,
  queries: readonly ImportQuery[],
  summary: ImportSummary,
  savedAt: string,
  createId: () => string,
): QueryLibraryState {
  const members = library.queries.filter((query) => query.collectionId === collectionId);
  const present = new Map<string, number>();
  for (const member of members) {
    const key = normalizeFetchXml(member.fetchXml);
    present.set(key, (present.get(key) ?? 0) + 1);
  }
  let order = members.length;
  const added: SavedQuery[] = [];
  for (const query of queries) {
    const held = present.get(query.fetchXml) ?? 0;
    if (held > 0) {
      present.set(query.fetchXml, held - 1);
      summary.duplicates += 1;
      continue;
    }
    added.push({
      id: createId(),
      name: query.name,
      table: query.table,
      description: query.description,
      environment: "",
      connectionId: "",
      fetchXml: query.fetchXml,
      savedAt,
      collectionId,
      order: order++,
    });
  }
  summary.added += added.length;
  return added.length ? { ...library, queries: [...library.queries, ...added] } : library;
}

function readQueries(value: unknown): { queries: ImportQuery[]; skipped: ImportSkipped[] } {
  const queries: ImportQuery[] = [];
  const skipped: ImportSkipped[] = [];
  if (!Array.isArray(value)) return { queries, skipped };

  value.forEach((raw, index) => {
    const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const description = typeof record.description === "string" ? record.description.trim() : "";
    const givenName = typeof record.name === "string" ? record.name.trim() : "";
    const label = givenName || `Query ${index + 1}`;
    if (typeof record.fetchXml !== "string" || !record.fetchXml.trim()) {
      skipped.push({ name: label, reason: "It has no FetchXML." });
      return;
    }
    const prepared = prepareFetchXml(record.fetchXml);
    if (!prepared.ok) {
      skipped.push({ name: label, reason: prepared.error });
      return;
    }
    queries.push({
      name: (givenName || defaultQueryName(description, prepared.table)).slice(0, QUERY_NAME_MAX_LENGTH),
      description,
      table: prepared.table,
      fetchXml: prepared.fetchXml,
    });
  });
  return { queries, skipped };
}

const notACollectionFile = "The file is not a Dyno FetchXML collection.";
