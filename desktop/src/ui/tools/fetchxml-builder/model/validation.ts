import type { FilterGroup, FilterNode } from "./types.ts";
import { NO_VALUE_OPERATORS } from "./operators.ts";
import { getFieldReference } from "./fetchxml.ts";

export interface ValidationError {
  nodeId: string;
  message: string;
}

export function validateTree(root: FilterGroup): ValidationError[] {
  if (
    root.children.length <= 1 &&
    root.children[0].kind === "condition" &&
    !root.children[0].field &&
    !root.children[0].fieldRef &&
    !root.children[0].operator
  )
    return [];

  const errors: ValidationError[] = [];

  function containsRelationship(node: FilterNode): boolean {
    if (node.kind === "relationship") return true;
    if (node.kind === "condition") return false;
    return node.children.some(containsRelationship);
  }

  function walk(node: FilterNode) {
    if (node.kind === "group") {
      if (node.children.length === 0) {
        errors.push({ nodeId: node.id, message: "Group is empty" });
      }
      if (node.logic === "or") {
        if (node.children.some(containsRelationship)) {
          errors.push({
            nodeId: node.id,
            message: "Related table filters can only be added to AND groups.",
          });
        }
      }
      for (const child of node.children) walk(child);
    } else if (node.kind === "relationship") {
      walk(node.group);
    } else {
      const fieldRef = getFieldReference(node);
      if (!fieldRef) {
        errors.push({ nodeId: node.id, message: "Select a field" });
      }
      if (!node.operator) {
        errors.push({ nodeId: node.id, message: "Select an operator" });
      }
      if (node.operator && !NO_VALUE_OPERATORS.includes(node.operator)) {
        const empty =
          node.value == null || (Array.isArray(node.value) ? node.value.length === 0 : node.value.trim() === "");
        if (empty) {
          errors.push({ nodeId: node.id, message: "Enter a value" });
        }
      }
    }
  }

  walk(root);
  return errors;
}
