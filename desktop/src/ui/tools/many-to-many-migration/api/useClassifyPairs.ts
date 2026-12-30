import { useQuery } from "@tanstack/react-query";
import { apiPost } from "../../../shared/api/client";

/** What a run does with a source pair in the target, before the Associate option is applied. */
export type PairStatus = "associate" | "linked" | "notFound";

export interface ClassifiedPair {
  id1: string;
  id2: string;
  action: PairStatus;
  /** Which record is missing in the target, for "notFound". */
  missingSide: 1 | 2 | null;
}

export interface ClassifyPairsArgs {
  connectionId: string;
  targetConnectionId: string;
  schemaName: string;
  pairs: { id1: string; id2: string }[];
}

/** Checks one preview page of pairs against the target. */
export function useClassifyPairs(args: ClassifyPairsArgs | null) {
  return useQuery({
    queryKey: ["many-to-many", "classify", args],
    queryFn: () => {
      const { connectionId, targetConnectionId, ...body } = args!;
      return apiPost<{ actions: ClassifiedPair[] }>("/api/many-to-many/classify", body, {
        meta: { connectionId, targetConnectionId },
      });
    },
    enabled: !!args && args.pairs.length > 0,
    staleTime: 0,
    gcTime: 0,
  });
}
