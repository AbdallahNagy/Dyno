import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { columnsKey, type ColumnsState, type ExplorerSchema, explorerRows, ROOT_ID } from "../model/explorer";
import { problemOf } from "../model/problem";
import { readColumns, readObjects, refreshMetadata } from "./sqlQueryApi";

/** The sidecar remembers tables and columns until a refresh, so asking it again brings nothing new. */
const KEPT = { staleTime: Infinity, retry: false, refetchOnWindowFocus: false } as const;

/** The Object Explorer's tree for one environment. */
export function useExplorer(connectionId: string, rootLabel: string) {
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set([ROOT_ID]));
  const [filter, setFilter] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const objects = useQuery({ ...KEPT, queryKey: ["sql-query", "objects", connectionId], queryFn: () => readObjects(connectionId) });
  const open = useMemo(
    () => [...expanded].filter((id) => id.includes(":")).map((id) => id.split(":") as [ExplorerSchema, string]),
    [expanded],
  );
  const columns = useQueries({
    queries: open.map(([schema, table]) => ({
      ...KEPT,
      queryKey: ["sql-query", "columns", connectionId, schema, table],
      queryFn: () => readColumns(connectionId, schema, table),
    })),
    combine: (results) =>
      new Map<string, ColumnsState>(
        results.map((result, index) => [
          columnsKey(...open[index]!),
          { columns: result.data ?? null, error: result.error && !result.isFetching ? retryText(result.error) : null },
        ]),
      ),
  });

  const rows = useMemo(
    () => explorerRows({
      rootLabel,
      objects: objects.data ?? null,
      error: objects.error && !objects.isFetching ? retryText(objects.error) : null,
      columns, expanded, filter,
    }),
    [rootLabel, objects.data, objects.error, objects.isFetching, columns, expanded, filter],
  );

  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const refresh = async () => {
    setRefreshing(true);
    try {
      await refreshMetadata(connectionId);
      await Promise.all(["objects", "columns"].map((kind) => queryClient.invalidateQueries({ queryKey: ["sql-query", kind, connectionId] }, { throwOnError: true })));
    } finally {
      setRefreshing(false);
    }
  };

  return { rows, filter, setFilter, toggle, refresh, busy: refreshing || objects.isFetching };
}

const retryText = (error: unknown) => `${problemOf(error).message} Refresh to try again.`;
