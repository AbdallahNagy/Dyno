import { actionControl, itemKey, items, type ItemKind } from "./diff";
import { displayLabel, humanizeId } from "./describe";
import { canonical } from "./node";
import type { RibbonNode } from "./types";

export type ChangeVerb = "added" | "changed" | "removed" | "hidden" | "shown";

export interface Change {
  verb: ChangeVerb;
  /** What changed, for example "button “Approve”" or "display rule new.account.IsOwner". */
  subject: string;
  /** The id to select when the change is clicked. */
  id: string;
  kind: ItemKind;
}

const CONTROL_NAMES: Record<string, string> = {
  Button: "button",
  ToggleButton: "toggle button",
  FlyoutAnchor: "dropdown",
  SplitButton: "split button",
  MenuSection: "menu section",
  Group: "group",
  Tab: "tab",
  MaxSize: "group layout",
  Scale: "group layout",
};

const ITEM_NAMES: Record<Exclude<ItemKind, "customAction" | "hideAction">, string> = {
  command: "command",
  enableRule: "enable rule",
  displayRule: "display rule",
  label: "label",
};

function controlSubject(action: RibbonNode, labels: ReadonlyMap<string, string>): { subject: string; id: string } {
  const control = actionControl(action);
  if (!control) return { subject: `custom action ${itemKey("customAction", action)}`, id: itemKey("customAction", action) };
  const kind = CONTROL_NAMES[control.name] ?? control.name;
  const id = control.attributes.Id ?? itemKey("customAction", action);
  if (control.name === "MaxSize" || control.name === "Scale") return { subject: kind, id };
  return { subject: `${kind} “${displayLabel(control, labels).text}”`, id };
}

/**
 * What changed between the loaded and the current diff of one table, in words. `hiddenLabel` names the
 * target of a hide action; it falls back to a label made from the id.
 */
export function describeChanges(
  loaded: RibbonNode | null | undefined,
  current: RibbonNode | null | undefined,
  labels: ReadonlyMap<string, string>,
  hiddenLabel: (id: string) => string | null = () => null,
): Change[] {
  const changes: Change[] = [];
  const kinds: ItemKind[] = ["customAction", "hideAction", "command", "enableRule", "displayRule", "label"];
  for (const kind of kinds) {
    const before = new Map(items(loaded, kind).map((node) => [itemKey(kind, node), node]));
    const after = new Map(items(current, kind).map((node) => [itemKey(kind, node), node]));
    const describe = (node: RibbonNode, key: string) => {
      if (kind === "customAction") return controlSubject(node, labels);
      if (kind === "hideAction") {
        const target = node.attributes.Location ?? key;
        return { subject: `“${hiddenLabel(target) ?? humanizeId(target)}”`, id: target };
      }
      return { subject: `${ITEM_NAMES[kind]} ${key}`, id: key };
    };
    for (const [key, node] of after) {
      const previous = before.get(key);
      if (!previous) {
        changes.push({ verb: kind === "hideAction" ? "hidden" : "added", kind, ...describe(node, key) });
      } else if (canonical(previous) !== canonical(node)) {
        changes.push({ verb: "changed", kind, ...describe(node, key) });
      }
    }
    for (const [key, node] of before) {
      if (!after.has(key)) changes.push({ verb: kind === "hideAction" ? "shown" : "removed", kind, ...describe(node, key) });
    }
  }
  return changes;
}

const VERB_TEXT: Record<ChangeVerb, string> = {
  added: "Added",
  changed: "Changed",
  removed: "Removed",
  hidden: "Hid",
  shown: "Showed again",
};

export function changeText(change: Change): string {
  return `${VERB_TEXT[change.verb]} ${change.subject}`;
}
