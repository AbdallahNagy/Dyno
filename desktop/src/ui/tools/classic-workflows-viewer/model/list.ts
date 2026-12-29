import type { ComboboxOption } from "../../../shared/ui";
import type { Labels } from "./labels";
import type { ClassicProcess } from "./types";

export const ALL_TABLES = "all";
export const NO_TABLE = "none";
const TABLE_PREFIX = "table:";

export type SourceFilter = "custom" | "managed" | "both";

export interface Filters {
  search: string;
  kind: "both" | "workflow" | "action";
  table: string;
  status: "any" | "activated" | "draft";
  source: SourceFilter;
}

export const DEFAULT_FILTERS: Filters = { search: "", kind: "both", table: ALL_TABLES, status: "any", source: "custom" };

export type SortKey = "name" | "kind" | "table" | "status";
export interface Sort {
  key: SortKey;
  direction: "asc" | "desc";
}

export const DEFAULT_SORT: Sort = { key: "name", direction: "asc" };

export const KIND_LABELS = { workflow: "Workflow", action: "Action" } as const;
export const STATUS_LABELS = { activated: "Activated", draft: "Draft" } as const;

function matches(process: ClassicProcess, filters: Filters): boolean {
  if (filters.kind !== "both" && process.kind !== filters.kind) return false;
  if (filters.status !== "any" && process.status !== filters.status) return false;
  if (filters.table === NO_TABLE && process.table) return false;
  if (filters.table.startsWith(TABLE_PREFIX) && process.table !== filters.table.slice(TABLE_PREFIX.length)) return false;
  const text = `${process.name}\n${process.messageName ?? ""}`.toLowerCase();
  return filters.search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export interface FilteredList {
  rows: ClassicProcess[];
  /** How many processes the chosen source has. */
  total: number;
  /** How many match everything except the source. */
  hidden: number;
  hiddenSource: "managed" | "custom" | null;
}

export function filterProcesses(processes: readonly ClassicProcess[], filters: Filters): FilteredList {
  const inSource = (process: ClassicProcess) =>
    filters.source === "both" || process.isManaged === (filters.source === "managed");
  const matching = processes.filter((process) => matches(process, filters));
  const rows = matching.filter(inSource);
  return {
    rows,
    total: processes.filter(inSource).length,
    hidden: matching.length - rows.length,
    hiddenSource: filters.source === "both" ? null : filters.source === "custom" ? "managed" : "custom",
  };
}

export function sortProcesses(rows: readonly ClassicProcess[], sort: Sort, labels: Labels): ClassicProcess[] {
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const text = (process: ClassicProcess) => {
    switch (sort.key) {
      case "name":
        return process.name;
      case "kind":
        return KIND_LABELS[process.kind];
      case "table":
        return process.table ? labels.table(process.table) : "";
      case "status":
        return STATUS_LABELS[process.status];
    }
  };
  const direction = sort.direction === "asc" ? 1 : -1;
  return [...rows].sort(
    (a, b) => direction * collator.compare(text(a), text(b)) || collator.compare(a.name, b.name) || a.id.localeCompare(b.id),
  );
}

export function nextSort(sort: Sort, key: SortKey): Sort {
  return { key, direction: sort.key === key && sort.direction === "asc" ? "desc" : "asc" };
}

export function tableOptions(processes: readonly ClassicProcess[], labels: Labels): ComboboxOption[] {
  const names = [...new Set(processes.flatMap((process) => (process.table ? [process.table] : [])))];
  const options = names.map((name) => {
    const label = labels.table(name);
    return { value: `${TABLE_PREFIX}${name}`, label, ...(label === name ? {} : { description: name }) };
  });
  options.sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value));
  return [{ value: ALL_TABLES, label: "All tables" }, { value: NO_TABLE, label: "No table" }, ...options];
}

/** For example "12 of 48 processes". An incomplete list counts what was loaded. */
export function countText(shown: number, total: number, truncated: boolean): string {
  return `${shown} of ${total} ${truncated ? "loaded " : ""}${total === 1 ? "process" : "processes"}`;
}
