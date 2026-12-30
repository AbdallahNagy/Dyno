import { describe, expect, it } from "vitest";

import { tablesFixture } from "../fixtures";
import {
  filesByTable,
  filterTables,
  findProject,
  folderName,
  isValidNamespace,
  loadProjects,
  matchTables,
  MAX_RECENT_PROJECTS,
  planFiles,
  rememberProject,
  saveProjects,
  setSelection,
} from "../../model/view";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

describe("early bound generator view", () => {
  it("filters by display, logical, or schema name", () => {
    const names = (query: string) =>
      filterTables(tablesFixture.tables, query).map((table) => table.logicalName);

    expect(names("")).toEqual(["account", "contact", "new_project"]);
    expect(names("PROJ")).toEqual(["new_project"]);
    expect(names("new_Pro")).toEqual(["new_project"]);
    expect(names("zzz")).toEqual([]);
  });

  it("accepts dotted C# namespaces only", () => {
    expect(isValidNamespace("Contoso.Model")).toBe(true);
    expect(isValidNamespace(" Contoso ")).toBe(true);
    expect(isValidNamespace("")).toBe(false);
    expect(isValidNamespace("Contoso..Model")).toBe(false);
    expect(isValidNamespace("1Contoso")).toBe(false);
    expect(isValidNamespace("Contoso Model")).toBe(false);
  });

  it("adds and removes tables without touching the rest", () => {
    const start = new Set(["account"]);

    expect([...setSelection(start, ["contact", "new_project"], true)]).toEqual([
      "account",
      "contact",
      "new_project",
    ]);
    expect([...setSelection(start, ["account"], false)]).toEqual([]);
    expect([...start]).toEqual(["account"]);
  });

  it("splits folder tables into found and missing", () => {
    expect(matchTables(tablesFixture.tables, ["account", "new_gone"])).toEqual({
      found: ["account"],
      missing: ["new_gone"],
    });
  });

  it("counts new and regenerated files", () => {
    const inFolder = filesByTable([{ table: "account", fileName: "Account.cs" }]);

    expect(planFiles(new Set(["account", "contact", "new_project"]), inFolder)).toEqual({
      created: 2,
      regenerated: 1,
    });
  });

  it("shortens a folder path to its last part", () => {
    expect(folderName("C:\\src\\Contoso\\Model\\")).toBe("Model");
    expect(folderName("/home/dev/Model")).toBe("Model");
  });

  it("remembers recent projects, newest first, one per folder", () => {
    let projects = rememberProject([], { folder: "C:\\src\\A", namespace: "A.Model" });
    projects = rememberProject(projects, { folder: "C:\\src\\B", namespace: "B.Model" });
    projects = rememberProject(projects, { folder: "c:\\SRC\\a\\", namespace: "A.Names" });

    expect(projects).toEqual([
      { folder: "c:\\SRC\\a\\", namespace: "A.Names" },
      { folder: "C:\\src\\B", namespace: "B.Model" },
    ]);
    expect(findProject(projects, "C:\\src\\B")?.namespace).toBe("B.Model");

    for (let index = 0; index < 20; index++) {
      projects = rememberProject(projects, { folder: `C:\\p${index}`, namespace: "N" });
    }
    expect(projects).toHaveLength(MAX_RECENT_PROJECTS);
  });

  it("saves and loads projects, ignoring bad stored data", () => {
    const storage = memoryStorage();
    saveProjects(storage, [{ folder: "C:\\src\\A", namespace: "A.Model" }]);

    expect(loadProjects(storage)).toEqual([{ folder: "C:\\src\\A", namespace: "A.Model" }]);
    expect(loadProjects(memoryStorage({ "dyno.early-bound-generator.projects": "not json" }))).toEqual([]);
    expect(
      loadProjects(
        memoryStorage({
          "dyno.early-bound-generator.projects": JSON.stringify([{ folder: 1 }, { folder: "C:\\x", namespace: "X" }]),
        }),
      ),
    ).toEqual([{ folder: "C:\\x", namespace: "X" }]);
  });
});
