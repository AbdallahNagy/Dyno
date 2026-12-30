import { describe, expect, it } from "vitest";
import { blankQuery, nextQueryName, parseSavedQueries, toSavedQueries } from "../../model/queries";
import type { SqlChange, SqlProgress, SqlRunSnapshot } from "../../model/types";
import { changeText, columnWidth, durationText, exportedText, parseRowLimit, progressText, rowsText, selectionSql, toTsv, truncatedText } from "../../model/text";

describe("SQL Query's saved queries", () => {
  const query = { ...blankQuery("Query 1"), text: "SELECT 1", rowLimit: 250 };

  it("gives a new query the lowest free number", () => {
    expect(nextQueryName([])).toBe("Query 1");
    expect(nextQueryName(["Query 2", "accounts.sql"])).toBe("Query 1");
    expect(nextQueryName(["Query 1", "query 2.sql", "Query 4"])).toBe("Query 3");
  });

  it("keeps nothing when every query is blank", () => {
    expect(toSavedQueries([], -1)).toBeNull();
    expect(toSavedQueries([blankQuery("Query 1"), blankQuery("Query 2")], 0)).toBeNull();
    expect(toSavedQueries([blankQuery("Contacts")], 0)).not.toBeNull();
  });

  it("reads back what it wrote, and nothing else", () => {
    const saved = toSavedQueries([query, blankQuery("Query 2")], 1);
    expect(parseSavedQueries(JSON.parse(JSON.stringify(saved)))).toEqual({ queries: [query, blankQuery("Query 2")], active: 1 });
    expect(parseSavedQueries({ version: 1, queries: [{ ...query, rowLimit: -1, fileId: 3 }], active: 9 })).toEqual({ queries: [{ ...query, rowLimit: 1_000 }], active: 0 });
    // The same text is written once.
    expect(JSON.stringify(toSavedQueries([{ ...query, text: "SELECT 42", savedText: "SELECT 42" }], 0)).match(/SELECT 42/g)).toHaveLength(1);
    for (const other of [null, undefined, "x", [], { version: 2, queries: [query] }, { version: 1, queries: [] }, { version: 1, queries: [{ ...query, text: 1 }] }]) {
      expect(parseSavedQueries(other)).toBeNull();
    }
  });
});

describe("SQL Query text", () => {
  it("counts rows", () => {
    expect(rowsText(0)).toBe("0 rows");
    expect(rowsText(1)).toBe("1 row");
    expect(rowsText(1204)).toBe("1,204 rows");
  });

  it("reads a typed row limit", () => {
    expect(["250", " 2,500 ", "0", "9999999"].map(parseRowLimit)).toEqual([250, 2_500, 1, 100_000]);
    expect(["", "abc", "-5", "1.5"].map(parseRowLimit)).toEqual([null, null, null, null]);
  });

  it("says how long a query took", () => {
    expect(durationText(20)).toBe("0.1 s");
    expect(durationText(2_340)).toBe("2.3 s");
    expect(durationText(65_000)).toBe("1 min 5 s");
  });

  const change: SqlChange = {
    operation: "UPDATE", table: "account", displayName: "Account", rows: 500, changed: 500, missing: 0, unknown: 0, ended: true,
  };

  it("says what a running query is doing", () => {
    const at = (progress: SqlProgress | null, elapsedMs: number, changes: SqlChange[] = []): SqlRunSnapshot => ({
      status: "running", elapsedMs, progress, messageOffset: 0, messages: [], resultSets: [], error: null, page: null, confirmation: null, changes,
    });
    expect(progressText(at({ table: "account", records: 12_000, waitSeconds: null }, 8_400))).toBe("Reading account, 12,000 records, 8 s");
    expect(progressText(at({ table: "account", records: 0, waitSeconds: 20 }, 8_400))).toBe("Dataverse is limiting requests. Continuing in 20 s.");
    expect(progressText(at(null, 900))).toBe("Executing query… 0 s");
    expect(progressText(null)).toBe("Executing query… 0 s");
    expect(progressText(at(null, 8_400, [change, { ...change, table: "contact", displayName: null, changed: 118, missing: 2, ended: false }])))
      .toBe("Updating contact, 120 of 500 rows (500 changed before), 8 s");
  });

  it("says exactly what a statement changed", () => {
    expect(changeText(change)).toBe("Updated 500 rows in Account (account).");
    expect(changeText({ ...change, changed: 120 })).toBe("Updated 120 of 500 rows in Account (account). 380 were not updated.");
    expect(changeText({ ...change, operation: "DELETE", displayName: null, rows: 3, changed: 1, missing: 1, unknown: 1 }))
      .toBe("Deleted 1 of 3 rows from account. 1 no longer existed. For 1 Dataverse did not answer, so it may or may not be deleted.");
    expect(changeText({ ...change, operation: "INSERT", rows: 1, changed: 0 })).toBe("Inserted 0 of 1 row into Account (account). 1 was not inserted.");
    expect(changeText({ ...change, changed: 120, ended: false }))
      .toBe("Updated at least 120 of 500 rows in Account (account). Dyno does not know how many more were updated.");
  });

  it("suggests a higher row limit only when there is one", () => {
    expect(truncatedText(1_000)).toBe("Stopped at 1,000 rows. The query has more. Raise the row limit or add a WHERE clause.");
    expect(truncatedText(100_000)).toBe("Stopped at 100,000 rows. The query has more. Add a WHERE clause to see them.");
  });

  it("says when an export holds only the first rows", () => {
    expect(exportedText({ columns: [], rowCount: 5000, truncated: true })).toBe("Exported the first 5,000 rows.");
    expect(exportedText({ columns: [], rowCount: 1, truncated: false })).toBe("Exported 1 row.");
  });

  it("keeps line numbers of the whole editor for a selection", () => {
    expect(selectionSql({ text: "SELECT 2", line: 1 })).toBe("SELECT 2");
    expect(selectionSql({ text: "SELECT 2", line: 3 }).split("\n").indexOf("SELECT 2")).toBe(2);
  });

  it("writes tab-separated text that spreadsheets read back", () => {
    expect(
      toTsv(
        [{ name: "name" }, { name: "" }, { name: "id" }],
        [["a\tb", null, { id: "1-2", table: "account" }], ['say "hi"', "", "x"]],
      ),
    ).toBe('name\t\tid\r\n"a\tb"\t\t1-2\r\n"say ""hi"""\t\tx');
  });

  it("makes a column as wide as its name and values need, within limits", () => {
    const id = { id: "11111111-0000-0000-0000-000000000000", table: "account" };
    expect(columnWidth({ name: "n", type: "int" }, 0, [["1"], [null]])).toBe(8);
    expect(columnWidth({ name: "accountcategorycode", type: "int" }, 0, [["1"]])).toBe(19);
    expect(columnWidth({ name: "id", type: "entityreference" }, 1, [["x", id]])).toBe(36);
    expect(columnWidth({ name: "text", type: "nvarchar" }, 0, [["x".repeat(500)]])).toBe(40);
  });
});
