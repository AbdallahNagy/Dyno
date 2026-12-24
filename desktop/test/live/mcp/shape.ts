/** Compares the answers of two environments by shape: keys and types, never values. */

/**
 * The shape of a value: keys and types, never values. Two results of the same tool on an online and an
 * on-premises sandbox must have the same shape; that is the parity check. Arrays take the union of their items.
 */
export function shapeOf(value: unknown): unknown {
  if (value === null) return "null";
  if (Array.isArray(value)) {
    const items = value.map(shapeOf).map((s) => JSON.stringify(s));
    return [...new Set(items)].sort().map((s) => JSON.parse(s) as unknown);
  }
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as object)
        .sort()
        .map((key) => [key, shapeOf((value as Record<string, unknown>)[key])]),
    );
  }
  return typeof value;
}

/** Differences between two shapes as readable paths. Empty means the two results have the same shape. */
export function shapeDifferences(a: unknown, b: unknown, path = "$"): string[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) {
    return [`${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`];
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    // An empty list on one side says nothing about item shape.
    if (a.length === 0 || b.length === 0) return [];
    return shapeDifferences(a[0], b[0], `${path}[]`);
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].sort().flatMap((key) => {
    const ra = a as Record<string, unknown>;
    const rb = b as Record<string, unknown>;
    if (!(key in ra)) return [`${path}.${key}: only on the second`];
    if (!(key in rb)) return [`${path}.${key}: only on the first`];
    return shapeDifferences(ra[key], rb[key], `${path}.${key}`);
  });
}
