import type { SqlRun } from "../api/useSqlRun";
import type { SqlColumn, SqlProgress, SqlResultSet, SqlRow } from "./types";

const count = new Intl.NumberFormat("en-US");

export function rowsText(rows: number): string {
  return `${count.format(rows)} ${rows === 1 ? "row" : "rows"}`;
}

export const DEFAULT_ROW_LIMIT = 1_000;
/** The sidecar keeps no more rows than this of one result. */
export const HIGHEST_ROW_LIMIT = 100_000;

export function rowLimitText(limit: number): string {
  return count.format(limit);
}

/** The row limit someone typed, such as "2500" or "2,500", within what is possible. Null when it is not a number. */
export function parseRowLimit(text: string): number | null {
  const digits = text.replace(/[\s,]/g, "");
  return /^\d+$/.test(digits) ? Math.min(Math.max(Number(digits), 1), HIGHEST_ROW_LIMIT) : null;
}

/** Said above rows that are only the first ones. */
export function truncatedText(rows: number): string {
  const advice = rows < HIGHEST_ROW_LIMIT ? "Raise the row limit or add a WHERE clause." : "Add a WHERE clause to see them.";
  return `Stopped at ${rowsText(rows)}. The query has more. ${advice}`;
}

/** How long a finished query took. */
export function durationText(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 60) return `${Math.max(seconds, 0.1).toFixed(1)} s`;
  return `${Math.floor(seconds / 60)} min ${Math.floor(seconds % 60)} s`;
}

/** What a running query is doing, for example "Reading account, 12,000 records, 8 s". */
export function progressText(progress: SqlProgress | null, elapsedMs: number): string {
  if (progress?.waitSeconds) return `Dataverse is limiting requests. Continuing in ${progress.waitSeconds} s.`;
  const seconds = `${Math.floor(elapsedMs / 1000)} s`;
  if (!progress?.table) return `Executing query… ${seconds}`;
  return `Reading ${progress.table}, ${count.format(progress.records)} ${progress.records === 1 ? "record" : "records"}, ${seconds}`;
}

/** The app's status line while this query shows. */
export function statusText(connectionId: string | null, run: SqlRun | null): string | null {
  if (!connectionId) return "No environment selected";
  if (!run) return null;
  if (run.cancelling) return "Stopping query…";
  if (run.running) return `Executing query… ${Math.floor((run.snapshot?.elapsedMs ?? 0) / 1000)} s`;
  if (run.error) return run.error.line ? `Query failed on line ${run.error.line}` : "Query failed";
  if (run.expired || !run.snapshot) return null;
  if (run.snapshot.status === "cancelled") return "Query stopped";
  const { resultSets, elapsedMs } = run.snapshot;
  const rows = resultSets.reduce((sum, set) => sum + set.rowCount, 0);
  const truncated = resultSets.some((set) => set.truncated);
  return [
    truncated ? "Query completed, with more rows than the limit" : "Query completed successfully",
    ...(resultSets.length > 0 ? [rowsText(rows)] : []),
    durationText(elapsedMs),
  ].join(" · ");
}

const NARROWEST = 8;
const WIDEST = 40;

/** Characters a column needs for its name and its first values, within limits. */
export function columnWidth(column: SqlColumn, index: number, rows: readonly SqlRow[]): number {
  let width = Math.max(NARROWEST, column.name.length);
  for (const row of rows.slice(0, 100)) {
    const cell = row[index];
    width = Math.max(width, typeof cell === "string" ? cell.length : (cell?.id.length ?? 4));
    if (width >= WIDEST) return WIDEST;
  }
  return width;
}

export function exportedText({ rowCount, truncated }: SqlResultSet): string {
  return truncated ? `Exported the first ${rowsText(rowCount)}.` : `Exported ${rowsText(rowCount)}.`;
}

/**
 * The SQL to send for a selection. Blank lines stand in for the lines above it, so a line number in an answer is a
 * line of the whole editor.
 */
export function selectionSql({ text, line }: { text: string; line: number }): string {
  return "\n".repeat(line - 1) + text;
}

/** Tab-separated text with a header line, quoted the way spreadsheets read it. */
export function toTsv(columns: readonly { name: string }[], rows: readonly SqlRow[]): string {
  const quote = (text: string) => (/["\t\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  return [
    columns.map((column) => quote(column.name)),
    ...rows.map((row) => row.map((cell) => quote(typeof cell === "string" ? cell : (cell?.id ?? "")))),
  ]
    .map((line) => line.join("\t"))
    .join("\r\n");
}
