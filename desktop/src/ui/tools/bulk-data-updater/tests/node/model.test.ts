import { describe, expect, it } from "vitest";
import {
  actionsFor,
  canCopy,
  changeError,
  describeChange,
  encodeValue,
  isBlockedState,
  newChange,
  reasonsFor,
  templateColumns,
  toChangeRequest,
} from "../../model/changes";
import { appendRows, sortRows, togglePick } from "../../model/records";
import { clampBatchSize, clampDelay, endSummary, formatRemaining, runStatusText } from "../../model/run";
import type { ChangeDraft, ColumnInfo } from "../../model/types";
import { capabilitiesFixture, runFixture } from "../fixtures";

const columns = capabilitiesFixture().columns;

function draft(partial: Partial<ChangeDraft>): ChangeDraft {
  return { ...newChange(), ...partial };
}

function col(partial: Partial<ColumnInfo> & Pick<ColumnInfo, "logicalName" | "kind">): ColumnInfo {
  return { displayName: partial.logicalName, updatable: true, isSecured: false, ...partial };
}

describe("change validation", () => {
  it("needs a column, a value that fits, and known template columns", () => {
    expect(changeError(draft({}), columns)).toBe("Choose a column.");
    expect(changeError(draft({ column: "name", text: "" }), columns)).toBe("Enter a value, or use Clear.");
    expect(changeError(draft({ column: "name", text: "x".repeat(161) }), columns)).toBe(
      "This column allows 160 characters.",
    );
    expect(changeError(draft({ column: "numberofemployees", text: "1.5" }), columns)).toBe("Enter a whole number.");
    expect(changeError(draft({ column: "numberofemployees", text: "2000" }), columns)).toBe(
      "Enter a value from 0 to 1,000.",
    );
    expect(changeError(draft({ column: "name", action: "clear" }), columns)).toBeNull();
    expect(changeError(draft({ column: "description", action: "template", template: "{name} in {city}" }), columns)).toBe(
      "No column named city on this table.",
    );
    expect(
      changeError(draft({ column: "description", action: "template", template: "{name} in {address1_city}" }), columns),
    ).toBeNull();
    expect(changeError(draft({ column: "industrycode", action: "copy", sourceColumn: "name" }), columns)).toBe(
      "This column cannot be copied into the target.",
    );
    expect(changeError(draft({ column: "description", action: "copy", sourceColumn: "name" }), columns)).toBeNull();
  });

  it("offers text templates only for text targets", () => {
    expect(actionsFor(columns.find((c) => c.logicalName === "name")).map((a) => a.value)).toContain("template");
    expect(actionsFor(columns.find((c) => c.logicalName === "industrycode")).map((a) => a.value)).not.toContain(
      "template",
    );
    expect(templateColumns("{FirstName} {lastname} {firstname}")).toEqual(["firstname", "lastname"]);
  });

  it("mirrors the sidecar copy matrix", () => {
    expect(canCopy(col({ logicalName: "a", kind: "integer" }), col({ logicalName: "b", kind: "bigint" }))).toBe(true);
    expect(canCopy(col({ logicalName: "a", kind: "bigint" }), col({ logicalName: "b", kind: "integer" }))).toBe(false);
    expect(
      canCopy(
        col({ logicalName: "a", kind: "datetime", dateBehavior: "UserLocal" }),
        col({ logicalName: "b", kind: "datetime", dateBehavior: "DateOnly" }),
      ),
    ).toBe(false);
    expect(
      canCopy(
        col({ logicalName: "a", kind: "lookup", targets: ["account"] }),
        col({ logicalName: "b", kind: "lookup", targets: ["account", "contact"] }),
      ),
    ).toBe(true);
    expect(
      canCopy(
        col({ logicalName: "a", kind: "choice", options: [{ value: 9, label: "x" }] }),
        col({ logicalName: "b", kind: "choice", options: [{ value: 1, label: "y" }] }),
      ),
    ).toBe(false);
  });
});

describe("change requests", () => {
  it("encodes typed values for the sidecar", () => {
    const industry = columns.find((c) => c.logicalName === "industrycode")!;
    expect(toChangeRequest(draft({ column: "industrycode", text: "2", onlyIfChanged: true }), industry)).toEqual({
      column: "industrycode",
      action: "set",
      value: 2,
      onlyIfChanged: true,
    });
    expect(encodeValue(draft({ text: "9007199254740993" }), col({ logicalName: "n", kind: "bigint" }))).toBe(
      "9007199254740993",
    );
    expect(encodeValue(draft({ text: "2026-03-01" }), col({ logicalName: "d", kind: "datetime", dateBehavior: "DateOnly" }))).toBe(
      "2026-03-01",
    );
    expect(
      encodeValue(draft({ text: "2026-03-01T10:30" }), col({ logicalName: "d", kind: "datetime", dateBehavior: "TimeZoneIndependent" })),
    ).toBe("2026-03-01T10:30");
    const local = encodeValue(draft({ text: "2026-03-01T10:30" }), col({ logicalName: "d", kind: "datetime", dateBehavior: "UserLocal" }));
    expect(local).toBe(new Date("2026-03-01T10:30").toISOString());
    expect(
      encodeValue(
        draft({ lookup: { id: "c1", logicalName: "contact", name: "Ada" } }),
        col({ logicalName: "l", kind: "lookup", targets: ["contact"] }),
      ),
    ).toEqual({ id: "c1", logicalName: "contact" });
    expect(encodeValue(draft({ text: "1" }), col({ logicalName: "b", kind: "boolean" }))).toBe(true);
  });

  it("describes each change for the confirmation", () => {
    expect(describeChange(draft({ column: "industrycode", text: "2", onlyIfChanged: true }), columns)).toBe(
      "Industry: Set to Retail, only if changed",
    );
    expect(describeChange(draft({ column: "name", action: "clear" }), columns)).toBe("Account Name: Clear");
    expect(describeChange(draft({ column: "description", action: "copy", sourceColumn: "name" }), columns)).toBe(
      "Description: Copy from Account Name",
    );
  });

  it("filters status reasons to the chosen status and flags blocked states", () => {
    const states = capabilitiesFixture().states;
    expect(reasonsFor(states, "1").map((r) => r.label)).toEqual(["Inactive", "Closed"]);
    expect(reasonsFor(states, "")).toEqual([]);
    expect(isBlockedState(states, "2")).toBe(true);
    expect(isBlockedState(states, "1")).toBe(false);
  });
});

describe("records", () => {
  it("keeps the first row of a repeated record", () => {
    const seen = new Set<string>();
    const rows = appendRows([], seen, [{ id: "A", name: "x" }, { id: "a", name: "y" }, { id: "b", name: 5 }], "id");
    expect(rows.map((r) => [r.id, r.values.name])).toEqual([
      ["a", "x"],
      ["b", "5"],
    ]);
  });

  it("sorts numbers naturally", () => {
    const rows = [
      { id: "1", values: { n: "10" } },
      { id: "2", values: { n: "9" } },
    ];
    expect(sortRows(rows, { key: "n", direction: "asc" }).map((r) => r.id)).toEqual(["2", "1"]);
    expect(sortRows(rows, { key: "n", direction: "desc" }).map((r) => r.id)).toEqual(["1", "2"]);
  });

  it("picks a range with shift in the grid's order", () => {
    const order = ["a", "b", "c", "d"];
    const first = togglePick(new Set(), order, "b", null, false);
    expect([...togglePick(first, order, "d", "b", true)].sort()).toEqual(["b", "c", "d"]);
    expect([...togglePick(new Set(order), order, "a", "c", true)].sort()).toEqual(["d"]);
  });
});

describe("run text", () => {
  it("clamps options and formats time left", () => {
    expect(clampBatchSize("5000")).toBe(1000);
    expect(clampBatchSize("x")).toBe(100);
    expect(clampDelay("-3")).toBe(0);
    expect(clampDelay("900")).toBe(300);
    expect(formatRemaining(null)).toBe("Estimating…");
    expect(formatRemaining(30)).toBe("under 1 min");
    expect(formatRemaining(180)).toBe("3 min");
    expect(formatRemaining(3840)).toBe("1 h 4 min");
  });

  it("summarizes each end state", () => {
    expect(endSummary(runFixture({ status: "completed", succeeded: 2, skipped: 1, failed: 0, processed: 3 }))).toBe(
      "Finished. 2 updated, 1 skipped, 0 failed.",
    );
    expect(endSummary(runFixture({ status: "stopped", succeeded: 1, failed: 1, processed: 2 }))).toBe(
      "Stopped at the first error. 1 updated, 1 failed, 1 not run.",
    );
    expect(endSummary(runFixture({ status: "cancelled", succeeded: 1, processed: 1 }))).toBe(
      "Cancelled. 1 updated, 0 failed, 2 not run.",
    );
    expect(endSummary(runFixture({ status: "failed", message: "Boom" }))).toBe("The run failed: Boom");
    expect(runStatusText(runFixture({ processed: 1 }))).toBe("Updating 1/3");
  });
});
