# Contributing to Dyno

Thanks for helping. Dyno is planned in the open: every planned change is a GitHub issue, and the [project board](https://github.com/users/AbdallahNagy/projects/9) shows what's next, what's in progress, and what's done. [docs/issue-workflow.md](docs/issue-workflow.md) explains the full process.

## Find something to work on

- [`good first issue`](https://github.com/AbdallahNagy/Dyno/labels/good%20first%20issue): small and well described.
- [`help wanted`](https://github.com/AbdallahNagy/Dyno/labels/help%20wanted): bigger pieces the maintainer would welcome help with.
- [Tool requests](https://github.com/AbdallahNagy/Dyno/labels/tool-request): new Dataverse tools people have asked for.

Comment on the issue to claim it, and wait to be assigned so two people don't build the same thing. Issues labelled `ready-for-agent` or `agent-in-progress` are queued for the nightly agent. You're still welcome to take one: comment, and the maintainer will move it to you.

Have an idea that isn't an issue yet? Start a [discussion](https://github.com/AbdallahNagy/Dyno/discussions) or use one of the [issue forms](https://github.com/AbdallahNagy/Dyno/issues/new/choose).

## Set up

You need Windows, Node.js 24, and the .NET 10 SDK.

```powershell
cd desktop
npm ci
npm run dev
```

The repository has three parts. Read [AGENTS.md](AGENTS.md), and the nested `AGENTS.md` where there is one, before you change a part:

- `desktop/`: the Electron app ([desktop/AGENTS.md](desktop/AGENTS.md)).
- `api/`: the local ASP.NET Core sidecar.
- `website/`: the product website.

## Make a change

1. Branch from `main` using the [branch rules](.claude/skills/git-branch-naming/SKILL.md), for example `fix/42-sidecar-crash-on-startup`.
2. Keep the change small and about one issue.
3. Add a line under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md) for anything a desktop user would notice. See [docs/releasing.md](docs/releasing.md).
4. Run the checks from `desktop/`: `npm test`, `npm run lint`, and `npm run typecheck`. `npm run check` runs everything CI runs.
5. Open a pull request that says `Closes #<issue>` and fill in the template.

New built-in tools follow the [tool-building pipeline](desktop/docs/tool-building-pipeline.md).

## Ground rules

- Never commit secrets, tokens, connection strings, or customer data.
- Tests must not need a real Dataverse environment or credentials.
- Be kind in issues and reviews.

By contributing, you agree that your contribution is licensed under the [MIT License](LICENSE).
