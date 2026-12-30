import { openQuestion, type SqlRun } from "../api/useSqlRun";
import type { SqlChange, SqlColumn, SqlOperation, SqlProgress, SqlResultSet, SqlRow, SqlRunSnapshot } from "./types";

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

const VERBS: Record<SqlOperation, { command: string; doing: string; done: string; place: string }> = {
  INSERT: { command: "Insert", doing: "Inserting", done: "inserted", place: "into" },
  UPDATE: { command: "Update", doing: "Updating", done: "updated", place: "in" },
  DELETE: { command: "Delete", doing: "Deleting", done: "deleted", place: "from" },
};

export const tableText = ({ table, displayName }: Pick<SqlChange, "table" | "displayName">) =>
  displayName ? `${displayName} (${table})` : table;

/** What the user is asked to allow, for example "Update 42 rows". */
export function commandText({ operation, rows }: Pick<SqlChange, "operation" | "rows">): string {
  return `${VERBS[operation].command} ${rowsText(rows)}`;
}

/**
 * What a running query changes now, for example "Updating Account (account), 120 of 500 rows". Between two statements
 * it says what is done so far, because the next one does not ask. Null when it has changed nothing.
 */
export function changingText(snapshot: SqlRunSnapshot | null | undefined): string | null {
  if (!snapshot || snapshot.changes.length === 0) return null;
  const change = snapshot.changes.find(({ ended }) => !ended);
  const before = snapshot.changes.reduce((sum, { ended, changed }) => sum + (ended ? changed : 0), 0);
  if (!change) return `${rowsText(before)} changed so far`;
  const settled = change.changed + change.missing;
  const now = `${VERBS[change.operation].doing} ${tableText(change)}, ${count.format(settled)} of ${rowsText(change.rows)}`;
  return before > 0 ? `${now} (${count.format(before)} changed before)` : now;
}

/** What one statement did, for example "Updated 120 of 500 rows in Account (account). 380 were not updated." */
export function changeText({ operation, rows, changed, missing, unknown, ended, ...table }: SqlChange): string {
  const { command, done, place } = VERBS[operation];
  const verb = command.endsWith("e") ? `${command}d` : `${command}ed`;
  const left = rows - changed - missing - unknown;
  const of = changed === rows ? rowsText(rows) : `${count.format(changed)} of ${rowsText(rows)}`;
  // The last poll came before the end.
  if (!ended) return `${verb} at least ${of} ${place} ${tableText(table)}. Dyno does not know how many more were ${done}.`;
  return [
    `${verb} ${of} ${place} ${tableText(table)}.`,
    ...(left > 0 ? [`${count.format(left)} ${left === 1 ? "was" : "were"} not ${done}.`] : []),
    ...(missing > 0 ? [`${count.format(missing)} no longer existed.`] : []),
    ...(unknown > 0 ? [`For ${count.format(unknown)} Dataverse did not answer, so it may or may not be ${done}.`] : []),
  ].join(" ");
}

/** What a running query is doing, for example "Reading account, 12,000 records, 8 s". */
export function progressText(snapshot: SqlRunSnapshot | null): string {
  const progress: SqlProgress | null = snapshot?.progress ?? null;
  const elapsedMs = snapshot?.elapsedMs ?? 0;
  if (progress?.waitSeconds) return `Dataverse is limiting requests. Continuing in ${progress.waitSeconds} s.`;
  const seconds = `${Math.floor(elapsedMs / 1000)} s`;
  const changing = changingText(snapshot);
  if (changing) return `${changing}, ${seconds}`;
  if (!progress?.table) return `Executing query… ${seconds}`;
  return `Reading ${progress.table}, ${count.format(progress.records)} ${progress.records === 1 ? "record" : "records"}, ${seconds}`;
}

/** The app's status line while this query shows. */
export function statusText(connectionId: string | null, run: SqlRun | null): string | null {
  if (!connectionId) return "No environment selected";
  if (!run) return null;
  if (run.cancelling) return "Stopping query…";
  if (openQuestion(run)) return "Waiting for your answer";
  const changing = run.running ? changingText(run.snapshot) : null;
  if (changing) return changing;
  if (run.running) return `Executing query… ${Math.floor((run.snapshot?.elapsedMs ?? 0) / 1000)} s`;
  if (run.error) return run.error.line ? `Query failed on line ${run.error.line}` : "Query failed";
  if (run.expired || !run.snapshot) return null;
  if (run.snapshot.status === "cancelled") return "Query stopped";
  const { resultSets, elapsedMs, changes } = run.snapshot;
  const changed = changes.reduce((sum, change) => sum + change.changed, 0);
  const rows = resultSets.reduce((sum, set) => sum + set.rowCount, 0);
  const truncated = resultSets.some((set) => set.truncated);
  return [
    truncated ? "Query completed, with more rows than the limit" : "Query completed successfully",
    ...(resultSets.length > 0 ? [rowsText(rows)] : []),
    ...(changes.length > 0 ? [`${rowsText(changed)} changed`] : []),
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
