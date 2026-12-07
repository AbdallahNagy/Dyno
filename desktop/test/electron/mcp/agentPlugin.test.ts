import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MCP_GUIDES } from "../../../src/electron/mcp/guides";
import { AGENT_TOOLS } from "../../../src/electron/mcp/tools/index";

// The Dyno skills plugin (plugins/dyno) must only send agents to tools and guides the server offers.
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const pluginDir = `${repoRoot}plugins/dyno/`;
const skillsDir = `${pluginDir}skills/`;
const MAX_BODY_CHARS = 5000;
const MAX_DESCRIPTION_CHARS = 1024;

const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));

interface Skill {
  folder: string;
  name: string;
  description: string;
  body: string;
}

function readSkill(folder: string): Skill {
  const text = readFileSync(`${skillsDir}${folder}/SKILL.md`, "utf8").replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!match) throw new Error(`${folder}/SKILL.md has no frontmatter`);
  const field = (key: string) => new RegExp(`^${key}: (.+)$`, "m").exec(match[1])?.[1].trim() ?? "";
  return { folder, name: field("name"), description: field("description"), body: match[2] };
}

const skills = readdirSync(skillsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => readSkill(entry.name));

describe("Dyno skills plugin", () => {
  it("is listed in the plugins folder's marketplace, not the repository root, with a matching manifest", () => {
    expect(existsSync(`${repoRoot}.claude-plugin`)).toBe(false);
    const marketplace = readJson(`${repoRoot}plugins/.claude-plugin/marketplace.json`);
    const manifest = readJson(`${pluginDir}.claude-plugin/plugin.json`);
    const entry = marketplace.plugins.find((p: { name: string }) => p.name === manifest.name);
    expect(entry).toBeDefined();
    expect(entry.source).toBe("./dyno");
    expect(entry.version).toBe(manifest.version);
  });

  it("has skills whose names match their folders, with short descriptions and bodies", () => {
    expect(skills.length).toBeGreaterThan(0);
    for (const skill of skills) {
      expect(skill.name, skill.folder).toBe(skill.folder);
      expect(skill.name).toMatch(/^[a-z0-9-]{1,64}$/);
      expect(skill.description.length, skill.folder).toBeGreaterThan(0);
      expect(skill.description.length, skill.folder).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
      expect(skill.body.length, skill.folder).toBeLessThanOrEqual(MAX_BODY_CHARS);
    }
  });

  it("names only tools the server offers", () => {
    const tools = new Set(AGENT_TOOLS.map((t) => t.name));
    for (const skill of skills) {
      // Tool names are lowercase snake_case in backticks; prefixed component names (con_Project) are not.
      const named = [...skill.body.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]);
      const unknown = named.filter((name) => !tools.has(name));
      expect(unknown, skill.folder).toEqual([]);
    }
  });

  it("links only guides the server offers", () => {
    const guides = new Set(MCP_GUIDES.map((g) => g.uri));
    for (const skill of skills) {
      const linked = [...skill.body.matchAll(/dyno:\/\/guides\/[a-z-]+/g)].map((m) => m[0]);
      expect(linked.filter((uri) => !guides.has(uri)), skill.folder).toEqual([]);
    }
  });

  it("points only to skills that exist", () => {
    const folders = new Set(skills.map((s) => s.folder));
    for (const skill of skills) {
      const pointed = [...skill.body.matchAll(/\bdyno-[a-z]+(?:-[a-z]+)*\b/g)].map((m) => m[0]);
      expect(pointed.filter((name) => !folders.has(name)), skill.folder).toEqual([]);
    }
    expect(existsSync(`${skillsDir}dyno/SKILL.md`)).toBe(true);
  });
});
