import { useQuery } from "@tanstack/react-query";
import { apiPost } from "../../../shared/api/client";
import type { ExecutedQuery, MatchCount } from "../model/types";

/** Counts every record the last executed query matches, unless its page already tells. */
export function useMatchCount(executed: ExecutedQuery | null): MatchCount {
  const known = executed?.result.totalMatches ?? null;
  const count = useQuery({
    queryKey: ["fetchxml-tester", "count", executed?.connectionId, executed?.runId],
    queryFn: ({ signal }) =>
      apiPost<Exclude<MatchCount, string>>("/api/fetch/count", { fetchXml: executed!.fetchXml }, {
        meta: { connectionId: executed!.connectionId },
        signal,
      }),
    enabled: executed !== null && executed.result.returnsRecords === true && known === null,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });

  if (known !== null) return { total: known, more: false };
  if (count.data) return count.data;
  return count.isFetching ? "counting" : "unknown";
}
