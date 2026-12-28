import type { SqlProgress, SqlResultSet, SqlRow } from "./types";

const count = new Intl.NumberFormat("en-US");

export function rowsText(rows: number): string {
  return `${count.format(rows)} ${rows === 1 ? "row" : "rows"}`;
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
  if (!progress?.table) return `Running query… ${seconds}`;
  return `Reading ${progress.table}, ${count.format(progress.records)} ${progress.records === 1 ? "record" : "records"}, ${seconds}`;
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
