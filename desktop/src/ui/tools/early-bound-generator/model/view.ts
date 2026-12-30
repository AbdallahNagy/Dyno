import type { FolderFile, Project, TableSummary } from "./types";

export const DEFAULT_NAMESPACE = "Dataverse.Model";
export const MAX_RECENT_PROJECTS = 8;
const PROJECTS_KEY = "dyno.early-bound-generator.projects";

const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Dotted C# namespace such as Contoso.Model. Keywords are checked by the sidecar. */
export function isValidNamespace(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return trimmed.split(".").every((part) => identifier.test(part));
}

/** Matches display name, logical name, or schema name, ignoring case. */
export function filterTables(tables: readonly TableSummary[], query: string): TableSummary[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...tables];
  return tables.filter(
    (table) =>
      table.displayName.toLowerCase().includes(needle) ||
      table.logicalName.toLowerCase().includes(needle) ||
      table.schemaName.toLowerCase().includes(needle),
  );
}

/** Adds or removes every given table, keeping the rest of the selection. */
export function setSelection(
  current: ReadonlySet<string>,
  logicalNames: readonly string[],
  selected: boolean,
): Set<string> {
  const next = new Set(current);
  for (const name of logicalNames) {
    if (selected) next.add(name);
    else next.delete(name);
  }
  return next;
}

/** Splits the tables a folder holds into those this environment has and those it does not. */
export function matchTables(
  tables: readonly TableSummary[],
  logicalNames: readonly string[],
): { found: string[]; missing: string[] } {
  const known = new Set(tables.map((table) => table.logicalName));
  return {
    found: logicalNames.filter((name) => known.has(name)),
    missing: logicalNames.filter((name) => !known.has(name)),
  };
}

/** What Generate will do: new files for tables without one, regenerated files for the rest. */
export function planFiles(selected: ReadonlySet<string>, inFolder: ReadonlyMap<string, string>) {
  let created = 0;
  let regenerated = 0;
  for (const name of selected) {
    if (inFolder.has(name)) regenerated += 1;
    else created += 1;
  }
  return { created, regenerated };
}

export function filesByTable(files: readonly FolderFile[]): Map<string, string> {
  return new Map(files.map((file) => [file.table, file.fileName]));
}

/** The last part of a folder path, for short labels. */
export function folderName(folder: string): string {
  const parts = folder.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? folder;
}

/** Windows paths ignore case and a trailing separator. */
const sameFolder = (a: string, b: string) =>
  a.replace(/[\\/]+$/, "").toLowerCase() === b.replace(/[\\/]+$/, "").toLowerCase();

/** Puts the project first, replacing an older entry for the same folder. */
export function rememberProject(projects: readonly Project[], project: Project): Project[] {
  return [project, ...projects.filter((item) => !sameFolder(item.folder, project.folder))].slice(0, MAX_RECENT_PROJECTS);
}

export function findProject(projects: readonly Project[], folder: string): Project | undefined {
  return projects.find((item) => sameFolder(item.folder, folder));
}

export function loadProjects(storage: Pick<Storage, "getItem">): Project[] {
  try {
    const value: unknown = JSON.parse(storage.getItem(PROJECTS_KEY) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value
      .filter(
        (item): item is Project =>
          !!item && typeof item.folder === "string" && item.folder !== "" && typeof item.namespace === "string",
      )
      .slice(0, MAX_RECENT_PROJECTS);
  } catch {
    return [];
  }
}

export function saveProjects(storage: Pick<Storage, "setItem">, projects: readonly Project[]): void {
  try {
    storage.setItem(PROJECTS_KEY, JSON.stringify(projects));
  } catch {
    // Remembering projects is a convenience; the folder itself holds the selection.
  }
}
