import { describe, expect, it } from "vitest";
import { isLongBody, messageLines } from "../../model/messageBody";
import type { StepValue } from "../../model/types";
import { orderSteps } from "../fixtures";

const text = (value: string): StepValue => ({ kind: "literal", type: "text", text: value });
const flat = (value: StepValue) => messageLines(value).map((line) => line.map((part) => (typeof part === "string" ? part : `{${part.kind}}`)).join(""));

describe("message body", () => {
  it("reads as text, with links and run-time values in place", () => {
    const body = orderSteps[3]!.columns!.find((column) => column.column === "description")!.value;
    expect(flat(body)).toEqual(["Hello [Image: logo] {column}", "", "Open it (https://example.test/?id={argument})"]);
  });

  it("keeps the address of a link whose address is a run-time value", () => {
    const link: StepValue = { kind: "join", items: [text('<a href="https://x.test/?c='), { kind: "output", name: "Code", step: 1 }, text('">Go</a>')] };
    expect(flat(link)).toEqual(["Go (https://x.test/?c={output})"]);
  });

  it("shows a link whose text is its address once", () => {
    const code: StepValue = { kind: "output", name: "Code", step: 1 };
    const link: StepValue = { kind: "join", items: [text('<a href="https://x.test/'), code, text('">https://x.test/'), { ...code }, text("</a>")] };
    expect(flat(link)).toEqual(["https://x.test/{output}"]);
  });

  it("keeps lines, lists and an unread part", () => {
    const body: StepValue = { kind: "join", items: [text("One<br>Two<ul><li>A</li><li>B</li></ul>"), { kind: "unknown", text: "?" }] };
    expect(flat(body).filter((line) => line !== "")).toEqual(["One", "Two", "- A", "- B", "{unknown}"]);
  });

  it("knows a body that is too long to show at once", () => {
    expect(isLongBody(messageLines(text("<p>Short</p>")))).toBe(false);
    expect(isLongBody(messageLines(text("Line<br>".repeat(13))))).toBe(true);
    expect(isLongBody(messageLines(text("word ".repeat(400))))).toBe(true);
  });
});
