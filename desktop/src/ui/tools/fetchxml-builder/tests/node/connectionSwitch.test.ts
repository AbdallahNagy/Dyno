import { expect, test } from "vitest";
import type { EntityInfo } from "../../../../shared/contracts/dataverse.ts";
import { planConnectionSwitch } from "../../model/connectionSwitch.ts";
import type { FieldMetadata } from "../../model/types.ts";

function table(logicalName: string): EntityInfo {
  return {
    logicalName,
    displayName: logicalName,
    primaryIdAttribute: `${logicalName}id`,
    primaryNameAttribute: "name",
    isCustom: false,
  };
}

function field(logicalName: string): FieldMetadata {
  return {
    logicalName,
    displayName: logicalName,
    attributeType: "String",
    isPrimaryId: false,
    isCustomAttribute: false,
    isInDefaultView: false,
    requiredLevel: "None",
    isValidForCreate: true,
    isValidForUpdate: true,
  };
}

const newAccount = table("account");
const tables = [table("contact"), newAccount];

test("keeps the table and all columns when both exist in the new environment", () => {
  const plan = planConnectionSwitch({
    tableName: "account",
    chosenColumns: ["name", "telephone1"],
    tables,
    fields: [field("name"), field("telephone1"), field("description")],
  });
  expect(plan).toEqual({
    kind: "keep",
    entity: newAccount,
    columns: ["name", "telephone1"],
    droppedColumns: [],
    columnsReady: true,
  });
  expect(plan.kind === "keep" && plan.entity).toBe(newAccount);
});

test("resets when the table isn't in the new environment", () => {
  expect(
    planConnectionSwitch({ tableName: "new_project", chosenColumns: ["new_name"], tables, fields: undefined }),
  ).toEqual({ kind: "reset", tableName: "new_project" });
});

test("drops chosen columns the new environment doesn't have", () => {
  expect(
    planConnectionSwitch({
      tableName: "account",
      chosenColumns: ["name", "new_region", "telephone1", "new_tier"],
      tables,
      fields: [field("name"), field("telephone1")],
    }),
  ).toEqual({
    kind: "keep",
    entity: newAccount,
    columns: ["name", "telephone1"],
    droppedColumns: ["new_region", "new_tier"],
    columnsReady: true,
  });
});

test("leaves default-view columns as null", () => {
  expect(
    planConnectionSwitch({ tableName: "account", chosenColumns: null, tables, fields: [field("name")] }),
  ).toEqual({ kind: "keep", entity: newAccount, columns: null, droppedColumns: [], columnsReady: true });
});

test("keeps the chosen columns unchanged until the new fields load", () => {
  expect(
    planConnectionSwitch({ tableName: "account", chosenColumns: ["new_region"], tables, fields: undefined }),
  ).toEqual({ kind: "keep", entity: newAccount, columns: ["new_region"], droppedColumns: [], columnsReady: false });
});
