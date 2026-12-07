# Dyno skills plugin

Skills that teach AI agents to use the [Dyno MCP server](../../desktop/docs/mcp-server.md) well. The MCP tools decide *how* a change runs: a validated spec, a plan the user approves, and only what differs applied. These skills cover *what* to build and in which order: naming, form and view layout, step registration, solution and deployment practice. They also tell the agent to use as few calls and as little context as it can.

The plugin needs the Dyno MCP server. It installs no server of its own: connect one with the command in Dyno under **Settings > Agents (MCP)**.

## Install

The plugin lives in this subfolder; the repository root is the app, not a marketplace. From a checkout, in Claude Code:

```
/plugin marketplace add <repo>/plugins
/plugin install dyno@dyno
```

`<repo>/plugins` holds a small local marketplace (`plugins/.claude-plugin/marketplace.json`) that lists only this plugin. For one session without installing: `claude --plugin-dir <repo>/plugins/dyno`.

## Skills

| Skill | Covers |
| --- | --- |
| `dyno` | Ground rules: use Dyno instead of other routes, pick the connection and solution once, spend few tokens. |
| `dyno-model-app` | Tables, columns, choices, forms, views, roles and model-driven apps, with layout conventions. |
| `dyno-plugins` | Plug-in assemblies and packages, steps and images, Custom APIs, plug-in trace logs. |
| `dyno-automation` | Choosing between cloud flows, classic workflows, actions and business process flows; connections; failed runs. |
| `dyno-alm` | Publishers, solutions, patches, environment variables, export, import and layers. |
| `dyno-data` | Querying, writing and deleting records. |

Agents load only each skill's description until a task needs it, so the skills cost almost nothing in sessions that do not use them.
