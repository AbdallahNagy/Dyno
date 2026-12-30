import { useQuery } from "@tanstack/react-query";
import { apiPost } from "../../../shared/api/client";

export interface TargetPlan {
  sourceCount: number;
  toAssociate: number;
  alreadyLinked: number;
  notFound: number;
  toDisassociate: number;
  disassociations: { id1: string; name1: string | null; id2: string; name2: string | null }[];
}

export interface TargetPlanArgs {
  connectionId: string;
  targetConnectionId: string;
  schemaName: string;
  entity1Filter?: string;
  entity2Filter?: string;
  disassociate: boolean;
}

export function targetPlanQuery(args: TargetPlanArgs) {
  const { connectionId, targetConnectionId, ...body } = args;
  return {
    queryKey: ["many-to-many", "plan", args] as const,
    queryFn: () =>
      apiPost<TargetPlan>("/api/many-to-many/plan", body, {
        meta: { connectionId, targetConnectionId },
      }),
    staleTime: 0,
    gcTime: 0,
  };
}

export function useTargetPlan(args: TargetPlanArgs | null) {
  return useQuery({
    queryKey: ["many-to-many", "plan", args],
    queryFn: () => targetPlanQuery(args!).queryFn(),
    enabled: !!args,
    staleTime: 0,
    gcTime: 0,
  });
}
