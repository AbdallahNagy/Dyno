import { labelText } from "./commandBar";
import { attr, elements } from "./node";
import type { RibbonNode } from "./types";

/** Words built-in ids end with, and the text the command bar shows for them. */
const KNOWN_NAMES: Record<string, string> = {
  NewRecord: "New",
  New: "New",
  AddNew: "New",
  Save: "Save",
  SaveAndClose: "Save & Close",
  SaveAndNew: "Save & New",
  Edit: "Edit",
  Delete: "Delete",
  DeleteMenu: "Delete",
  Activate: "Activate",
  Deactivate: "Deactivate",
  Assign: "Assign",
  Share: "Share",
  Sharing: "Share",
  EmailLink: "Email a Link",
  SendShortcut: "Email a Link",
  RunWorkflow: "Run Workflow",
  RunReport: "Run Report",
  RunScript: "Run Script",
  Flows: "Flow",
  Flow: "Flow",
  ExportToExcel: "Export to Excel",
  ExportData: "Export to Excel",
  Import: "Import from Excel",
  ImportData: "Import from Excel",
  Refresh: "Refresh",
  RefreshButton: "Refresh",
  Merge: "Merge",
  Detect: "Detect Duplicates",
  Follow: "Follow",
  Unfollow: "Unfollow",
  WordTemplates: "Word Templates",
  ExcelTemplates: "Excel Templates",
  Process: "Process",
  Connect: "Connect",
  AddToQueue: "Add to Queue",
  QueueItemDetail: "Queue Item Details",
  OpenDashboards: "Open Dashboards",
  ChartPane: "Show Chart",
  ViewChart: "Show Chart",
  Qualify: "Qualify",
  Disqualify: "Disqualify",
  Close: "Close",
  Print: "Print",
  Copy: "Copy",
  Form: "Form",
  Reports: "Reports",
  AdvancedFind: "Advanced Find",
  CollaborateGroup: "Collaborate",
};

/** "Mscrm.HomepageGrid.account.SaveAndClose" → "Save & Close". */
export function humanizeId(id: string): string {
  const last = id.split(".").filter(Boolean).pop() ?? id;
  if (KNOWN_NAMES[last]) return KNOWN_NAMES[last]!;
  const words = last
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  return words.length > 0 ? words.charAt(0).toUpperCase() + words.slice(1) : id;
}

/**
 * The text a control shows in the command bar. Built-in controls point at $Resources strings that are not
 * in the ribbon, so their label is made from the id instead and `guessed` is set.
 */
export function displayLabel(
  element: RibbonNode,
  labels: ReadonlyMap<string, string>,
): { text: string; guessed: boolean } {
  for (const name of ["LabelText", "Title", "Alt", "ToolTipTitle"]) {
    const text = labelText(attr(element, name), labels);
    if (text) return { text, guessed: false };
  }
  return { text: humanizeId(attr(element, "Id") ?? element.name), guessed: true };
}

const WEB_RESOURCE = "$webresource:";

export function libraryName(library: string | null): string {
  if (!library) return "no library";
  return library.startsWith(WEB_RESOURCE) ? library.slice(WEB_RESOURCE.length) : library;
}

function parameterText(parameter: RibbonNode): string {
  const value = attr(parameter, "Value") ?? "";
  switch (parameter.name) {
    case "StringParameter":
      return `"${value}"`;
    case "CrmParameter":
      return value || "a Dataverse value";
    default:
      return value || parameter.name.replace(/Parameter$/, "").toLowerCase();
  }
}

/** One action of a command, as a sentence: "Runs hello in new_/scripts/hello.js with PrimaryControl". */
export function describeAction(action: RibbonNode): string {
  switch (action.name) {
    case "JavaScriptFunction": {
      const parameters = elements(action).filter((item) => item.name.endsWith("Parameter")).map(parameterText);
      const name = attr(action, "FunctionName");
      const library = attr(action, "Library");
      if (!name && !library) return "Runs a JavaScript function that is not set yet";
      const from = library ? ` from ${libraryName(library)}` : "";
      return `Runs ${name || "a function that is not set"}${from}${parameters.length > 0 ? ` with ${parameters.join(", ")}` : ""}`;
    }
    case "Url": {
      const address = attr(action, "Address") || "an address that is not set";
      return `Opens ${address}${attr(action, "PassParams") === "true" ? " with the record's details" : ""}`;
    }
    default:
      return humanizeId(action.name);
  }
}

const FORM_STATES: Record<string, string> = {
  Create: "the form is creating a new record",
  Existing: "the record has been saved",
  ReadOnly: "the form is read-only",
  Disabled: "the form is disabled",
  BulkEdit: "the form is editing several records",
};

const CLIENT_TYPES: Record<string, string> = {
  Web: "the app runs in a browser",
  Outlook: "the app runs in Outlook",
  Modern: "the app is Unified Interface",
  Legacy: "the app is the legacy web client",
  Refresh: "the app is Unified Interface",
};

function appliesTo(step: RibbonNode): string {
  const entity = attr(step, "EntityName");
  if (entity) return entity;
  return attr(step, "AppliesTo") === "SelectedEntity" ? "the selected records' table" : "this table";
}

function selectionText(min: string | null, max: string | null): string {
  const records = (count: string) => (count === "1" ? "one record is" : `${count} records are`);
  if (min && max) return min === max ? `exactly ${records(min)} selected` : `${min} to ${max} records are selected`;
  if (min) return `at least ${records(min)} selected`;
  if (max) return `at most ${records(max)} selected`;
  return "any number of records are selected";
}

function genericStep(step: RibbonNode): string {
  const details = Object.entries(step.attributes)
    .filter(([name]) => name !== "Default" && name !== "InvertResult")
    .map(([name, value]) => `${name} ${value}`);
  return `${humanizeId(step.name.replace(/Rule$/, ""))}${details.length > 0 ? `: ${details.join(", ")}` : ""}`;
}

function describePlain(step: RibbonNode): string {
  switch (step.name) {
    case "FormStateRule":
      return FORM_STATES[attr(step, "State") ?? ""] ?? `the form state is ${attr(step, "State") ?? "not set"}`;
    case "CrmClientTypeRule":
    case "CommandClientTypeRule":
      return CLIENT_TYPES[attr(step, "Type") ?? ""] ?? `the client type is ${attr(step, "Type") ?? "not set"}`;
    case "EntityPrivilegeRule": {
      const depth = attr(step, "PrivilegeDepth");
      return `the user has ${attr(step, "PrivilegeType") ?? "a"} privilege${depth ? ` (${depth})` : ""} on ${appliesTo(step)}`;
    }
    case "RecordPrivilegeRule":
      return `the user has ${attr(step, "PrivilegeType") ?? "a"} access to ${
        attr(step, "AppliesTo") === "SelectedEntity" ? "the selected records" : "this record"
      }`;
    case "MiscellaneousPrivilegeRule":
      return `the user has the ${attr(step, "PrivilegeName") ?? "named"} privilege`;
    case "SelectionCountRule":
      return selectionText(attr(step, "Minimum"), attr(step, "Maximum"));
    case "CustomRule": {
      const name = attr(step, "FunctionName") || "a function that is not set";
      return `${name} from ${libraryName(attr(step, "Library"))} returns true`;
    }
    case "ValueRule":
      return `the field ${attr(step, "Field") ?? "?"} is ${attr(step, "Value") ? `"${attr(step, "Value")}"` : "empty"}`;
    case "EntityRule": {
      const parts = [];
      if (attr(step, "EntityName")) parts.push(`the table is ${attr(step, "EntityName")}`);
      if (attr(step, "Context")) parts.push(`it is shown on a ${attr(step, "Context")}`);
      return parts.length > 0 ? parts.join(" and ") : genericStep(step);
    }
    case "FormEntityContextRule":
      return `the form belongs to ${attr(step, "EntityName") ?? "a table"}`;
    case "OrganizationSettingRule":
      return `the organization setting ${attr(step, "Setting") ?? "?"} is on`;
    case "PageRule":
      return `the page is ${attr(step, "Address") ?? "?"}`;
    case "SkuRule":
      return `the deployment is ${attr(step, "Sku") ?? "?"}`;
    case "HideForTabletExperienceRule":
      return "the app is not the tablet app";
    case "FeatureControlRule":
      return `feature ${attr(step, "FeatureControlBit") ?? "?"} is ${attr(step, "ExpectedValue") === "false" ? "off" : "on"}`;
    case "ReferencingAttributeRequiredRule":
      return "the relationship's lookup column is required";
    case "RelationshipTypeRule":
      return `the relationship is ${attr(step, "RelationshipType") ?? "of a given type"}`;
    case "OrRule": {
      const groups = elements(step)
        .filter((item) => item.name === "Or")
        .map((group) => elements(group).map(describeStep).join(" and "))
        .filter((text) => text.length > 0);
      return groups.length > 0 ? `either ${groups.map((text) => `(${text})`).join(" or ")}` : "any of no conditions";
    }
    default:
      return genericStep(step);
  }
}

/** One step of an enable or display rule, as a lower-case condition. */
export function describeStep(step: RibbonNode): string {
  const text = describePlain(step);
  return attr(step, "InvertResult") === "true" ? `NOT ${text}` : text;
}

/** The conditions of a rule. A rule with no steps always passes. */
export function describeRule(rule: RibbonNode): string[] {
  return elements(rule).map(describeStep);
}

/** "the form is creating a new record" → "The form is creating a new record". */
export function sentence(text: string): string {
  return text.length > 0 ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}
