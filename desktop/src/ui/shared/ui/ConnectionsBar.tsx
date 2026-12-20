import { Fragment, type ReactNode } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { type ConnectionInfo } from "../connections";
import { Button } from "./Button";
import { Field } from "./Field";
import { Select } from "./Input";
import { Menu } from "./Menu";

interface ConnectionsBarProps {
  connections: ConnectionInfo[];
  sourceId: string;
  onSourceChange: (id: string) => void;
  targetIds: string[];
  targetsLabel: string;
  renderTarget: (id: string, index: number) => ReactNode;
  onAddTarget: (id: string) => void;
}

export function ConnectionsBar({
  connections,
  sourceId,
  onSourceChange,
  targetIds,
  targetsLabel,
  renderTarget,
  onAddTarget,
}: ConnectionsBarProps) {
  const selected = new Set(targetIds);
  const addable = connections.filter((c) => c.id !== sourceId && !selected.has(c.id));

  return (
    <div className="flex items-end gap-3 min-w-0 flex-wrap">
      <Field label="Source">
        <Select
          value={sourceId}
          onChange={(e) => onSourceChange(e.target.value)}
          className="w-52 [&>select]:bg-raised"
        >
          <option value="">— select —</option>
          {connections.map((c) => (
            <option key={c.id} value={c.id} disabled={selected.has(c.id)}>
              {c.displayName}
            </option>
          ))}
        </Select>
      </Field>
      <span className="text-fg-muted pb-1.5">→</span>
      <div role="group" aria-label="Targets" className="flex flex-col gap-1 min-w-0">
        <span className="text-xs font-medium text-fg-muted">{targetsLabel}</span>
        <div className="flex items-center gap-1.5 flex-wrap min-h-8">
          {targetIds.map((id, i) => (
            <Fragment key={id}>
              {i > 0 && (
                <ChevronRight size={14} className="text-fg-muted shrink-0" aria-hidden="true" />
              )}
              {renderTarget(id, i)}
            </Fragment>
          ))}
          <Menu
            trigger={
              <Button
                variant={targetIds.length === 0 ? "secondary" : "ghost"}
                size="sm"
                disabled={addable.length === 0}
                className="py-1.5"
              >
                <Plus size={14} aria-hidden="true" />
                {targetIds.length === 0 ? "Add target" : "Add"}
              </Button>
            }
            items={addable.map((c) => ({ label: c.displayName, onSelect: () => onAddTarget(c.id) }))}
          />
        </div>
      </div>
    </div>
  );
}
