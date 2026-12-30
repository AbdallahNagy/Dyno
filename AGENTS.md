# Dyno repository rules

- `desktop/`: production Windows Electron client.
- `api/`: local ASP.NET Core sidecar API.
- `website/`: product website.
- `extension/`: Dyno Lens browser extension for Chrome and Edge.
- Read the closest nested `AGENTS.md` before modifying a subsystem.
- Preserve production behavior unless the task explicitly changes it.
- Keep changes small, independently testable, and releasable.
- One change may span `desktop/`, `api/`, `website/`, and `extension/` when the parts belong to the same feature. Keep unrelated changes in separate commits.
- Record user-visible desktop changes under `## [Unreleased]` in `CHANGELOG.md`. See `docs/releasing.md`.
- Preserve existing user changes and secrets.
- Name branches `<type>/<short-description>` (for example `feature/plugin-trace-viewer` or `fix/update-button-overlap`), never random or session-generated names. See `.claude/skills/git-branch-naming/SKILL.md`.

## Verify in PL400 · dev

- Automated tests stay on fakes. On top of them, run every change that touches Dataverse behavior against the **PL400 · dev** sandbox before reporting it done: `node scripts/live/dyno-dev.mjs start`, then exercise the change. See `docs/live-verification.md`.
- PL400 · dev is yours to change: create, update and delete solutions, tables, records or anything else, then clean up what you made. Never use any other connection, including PL400 · prod. Name PL400 · dev explicitly on every Dyno MCP call; an omitted connection means whichever one is active.
- Report what you ran and what you saw under **Verified in PL400 · dev**. Write "not checked" only with the concrete blocker you hit, never because you didn't try.
