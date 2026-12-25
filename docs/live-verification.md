# Verifying changes in PL400 · dev

Unit tests use fakes. They prove the code does what we think Dataverse does. Only a real environment proves Dataverse does it. So every change that touches Dataverse behavior is also run against **PL400 · dev** (`https://orgf3fdddfc.crm4.dynamics.com`) before it is reported as done.

PL400 · dev is a sandbox. You may create, change and delete anything in it: solutions, publishers, tables, records, plug-ins, flows. Nobody's data lives there.

**Never touch any other connection.** The saved connections include PL400 · prod and client environments. Live checks use PL400 · dev only, and the script below refuses anything else.

## Run your worktree's Dyno

```
cd desktop && npm ci          # once per worktree
node scripts/live/dyno-dev.mjs start
```

`start` builds this worktree's Electron main process, starts Vite on a free port, and starts Dyno with its own profile under `%APPDATA%\dyno-dev-worktrees\<worktree>`. The profile is seeded once from the main dev profile (`Dyno Dev` or `Power Tools Dev`): saved connections, the encrypted sign-in cache and the key that opens it. No sign-in is needed, and the app runs beside any other worktree's Dyno. The sidecar runs from this worktree's `api/` with `dotnet run`, so your C# changes are in it.

Restart after changing Electron or C# code: `stop`, then `start`. Renderer changes reload through Vite.

```
node scripts/live/dyno-dev.mjs status
node scripts/live/dyno-dev.mjs tools
node scripts/live/dyno-dev.mjs call <tool> '<json arguments>'
node scripts/live/dyno-dev.mjs stop
```

`call` fills in `"connection": "PL400 · dev"` when you leave it out, and refuses a call that names any other connection, or none. `start` also makes PL400 · dev the active connection in your worktree's Dyno, so anything that falls back to the active connection stays in the sandbox.

The guard lives in this script only. If you call Dyno's MCP tools some other way, for example through a `dyno` MCP server configured in your agent, nothing stops a call to another connection: always pass `"connection": "PL400 · dev"` explicitly, and never omit it, since an omitted connection means whichever one is active in that Dyno.

If `start` says the dev profile has no PL400 · dev connection, or a call fails with a sign-in error, the person has to sign in once in a dev Dyno. Say so; don't work around it.

## What to check, by kind of change

| Change | Live check |
|---|---|
| MCP tool (`desktop/src/electron/mcp/`) or the agent sidecar (`api/.../Tools/Agent/`) | Call the tool with `call`. For an apply tool: apply, read it back with the matching `inspect_*`, apply again (must say `unchanged`), `remove`, read again (gone). Use `dryRun` first for anything destructive. |
| Sidecar endpoint for a desktop tool (`api/.../Tools/<Tool>/`) | Open the tool in your running Dyno on PL400 · dev and do the thing the change is about. When the tool has an MCP counterpart, also check the data with `call`. |
| Renderer UI (`desktop/src/ui/`) | Open it in your running Dyno on PL400 · dev and use it. Look at empty, loading and error states as well as the happy path. |
| Dyno Lens (`extension/`) | Build it, load `extension/dist` unpacked, and use it on a PL400 · dev form. |
| Website, docs, build scripts, pure refactors with no Dataverse effect | No live check. Say that it doesn't apply and why. |

## Test data

- Name everything you create so it is obviously a test: solutions `DynoLiveCheck<Topic>`, and the default publisher (`DefaultPublisherorgf3fdddfc`, prefix `new`) unless the change is about publishers.
- Remove what you created when you are done, and confirm it is gone. If something can't be removed (a publisher, a managed import), list it in your report.
- Don't change or delete things you didn't create unless the task is about them.

## Reporting

Report what you ran and what you saw, in plain words:

> **Verified in PL400 · dev:** created solution `DynoLiveCheckLayers`, added table `new_widget`, `inspect_solution` listed it; a second apply returned `unchanged`; removed both and confirmed they're gone.

"Not checked" is only acceptable with a concrete blocker you hit, for example "PL400 · dev sign-in expired; needs the person to sign in", or "this runs in GitHub Actions, which has no access to PL400". Not having tried is not a blocker.
