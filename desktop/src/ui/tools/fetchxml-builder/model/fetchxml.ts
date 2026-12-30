import type {
  FieldReference,
  FilterCondition,
  FilterGroup,
  FilterNode,
  FilterRelationship,
  RelationshipMetadata,
  RelationshipPathSegment,
} from "./types.ts";
import { NO_VALUE_OPERATORS, MULTI_VALUE_OPERATORS } from "./operators.ts";

function esc(v: string): string {
  return v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeLikeValue(value: string): string {
  return value.replace(/[%_[]/g, (character) =>
    character === "[" ? "[[]" : `[${character}]`,
  );
}

export function createRelationshipPathSegment(
  relationship: RelationshipMetadata,
  parentPath: RelationshipPathSegment[],
  label?: string,
): RelationshipPathSegment {
  const pathKey = [
    ...parentPath.map((segment) => segment.relationshipSchemaName),
    relationship.schemaName,
  ].join("/");
  const target = relationship.targetEntity.replace(/[^a-zA-Z0-9_]/g, "_");
  const alias = `rel_${parentPath.length}_${target}_${stableHash(pathKey)}`;
  return {
    relationshipSchemaName: relationship.schemaName,
    relationshipType: relationship.relationshipType,
    sourceEntity: relationship.sourceEntity,
    targetEntity: relationship.targetEntity,
    sourceAttribute: relationship.sourceAttribute,
    targetAttribute: relationship.targetAttribute,
    linkFromAttribute: relationship.targetAttribute,
    linkToAttribute: relationship.sourceAttribute,
    alias,
    label,
  };
}

export function selectLookupRelationships(
  relationships: RelationshipMetadata[],
): RelationshipMetadata[] {
  return relationships.filter((relationship) => relationship.relationshipType === "many-to-one");
}

function stableHash(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function getFieldReference(condition: FilterCondition): FieldReference | null {
  if (condition.fieldRef) return condition.fieldRef;
  if (condition.field) return { kind: "root", field: condition.field };
  return null;
}

function getConditionAttribute(c: FilterCondition): string | null {
  const ref = getFieldReference(c);
  return ref?.field ?? null;
}

function renderCondition(c: FilterCondition): string {
  const field = getConditionAttribute(c);
  if (!field || !c.operator) return "";

  const attr = `attribute="${esc(field)}"`;

  if (NO_VALUE_OPERATORS.includes(c.operator)) {
    return `<condition ${attr} operator="${c.operator}" />`;
  }

  if (MULTI_VALUE_OPERATORS.includes(c.operator)) {
    const values = (c.value as string[] | undefined ?? [])
      .map((v) => `<value>${esc(v)}</value>`)
      .join("");
    return `<condition ${attr} operator="${c.operator}">${values}</condition>`;
  }

  let op = c.operator;
  let val = (c.value as string | undefined) ?? "";

  if (op === "like") val = `%${escapeLikeValue(val)}%`;
  else if (op === "not-like") val = `%${escapeLikeValue(val)}%`;
  else if (op === "begins-with") { op = "like"; val = `${escapeLikeValue(val)}%`; }
  else if (op === "ends-with")   { op = "like"; val = `%${escapeLikeValue(val)}`; }

  return `<condition ${attr} operator="${op}" value="${esc(val)}" />`;
}

function renderGroup(g: FilterGroup): string {
  if (!g.children.length) return "";
  const inner = g.children
    .map((n) => renderNode(n))
    .join("");
  if (!inner) return "";
  return `<filter type="${g.logic}">${inner}</filter>`;
}

function renderNode(n: FilterNode): string {
  if (n.kind === "group") return renderGroup(n);
  if (n.kind === "relationship") return "";
  return renderCondition(n);
}

function renderExplicitRelationship(node: FilterRelationship): string {
  const segment = node.relationship;
  const filter = renderGroup(node.group);
  const nestedLinks = renderExplicitRelationships(node.group);
  return (
    `<link-entity name="${esc(segment.targetEntity)}"` +
    ` from="${esc(segment.linkFromAttribute)}"` +
    ` to="${esc(segment.linkToAttribute)}"` +
    ` alias="${esc(segment.alias)}"` +
    ` link-type="inner">` +
    filter +
    nestedLinks +
    `</link-entity>`
  );
}

function renderExplicitRelationships(group: FilterGroup): string {
  return group.children
    .map((child) => {
      if (child.kind === "relationship") return renderExplicitRelationship(child);
      if (child.kind === "group") return renderExplicitRelationships(child);
      return "";
    })
    .join("");
}

export function buildFetchXml(
  entityLogicalName: string,
  root: FilterGroup,
  attributes: string[] = []
): string {
  const attrs = attributes.length
    ? attributes.map((a) => `<attribute name="${esc(a)}" />`).join("")
    : "";
  const filter = renderGroup(root);
  const links = renderExplicitRelationships(root);
  return `<fetch><entity name="${esc(entityLogicalName)}">${attrs}${filter}${links}</entity></fetch>`;
}
