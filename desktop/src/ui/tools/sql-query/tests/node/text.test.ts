import { describe, expect, it } from "vitest";
import { durationText, exportedText, progressText, rowsText, selectionSql, toTsv } from "../../model/text";

describe("SQL Query text", () => {
  it("counts rows", () => {
    expect(rowsText(0)).toBe("0 rows");
    expect(rowsText(1)).toBe("1 row");
    expect(rowsText(1204)).toBe("1,204 rows");
  });

  it("says how long a query took", () => {
    expect(durationText(20)).toBe("0.1 s");
    expect(durationText(2_340)).toBe("2.3 s");
    expect(durationText(65_000)).toBe("1 min 5 s");
  });

  it("says what a running query is doing", () => {
    expect(progressText({ table: "account", records: 12_000, waitSeconds: null }, 8_400)).toBe("Reading account, 12,000 records, 8 s");
    expect(progressText({ table: "account", records: 0, waitSeconds: 20 }, 8_400)).toBe("Dataverse is limiting requests. Continuing in 20 s.");
    expect(progressText(null, 900)).toBe("Running query… 0 s");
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
});
