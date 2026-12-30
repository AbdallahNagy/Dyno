import { ChevronDown, ChevronRight } from "lucide-react";
import { ContextMenu } from "../../../shared/ui";
import type { TreeNode } from "../model/catalogTree";
import { getNodeActions, type NodeAction } from "../model/nodeActions";

interface TreeNodeRowProps {
  node: TreeNode;
  depth: number;
  expanded: Set<string>;
  selectedId: string | null;
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
  onActivate?: (node: TreeNode) => void;
  onAction?: (action: NodeAction, node: TreeNode) => void;
}

export function TreeNodeRow({
  node,
  depth,
  expanded,
  selectedId,
  onToggle,
  onSelect,
  onActivate,
  onAction,
}: TreeNodeRowProps) {
  const hasChildren = node.children.length > 0;
  const isExpanded = expanded.has(node.id);
  const isSelected = selectedId === node.id;

  return (
    <div>
      <ContextMenu
        items={getNodeActions(node).map((action) => ({
          label: action.label,
          disabled: Boolean(action.disabledReason),
          onSelect: () => onAction?.(action, node),
        }))}
      >
        <div
          className={`flex items-center gap-1 py-0.5 pr-2 text-sm ${
            isSelected
              ? "bg-hover text-fg-strong"
              : "text-fg hover:bg-hover"
          }`}
          style={{ paddingLeft: `${depth * 16 + 4}px` }}
          onContextMenu={() => onSelect(node.id)}
        >
          {hasChildren ? (
            <button
              type="button"
              aria-label={isExpanded ? `Collapse ${node.label}` : `Expand ${node.label}`}
              onClick={() => onToggle(node.id)}
              className="w-5 h-5 flex items-center justify-center text-fg-muted"
            >
              {isExpanded ? (
                <ChevronDown size={14} aria-hidden="true" />
              ) : (
                <ChevronRight size={14} aria-hidden="true" />
              )}
            </button>
          ) : (
            <span className="w-5 h-5" />
          )}
          <button
            type="button"
            className="flex-1 text-left truncate"
            aria-selected={isSelected}
            onClick={() => onSelect(node.id)}
            onDoubleClick={() => onActivate?.(node)}
          >
            {node.label}
          </button>
        </div>
      </ContextMenu>
      {hasChildren && isExpanded
        ? node.children.map((child) => (
            <TreeNodeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              expanded={expanded}
              selectedId={selectedId}
              onToggle={onToggle}
              onSelect={onSelect}
              onActivate={onActivate}
              onAction={onAction}
            />
          ))
        : null}
    </div>
  );
}
