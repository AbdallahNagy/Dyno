# Issue workflow

Dyno is planned in public. Every piece of work, from a one-line fix to a new tool, is a GitHub issue. Contributors and the nightly agent pick work from the same issue list, and the [project board](https://github.com/users/AbdallahNagy/projects/9) shows where everything stands.

## Where things go

| You have | Put it in |
| --- | --- |
| A rough idea or a question | [Discussions](https://github.com/AbdallahNagy/Dyno/discussions) |
| A bug | A **Bug report** issue |
| A change to something that exists | A **Feature request** issue |
| A new Dataverse tool | A **Tool request** issue |

A discussion becomes an issue once it's clear what to build.

## Lifecycle

```mermaid
flowchart LR
  new[New issue<br/>needs-triage] --> triage{Triage}
  triage -->|ready-for-agent| agent[Nightly agent]
  triage -->|help wanted / good first issue| people[Contributors]
  triage -->|maintainer| owner[Maintainer]
  agent --> pr[Draft pull request]
  people --> pr
  owner --> pr
  agent -->|agent-blocked| triage
  pr --> review[Review and merge] --> done[Done]
```

1. **New.** Every issue form adds `needs-triage`.
2. **Triage.** The maintainer reads it, writes acceptance criteria if they're missing, adds an area label, removes `needs-triage`, and decides who builds it:
   - `ready-for-agent`: small, clear, and testable without a live Dataverse environment.
   - `help wanted` or `good first issue`: open to contributors.
   - No label: the maintainer takes it.
3. **In progress.** A contributor comments to claim the issue and is assigned. The agent adds `agent-in-progress` while it works.
4. **Review.** Every change arrives as a pull request that says `Closes #<issue>`. Merging closes the issue.

## Labels

| Label | Meaning |
| --- | --- |
| `needs-triage` | New, not reviewed yet. Nobody, human or agent, picks it up. |
| `bug`, `enhancement`, `tool-request`, `documentation` | Kind of work. Sets the branch prefix. |
| `area:desktop`, `area:api`, `area:website`, `area:mcp`, `area:extension` | Which part of the repository. |
| `good first issue` | Small and well described. A good start for a new contributor. |
| `help wanted` | The maintainer would welcome a pull request. |
| `ready-for-agent` | Fully specified. The nightly agent may take it. |
| `agent-in-progress` | The nightly agent is working on it right now. |
| `agent-blocked` | The agent stopped and asked a question in a comment. Answer it in the issue body, then remove the label. |
| `agent` | A pull request opened by the nightly agent. |

## Writing an issue an agent can finish

The agent reads only the issue title and body. It doesn't read comments, so put decisions in the body.

- **Goal:** one or two sentences on what should change and why.
- **Acceptance criteria:** a checklist the reviewer can verify.
- **Pointers:** files, tools, or similar code to start from, if you know them.
- **Out of scope:** what not to touch.

Keep it to one pull request's worth of work. Split anything bigger.

Maintainers can let Claude Code do this: `/gh-issue <one sentence>` researches the code, writes the issue in this shape, and files it. It adds `ready-for-agent` only when the work is small, clear, and testable without a live Dataverse environment. Otherwise it adds `needs-triage`.

## The nightly agent

[`.github/workflows/nightly-agent.yml`](../.github/workflows/nightly-agent.yml) runs every 5 hours, at 01:00, 06:00, 11:00, 16:00, and 21:00 UTC. For each eligible issue, oldest first, up to the per-run limit, it:

1. adds `agent-in-progress` and comments with a link to the run;
2. creates a branch named by the [branch rules](../.claude/skills/git-branch-naming/SKILL.md), for example `fix/42-sidecar-crash-on-startup`;
3. runs Claude Code on the issue. Tool requests go through the [tool-building pipeline](../desktop/docs/tool-building-pipeline.md);
4. pushes and opens a **draft** pull request with the agent's summary and test results, or adds `agent-blocked` and comments with its question.

It never merges, never pushes to `main`, and works on one issue at a time.

### Safety rules

The repository is public, so anyone can write in an issue. The agent works on an issue only when all of these are true:

- the `ready-for-agent` label was added by someone with write access;
- nobody without write access edited the issue body after that label was added;
- the issue has no assignee, no open pull request, and none of `needs-triage`, `agent-in-progress`, or `agent-blocked`.

The agent receives a frozen copy of the issue title and body, never the comments. It has no push credentials and can't call `gh`, `curl`, or `git push`. The workflow pushes after the agent finishes. The picker is [`scripts/agent/issues.mjs`](../scripts/agent/issues.mjs), with tests next to it.

### One-time setup

1. **Claude credentials.** Add one repository secret:
   - `CLAUDE_CODE_OAUTH_TOKEN`: run `claude setup-token` locally to use your Claude subscription, or
   - `ANTHROPIC_API_KEY`: an API key, billed per use.
2. **Pull request token (recommended).** GitHub doesn't start other workflows for pull requests opened with the default token, so Desktop CI wouldn't run on the agent's pull requests. Add a fine-grained personal access token with **Contents**, **Issues**, and **Pull requests** write access to this repository as the `AGENT_GITHUB_TOKEN` secret.
3. **Allow pull requests from Actions:** **Settings → Actions → General → Allow GitHub Actions to create and approve pull requests**.
4. **Try it by hand.** In **Actions**, run **Nightly agent** with an issue number.
5. **Turn on the schedule.** Set the repository variable `NIGHTLY_AGENT_ENABLED` to `true`.

Optional repository variables: `NIGHTLY_AGENT_MAX_ISSUES` (default `2`) and `NIGHTLY_AGENT_MODEL` (default `claude-opus-5-5`).

## Project board

The board is [Dyno Roadmap](https://github.com/users/AbdallahNagy/projects/9), a public GitHub Project linked to this repository, with these settings:

- **Status** field: `Backlog`, `Ready`, `In progress`, `In review`, `Done`.
- **Board** view grouped by Status, plus a **Table** view grouped by label for triage.
- Built-in workflows: *Auto-add to project* for `repo:AbdallahNagy/Dyno is:issue,pr`, *Item added* sets `Backlog`, *Pull request linked to issue* sets `In review`, *Item closed* and *Pull request merged* set `Done`.

Move an issue to `Ready` when you add `ready-for-agent` or `help wanted`.
