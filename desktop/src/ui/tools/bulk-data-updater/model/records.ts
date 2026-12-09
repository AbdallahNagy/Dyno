import type { RecordRow, SortState } from "./types";

function text(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

/**
 * Turns a page of formatted records into grid rows keyed by record ID. A one-to-many link-entity returns
 * the same record more than once; only its first row is kept.
 */
export function appendRows(
  existing: readonly RecordRow[],
  seen: Set<string>,
  records: readonly Record<string, unknown>[],
  primaryId: string,
): RecordRow[] {
  const rows = [...existing];
  for (const record of records) {
    const id = text(record[primaryId]).replace(/[{}]/g, "").toLowerCase();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const values: Record<string, string> = {};
    for (const [key, value] of Object.entries(record)) values[key] = text(value);
    rows.push({ id, values });
  }
  return rows;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function sortRows(rows: readonly RecordRow[], sort: SortState | null): RecordRow[] {
  if (!sort) return [...rows];
  const sign = sort.direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => sign * collator.compare(a.values[sort.key] ?? "", b.values[sort.key] ?? ""));
}

export function nextSort(current: SortState | null, key: string): SortState {
  if (current?.key === key) return { key, direction: current.direction === "asc" ? "desc" : "asc" };
  return { key, direction: "asc" };
}

/**
 * Toggles one row, or with shift picks every row between the last clicked row and this one, in the order
 * the grid shows them. The range takes the clicked row's new state.
 */
export function togglePick(
  picked: ReadonlySet<string>,
  orderedIds: readonly string[],
  id: string,
  anchor: string | null,
  shift: boolean,
): Set<string> {
  const next = new Set(picked);
  const on = !picked.has(id);
  const from = anchor ? orderedIds.indexOf(anchor) : -1;
  const to = orderedIds.indexOf(id);
  if (shift && from >= 0 && to >= 0) {
    const [start, end] = from < to ? [from, to] : [to, from];
    for (const rowId of orderedIds.slice(start, end + 1)) {
      if (on) next.add(rowId);
      else next.delete(rowId);
    }
    return next;
  }
  if (on) next.add(id);
  else next.delete(id);
  return next;
}
