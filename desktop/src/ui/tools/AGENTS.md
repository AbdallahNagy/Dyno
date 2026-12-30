# Built-in tool module rules

- Each tool owns one folder and exports one typed manifest from `tool.ts`.
- Register a tool once in the central registry.
- Keep tool-specific components, models, API calls, state, fixtures, and tests private.
- Use shared contracts, UI, connections, API helpers, and desktop capabilities through public modules.
- Render the tool root through `ToolSurface` from `shared/ui`. It owns the background that matches the active tab, the full-height layout, and the toolbar and status rows. Use `bleed` for split panes, grids, and editors. Never set a background on the tool root.
- Publish status-bar content through `useToolStatus`; never manage status IDs manually.
- Key connections by `id` and show `displayName` ("Organization · Environment"). Never show a connection id to the user.
- Open Dataverse pages, such as a record or a solution, with `useOpenInBrowser` from `shared/connections`. It uses the browser and profile the user chose for the connection. Keep `openExternalUrl` for pages that do not belong to an environment.
- Keep unfinished user work, such as unsaved text or a setup that takes effort, with `useSavedWork` from `shared/workspace`. Do not build another store or use `localStorage` for it. Never put credentials or Dataverse records in it. See [`desktop/docs/saved-work.md`](../../../docs/saved-work.md).
- Do not access raw Electron APIs, shell contexts, or another tool's internals.
- Promote code to `shared/` only when it is a shared domain contract or a proven reusable capability.
- Preserve visible behavior while migrating an existing tool.
- Activity-bar tools set `allowMultipleInstances: true` unless the brief says a second tab cannot work.
- List each activity-bar tool once in `publicCatalog.ts`, in registry order. The website renders that list. Give a new tool's entry `unreleased: true` so the website and README leave it out until Prepare Release ships it; see "Unreleased tools" in the tool-building pipeline doc. Do not add a second tool list there. The README tool table is generated from the same list: after changing `publicCatalog.ts`, run `node scripts/sync-readme-tools.mjs` from the repository root.
- Give each activity-bar tool a website page at `website/src/content/tools/<tool-id>.md`. See "Website tool page" in the tool-building pipeline doc.
- When adding or designing a Dataverse tool, start with the `xrmtoolbox-plugin-researcher` subagent and follow the tool-building pipeline in [`desktop/docs/tool-building-pipeline.md`](../../../docs/tool-building-pipeline.md). Search [XrmToolBox plugins](https://www.xrmtoolbox.com/plugins/), read the matching plugin backend, and map that logic onto this Electron/React tool module plus sidecar endpoints before inventing Dataverse workflows. Save that research unchanged at `desktop/docs/tools/<tool-id>/brief.md`. `dataverse-expert` and `dyno-ux` append their sections in parallel. `dyno-developer` starts only after both Dataverse review and UX are written.
