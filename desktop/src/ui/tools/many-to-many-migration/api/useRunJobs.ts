import { useMutation, useQueries } from "@tanstack/react-query";
import { apiGet, apiPost } from "../../../shared/api/client";

export interface ManyToManyJobStatus {
  status: "queued" | "running" | "completed" | "failed";
  processed: number;
  total: number;
  associated: number;
  alreadyLinked: number;
  notFound: number;
  disassociated: number;
  failed: number;
  errors: { pair: string; message: string }[];
}

export interface RunManyToManyArgs {
  schemaName: string;
  entity1Filter?: string;
  entity2Filter?: string;
  associate: boolean;
  disassociate: boolean;
  confirmedDisassociateCount?: number;
  sourceConnectionId: string;
  targetConnectionId: string;
}

export function useStartRun() {
  return useMutation({
    mutationFn: ({ sourceConnectionId, targetConnectionId, ...body }: RunManyToManyArgs) =>
      apiPost<{ jobId: string }>("/api/many-to-many/run", body, {
        meta: { connectionId: sourceConnectionId, targetConnectionId },
      }),
  });
}

export function useRunJobs(jobIds: string[]) {
  return useQueries({
    queries: jobIds.map((jobId) => ({
      queryKey: ["many-to-many", "job", jobId],
      queryFn: () => apiGet<ManyToManyJobStatus>(`/api/many-to-many/jobs/${jobId}`),
      refetchInterval: (query: { state: { data?: ManyToManyJobStatus } }) => {
        const status = query.state.data?.status;
        return status === "queued" || status === "running" ? 1000 : false;
      },
    })),
  });
}
