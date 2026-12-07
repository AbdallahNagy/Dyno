# Dyno skills plugin rules

- Skills say what to build and in which order. Tool schemas, validation and plans stay in the MCP server; never copy a schema or a guide into a skill.
- Name only tools that exist in `desktop/src/electron/mcp/tools/index.ts` and guides in `desktop/src/electron/mcp/guides.ts`. Do not repeat the server instructions in `desktop/src/electron/mcp/mcpService.ts`.
- Never tell the agent to use pac CLI, the Web API or another Dataverse server for work a Dyno tool covers.
- Keep each `SKILL.md` short: the frontmatter `name` matches its folder, the description says when to use it, and the body stays under the size the test allows.
- Raise `version` in both `.claude-plugin/plugin.json` and `plugins/.claude-plugin/marketplace.json`. Never add a marketplace at the repository root when skills change.
- `desktop/test/electron/mcp/agentPlugin.test.ts` checks these rules. Run it from `desktop/` with `npx vitest run test/electron/mcp/agentPlugin.test.ts`.
