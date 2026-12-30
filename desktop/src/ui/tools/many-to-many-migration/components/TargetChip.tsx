import { X } from "lucide-react";
import { Badge, cn } from "../../../shared/ui";
import { targetStateLabels, type TargetState } from "../model/runState";

interface TargetChipProps {
  name: string;
  state: TargetState;
  onRemove: () => void;
}

const badgeTones = {
  pending: "neutral",
  running: "accent",
  succeeded: "ok",
  partial: "warn",
  failed: "danger",
} as const;

export function TargetChip({ name, state, onRemove }: TargetChipProps) {
  return (
    <div
      data-state={state}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-sm border border-line bg-raised px-2 py-1 text-sm text-fg",
      )}
    >
      <span className="max-w-48 truncate">{name}</span>
      <Badge tone={badgeTones[state]}>{targetStateLabels[state]}</Badge>
      <button
        type="button"
        aria-label={`Remove ${name}`}
        disabled={state === "running"}
        onClick={onRemove}
        className="text-fg-muted hover:text-fg-strong disabled:opacity-40"
      >
        <X size={12} aria-hidden="true" />
      </button>
    </div>
  );
}
