---
description: Turn a one-line description into a researched GitHub issue, and mark it ready-for-agent when the nightly agent can finish it alone.
argument-hint: <short sentence describing the issue>
---

Create a GitHub issue in this repository for: **$ARGUMENTS**

The sentence is a starting point, not the spec. Research it until you could hand the issue to a developer who has never seen the code, then file it. Follow `docs/issue-workflow.md`, especially "Writing an issue an agent can finish".

## 1. Understand the request

- Decide the kind of work: `bug`, `enhancement`, `tool-request` (a brand-new Dataverse tool), or `documentation`.
- Search existing issues and pull requests for duplicates: `gh issue list --state all --search "<keywords>"` and `gh pr list --state all --search "<keywords>"`. If an open issue already covers it, stop and report its link instead of filing a new one. If a closed one is related, link it in the body.
- If the sentence is too vague to research (you can't tell which tool, area, or behavior it means), ask the user one short question and wait.

## 2. Research the code

- Read the closest `AGENTS.md` for each subsystem involved (`desktop/`, `api/`, `website/`, `extension/`).
- Find the code involved: the tool folder, components, sidecar endpoints, MCP tools, tests. Use Grep and Glob, and read the relevant files, not only file names.
- For a bug, trace the likely cause and note the exact files and functions. Don't fix it.
- For a feature, find similar existing code the change should follow.
- For a new tool, check `desktop/src/ui/tools/` and the public catalog to confirm Dyno doesn't already have it. Don't run the tool-building pipeline. The nightly agent runs it.
- Use the `xrmtoolbox-plugin-researcher` or `Explore` subagent only when the research spans many files or an external plugin. Keep it quick.

## 3. Write the issue

The nightly agent reads only the title and body, never comments, so every decision goes in the body. Never include secrets, tokens, connection strings, environment URLs, or customer data.

Title: `[Bug]: …`, `[Feature]: …`, `[Tool]: …`, or `[Docs]: …`, then a short, specific summary.

Body:

```markdown
## Goal
One or two sentences on what should change and why.

## Context
What you found: current behavior, likely cause (bugs), and how the relevant code works today.

## Acceptance criteria
- [ ] Verifiable outcome
- [ ] Tests added or updated for …
- [ ] `CHANGELOG.md` entry under `## [Unreleased]` (user-visible desktop changes only)

## Pointers
- `path/to/file.ts`: why it matters
- Similar code to follow: `path/…`

## Out of scope
- What not to touch.
```

For a bug, add `## Steps to reproduce` after Goal. Keep it to one pull request's worth of work. If it's bigger, propose a split to the user and file only what they approve.

## 4. Decide if it's ready for the agent

Add `ready-for-agent` only when **all** of these are true:

- Small and clear: one pull request, no open design or product decisions.
- The acceptance criteria are concrete enough to verify in review.
- It can be built and tested without a live Dataverse environment, credentials, or manual UI checks.
- It doesn't touch release, signing, secrets, CI credentials, or the nightly agent itself.

Otherwise add `needs-triage` and say in your reply what's missing (for example, a design decision or a live-environment check). Never add both labels: the agent skips anything with `needs-triage`.

Labels:

- Kind: `bug`, `enhancement`, `tool-request`, or `documentation`.
- Area, one or more: `area:desktop`, `area:api`, `area:mcp`, `area:website`, `area:extension`.
- Readiness: `ready-for-agent` or `needs-triage`.
- Optional: `good first issue` for small, well-pointed work that isn't going to the agent.

## 5. File it

Write the body to a file in the scratchpad, then:

```sh
gh issue create --title "<title>" --body-file <file> --label "<kind>" --label "<area>" --label "<readiness>"
```

Don't assign anyone: the agent skips assigned issues.

Reply with the issue link, the labels, and one line on why it is or isn't ready for the agent.
