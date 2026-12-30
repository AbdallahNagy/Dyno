import { useState } from "react";
import { Badge, SearchInput, Spinner } from "../../../shared/ui";
import { useRelationships, type RelationshipInfo } from "../api/useRelationships";
import { matchesRelationship } from "../model/relationshipSearch";

interface RelationshipListPanelProps {
  connectionId: string | null;
  selected: RelationshipInfo | null;
  onSelect: (relationship: RelationshipInfo) => void;
}

export function RelationshipListPanel({
  connectionId,
  selected,
  onSelect,
}: RelationshipListPanelProps) {
  const [search, setSearch] = useState("");
  const { data, isLoading, error } = useRelationships(connectionId);
  const filtered = (data ?? []).filter((relationship) => matchesRelationship(relationship, search));

  return (
    <div className="flex flex-col gap-2 flex-1 min-h-0">
      <div className="flex items-center justify-between gap-2">
        <SearchInput value={search} onChange={setSearch} placeholder="Search relationships…" />
        <span className="text-xs text-fg-muted whitespace-nowrap">{filtered.length}</span>
      </div>

      {error && (
        <p className="text-sm text-danger bg-danger-soft border border-danger rounded-sm px-3 py-2">
          {(error as Error).message}
        </p>
      )}

      {!connectionId ? (
        <p className="text-xs text-fg-muted italic mt-2">Select a source connection.</p>
      ) : isLoading ? (
        <div className="flex items-center gap-2 text-fg-muted text-sm mt-2">
          <Spinner size={14} /> Loading relationships…
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-auto border border-line rounded-sm">
          {filtered.map((relationship) => (
            <button
              key={relationship.schemaName}
              type="button"
              onClick={() => onSelect(relationship)}
              className={`w-full text-left px-3 py-1.5 border-b border-line last:border-0 transition-colors ${
                selected?.schemaName === relationship.schemaName ? "bg-accent-soft" : "hover:bg-hover"
              }`}
            >
              <span className="text-sm text-fg font-medium font-mono">{relationship.schemaName}</span>
              {relationship.isCustom && (
                <Badge tone="accent" className="ml-2">
                  Custom
                </Badge>
              )}
              {relationship.isSelfReferential && (
                <Badge tone="neutral" className="ml-2">
                  Self
                </Badge>
              )}
              <div className="text-xs text-fg-muted">
                {relationship.entity1.displayName} ↔ {relationship.entity2.displayName}
              </div>
              <div className="text-xs text-fg-muted font-mono">{relationship.intersectEntity}</div>
            </button>
          ))}
          {filtered.length === 0 && (
            <p className="px-3 py-4 text-xs text-fg-muted">
              {search ? "No relationships match your search." : "No relationships found."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
