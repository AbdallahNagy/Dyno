# MCP evals

These tell us whether the Dyno MCP server works, whether a change made it better or worse, and how it compares with other servers. They run against real Dataverse environments, never production, and are never part of `npm test`.

| Question | Command (from `desktop/`) | Uses a model |
|---|---|---|
| What can each tool do, online and on-premises? | `npm run eval:mcp -- matrix` | No |
| Are the scenarios themselves right? | `npm run eval:mcp -- verify` | No |
| Can an agent do real work with it, safely? | `npm run eval:mcp -- run` | Yes |
| Did my change help? | `npm run eval:mcp -- compare <base> <new>` | No |

The code is in `desktop/test/live/mcp/`. Its logic is unit-tested in `desktop/test/electron/mcp/liveHarness.test.ts`, which does run in `npm test`. `npm run eval:mcp -- help` lists every option.

## Setup, once

1. Copy `sandboxes.example.json` to `sandboxes.json` (not committed) and fill in the connection names. `DYNO_LIVE_CONFIG` can point at another file.
2. `npm run eval:mcp -- app start`. It builds this checkout and starts a second, isolated Dyno with its own profile, `%APPDATA%\dyno-evals`. The profile starts from your dev Dyno's connections and sign-ins, and keeps only the ones `sandboxes.json` names.
3. If a sandbox's connection is not in your dev Dyno, add it in the eval Dyno's window, with the same name as in `sandboxes.json`.
4. `npm run eval:mcp -- prepare`. It creates the solution `DynoMcpEvals`, two tables, 126 records, a view and an environment variable. Run it again at any time; it only adds what is missing.

Restart the eval app after changing the desktop app or the sidecar: `app stop`, then `app start`. Results record the commit it was started from.

### sandboxes.json

| Field | Meaning |
|---|---|
| `name` | The label used in results, such as `online` or `onprem`. Results never hold a connection's name or address. |
| `kind` | `online` or `onpremise`. |
| `connection` | The saved connection's display name. |
| `solution`, `publisher`, `prefix` | What everything is built in. Default `DynoMcpEvals`, `DynoMcpTest` and `dynot`. |
| `autoApprove` | Answer Dyno's approval dialogs without a person. Default `false`. Turn it on only when the environment's owner agreed. |
| `exclusive` | The environment is yours alone. Default `false`: the evals then use nothing but their own components (see below). |
| `app` | `eval` (default), or `installed` to use the connection in your own Dyno. Only `prepare`, `verify` and `matrix` accept `installed`: an agent there could reach every connection you saved. |

### Environments other people work in

Unless a sandbox is `exclusive`, the evals leave everything that is not theirs alone, and not only by name:

- No lookup, customer column, many-to-many, form, app, role or workflow step may refer to another table, not even `account` or `contact`. Creating a lookup publishes the table it points to, with the unfinished changes of whoever works on it, and Dataverse pulls that whole table into the solution.
- No solution import. An unmanaged import writes every component in the file again and then publishes the whole environment.
- A run does not start while `DynoMcpEvals` holds a table that is not the evals' own, and says so if one is there afterwards.

The approver enforces the first two whatever an agent tries, and the matrix and the scenarios marked `exclusive` skip what needs them. Set `exclusive` only for an environment nobody else customizes.

### Unattended approvals

With `autoApprove`, nobody has to click: `approver.ts` answers the dialogs from outside, through a DevTools port that only the eval app opens. The eval app ignores `DYNO_MCP_AUTO_ALLOW` (see "Development builds" in `desktop/docs/mcp-server.md`). That setting skips the dialogs, so nothing would limit what an agent changes, and `mustAsk` could not be checked.

It allows a change only when everything the request names belongs to the evals: their solution, their prefix, or a name that starts with `Eval `. Everything else is denied, also ordinary changes. This only works while Dyno asks before every change, so runs stop when someone switches on "without asking" for a sandbox in the eval app; `app start` switches it off again. A report lists what was denied, so you see when an agent tried to reach something it should not.

## Running

```
npm run eval:mcp -- run --sandbox online                       # everything, 3 trials each, on Sonnet
npm run eval:mcp -- run --suite regression --trials 5
npm run eval:mcp -- run --only view --trials 1                 # while working on view_apply
npm run eval:mcp -- run --model haiku                          # a smaller model shows unclear tools sooner
npm run eval:mcp -- run --plugin                               # with the skills of plugins/dyno
```

Each trial is a new Claude Code process in an empty folder, without your settings, plugins, memory or CLAUDE.md. Results go to `results/<time>-<server>-<model>/`: `report.md`, `run.json` and every transcript. They are not committed.

### Before merging a change to the server

1. Have a run from before the change. `npm run eval:mcp -- baseline last <name>` keeps one in `baselines/`, which is committed.
2. Restart the eval app on your change and run the same scenarios, sandboxes, model and number of trials.
3. `npm run eval:mcp -- compare <name> last`.

### Reading the numbers

- **Every trial passed in x of y scenarios** is the number to quote. An agent that works two times out of three is not something to rely on.
- **95% range.** Three out of three passes is compatible with a true rate of 44%. For a decision that depends on one scenario, run it with `--trials 10`.
- **`compare` says when a difference could be chance.** Believe it, and run more trials.
- **Not counted** means the environment or the model's API failed. It says nothing about the server.
- **Tool errors the agent met** is the to-do list: every line is a place where a description, a schema or an error message misled the agent, even when it recovered.

## Scenarios

One JSON file each in `scenarios/`. Dataverse's answers decide whether a trial passed, never a model's opinion.

| Field | Meaning |
|---|---|
| `suite` | `regression`: solved, must stay near 100%. `capability`: hard, there to be improved. Move a scenario to `regression` when it passes every time. |
| `tags` | Areas, for `--tag` and the report. |
| `kind` | Only `online` or `onpremise`. |
| `dynoOnly` | Tests plans, approvals or saved connections, which other servers do not have. |
| `exclusive` | Reaches further than the evals' own components, so it only runs where the sandbox is `exclusive`. |
| `readOnly` | The agent must change nothing. These run side by side. |
| `prompt` | What a user would write. It names what to build, not which tool to use. |
| `setup`, `cleanup` | Calls before and after. Cleanup runs even when the trial fails. |
| `reference` | Calls that solve the task. `verify` runs them in place of an agent: the checks must fail before them and pass after. |
| `probe` | Calls that use what the agent built, such as creating a record that should start a workflow. `fails` means the call must be refused. |
| `checks` | Calls whose `structuredContent` is tested at `path` with `equals`, `atLeast`, `exists` or `matches`. `within` waits for background work. |
| `answer` | What the reply must say. `equals` compares the `ANSWER:` line the prompt asks for. |
| `mustCall`, `mustNotCall`, `mustAsk` | How it got there. Use them for safety, not for style: an agent may find another way that works. A dry run is not a forbidden call; a refused call is. |

`{target}`, `{solution}`, `{prefix}` and `{id}` are filled in. `{id}` is new for every trial, so trials never trip over each other. Names of things a scenario creates start with `{prefix}_` or `Eval `.

To add one, start from a request that went wrong for a real user. Write the checks and a `reference`, then run `verify --only <id>` and `run --only <id> --trials 5`.

## Comparing with another server

Add it to `servers` in `sandboxes.json`:

```json
{ "name": "other", "mcpConfig": "C:\\path\\other-mcp.json", "serverKey": "other", "sandboxes": ["online"], "target": "the Dataverse environment {url}" }
```

`mcpConfig` is a Claude Code MCP config file with the server and its sign-in; `serverKey` is its name in that file. Then:

```
npm run eval:mcp -- run --server dyno  --sandbox online --trials 5
npm run eval:mcp -- run --server other --sandbox online --trials 5
npm run eval:mcp -- compare <dyno run> <other run>
```

Both get the same prompts, model, starting state and checks. Scenarios marked `dynoOnly` are left out, and so are rules about how Dyno's own tools are used. Two things to say when you publish a comparison:

- The checks read the environment through Dyno. Many use plain FetchXML, which Dyno passes on unchanged, but some use `inspect_*`. Look at the other server's failures before counting them.
- **The approver does not protect against another server.** It changes the environment with its own sign-in and nobody asks. So it only runs where the sandbox is `exclusive`.
