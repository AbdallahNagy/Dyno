import { useQuery } from "@tanstack/react-query";
import { apiPost } from "../../../shared/api/client";

export interface PreviewPair {
  id1: string;
  name1: string | null;
  id2: string;
  name2: string | null;
}

export interface PreviewPairsResult {
  pairs: PreviewPair[];
  pagingCookie: string | null;
  moreRecords: boolean;
}

export interface PreviewPairsArgs {
  connectionId: string;
  schemaName: string;
  entity1Filter?: string;
  entity2Filter?: string;
  pageSize?: number;
  pagingCookie?: string;
  page?: number;
}

export function usePreviewPairs(args: PreviewPairsArgs | null) {
  return useQuery({
    queryKey: ["many-to-many", "preview", args],
    queryFn: () => {
      const { connectionId, ...body } = args!;
      return apiPost<PreviewPairsResult>("/api/many-to-many/preview", body, {
        meta: { connectionId },
      });
    },
    enabled: !!args,
  });
}

export interface PairCountArgs {
  connectionId: string;
  schemaName: string;
  entity1Filter?: string;
  entity2Filter?: string;
}

export function usePairCount(args: PairCountArgs | null) {
  return useQuery({
    queryKey: ["many-to-many", "count", args],
    queryFn: () => {
      const { connectionId, ...body } = args!;
      return apiPost<{ count: number }>("/api/many-to-many/count", body, {
        meta: { connectionId },
      });
    },
    enabled: !!args,
  });
}
