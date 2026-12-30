import type { FetchResult, MatchCount } from "./types";

type SummarizedResult = Pick<FetchResult, "records" | "moreRecords" | "returnsRecords">;

/** How many records the query fetched, and how many it matches in all. */
export function resultSummary(result: SummarizedResult, matches: MatchCount): string {
  const fetched = result.records.length;
  // Totals and distinct values are rows, not records, so there are no matching records to report.
  if (!result.returnsRecords) {
    return `${counted(fetched, "row")} fetched${result.moreRecords ? " - more rows available" : ""}`;
  }
  return `${counted(fetched, "record")} fetched${matchSummary(matches, result.moreRecords)}`;
}

function matchSummary(matches: MatchCount, moreRecords: boolean): string {
  if (matches === "counting") return " - counting total matching records…";
  if (matches === "unknown") return moreRecords ? " - more records match" : "";
  if (matches.more) return ` - more than ${format(matches.total)} total matching records`;
  return ` - ${format(matches.total)} total matching ${matches.total === 1 ? "record" : "records"}`;
}

function counted(count: number, noun: string): string {
  return `${format(count)} ${count === 1 ? noun : `${noun}s`}`;
}

function format(count: number): string {
  return count.toLocaleString("en-US");
}
