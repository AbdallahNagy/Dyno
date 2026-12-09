/** A column the query returns, keyed the way /api/fetch/execute names it. */
export interface FetchColumn {
  key: string;
  attribute: string;
  /** Table the column belongs to. */
  entity: string;
  /** Set for columns of a link-entity. */
  linkAlias: string | null;
}

export interface PreparedFetch {
  entity: string;
  columns: FetchColumn[];
  allAttributes: boolean;
  top: number | null;
  /** The query sent for the preview: primary id added, link-entities aliased. */
  previewXml: string;
}

export type PrepareResult = { ok: true; value: PreparedFetch } | { ok: false; error: string };

function parse(xml: string): Document | null {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return doc.getElementsByTagName("parsererror").length > 0 ? null : doc;
}

function children(element: Element, name: string): Element[] {
  return Array.from(element.children).filter((child) => child.localName === name);
}

function isTrue(value: string | null): boolean {
  return value === "1" || value?.toLowerCase() === "true";
}

/** The root entity's logical name, or null when the text is not a usable query yet. */
export function rootEntityName(xml: string): string | null {
  if (!xml.trim()) return null;
  const doc = parse(xml);
  const fetch = doc?.documentElement;
  if (!fetch || fetch.localName !== "fetch") return null;
  const name = children(fetch, "entity")[0]?.getAttribute("name")?.trim().toLowerCase();
  return name || null;
}

/**
 * Checks the query and shapes it for the records grid. Aggregate queries return no record IDs, so they are
 * refused. The primary ID is added so every row can be picked, and link-entities with columns get an alias
 * so their values come back under a known key.
 */
export function prepareFetchXml(
  xml: string,
  primaryIdOf: (entity: string) => string | undefined,
): PrepareResult {
  if (!xml.trim()) return { ok: false, error: "Enter a FetchXML query." };
  const doc = parse(xml);
  if (!doc) return { ok: false, error: "The FetchXML is not well formed." };
  const fetch = doc.documentElement;
  if (fetch.localName !== "fetch") return { ok: false, error: "The root element must be <fetch>." };

  const attributes = Array.from(fetch.getElementsByTagName("attribute"));
  if (
    isTrue(fetch.getAttribute("aggregate")) ||
    attributes.some(
      (a) => a.hasAttribute("aggregate") || isTrue(a.getAttribute("groupby")) || a.hasAttribute("dategrouping"),
    )
  ) {
    return { ok: false, error: "Aggregate queries return no record IDs. Remove aggregate and groupby." };
  }

  const entities = children(fetch, "entity");
  if (entities.length !== 1) return { ok: false, error: "The query needs exactly one <entity> element." };
  const root = entities[0]!;
  const entity = root.getAttribute("name")?.trim().toLowerCase() ?? "";
  if (!entity) return { ok: false, error: "The <entity> element needs a name." };
  const primaryId = primaryIdOf(entity);
  if (!primaryId) return { ok: false, error: `There is no table named ${entity} in this environment.` };

  let top: number | null = null;
  const topText = fetch.getAttribute("top");
  if (topText != null) {
    top = Number.parseInt(topText, 10);
    if (!Number.isInteger(top) || top < 1) return { ok: false, error: "The top attribute must be a positive number." };
  }

  for (const name of ["page", "count", "paging-cookie", "returntotalrecordcount"]) fetch.removeAttribute(name);

  const allAttributes = children(root, "all-attributes").length > 0;
  const columns: FetchColumn[] = [];
  for (const attribute of children(root, "attribute")) {
    const name = attribute.getAttribute("name")?.trim().toLowerCase();
    if (!name) continue;
    columns.push({ key: attribute.getAttribute("alias") || name, attribute: name, entity, linkAlias: null });
  }

  const used = new Set<string>();
  let counter = 0;
  for (const link of Array.from(root.getElementsByTagName("link-entity"))) {
    const linkEntity = link.getAttribute("name")?.trim().toLowerCase() ?? "";
    const linkColumns = children(link, "attribute");
    let alias = link.getAttribute("alias");
    if (!alias && linkColumns.length > 0) {
      do {
        counter += 1;
        alias = `${linkEntity}${counter}`;
      } while (used.has(alias));
      link.setAttribute("alias", alias);
    }
    if (alias) used.add(alias);
    for (const attribute of linkColumns) {
      const name = attribute.getAttribute("name")?.trim().toLowerCase();
      if (!name) continue;
      columns.push({
        key: attribute.getAttribute("alias") || `${alias}.${name}`,
        attribute: name,
        entity: linkEntity,
        linkAlias: alias,
      });
    }
  }

  if (!allAttributes && !children(root, "attribute").some((a) => a.getAttribute("name")?.toLowerCase() === primaryId)) {
    const id = doc.createElement("attribute");
    id.setAttribute("name", primaryId);
    root.insertBefore(id, root.firstChild);
  }

  return {
    ok: true,
    value: {
      entity,
      columns,
      allAttributes,
      top,
      previewXml: new XMLSerializer().serializeToString(doc),
    },
  };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Up to 50 records of a table whose primary name contains the text, for the lookup picker. */
export function lookupSearchXml(entity: string, primaryId: string, primaryName: string, search: string): string {
  const condition = search.trim()
    ? `<filter><condition attribute="${primaryName}" operator="like" value="%${escapeXml(search.trim())}%" /></filter>`
    : "";
  return `<fetch top="50"><entity name="${entity}"><attribute name="${primaryId}" /><attribute name="${primaryName}" />${condition}<order attribute="${primaryName}" /></entity></fetch>`;
}
