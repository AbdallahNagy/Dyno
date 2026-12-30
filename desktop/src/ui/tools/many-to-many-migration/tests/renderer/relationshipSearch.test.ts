import { describe, expect, it } from "vitest";
import type { RelationshipInfo } from "../../api/useRelationships";
import { matchesRelationship } from "../../model/relationshipSearch";

const roles: RelationshipInfo = {
  schemaName: "systemuserroles_association",
  entity1: { logicalName: "systemuser", displayName: "User" },
  entity2: { logicalName: "role", displayName: "Security Role" },
  intersectEntity: "systemuserroles",
  entity1IntersectAttribute: "systemuserid",
  entity2IntersectAttribute: "roleid",
  isCustom: false,
  isManaged: true,
  isSelfReferential: false,
};

describe("relationship search", () => {
  it("matches schema, table, display name, or intersect", () => {
    expect(matchesRelationship(roles, "")).toBe(true);
    expect(matchesRelationship(roles, "systemuserroles")).toBe(true);
    expect(matchesRelationship(roles, "Security")).toBe(true);
    expect(matchesRelationship(roles, "account")).toBe(false);
  });
});
