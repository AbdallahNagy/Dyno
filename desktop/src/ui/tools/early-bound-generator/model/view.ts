import type { GeneratedFileHeader, TableSummary } from "./types";

export const DEFAULT_NAMESPACE = "Dataverse.Model";
export const DEFAULT_FILE_NAME = "DataverseNames.cs";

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

/**
 * Reads the `// Namespace:` and `// Tables:` lines the sidecar writes at the top of
 * a generated file. Returns null for a file this tool did not generate.
 */
export function parseGeneratedFile(text: string): GeneratedFileHeader | null {
  const lines = text.split(/\r?\n/, 40);
  const value = (prefix: string) => {
    const line = lines.find((item) => item.startsWith(prefix));
    return line === undefined ? null : line.slice(prefix.length).trim();
  };
  const namespace = value("// Namespace: ");
  const tables = value("// Tables: ");
  if (namespace === null || tables === null) return null;

  const names = [
    ...new Set(
      tables
        .split(",")
        .map((name) => name.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  if (names.length === 0) return null;
  return { namespace, tables: names };
}

/** Splits loaded tables into those this environment has and those it does not. */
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
