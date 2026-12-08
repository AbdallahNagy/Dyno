#!/usr/bin/env node
// Picks the issues the nightly agent may work on, and writes the frozen task
// text for one issue. See docs/issue-workflow.md.
//
//   node scripts/agent/issues.mjs select --max 2 [--issue 42]
//     Prints a JSON array of { number, title, branch } and, on GitHub Actions,
//     writes `issues` and `count` to $GITHUB_OUTPUT.
//
//   node scripts/agent/issues.mjs task --issue 42 --out .agent/task.md
//     Checks the issue is still eligible and writes its title and body.
//
// Needs GH_TOKEN (or GITHUB_TOKEN) and GITHUB_REPOSITORY (owner/name).

import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

export const READY_LABEL = "ready-for-agent";
export const IN_PROGRESS_LABEL = "agent-in-progress";
export const BLOCKED_LABEL = "agent-blocked";
const SKIP_LABELS = new Set([IN_PROGRESS_LABEL, BLOCKED_LABEL, "needs-triage"]);
const WRITE_PERMISSIONS = new Set(["admin", "maintain", "write"]);

const ISSUE_FIELDS = `
  number title body url
  lastEditedAt editor { login }
  labels(first: 30) { nodes { name } }
  assignees(first: 1) { totalCount }
  closedByPullRequestsReferences(first: 10, includeClosedPrs: false) { nodes { number } }
  timelineItems(itemTypes: [LABELED_EVENT], last: 50) {
    nodes { ... on LabeledEvent { createdAt actor { login } label { name } } }
  }
`;

/** Branch name per .claude/skills/git-branch-naming: <type>/<issue>-<slug>. */
export function branchFor(issue) {
  const labels = new Set(issue.labels);
  const type = labels.has("bug")
    ? "fix"
    : labels.has("tool-request") || labels.has("enhancement")
      ? "feature"
      : labels.has("documentation")
        ? "docs"
        : "chore";
  const slug = issue.title
    .replace(/^\s*\[[^\]]*\]:?\s*/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5)
    .join("-")
    .slice(0, 40)
    .replace(/-+$/, "");
  return `${type}/${issue.number}${slug ? `-${slug}` : ""}`;
}

/** Flattens a GraphQL issue node. */
export function normalizeIssue(node) {
  const readyEvents = node.timelineItems.nodes.filter((e) => e?.label?.name === READY_LABEL);
  const lastReady = readyEvents.at(-1);
  return {
    number: node.number,
    title: node.title,
    body: node.body ?? "",
    url: node.url,
    labels: node.labels.nodes.map((l) => l.name),
    hasAssignee: node.assignees.totalCount > 0,
    hasOpenPullRequest: node.closedByPullRequestsReferences.nodes.length > 0,
    readyLabeledBy: lastReady?.actor?.login ?? null,
    readyLabeledAt: lastReady?.createdAt ?? null,
    lastEditedAt: node.lastEditedAt ?? null,
    editedBy: node.editor?.login ?? null,
  };
}

/**
 * Why an issue can't be picked, or null when it can.
 * `isTrusted(login)` resolves to true for users with write access.
 * The ready label must come from a trusted user, and the body must not have been
 * changed after that by anyone else, so the text the agent reads is text a
 * maintainer approved.
 */
export async function ineligibleReason(issue, isTrusted, { ignoreInProgress = false } = {}) {
  if (!issue.labels.includes(READY_LABEL)) return `no ${READY_LABEL} label`;
  for (const label of issue.labels) {
    if (SKIP_LABELS.has(label) && !(ignoreInProgress && label === IN_PROGRESS_LABEL)) {
      return `has ${label} label`;
    }
  }
  if (issue.hasAssignee) return "assigned to someone";
  if (issue.hasOpenPullRequest) return "already has an open pull request";
  if (!issue.readyLabeledBy || !(await isTrusted(issue.readyLabeledBy))) {
    return `${READY_LABEL} was not added by a maintainer`;
  }
  if (
    issue.lastEditedAt &&
    issue.readyLabeledAt &&
    Date.parse(issue.lastEditedAt) > Date.parse(issue.readyLabeledAt) &&
    !(issue.editedBy && (await isTrusted(issue.editedBy)))
  ) {
    return `edited by ${issue.editedBy ?? "someone"} after ${READY_LABEL} was added`;
  }
  return null;
}

/** Oldest eligible issues first, at most `max`. */
export async function selectIssues(issues, isTrusted, max) {
  const picked = [];
  const sorted = [...issues].sort((a, b) => a.number - b.number);
  for (const issue of sorted) {
    if (picked.length >= max) break;
    const reason = await ineligibleReason(issue, isTrusted);
    if (reason) {
      console.error(`#${issue.number} skipped: ${reason}`);
      continue;
    }
    picked.push({ number: issue.number, title: issue.title, branch: branchFor(issue) });
  }
  return picked;
}

export function renderTask(issue) {
  return `# #${issue.number}: ${issue.title}\n\n${issue.url}\n\n${issue.body.trim()}\n`;
}

// --- GitHub access -----------------------------------------------------------

function env() {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) throw new Error("GH_TOKEN and GITHUB_REPOSITORY are required.");
  const [owner, name] = repo.split("/");
  return { token, owner, name };
}

async function github(path, { token, body } = {}) {
  const response = await fetch(`https://api.github.com${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "user-agent": "dyno-nightly-agent",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`GitHub ${path} failed: ${response.status} ${await response.text()}`);
  return response.json();
}

async function graphql(query, variables, token) {
  const result = await github("/graphql", { token, body: { query, variables } });
  if (result.errors?.length) throw new Error(JSON.stringify(result.errors));
  return result.data;
}

function trustChecker({ token, owner, name }) {
  const cache = new Map();
  return (login) => {
    if (!cache.has(login)) {
      cache.set(
        login,
        github(`/repos/${owner}/${name}/collaborators/${encodeURIComponent(login)}/permission`, { token })
          .then((r) => WRITE_PERMISSIONS.has(r.permission))
          .catch(() => false),
      );
    }
    return cache.get(login);
  };
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {};
  for (let i = 0; i < rest.length; i += 2) options[rest[i].replace(/^--/, "")] = rest[i + 1];
  return { command, options };
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  const ctx = env();
  const isTrusted = trustChecker(ctx);

  if (command === "select") {
    const max = Number(options.max ?? 2);
    const data = await graphql(
      `query($owner: String!, $name: String!, $label: String!) {
        repository(owner: $owner, name: $name) {
          issues(first: 50, states: OPEN, labels: [$label]) { nodes { ${ISSUE_FIELDS} } }
        }
      }`,
      { owner: ctx.owner, name: ctx.name, label: READY_LABEL },
      ctx.token,
    );
    const only = options.issue ? Number(options.issue) : null;
    const candidates = data.repository.issues.nodes
      .map(normalizeIssue)
      .filter((issue) => only === null || issue.number === only);
    const picked = await selectIssues(candidates, isTrusted, max);
    console.log(JSON.stringify(picked, null, 2));
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, `issues=${JSON.stringify(picked)}\ncount=${picked.length}\n`);
    }
    return;
  }

  if (command === "task") {
    const number = Number(options.issue);
    if (!number || !options.out) throw new Error("task needs --issue <number> --out <file>.");
    const data = await graphql(
      `query($owner: String!, $name: String!, $number: Int!) {
        repository(owner: $owner, name: $name) { issue(number: $number) { ${ISSUE_FIELDS} } }
      }`,
      { owner: ctx.owner, name: ctx.name, number },
      ctx.token,
    );
    const issue = normalizeIssue(data.repository.issue);
    const reason = await ineligibleReason(issue, isTrusted, { ignoreInProgress: true });
    if (reason) throw new Error(`#${number} is no longer eligible: ${reason}`);
    mkdirSync(dirname(options.out), { recursive: true });
    writeFileSync(options.out, renderTask(issue));
    return;
  }

  throw new Error(`Unknown command "${command}". Use select or task.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
