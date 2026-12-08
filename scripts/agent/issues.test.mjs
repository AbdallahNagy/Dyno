import assert from "node:assert/strict";
import { test } from "node:test";
import { branchFor, ineligibleReason, selectIssues } from "./issues.mjs";

const trusted = async (login) => login === "maintainer";

function issue(overrides = {}) {
  return {
    number: 7,
    title: "[Bug]: Sidecar crashes on startup!",
    body: "Steps",
    url: "https://github.com/o/r/issues/7",
    labels: ["bug", "ready-for-agent"],
    hasAssignee: false,
    hasOpenPullRequest: false,
    readyLabeledBy: "maintainer",
    readyLabeledAt: "2026-12-01T10:00:00Z",
    lastEditedAt: null,
    editedBy: null,
    ...overrides,
  };
}

test("branchFor follows the branch naming rules", () => {
  assert.equal(branchFor(issue()), "fix/7-sidecar-crashes-on-startup");
  assert.equal(
    branchFor(issue({ number: 12, title: "[Tool request]: Bulk record updater", labels: ["tool-request"] })),
    "feature/12-bulk-record-updater",
  );
  assert.equal(branchFor(issue({ number: 3, title: "Tidy CI", labels: [] })), "chore/3-tidy-ci");
  assert.equal(branchFor(issue({ number: 4, title: "!!!", labels: [] })), "chore/4");
});

test("an issue labelled by a maintainer is eligible", async () => {
  assert.equal(await ineligibleReason(issue(), trusted), null);
});

test("the ready label must come from a maintainer", async () => {
  assert.match(await ineligibleReason(issue({ readyLabeledBy: "stranger" }), trusted), /maintainer/);
});

test("a body edited by someone else after labelling is rejected", async () => {
  const edited = { lastEditedAt: "2026-12-02T10:00:00Z", editedBy: "stranger" };
  assert.match(await ineligibleReason(issue(edited), trusted), /edited by stranger/);
  assert.equal(await ineligibleReason(issue({ ...edited, editedBy: "maintainer" }), trusted), null);
  assert.equal(
    await ineligibleReason(issue({ lastEditedAt: "2026-11-30T10:00:00Z", editedBy: "stranger" }), trusted),
    null,
  );
});

test("claimed, blocked, untriaged and assigned issues are skipped", async () => {
  assert.match(await ineligibleReason(issue({ labels: ["ready-for-agent", "agent-blocked"] }), trusted), /blocked/);
  assert.match(await ineligibleReason(issue({ labels: ["ready-for-agent", "needs-triage"] }), trusted), /triage/);
  assert.match(await ineligibleReason(issue({ hasAssignee: true }), trusted), /assigned/);
  assert.match(await ineligibleReason(issue({ hasOpenPullRequest: true }), trusted), /pull request/);
  const claimed = issue({ labels: ["ready-for-agent", "agent-in-progress"] });
  assert.match(await ineligibleReason(claimed, trusted), /in-progress/);
  assert.equal(await ineligibleReason(claimed, trusted, { ignoreInProgress: true }), null);
});

test("selectIssues picks the oldest eligible issues up to the limit", async () => {
  const picked = await selectIssues(
    [
      issue({ number: 9 }),
      issue({ number: 2, readyLabeledBy: "stranger" }),
      issue({ number: 5 }),
      issue({ number: 8 }),
    ],
    trusted,
    2,
  );
  assert.deepEqual(
    picked.map((p) => p.number),
    [5, 8],
  );
});
