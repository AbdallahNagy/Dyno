import { describe, expect, it } from "vitest";
import { buildExecuteRequest, emptyFetchMessage } from "../../model/executeRequest";
import { fetchErrorMessage } from "../../model/fetchError";
import {
  createCollection,
  deleteCollection,
  deleteQuery,
  emptyLibrary,
  filterQueries,
  loadLibrary,
  moveQuery,
  QUERY_LIBRARY_STORAGE_KEY,
  renameCollection,
  reorderQuery,
  saveQuery,
  writeLibrary,
  type QueryStore,
} from "../../model/queryLibrary";
import {
  applyImport,
  exportLibraryFile,
  parseCollectionFile,
  serializeCollectionFile,
} from "../../model/queryLibraryIo";
import { resultSummary } from "../../model/resultSummary";
import axios from "axios";

function memoryStore(): QueryStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

const accountQuery = "<fetch><entity name=\"account\"><attribute name=\"name\" /></entity></fetch>";
const contactQuery = "<fetch><entity name=\"contact\"><attribute name=\"fullname\" /></entity></fetch>";

function save(
  library: ReturnType<typeof emptyLibrary>,
  input: {
    fetchXml: string;
    name: string;
    description?: string;
    collectionId?: string | null;
    connectionId?: string;
  },
  options: { id?: string; savedAt?: string } = {},
) {
  const result = saveQuery(library, {
    fetchXml: input.fetchXml,
    name: input.name,
    description: input.description ?? "",
    connectionId: input.connectionId ?? "Dev",
    environment: "Dev",
    collectionId: input.collectionId ?? null,
  }, options);
  if (!result.ok) throw new Error(result.error);
  return result.library;
}

describe("query library", () => {
  it("saves a named query and replaces a duplicate in the same collection", () => {
    const created = save(emptyLibrary(), {
      fetchXml: accountQuery,
      name: "Active accounts",
      description: "Named accounts",
    }, { id: "query-1", savedAt: "2026-09-01T00:00:00.000Z" });

    expect(created.queries[0]).toMatchObject({
      id: "query-1",
      name: "Active accounts",
      table: "account",
      description: "Named accounts",
      collectionId: null,
      order: 0,
    });

    const replaced = save(created, {
      fetchXml: "  <fetch> <entity name=\"account\"> <attribute name=\"name\" /> </entity> </fetch> ",
      name: "Renamed",
      description: "Updated",
    }, { id: "query-2", savedAt: "2026-09-02T00:00:00.000Z" });

    expect(replaced.queries).toHaveLength(1);
    expect(replaced.queries[0]?.id).toBe("query-1");
    expect(replaced.queries[0]?.name).toBe("Renamed");
    expect(replaced.queries[0]?.order).toBe(0);
  });

  it("keeps the same FetchXML in two collections and requires a name", () => {
    const withCollection = createCollection(emptyLibrary(), "Deployment", { id: "col-1" });
    if (!withCollection.ok) throw new Error(withCollection.error);

    const ungrouped = save(withCollection.library, {
      fetchXml: accountQuery,
      name: "Accounts",
    }, { id: "ungrouped" });
    const grouped = save(ungrouped, {
      fetchXml: accountQuery,
      name: "Accounts in deployment",
      collectionId: "col-1",
    }, { id: "grouped" });

    expect(grouped.queries.map((query) => query.id)).toEqual(["ungrouped", "grouped"]);

    expect(saveQuery(emptyLibrary(), {
      fetchXml: accountQuery,
      name: "  ",
      description: "",
      connectionId: "Dev",
      environment: "Dev",
      collectionId: null,
    })).toEqual({ ok: false, error: "Enter a name for this query." });
  });

  it("creates, renames and deletes collections, moving queries to Ungrouped", () => {
    const created = createCollection(emptyLibrary(), "Recognition Insight", { id: "col-1" });
    if (!created.ok) throw new Error(created.error);
    expect(createCollection(created.library, "recognition insight")).toEqual({
      ok: false,
      error: "A collection with that name already exists.",
    });

    const renamed = renameCollection(created.library, "col-1", "Recognition Insight deployment");
    if (!renamed.ok) throw new Error(renamed.error);
    expect(renamed.library.collections[0]?.name).toBe("Recognition Insight deployment");

    const saved = save(renamed.library, {
      fetchXml: accountQuery,
      name: "Accounts",
      collectionId: "col-1",
    }, { id: "q1" });
    const deleted = deleteQuery(
      { collections: saved.collections, queries: saved.queries },
      "missing",
    );
    expect(deleted.queries).toHaveLength(1);

    const afterDelete = deleteCollection(saved, "col-1");
    expect(afterDelete.collections).toEqual([]);
    expect(afterDelete.queries[0]).toMatchObject({ id: "q1", collectionId: null, order: 0 });
  });

  it("reorders queries inside a collection and keeps that order after reload", () => {
    const created = createCollection(emptyLibrary(), "Steps", { id: "col-1" });
    if (!created.ok) throw new Error(created.error);
    const first = save(created.library, { fetchXml: accountQuery, name: "First", collectionId: "col-1" }, { id: "a" });
    const second = save(first, { fetchXml: contactQuery, name: "Second", collectionId: "col-1" }, { id: "b" });

    const reordered = reorderQuery(second, "b", 0);
    expect(reordered.queries.filter((query) => query.collectionId === "col-1").sort((left, right) => left.order - right.order).map((query) => query.id)).toEqual(["b", "a"]);

    const store = memoryStore();
    writeLibrary(store, reordered);
    expect(loadLibrary(store).queries.sort((left, right) => left.order - right.order).map((query) => query.id)).toEqual(["b", "a"]);
  });

  it("filters by connection, name and collection, and ignores old or corrupt storage", () => {
    const created = createCollection(emptyLibrary(), "People", { id: "col-1" });
    if (!created.ok) throw new Error(created.error);
    const first = save(created.library, {
      fetchXml: accountQuery,
      name: "Accounts",
      connectionId: "Dev",
    }, { id: "dev" });
    const second = save(first, {
      fetchXml: contactQuery,
      name: "Contacts",
      collectionId: "col-1",
      connectionId: "Prod",
    }, { id: "prod" });

    expect(filterQueries(second, {
      connectionId: "Dev",
      allEnvironments: false,
      search: "",
    }).map((query) => query.id)).toEqual(["dev"]);

    expect(filterQueries(second, {
      connectionId: "Dev",
      allEnvironments: true,
      search: "Contacts",
    }).map((query) => query.id)).toEqual(["prod"]);

    expect(filterQueries(second, {
      connectionId: "Dev",
      allEnvironments: true,
      search: "People",
    }).map((query) => query.id)).toEqual(["prod"]);

    const store = memoryStore();
    writeLibrary(store, second);
    expect(loadLibrary(store).queries).toHaveLength(2);

    store.setItem(QUERY_LIBRARY_STORAGE_KEY, "{");
    expect(loadLibrary(store)).toEqual(emptyLibrary());

    store.setItem("dyno.fetchxml-tester.queries", JSON.stringify([{ id: "old" }]));
    store.setItem("powertools.fetchxml-tester.queries", JSON.stringify([{ id: "legacy" }]));
    store.values.delete(QUERY_LIBRARY_STORAGE_KEY);
    expect(loadLibrary(store)).toEqual(emptyLibrary());
  });

  it("moves a query between collections and appends it at the end", () => {
    const created = createCollection(emptyLibrary(), "Target", { id: "col-1" });
    if (!created.ok) throw new Error(created.error);
    const first = save(created.library, { fetchXml: accountQuery, name: "Accounts" }, { id: "a" });
    const second = save(first, { fetchXml: contactQuery, name: "Contacts", collectionId: "col-1" }, { id: "b" });
    const moved = moveQuery(second, "a", "col-1");
    expect(moved.queries.find((query) => query.id === "a")).toMatchObject({ collectionId: "col-1", order: 1 });
    expect(moved.queries.find((query) => query.id === "b")).toMatchObject({ order: 0 });
  });
});

describe("collection import and export", () => {
  it("round-trips a collection with names, descriptions and order", () => {
    const created = createCollection(emptyLibrary(), "Recognition Insight deployment", { id: "col-1" });
    if (!created.ok) throw new Error(created.error);
    const first = save(created.library, {
      fetchXml: accountQuery,
      name: "Accounts",
      description: "Step 1",
      collectionId: "col-1",
    }, { id: "a" });
    const second = save(first, {
      fetchXml: contactQuery,
      name: "Contacts",
      description: "Step 2",
      collectionId: "col-1",
    }, { id: "b" });
    const ordered = reorderQuery(second, "b", 0);

    const exported = exportLibraryFile(ordered, "col-1");
    expect(exported).toEqual({
      format: "dyno.fetchxml-collection",
      version: 1,
      collections: [{
        name: "Recognition Insight deployment",
        queries: [
          { name: "Contacts", description: "Step 2", fetchXml: expect.stringContaining("contact") },
          { name: "Accounts", description: "Step 1", fetchXml: expect.stringContaining("account") },
        ],
      }],
      ungrouped: [],
    });
    expect(JSON.stringify(exported)).not.toContain("connectionId");

    const parsed = parseCollectionFile(serializeCollectionFile(exported), emptyLibrary());
    if (!parsed.ok) throw new Error(parsed.error);
    const imported = applyImport(emptyLibrary(), parsed.preview.file, {}, {
      connectionId: "Other",
      environment: "Other env",
    });
    if (!imported.ok) throw new Error(imported.error);
    expect(imported.library.collections[0]?.name).toBe("Recognition Insight deployment");
    expect(imported.library.queries.sort((left, right) => left.order - right.order).map((query) => query.name)).toEqual([
      "Contacts",
      "Accounts",
    ]);
    expect(imported.library.queries.every((query) => query.connectionId === "Other")).toBe(true);
  });

  it("previews clashes and can merge, rename or replace", () => {
    const created = createCollection(emptyLibrary(), "Deployment", { id: "col-1" });
    if (!created.ok) throw new Error(created.error);
    const existing = save(created.library, {
      fetchXml: accountQuery,
      name: "Accounts",
      collectionId: "col-1",
    }, { id: "a" });

    const file = {
      format: "dyno.fetchxml-collection" as const,
      version: 1 as const,
      collections: [{
        name: "Deployment",
        queries: [{ name: "Contacts", description: "", fetchXml: contactQuery }],
      }],
      ungrouped: [],
    };
    const parsed = parseCollectionFile(serializeCollectionFile(file), existing);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.preview.collections[0]).toMatchObject({ name: "Deployment", clash: true, queryCount: 1 });

    const merged = applyImport(existing, parsed.preview.file, { Deployment: "merge" }, {
      connectionId: "Dev",
      environment: "Dev",
    });
    if (!merged.ok) throw new Error(merged.error);
    expect(merged.library.queries.map((query) => query.name).sort()).toEqual(["Accounts", "Contacts"]);

    const renamed = applyImport(existing, parsed.preview.file, { Deployment: "rename" }, {
      connectionId: "Dev",
      environment: "Dev",
    });
    if (!renamed.ok) throw new Error(renamed.error);
    expect(renamed.library.collections.map((collection) => collection.name)).toEqual(["Deployment", "Deployment (2)"]);

    const replaced = applyImport(existing, parsed.preview.file, { Deployment: "replace" }, {
      connectionId: "Dev",
      environment: "Dev",
    });
    if (!replaced.ok) throw new Error(replaced.error);
    expect(replaced.library.queries.map((query) => query.name)).toEqual(["Contacts"]);
  });

  it("rejects a file with invalid FetchXML", () => {
    expect(parseCollectionFile(JSON.stringify({
      format: "dyno.fetchxml-collection",
      version: 1,
      collections: [{ name: "Broken", queries: [{ name: "Bad", description: "", fetchXml: "<nope>" }] }],
    }), emptyLibrary())).toMatchObject({ ok: false });
  });
});

describe("execute request", () => {
  it("blocks an empty query and posts the editor text unchanged", () => {
    expect(emptyFetchMessage("  ")).toBe(
      "Please provide a FetchXML query before trying to execute it.",
    );
    expect(emptyFetchMessage(accountQuery)).toBeNull();
    expect(buildExecuteRequest(accountQuery, false)).toEqual({
      fetchXml: accountQuery,
      preserveFetchXml: true,
      valueMode: "raw",
    });
    expect(buildExecuteRequest(accountQuery, true).valueMode).toBe("formatted");
    expect(buildExecuteRequest(accountQuery, false)).not.toHaveProperty("page");
  });

  it("summarizes one page and reads the sidecar error", () => {
    expect(resultSummary(3, true)).toBe("Number of rows returned: 3 (More records: true)");
    const error = new axios.AxiosError("Request failed");
    error.response = {
      data: { error: "0x80040216 The query is invalid." },
      status: 400,
      statusText: "Bad Request",
      headers: {},
      config: { headers: new axios.AxiosHeaders() },
    };
    expect(fetchErrorMessage(error)).toBe("0x80040216 The query is invalid.");
  });
});
