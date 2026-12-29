import { describe, expect, it } from "vitest";
import { layOutDefinition } from "../../model/definition";
import { createLabels, NO_LABELS } from "../../model/labels";
import { countText, DEFAULT_FILTERS, DEFAULT_SORT, filterProcesses, nextSort, sortProcesses, tableOptions } from "../../model/list";
import { operatorText } from "../../model/operators";
import { runSentence, runsAsLines, startLines } from "../../model/settings";
import { allSteps, emailColumns, stepTitle, summarize, tablesIn } from "../../model/steps";
import { durationText, literalText, recordToken, runtimeToken } from "../../model/values";
import type { ClassicProcess } from "../../model/types";
import {
  approveAction, childWorkflow, columnsFixture, listFixture, managedAction, oneLineXaml, orderSteps, orderWorkflow, tablesFixture,
} from "../fixtures";

const labels = createLabels(tablesFixture, new Map(Object.entries(columnsFixture)));
const ids = (items: ClassicProcess[]) => items.map((item) => item.name);

describe("process list", () => {
  it("hides managed processes at first and says how many", () => {
    const list = filterProcesses(listFixture.items, DEFAULT_FILTERS);
    expect(list).toMatchObject({ total: 3, hidden: 1, hiddenSource: "managed" });
    expect(list.rows).toHaveLength(3);
  });

  it("matches every word in any order, and an action by its message name", () => {
    const search = (text: string) => ids(filterProcesses(listFixture.items, { ...DEFAULT_FILTERS, search: text, source: "both" }).rows);
    expect(search(" UP  order ")).toEqual(["Order follow-up"]);
    expect(search("new_approve")).toEqual(["Approve order"]);
    expect(search("nothing")).toEqual([]);
  });

  it("combines kind, table, status and source", () => {
    const filter = (change: object) => ids(filterProcesses(listFixture.items, { ...DEFAULT_FILTERS, source: "both", ...change }).rows);
    expect(filter({ kind: "action" })).toEqual(["Approve order", "Create flow"]);
    expect(filter({ table: "none" })).toEqual(["Create flow"]);
    expect(filter({ table: "table:account" })).toEqual(["Check the customer"]);
    expect(filter({ status: "draft" })).toEqual(["Check the customer"]);
    expect(filter({ source: "managed" })).toEqual(["Create flow"]);
    expect(filterProcesses(listFixture.items, { ...DEFAULT_FILTERS, source: "managed" })).toMatchObject({ hidden: 3, hiddenSource: "custom" });
  });

  it("counts hidden processes only when they match the other filters", () => {
    expect(filterProcesses(listFixture.items, { ...DEFAULT_FILTERS, kind: "workflow" }).hidden).toBe(0);
  });

  it("sorts by what the column shows and turns around on the second click", () => {
    expect(ids(sortProcesses(listFixture.items, DEFAULT_SORT, labels))[0]).toBe("Approve order");
    const byTable = nextSort(DEFAULT_SORT, "table");
    expect(byTable).toEqual({ key: "table", direction: "asc" });
    expect(ids(sortProcesses(listFixture.items, byTable, labels))).toEqual(["Create flow", "Check the customer", "Approve order", "Order follow-up"]);
    expect(nextSort(byTable, "table").direction).toBe("desc");
  });

  it("offers only tables that have a process", () => {
    expect(tableOptions(listFixture.items, labels).map((option) => option.label)).toEqual(["All tables", "No table", "Account", "Order"]);
    expect(tableOptions([orderWorkflow], NO_LABELS)[2]).toEqual({ value: "table:salesorder", label: "salesorder" });
  });

  it("counts loaded processes when the list is not complete", () => {
    expect(countText(12, 48, false)).toBe("12 of 48 processes");
    expect(countText(1, 1, false)).toBe("1 of 1 process");
    expect(countText(12, 10000, true)).toBe("12 of 10000 loaded processes");
  });
});

describe("when a process runs", () => {
  const sentence = (process: ClassicProcess) => {
    const { before, messageName = "", after } = runSentence(process, labels);
    return before + messageName + after;
  };

  it("says it in one sentence", () => {
    expect(sentence({ ...orderWorkflow, onDemand: false })).toBe(
      "Runs in the background on Order when a record is created, or when Status Reason or Owner changes.",
    );
    expect(sentence(orderWorkflow)).toBe(
      "Runs in the background on Order when a record is created, when Status Reason or Owner changes, or when a user starts it.",
    );
    expect(sentence(childWorkflow)).toBe(
      "Runs in real time on Account, before Account Name changes, before a record is deleted, or when another workflow starts it. It is a draft, so it does not run now.",
    );
    const never = { onCreate: false, updateColumns: [], onDelete: false };
    expect(sentence({ ...orderWorkflow, triggers: never })).toBe("Runs on Order when a user starts it.");
    expect(sentence({ ...orderWorkflow, triggers: never, onDemand: false, childProcess: true })).toBe("Runs on Order when another workflow starts it.");
    expect(sentence({ ...orderWorkflow, triggers: never, onDemand: false })).toBe("Nothing starts this workflow.");
    expect(sentence(approveAction)).toBe("Runs when new_ApproveOrder is called on Order.");
    expect(sentence(managedAction)).toBe("Runs when msdyn_CreateFlow is called.");
    expect(sentence({ ...managedAction, messageName: undefined })).toBe("Runs when its message is called.");
  });

  it("lists every start, with before and after for real time only", () => {
    expect(startLines(orderWorkflow).map((line) => line.text)).toEqual(["A record is created", "These columns change", "A user starts it"]);
    expect(startLines(orderWorkflow)[1]!.columns).toEqual(["statuscode", "ownerid"]);
    expect(startLines(childWorkflow).map((line) => line.text)).toEqual([
      "Before these columns change", "Before a record is deleted", "Another workflow starts it",
    ]);
  });

  it("derives whose rights apply from the mode", () => {
    expect(runsAsLines(childWorkflow)).toEqual(["The owner of the workflow"]);
    expect(runsAsLines({ ...childWorkflow, runAs: "caller" })).toEqual(["The user who caused it"]);
    expect(runsAsLines(orderWorkflow)).toHaveLength(2);
    expect(runsAsLines({ ...orderWorkflow, onDemand: false })).toEqual(["The owner of the workflow"]);
    expect(runsAsLines({ ...orderWorkflow, triggers: undefined })).toEqual(["The person who starts it"]);
    expect(runsAsLines(approveAction)).toEqual([]);
  });
});

describe("steps", () => {
  it("counts every step once, and those with anything unread", () => {
    expect(allSteps(orderSteps)).toHaveLength(12);
    expect(summarize(orderSteps)).toEqual({ count: 12, unread: [1, 2, 5] });
  });

  it("does not count stages", () => {
    expect(summarize([{ type: "stage", label: "One", children: [{ number: 1, type: "stop", stopStatus: "succeeded" }] }])).toEqual({ count: 1, unread: [] });
  });

  it("titles each step by what it does", () => {
    const titles = Object.fromEntries(allSteps(orderSteps).map((step) => [step.number, stepTitle(step, labels)]));
    expect(titles).toMatchObject({
      1: "Update Order", 2: "Condition", 3: "Run custom step Total", 4: "Start child workflow", 5: "Thing", 6: "Stop workflow",
      7: "Wait", 8: "Send email", 9: "Change status of Order", 10: "Assign Order",
    });
    expect(stepTitle({ type: "action", messageName: "new_Approve" }, labels)).toBe("Call action new_Approve");
    expect(stepTitle({ type: "setArgument", argumentName: "Answer" }, labels)).toBe("Set variable or argument Answer");
  });

  it("puts an email in reading order and keeps the rest", () => {
    expect(emailColumns(orderSteps[3]!).map((column) => column.column)).toEqual(["to", "subject", "description", "prioritycode"]);
  });

  it("finds every table that needs names", () => {
    expect(tablesIn(orderSteps, "salesorder")).toEqual(["account", "contact", "email", "salesorder"]);
  });
});

describe("values", () => {
  const context = { labels, primaryTable: "salesorder" };

  it("names run-time values by display name with logical names behind them", () => {
    expect(runtimeToken({ kind: "column", column: "name", table: "salesorder", record: { kind: "primary" } }, context)).toEqual({
      text: "Order: Order Name", title: "salesorder.name",
    });
    expect(runtimeToken({ kind: "column", column: "firstname", table: "contact", record: { kind: "related", via: "customerid", table: "contact" } }, context)).toEqual({
      text: "Order: Customer > First Name", title: "salesorder.customerid > contact.firstname",
    });
    expect(runtimeToken({ kind: "column", column: "name", table: "account", record: { kind: "step", step: 4, table: "account" } }, context)?.text).toBe("Step 4: Account Name");
    expect(runtimeToken({ kind: "column", column: "name", table: "account", record: { kind: "step", step: 4, name: "Found", table: "account" } }, context)?.text).toBe("Step 4: Found > Account Name");
    expect(runtimeToken({ kind: "output", name: "Total", step: 4 }, context)?.text).toBe("Step 4: Total");
    expect(runtimeToken({ kind: "recordUrl", record: { kind: "primary" } }, context)?.text).toBe("Order: Record URL");
    expect(runtimeToken({ kind: "unknown", text: "x" }, context)).toBeNull();
    expect(recordToken({ kind: "unknown" }, context)).toBeNull();
  });

  it("shows a choice with its label and number", () => {
    const column = { table: "salesorder", column: "statuscode" };
    expect(literalText({ kind: "literal", type: "choice", text: "2" }, labels, column)).toBe("Pending (2)");
    expect(literalText({ kind: "literal", type: "choice", text: "9" }, labels, column)).toBe("9");
    expect(literalText({ kind: "literal", type: "boolean", text: "false" }, labels, { table: "salesorder", column: "isfinal" })).toBe("Open");
    expect(literalText({ kind: "literal", type: "boolean", text: "true" }, labels)).toBe("Yes");
  });

  it("writes durations in words", () => {
    expect(durationText({ years: 1, months: 0, days: 3, hours: 0, minutes: 30 })).toBe("1 year 3 days 30 minutes");
    expect(durationText({ years: 0, months: 0, days: 0, hours: 0, minutes: 0 })).toBe("0 minutes");
  });

  it("has words for every operator, also ones it does not know", () => {
    expect(operatorText("LessThan").before).toBe("is less than");
    expect(operatorText("Between").separator).toBe(" and ");
    expect(operatorText("LastXDays")).toMatchObject({ before: "is in the last", after: "days" });
    expect(operatorText("OlderThanXMonths")).toMatchObject({ before: "is older than", after: "months" });
    expect(operatorText("Last7Days").before).toBe("is last 7 days");
    expect(operatorText("InFiscalPeriod").before).toBe("is in fiscal period");
  });
});

describe("raw definition", () => {
  it("gives each element of a one-line definition its own line and changes nothing else", () => {
    const { text, changed } = layOutDefinition(oneLineXaml);
    expect(changed).toBe(true);
    expect(text.split("\n")).toEqual([
      '<?xml version="1.0" encoding="utf-16"?>',
      '<Activity x:Class="A>B">',
      "  <Workflow>",
      "    <Sequence>",
      "      <Persist />",
      "    </Sequence>",
      "    <Odd>",
      "      <InArgument>a &lt; b</InArgument>",
      "      <Empty></Empty>",
      "    </Odd>",
      "  </Workflow>",
      "</Activity>",
    ]);
    expect(text.replace(/\n */g, "")).toBe(oneLineXaml);
  });

  it("finds the line of a place in the original", () => {
    const { lineOf } = layOutDefinition(oneLineXaml);
    // The sidecar points at the name after "<".
    expect(lineOf({ line: 1, position: oneLineXaml.indexOf("Odd") + 1 })).toBe(7);
    expect(lineOf({ line: 1, position: 1 })).toBe(1);
    const broken = oneLineXaml.replace("?><", "?>\r\n<");
    const second = broken.split("\r\n")[1]!;
    const laidOut = layOutDefinition(broken);
    const line = laidOut.lineOf({ line: 2, position: second.indexOf("Odd") + 1 });
    expect(laidOut.text.split(/\r?\n/)[line - 1]).toBe("    <Odd>");
  });

  it("leaves a definition that has lines alone", () => {
    const xaml = "<a>\n  <b />\n  <c />\n</a>";
    const { text, changed, lineOf } = layOutDefinition(xaml);
    expect(text).toBe(xaml);
    expect(changed).toBe(false);
    expect(lineOf({ line: 3, position: 4 })).toBe(3);
  });

  it("does not fail on broken text", () => {
    expect(layOutDefinition("<a><b").text).toBe("<a>\n  <b");
    expect(layOutDefinition("no markup").text).toBe("no markup");
  });
});
