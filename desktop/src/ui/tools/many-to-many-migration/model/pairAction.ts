import type { PairStatus } from "../api/useClassifyPairs";

/** What the run does with one previewed pair in the compared target. */
export type PairAction = "associate" | "linked" | "notFound" | "skip";

/**
 * A missing link is associated only when Associate is on; otherwise it is skipped.
 * Null while no target is compared or the target has not been checked yet.
 */
export function plannedPairAction(associate: boolean, status: PairStatus | null | undefined): PairAction | null {
  if (!status) return null;
  if (status === "associate") return associate ? "associate" : "skip";
  return status;
}

export const pairActionLabels: Record<PairAction, string> = {
  associate: "Associate",
  linked: "Already linked",
  notFound: "Not in target",
  skip: "Skip",
};

export const pairActionTones = {
  associate: "ok",
  linked: "neutral",
  notFound: "warn",
  skip: "neutral",
} as const satisfies Record<PairAction, string>;
