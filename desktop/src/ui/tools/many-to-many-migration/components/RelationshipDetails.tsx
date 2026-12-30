import { Button } from "../../../shared/ui";
import type { RelationshipInfo } from "../api/useRelationships";

interface RelationshipDetailsProps {
  relationship: RelationshipInfo | null;
  filter1: string;
  filter2: string;
  onEditFilter1: () => void;
  onEditFilter2: () => void;
  onClearFilter1: () => void;
  onClearFilter2: () => void;
}

export function RelationshipDetails({
  relationship,
  filter1,
  filter2,
  onEditFilter1,
  onEditFilter2,
  onClearFilter1,
  onClearFilter2,
}: RelationshipDetailsProps) {
  if (!relationship) {
    return (
      <p className="text-xs text-fg-muted italic mt-2">Select a relationship to set filters and preview.</p>
    );
  }

  const firstLabel = relationship.isSelfReferential
    ? `First ${relationship.entity1.displayName} (${relationship.entity1IntersectAttribute})`
    : `Filter ${relationship.entity1.displayName}`;
  const secondLabel = relationship.isSelfReferential
    ? `Second ${relationship.entity2.displayName} (${relationship.entity2IntersectAttribute})`
    : `Filter ${relationship.entity2.displayName}`;

  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="text-sm font-medium text-fg-strong font-mono">{relationship.schemaName}</p>
        <p className="text-xs text-fg-muted">
          {relationship.entity1.displayName} ↔ {relationship.entity2.displayName} · {relationship.intersectEntity}
        </p>
      </div>
      <FilterRow
        label={firstLabel}
        value={filter1}
        onEdit={onEditFilter1}
        onClear={onClearFilter1}
      />
      <FilterRow
        label={secondLabel}
        value={filter2}
        onEdit={onEditFilter2}
        onClear={onClearFilter2}
      />
    </div>
  );
}

function FilterRow({
  label,
  value,
  onEdit,
  onClear,
}: {
  label: string;
  value: string;
  onEdit: () => void;
  onClear: () => void;
}) {
  const set = !!value.trim();
  return (
    <div className="flex items-center justify-between gap-2 border border-line rounded-sm px-3 py-2">
      <div>
        <p className="text-sm text-fg">{label}</p>
        <p className="text-xs text-fg-muted">{set ? "Filter set" : "No filter"}</p>
      </div>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" onClick={onEdit}>
          Edit
        </Button>
        <Button variant="ghost" size="sm" onClick={onClear} disabled={!set}>
          Clear
        </Button>
      </div>
    </div>
  );
}
