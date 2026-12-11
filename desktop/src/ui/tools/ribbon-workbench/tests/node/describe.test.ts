import { describe, expect, it } from "vitest";
import { changeText, describeChanges } from "../../model/changes";
import { describeAction, describeRule, displayLabel, humanizeId } from "../../model/describe";
import { hide } from "../../model/edits";
import { el } from "../../model/node";
import { accountDiff } from "../fixtures";

describe("ribbon descriptions", () => {
  it("names built-in buttons from their ids", () => {
    expect(humanizeId("Mscrm.HomepageGrid.account.NewRecord")).toBe("New");
    expect(humanizeId("Mscrm.Form.account.SaveAndClose")).toBe("Save & Close");
    expect(humanizeId("Mscrm.Form.account.RunCustomThing")).toBe("Run Custom Thing");
  });

  it("prefers label text, resolves solution labels, and guesses only for $Resources", () => {
    const labels = new Map([["new.Hello", "Hello"]]);
    expect(displayLabel(el("Button", { Id: "x.y", LabelText: "Approve" }), labels)).toEqual({ text: "Approve", guessed: false });
    expect(displayLabel(el("Button", { Id: "x.y", LabelText: "$LocLabels:new.Hello" }), labels)).toEqual({ text: "Hello", guessed: false });
    expect(displayLabel(el("Button", { Id: "Mscrm.Form.account.Delete", LabelText: "$Resources:Ribbon.Delete" }), labels)).toEqual({
      text: "Delete",
      guessed: true,
    });
  });

  it("describes actions in words", () => {
    expect(
      describeAction(
        el("JavaScriptFunction", { FunctionName: "approve", Library: "$webresource:new_/js/account.js" }, [
          el("CrmParameter", { Value: "PrimaryControl" }),
          el("StringParameter", { Value: "fast" }),
        ]),
      ),
    ).toBe('Runs approve from new_/js/account.js with PrimaryControl, "fast"');
    expect(describeAction(el("Url", { Address: "https://example.test", PassParams: "true" }))).toBe(
      "Opens https://example.test with the record's details",
    );
  });

  it("describes rule steps, inverted steps, and OR groups", () => {
    const rule = el("EnableRule", { Id: "r" }, [
      el("SelectionCountRule", { Minimum: "1", Maximum: "1" }),
      el("FormStateRule", { State: "Create", InvertResult: "true" }),
      el("OrRule", {}, [el("Or", {}, [el("CustomRule", { FunctionName: "isVip", Library: "$webresource:new_/rules.js" })]), el("Or", {}, [el("MiscellaneousPrivilegeRule", { PrivilegeName: "Merge" })])]),
      el("SomeNewRule", { Mode: "Fast", Default: "true" }),
    ]);
    expect(describeRule(rule)).toEqual([
      "exactly one record is selected",
      "NOT the form is creating a new record",
      "either (isVip from new_/rules.js returns true) or (the user has the Merge privilege)",
      "Some New: Mode Fast",
    ]);
  });

  it("lists the changes between the loaded and the current diff", () => {
    const loaded = accountDiff();
    const context = { prefix: "new", scope: "account", taken: new Set<string>() };
    const current = hide(loaded, "Mscrm.HomepageGrid.account.Delete", context);
    const changes = describeChanges(loaded, current, new Map(), (id) => (id.endsWith("Delete") ? "Delete" : null));
    expect(changes.map(changeText)).toEqual(["Hid “Delete”"]);
    expect(describeChanges(current, loaded, new Map()).map(changeText)).toEqual(["Showed again “Delete”"]);
  });
});
