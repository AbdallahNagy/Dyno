import { useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { apiGet } from "../../../shared/api/client";
import type { EntityInfo } from "../../../shared/contracts/dataverse";
import { isGone } from "../model/apiError";
import { createLabels } from "../model/labels";
import type { ColumnInfo, DefinitionResponse, ProcessListResponse, ProcessResponse } from "../model/types";
import { classicWorkflowKeys } from "./queryKeys";

const LABELS_STALE_AFTER = 10 * 60_000;

function connection(connectionId: string) {
  return { meta: { connectionId } };
}

export function useProcesses(connectionId: string) {
  return useQuery({
    queryKey: classicWorkflowKeys.list(connectionId),
    queryFn: () => apiGet<ProcessListResponse>("/api/classic-workflows", connection(connectionId)),
    enabled: connectionId !== "",
  });
}

export function useProcess(connectionId: string, id: string | null) {
  return useQuery({
    queryKey: classicWorkflowKeys.process(connectionId, id ?? ""),
    queryFn: () =>
      apiGet<ProcessResponse>(`/api/classic-workflows/${encodeURIComponent(id ?? "")}`, connection(connectionId)),
    enabled: connectionId !== "" && id !== null,
    retry: (count, error) => count < 1 && !isGone(error),
  });
}

export function useDefinition(connectionId: string, id: string) {
  return useQuery({
    queryKey: classicWorkflowKeys.definition(connectionId, id),
    queryFn: () =>
      apiGet<DefinitionResponse>(`/api/classic-workflows/${encodeURIComponent(id)}/xaml`, connection(connectionId)),
  });
}

/** Display names of tables. Without them the tool shows logical names, so a failure here is not an error. */
export function useTables(connectionId: string) {
  return useQuery({
    queryKey: classicWorkflowKeys.tables(connectionId),
    queryFn: () => apiGet<EntityInfo[]>("/api/metadata/entities", connection(connectionId)),
    enabled: connectionId !== "",
    staleTime: LABELS_STALE_AFTER,
  });
}

/** Labels for the given tables and their columns. Tables the environment does not list are not asked for. */
export function useLabels(connectionId: string, tables: EntityInfo[] | undefined, names: readonly string[]) {
  const known = useMemo(() => {
    const listed = new Set(tables?.map((table) => table.logicalName));
    return names.filter((name) => listed.has(name));
  }, [tables, names]);

  const columns = useQueries({
    queries: known.map((table) => ({
      queryKey: classicWorkflowKeys.columns(connectionId, table),
      queryFn: () =>
        apiGet<ColumnInfo[]>(`/api/metadata/entities/${encodeURIComponent(table)}/attributes`, connection(connectionId)),
      staleTime: LABELS_STALE_AFTER,
    })),
    combine: (results) => results.map((result) => result.data),
  });

  return useMemo(
    () => createLabels(tables ?? [], new Map(known.map((table, index) => [table, columns[index] ?? []]))),
    [tables, known, columns],
  );
}
