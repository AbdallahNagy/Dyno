import { useQuery } from "@tanstack/react-query";
import { apiGet, apiPost } from "../../../shared/api/client";
import type { GenerateRequest, GenerateResponse, TablesResponse } from "../model/types";
import { earlyBoundKeys } from "./queryKeys";

function connection(connectionId: string) {
  return { meta: { connectionId } };
}

/** The table list is cached for the tab session. Refresh refetches it. */
export function useTables(connectionId: string | null) {
  return useQuery({
    queryKey: earlyBoundKeys.tables(connectionId ?? ""),
    queryFn: () => apiGet<TablesResponse>("/api/early-bound/tables", connection(connectionId ?? "")),
    enabled: !!connectionId,
    staleTime: Infinity,
    retry: false,
  });
}

export function generateCode(connectionId: string, request: GenerateRequest) {
  return apiPost<GenerateResponse>("/api/early-bound/generate", request, connection(connectionId));
}
