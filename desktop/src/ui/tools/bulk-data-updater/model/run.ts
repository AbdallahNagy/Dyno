import type { RunState, RunStatus } from "./types";

export const MIN_BATCH_SIZE = 1;
export const MAX_BATCH_SIZE = 1000;
export const DEFAULT_BATCH_SIZE = 100;
export const MAX_DELAY_SECONDS = 300;
export const LARGE_PICK_THRESHOLD = 5000;

export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

function clamp(text: string, min: number, max: number, fallback: number): number {
  const value = Number.parseInt(text, 10);
  if (Number.isNaN(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function clampBatchSize(text: string): number {
  return clamp(text, MIN_BATCH_SIZE, MAX_BATCH_SIZE, DEFAULT_BATCH_SIZE);
}

export function clampDelay(text: string): number {
  return clamp(text, 0, MAX_DELAY_SECONDS, 0);
}

export function formatRemaining(seconds: number | null | undefined): string {
  if (seconds == null) return "Estimating…";
  if (seconds < 60) return "under 1 min";
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export function isEndStatus(status: RunStatus | null | undefined): boolean {
  return status === "completed" || status === "cancelled" || status === "stopped" || status === "failed";
}

export function notRun(run: Pick<RunState, "total" | "processed">): number {
  return Math.max(0, run.total - run.processed);
}

/** The line shown once the run has ended. */
export function endSummary(run: RunState): string {
  const updated = formatCount(run.succeeded);
  const failed = formatCount(run.failed);
  switch (run.status) {
    case "completed":
      return `Finished. ${updated} updated, ${formatCount(run.skipped)} skipped, ${failed} failed.`;
    case "stopped":
      return `Stopped at the first error. ${updated} updated, ${failed} failed, ${formatCount(notRun(run))} not run.`;
    case "cancelled":
      return `Cancelled. ${updated} updated, ${failed} failed, ${formatCount(notRun(run))} not run.`;
    case "failed":
      return `The run failed: ${run.message?.trim() || "Unknown error."}`;
    default:
      return "";
  }
}

export function endTone(run: RunState): "ok" | "warn" | "danger" {
  if (run.status === "failed" || run.status === "stopped") return "danger";
  if (run.status === "cancelled" || run.failed > 0) return "warn";
  return "ok";
}

/** Status-bar text while a run is shown. */
export function runStatusText(run: RunState | null): string {
  if (!run) return "Updating…";
  switch (run.status) {
    case "completed":
      return `Finished: ${formatCount(run.succeeded)} updated, ${formatCount(run.failed)} failed`;
    case "cancelled":
      return "Cancelled";
    case "stopped":
      return "Stopped on error";
    case "failed":
      return "Run failed";
    default:
      return `Updating ${formatCount(run.processed)}/${formatCount(run.total)}`;
  }
}
