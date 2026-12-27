import { describe, expect, it } from "vitest";
import axios from "axios";
import {
  applyImport,
  COLLECTION_FILE_FORMAT,
  exportCollectionFile,
  exportFileName,
  planImport,
} from "../../model/collectionFile";
import { buildExecuteRequest, emptyFetchMessage } from "../../model/executeRequest";
import { fetchErrorMessage } from "../../model/fetchError";
import {
  COLLECTION_NAME_MAX_LENGTH,
  createCollection,
  deleteCollection,
  deleteQuery,
  EMPTY_LIBRARY,
  groupLibrary,
  loadLibrary,
  moveQuery,
  moveQueryToCollection,
  QUERY_LIBRARY_STORAGE_KEY,
  queriesInCollection,
  renameCollection,
  saveQuery,
  updateQueryDetails,
  updateQueryFetchXml,
  writeLibrary,
  type QueryStore,
  type SaveQueryInput,
} from "../../model/queryLibrary";
import { resultSummary } from "../../model/resultSummary";
import type { QueryLibraryState } from "../../model/types";

function keyedStore(): QueryStore & { values: Map<string, string> } {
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
const leadQuery = "<fetch><entity name=\"lead\"><attribute name=\"subject\" /></entity></fetch>";

function input(overrides: Partial<SaveQueryInput> = {}): SaveQueryInput {
  return {
    fetchXml: accountQuery,
    name: "Accounts",
    description: "",
    collectionId: null,
    connectionId: "Dev",
    environment: "Dev",
    ...overrides,
  };
}

function save(
  library: QueryLibraryState,
  overrides: Partial<SaveQueryInput>,
  options: { id?: string; savedAt?: string } = {},
): QueryLibraryState {
  const result = saveQuery(library, input(overrides), options);
  if (!result.ok) throw new Error(result.error);
  return result.library;
}

function withCollection(library: QueryLibraryState, id: string, name: string): QueryLibraryState {
  const result = createCollection(library, name, { id, createdAt: "2026-09-01T00:00:00.000Z" });
  if (!result.ok) throw new Error(result.error);
  return result.library;
}

const names = (library: QueryLibraryState, collectionId: string | null) =>
  queriesInCollection(library, collectionId).map((query) => query.name);

describe("saving queries", () => {
  it("saves a named query under its entity name", () => {
    const created = saveQuery(EMPTY_LIBRARY, input({ name: "  Active accounts ", description: "All of them" }), {
      id: "query-1",
      savedAt: "2026-09-01T00:00:00.000Z",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.query).toMatchObject({
      id: "query-1",
      name: "Active accounts",
      table: "account",
      description: "All of them",
      connectionId: "Dev",
      collectionId: null,
    });
    expect(created.query.fetchXml).toContain("<entity name=\"account\">");
  });

  it("never changes a saved query, even one with the same FetchXML", () => {
    let library = withCollection(EMPTY_LIBRARY, "deploy", "Deploy");
    library = save(library, { name: "Before", collectionId: "deploy" }, { id: "a" });
    library = save(library, { name: "After", collectionId: "deploy" }, { id: "b" });
    expect(names(library, "deploy")).toEqual(["Before", "After"]);
  });

  it("creates the new collection only when the query is saved", () => {
    const failed = saveQuery(EMPTY_LIBRARY, input({ fetchXml: "<fetch>", newCollectionName: "Deploy" }));
    expect(failed.ok).toBe(false);

    const library = save(EMPTY_LIBRARY, { newCollectionName: "Deploy" }, { id: "a" });
    expect(library.collections.map((collection) => collection.name)).toEqual(["Deploy"]);
    expect(names(library, library.collections[0]!.id)).toEqual(["Accounts"]);
    expect(saveQuery(library, input({ newCollectionName: "deploy" }))).toEqual({
      ok: false,
      error: "A collection named \"Deploy\" already exists.",
    });

    const moved = updateQueryDetails(library, "a", {
      name: "Accounts",
      description: "",
      collectionId: null,
      newCollectionName: "Later",
    });
    if (!moved.ok) throw new Error(moved.error);
    const later = moved.library.collections.find((collection) => collection.name === "Later")!;
    expect(names(moved.library, later.id)).toEqual(["Accounts"]);
  });

  it("requires a name, an entity and an existing collection", () => {
    expect(saveQuery(EMPTY_LIBRARY, input({ name: "  " }))).toEqual({
      ok: false,
      error: "Enter a name for the query.",
    });
    expect(saveQuery(EMPTY_LIBRARY, input({ fetchXml: "<fetch></fetch>" }))).toEqual({
      ok: false,
      error: "FetchXML must include an <entity> name before it can be saved.",
    });
    expect(saveQuery(EMPTY_LIBRARY, input({ collectionId: "missing" })).ok).toBe(false);
  });

  it("keeps underscores in the table name", () => {
    const library = save(EMPTY_LIBRARY, {
      fetchXml: "<fetch><entity name=\"new_widget\"><attribute name=\"new_name\" /></entity></fetch>",
    });
    expect(library.queries[0]?.table).toBe("new_widget");
  });

  it("updates only the FetchXML of a saved query", () => {
    let library = withCollection(EMPTY_LIBRARY, "deploy", "Deploy");
    library = save(library, { name: "One", description: "First", collectionId: "deploy" }, { id: "one" });
    library = save(library, { name: "Two", fetchXml: contactQuery, collectionId: "deploy" }, { id: "two" });
    const updated = updateQueryFetchXml(library, "one", leadQuery);
    if (!updated.ok) throw new Error(updated.error);

    expect(names(updated.library, "deploy")).toEqual(["One", "Two"]);
    expect(updated.library.queries.find((query) => query.id === "one")).toMatchObject({
      name: "One",
      description: "First",
      table: "lead",
      connectionId: "Dev",
    });
    expect(updateQueryFetchXml(library, "one", "<fetch>").ok).toBe(false);
    expect(updateQueryFetchXml(library, "gone", leadQuery).ok).toBe(false);
  });
});

describe("collections and ordering", () => {
  function deployment(): QueryLibraryState {
    let library = withCollection(EMPTY_LIBRARY, "deploy", "Recognition Insight deployment");
    library = save(library, { name: "Accounts", collectionId: "deploy" }, { id: "a" });
    library = save(library, { name: "Contacts", fetchXml: contactQuery, collectionId: "deploy" }, { id: "c" });
    library = save(library, { name: "Leads", fetchXml: leadQuery, collectionId: "deploy" }, { id: "l" });
    return library;
  }

  it("appends new queries in save order instead of newest first", () => {
    expect(names(deployment(), "deploy")).toEqual(["Accounts", "Contacts", "Leads"]);
  });

  it("reorders inside a collection and keeps the order after a write and load", () => {
    let library = moveQuery(deployment(), "l", "a", "before");
    expect(names(library, "deploy")).toEqual(["Leads", "Accounts", "Contacts"]);
    library = moveQuery(library, "l", "c", "after");
    expect(names(library, "deploy")).toEqual(["Accounts", "Contacts", "Leads"]);

    const store = keyedStore();
    writeLibrary(store, moveQuery(library, "a", "l", "after"));
    const reloaded = loadLibrary(store);
    expect(names(reloaded, "deploy")).toEqual(["Contacts", "Leads", "Accounts"]);
    expect(queriesInCollection(reloaded, "deploy").map((query) => query.order)).toEqual([0, 1, 2]);
  });

  it("moves queries between collections and closes the gap it leaves", () => {
    let library = withCollection(deployment(), "other", "Other");
    library = moveQueryToCollection(library, "c", "other");
    expect(names(library, "deploy")).toEqual(["Accounts", "Leads"]);
    expect(names(library, "other")).toEqual(["Contacts"]);
    expect(queriesInCollection(library, "deploy").map((query) => query.order)).toEqual([0, 1]);

    library = moveQuery(library, "a", "c", "before");
    expect(names(library, "other")).toEqual(["Accounts", "Contacts"]);

    const edited = updateQueryDetails(library, "l", { name: "Leads last", description: "x", collectionId: "other" });
    if (!edited.ok) throw new Error(edited.error);
    expect(names(edited.library, "other")).toEqual(["Accounts", "Contacts", "Leads last"]);
  });

  it("creates, renames and deletes collections without losing queries", () => {
    const library = deployment();
    expect(createCollection(library, " recognition insight DEPLOYMENT ")).toEqual({
      ok: false,
      error: "A collection named \"Recognition Insight deployment\" already exists.",
    });
    const renamed = renameCollection(library, "deploy", "Go-live");
    if (!renamed.ok) throw new Error(renamed.error);
    expect(renamed.library.collections[0]?.name).toBe("Go-live");

    const deleted = deleteCollection(renamed.library, "deploy");
    expect(deleted.collections).toEqual([]);
    expect(deleted.queries.every((query) => query.collectionId === null)).toBe(true);
    expect(deleted.queries).toHaveLength(3);
    expect(deleteQuery(deleted, "a").queries).toHaveLength(2);
  });

  it("groups by collection, numbers steps from the full order, and searches names", () => {
    let library = deployment();
    library = save(library, { name: "Prod people", fetchXml: contactQuery, connectionId: "Prod" }, { id: "p" });
    library = withCollection(library, "empty", "Archive");

    const groups = groupLibrary(library, { connectionId: "Dev", allEnvironments: false, search: "" });
    expect(groups.map((group) => group.collection?.name ?? "Ungrouped")).toEqual([
      "Archive",
      "Recognition Insight deployment",
    ]);
    expect(groups[1]?.rows.map((row) => [row.step, row.query.name])).toEqual([
      [1, "Accounts"],
      [2, "Contacts"],
      [3, "Leads"],
    ]);

    const searched = groupLibrary(library, { connectionId: "Dev", allEnvironments: true, search: "leads" });
    expect(searched).toHaveLength(1);
    expect(searched[0]?.rows.map((row) => [row.step, row.query.name])).toEqual([[3, "Leads"]]);

    const byCollection = groupLibrary(library, { connectionId: "Dev", allEnvironments: true, search: "recognition" });
    expect(byCollection[0]?.rows).toHaveLength(3);

    const prod = groupLibrary(library, { connectionId: "Prod", allEnvironments: false, search: "" });
    expect(prod.find((group) => group.collection === null)?.rows.map((row) => row.query.name)).toEqual(["Prod people"]);
  });
});

describe("storage", () => {
  const stored = {
    id: "stored",
    name: "Orphan",
    table: "account",
    description: "",
    environment: "Contoso Dev",
    connectionId: "conn-1",
    fetchXml: accountQuery,
    savedAt: "2026-01-01T00:00:00.000Z",
    collectionId: "gone",
    order: 4,
  };

  it("writes a versioned library", () => {
    const store = keyedStore();
    writeLibrary(store, save(EMPTY_LIBRARY, {}, { id: "a" }));
    expect(JSON.parse(store.values.get(QUERY_LIBRARY_STORAGE_KEY)!)).toMatchObject({ version: 1 });
    expect(loadLibrary(store).queries.map((query) => query.id)).toEqual(["a"]);
  });

  it("ignores corrupt storage and puts queries of a missing collection in Ungrouped", () => {
    const store = keyedStore();
    expect(loadLibrary(store)).toEqual(EMPTY_LIBRARY);
    store.setItem(QUERY_LIBRARY_STORAGE_KEY, "{");
    expect(loadLibrary(store)).toEqual(EMPTY_LIBRARY);

    store.setItem(QUERY_LIBRARY_STORAGE_KEY, JSON.stringify({ version: 1, collections: [], queries: [stored] }));
    expect(loadLibrary(store).queries[0]).toMatchObject({ name: "Orphan", collectionId: null, order: 0 });
  });
});

describe("collection files", () => {
  function source(): QueryLibraryState {
    let library = withCollection(EMPTY_LIBRARY, "deploy", "Recognition Insight deployment");
    library = save(library, { name: "Step one", fetchXml: leadQuery, collectionId: "deploy" }, { id: "1" });
    library = save(library, { name: "Step two", fetchXml: accountQuery, collectionId: "deploy" }, { id: "2" });
    library = save(library, { name: "Step three", fetchXml: contactQuery, collectionId: "deploy" }, { id: "3" });
    library = moveQuery(library, "3", "1", "before");
    return save(library, { name: "Scratch", fetchXml: contactQuery }, { id: "loose" });
  }

  let counter = 0;
  const createId = () => `new-${++counter}`;

  it("exports a collection without connection data and imports it elsewhere in order", () => {
    const text = exportCollectionFile(source(), { collectionId: "deploy", exportedAt: "2026-12-01T00:00:00.000Z" });
    const file = JSON.parse(text) as Record<string, unknown>;
    expect(file).toMatchObject({ format: COLLECTION_FILE_FORMAT, version: 1 });
    expect(file).not.toHaveProperty("ungrouped");
    expect(text).not.toContain("connectionId");
    expect(text).not.toContain("\"Dev\"");

    const planned = planImport(EMPTY_LIBRARY, text);
    if (!planned.ok) throw new Error(planned.error);
    const { library, summary } = applyImport(EMPTY_LIBRARY, planned.plan, [], {
      now: "2026-12-02T00:00:00.000Z",
      createId,
    });
    expect(summary).toEqual({ added: 3, duplicates: 0, collections: 1 });
    const imported = library.collections[0]!;
    expect(imported.name).toBe("Recognition Insight deployment");
    expect(names(library, imported.id)).toEqual(["Step three", "Step one", "Step two"]);
    expect(library.queries.every((query) => query.connectionId === "" && query.environment === "")).toBe(true);

    // Imported queries show for every connection.
    const groups = groupLibrary(library, { connectionId: "Any", allEnvironments: false, search: "" });
    expect(groups[0]?.rows).toHaveLength(3);
  });

  it("round-trips the whole library, including Ungrouped", () => {
    const text = exportCollectionFile(source());
    const planned = planImport(EMPTY_LIBRARY, text);
    if (!planned.ok) throw new Error(planned.error);
    expect(planned.plan.ungrouped.queries.map((query) => query.name)).toEqual(["Scratch"]);
    const { library } = applyImport(EMPTY_LIBRARY, planned.plan, [], { createId });
    expect(names(library, null)).toEqual(["Scratch"]);
    expect(library.collections.map((collection) => collection.name)).toEqual(["Recognition Insight deployment"]);
  });

  it("merges, renames or replaces a collection whose name is taken", () => {
    const target = source();
    const file = JSON.stringify({
      format: COLLECTION_FILE_FORMAT,
      version: 1,
      collections: [{
        name: "recognition insight deployment",
        queries: [
          { name: "Already there", fetchXml: leadQuery },
          { name: "Brand new", description: "New step", fetchXml: "<fetch><entity name=\"task\" /></fetch>" },
        ],
      }],
    });
    const planned = planImport(target, file);
    if (!planned.ok) throw new Error(planned.error);
    expect(planned.plan.collections[0]?.existing).toEqual({
      id: "deploy",
      name: "Recognition Insight deployment",
      queryCount: 3,
    });

    const merged = applyImport(target, planned.plan, ["merge"], { createId });
    expect(merged.summary).toEqual({ added: 1, duplicates: 1, collections: 0 });
    expect(names(merged.library, "deploy")).toEqual(["Step three", "Step one", "Step two", "Brand new"]);

    const renamed = applyImport(target, planned.plan, ["rename"], { createId });
    const copy = renamed.library.collections.find((collection) => collection.id !== "deploy")!;
    expect(copy.name).toBe("recognition insight deployment (2)");
    expect(names(renamed.library, copy.id)).toEqual(["Already there", "Brand new"]);

    const replaced = applyImport(target, planned.plan, ["replace"], { createId });
    expect(names(replaced.library, "deploy")).toEqual(["Already there", "Brand new"]);
    expect(replaced.library.queries).toHaveLength(3);
  });

  function plan(library: QueryLibraryState, collections: unknown[]) {
    const planned = planImport(library, JSON.stringify({ format: COLLECTION_FILE_FORMAT, version: 1, collections }));
    if (!planned.ok) throw new Error(planned.error);
    return planned.plan;
  }

  it("keeps steps that repeat the same FetchXML, and adds none of them twice", () => {
    const steps = [
      { name: "Before", fetchXml: accountQuery },
      { name: "Migrate", fetchXml: contactQuery },
      { name: "After", fetchXml: accountQuery },
    ];
    const file = [{ name: "Deploy", queries: steps }];
    const first = applyImport(EMPTY_LIBRARY, plan(EMPTY_LIBRARY, file), [], { createId });
    const id = first.library.collections[0]!.id;
    expect(first.summary).toEqual({ added: 3, duplicates: 0, collections: 1 });
    expect(names(first.library, id)).toEqual(["Before", "Migrate", "After"]);

    const again = applyImport(first.library, plan(first.library, file), ["merge"], { createId });
    expect(again.summary).toEqual({ added: 0, duplicates: 3, collections: 0 });

    const partial = applyImport(
      first.library,
      plan(first.library, [{ name: "Deploy", queries: [...steps, { name: "Again", fetchXml: accountQuery }] }]),
      ["merge"],
      { createId },
    );
    expect(names(partial.library, id)).toEqual(["Before", "Migrate", "After", "Again"]);
  });

  it("shortens long collection names instead of dropping the collection", () => {
    const queries = [{ name: "One", fetchXml: accountQuery }];
    const long = "x".repeat(COLLECTION_NAME_MAX_LENGTH + 20);
    const first = applyImport(EMPTY_LIBRARY, plan(EMPTY_LIBRARY, [{ name: long, queries }]), [], { createId });
    expect(first.summary).toEqual({ added: 1, duplicates: 0, collections: 1 });
    expect(first.library.collections[0]?.name).toBe("x".repeat(COLLECTION_NAME_MAX_LENGTH));

    const clash = plan(first.library, [{ name: long, queries }]);
    expect(clash.collections[0]?.existing?.id).toBe(first.library.collections[0]?.id);
    const both = applyImport(first.library, clash, ["rename"], { createId });
    expect(both.summary).toEqual({ added: 1, duplicates: 0, collections: 1 });
    expect(both.library.collections[1]?.name).toBe(`${"x".repeat(COLLECTION_NAME_MAX_LENGTH - 4)} (2)`);
  });

  it("never empties a collection by replacing it with nothing", () => {
    const target = source();
    const nothing = plan(target, [{
      name: "Recognition Insight deployment",
      queries: [{ name: "Broken", fetchXml: "<fetch>" }],
    }]);
    const replaced = applyImport(target, nothing, ["replace"], { createId });
    expect(names(replaced.library, "deploy")).toEqual(["Step three", "Step one", "Step two"]);
  });

  it("rejects a collection without a query list and unknown versions", () => {
    const read = (file: Record<string, unknown>) =>
      planImport(EMPTY_LIBRARY, JSON.stringify({ format: COLLECTION_FILE_FORMAT, ...file }));
    const notACollection = { ok: false, error: "The file is not a Dyno FetchXML collection." };
    expect(read({ version: 1, collections: [{ name: "Deploy" }] })).toEqual({
      ok: false,
      error: "The collection \"Deploy\" has no list of queries.",
    });
    expect(read({ version: 1, collections: [], ungrouped: "x" })).toEqual(notACollection);
    for (const version of [undefined, "1", 0, 0.5, -1]) {
      expect(read({ version, collections: [] })).toEqual(notACollection);
    }
    expect(read({ version: 2, collections: [] })).toEqual({
      ok: false,
      error: "The file was made by a newer version of Dyno. Update Dyno to import it.",
    });
  });

  it("rejects other files and skips invalid queries with a reason", () => {
    expect(planImport(EMPTY_LIBRARY, "nope")).toEqual({ ok: false, error: "The file is not valid JSON." });
    expect(planImport(EMPTY_LIBRARY, "{\"format\":\"other\"}")).toEqual({
      ok: false,
      error: "The file is not a Dyno FetchXML collection.",
    });
    const newer = JSON.stringify({ format: COLLECTION_FILE_FORMAT, version: 2, collections: [] });
    expect(planImport(EMPTY_LIBRARY, newer).ok).toBe(false);

    const planned = planImport(EMPTY_LIBRARY, JSON.stringify({
      format: COLLECTION_FILE_FORMAT,
      version: 1,
      collections: [{
        name: "Mixed",
        queries: [
          { name: "Good", fetchXml: accountQuery },
          { name: "No entity", fetchXml: "<fetch />" },
          { name: "Broken", fetchXml: "<fetch>" },
          { name: "Empty" },
          { description: "Unnamed one", fetchXml: contactQuery },
        ],
      }],
    }));
    if (!planned.ok) throw new Error(planned.error);
    const [mixed] = planned.plan.collections;
    expect(mixed?.queries.map((query) => query.name)).toEqual(["Good", "Unnamed one"]);
    expect(mixed?.skipped.map((item) => item.name)).toEqual(["No entity", "Broken", "Empty"]);
  });

  it("names export files after the collection", () => {
    expect(exportFileName("Recognition Insight deployment!")).toBe("recognition-insight-deployment.fetchxml.json");
    expect(exportFileName()).toBe("fetchxml-library.json");
    expect(exportFileName("???")).toBe("collection.fetchxml.json");
  });
});

describe("execute request", () => {
  it("blocks an empty query and posts the editor text unchanged", () => {
    expect(emptyFetchMessage("  ")).toBe(
      "Please provide a FetchXML query before trying to execute it.",
    );
    expect(emptyFetchMessage(accountQuery)).toBeNull();
    expect(buildExecuteRequest(accountQuery)).toEqual({
      fetchXml: accountQuery,
      preserveFetchXml: true,
      keyColumnsOnly: true,
      valueMode: "formatted",
    });
    expect(buildExecuteRequest(accountQuery)).not.toHaveProperty("page");
  });

  it("summarizes fetched and matching records", () => {
    const page = (rows: number, moreRecords = false, returnsRecords = true) => ({
      records: Array.from({ length: rows }, () => ({})),
      moreRecords,
      returnsRecords,
    });
    expect(resultSummary(page(50, true), { total: 1246, more: false })).toBe("50 records fetched - 1,246 total matching records");
    expect(resultSummary(page(1), { total: 1, more: false })).toBe("1 record fetched - 1 total matching record");
    expect(resultSummary(page(0), { total: 0, more: false })).toBe("0 records fetched - 0 total matching records");
    expect(resultSummary(page(5000, true), { total: 50000, more: true })).toBe("5,000 records fetched - more than 50,000 total matching records");
    expect(resultSummary(page(50, true), "counting")).toBe("50 records fetched - counting total matching records…");
    expect(resultSummary(page(50, true), "unknown")).toBe("50 records fetched - more records match");
    expect(resultSummary(page(50), "unknown")).toBe("50 records fetched");
    expect(resultSummary(page(2, false, false), "unknown")).toBe("2 rows fetched");
  });

  it("reads the sidecar error", () => {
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
