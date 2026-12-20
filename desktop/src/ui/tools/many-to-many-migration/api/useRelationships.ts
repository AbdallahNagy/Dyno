import { useQuery } from "@tanstack/react-query";
import { apiGet } from "../../../shared/api/client";

export interface RelationshipSide {
  logicalName: string;
  displayName: string;
}

export interface RelationshipInfo {
  schemaName: string;
  entity1: RelationshipSide;
  entity2: RelationshipSide;
  intersectEntity: string;
  entity1IntersectAttribute: string;
  entity2IntersectAttribute: string;
  isCustom: boolean;
  isManaged: boolean;
  isSelfReferential: boolean;
}

export function useRelationships(connectionId: string | null) {
  return useQuery({
    queryKey: ["many-to-many", "relationships", connectionId],
    queryFn: () =>
      apiGet<RelationshipInfo[]>("/api/many-to-many/relationships", {
        meta: { connectionId: connectionId ?? undefined },
      }),
    enabled: !!connectionId,
    staleTime: 5 * 60 * 1000,
  });
}
