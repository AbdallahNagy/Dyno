import { describe, expect, it } from "vitest";
import type { ManyToManyJobStatus } from "../../api/useRunJobs";
import { nextPendingTargets, resultSummary, settingsKey, targetState } from "../../model/runState";

const done = (failed = 0, status: ManyToManyJobStatus["status"] = "completed"): ManyToManyJobStatus => ({
  status,
  processed: 2,
  total: 2,
  associated: 2 - failed,
  alreadyLinked: 0,
  notFound: 0,
  disassociated: 0,
  failed,
  errors: [],
});

describe("many-to-many run state", () => {
  it("lists pending targets in order, skipping those running or finished", () => {
    expect(nextPendingTargets(["qc", "uat", "prod"], {}, new Set())).toEqual(["qc", "uat", "prod"]);
    expect(nextPendingTargets(["qc", "uat"], { qc: done() }, new Set(["uat"]))).toEqual([]);
  });

  it("names each target state", () => {
    expect(targetState(undefined, false)).toBe("pending");
    expect(targetState(done(), true)).toBe("running");
    expect(targetState(done(), false)).toBe("succeeded");
    expect(targetState(done(1), false)).toBe("partial");
    expect(targetState(done(0, "failed"), false)).toBe("failed");
  });

  it("treats any change to source, relationship, filters, or options as new settings", () => {
    const base = {
      sourceConnectionId: "dev",
      schemaName: "systemuserroles_association",
      associate: true,
      disassociate: false,
    };
    expect(settingsKey(base)).toBe(settingsKey({ ...base, entity1Filter: "" }));
    expect(settingsKey(base)).not.toBe(settingsKey({ ...base, entity1Filter: "<filter/>" }));
    expect(settingsKey(base)).not.toBe(settingsKey({ ...base, associate: false }));
    expect(settingsKey(base)).not.toBe(settingsKey({ ...base, disassociate: true }));
  });

  it("summarizes a finished job", () => {
    expect(resultSummary(done())).toBe("2 associated · 0 already linked · 0 not found · 0 failed");
  });
});
