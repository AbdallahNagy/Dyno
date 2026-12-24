import type { RelationshipInfo } from "../api/useRelationships";

/** True when the query matches the schema name, either table, or the intersect table. */
export function matchesRelationship(relationship: RelationshipInfo, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [
    relationship.schemaName,
    relationship.entity1.logicalName,
    relationship.entity1.displayName,
    relationship.entity2.logicalName,
    relationship.entity2.displayName,
    relationship.intersectEntity,
  ].some((value) => value.toLowerCase().includes(needle));
}
