import { describe, expect, it } from "vitest";
import { plannedPairAction } from "../../model/pairAction";

describe("plannedPairAction", () => {
  it("is unknown until the target is checked", () => {
    expect(plannedPairAction(true, null)).toBeNull();
    expect(plannedPairAction(true, undefined)).toBeNull();
  });

  it("associates a missing link only when Associate is on", () => {
    expect(plannedPairAction(true, "associate")).toBe("associate");
    expect(plannedPairAction(false, "associate")).toBe("skip");
  });

  it("keeps already linked and not found as they are", () => {
    expect(plannedPairAction(true, "linked")).toBe("linked");
    expect(plannedPairAction(false, "notFound")).toBe("notFound");
  });
});
