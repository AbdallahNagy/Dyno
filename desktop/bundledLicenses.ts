import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

/** Folders of the packages the given modules come from. Ids can carry a "\0" prefix and a query. */
export function packageFolders(moduleIds: Iterable<string>): string[] {
  const folders = new Set<string>();
  for (const id of moduleIds) {
    const path = id.replace(/^\0/, "").replace(/\?.*$/, "").replaceAll("\\", "/");
    const folder = /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+/.exec(path)?.[0];
    if (folder && existsSync(join(folder, "package.json"))) folders.add(folder);
  }
  return [...folders];
}

export function describeLicense(folder: string): { title: string; text: string } {
  const { name, version, license } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  const texts = readdirSync(folder)
    .filter((file) => /^(licen[cs]e|notice|copying)/i.test(file))
    .map((file) => readFileSync(join(folder, file), "utf8").trim());
  return { title: `${name} ${version} (${license ?? "see below"})`, text: texts.join("\n\n") };
}

/**
 * Writes licenses.txt beside the bundle, with the license of every npm package in it. The installer ships the
 * bundle without the packages' own folders, and their licenses ask to be passed on.
 */
export function bundledLicensesPlugin(): Plugin {
  return {
    name: "dyno-bundled-licenses",
    apply: "build",
    generateBundle() {
      const entries = new Map(packageFolders(this.getModuleIds()).map(describeLicense).map((e) => [e.title, e.text]));
      const source = [...entries]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([title, text]) => `${"=".repeat(80)}\n${title}\n${"=".repeat(80)}\n\n${text}\n`)
        .join("\n");
      this.emitFile({ type: "asset", fileName: "licenses.txt", source });
    },
  };
}
