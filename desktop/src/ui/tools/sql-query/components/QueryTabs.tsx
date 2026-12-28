import type { KeyboardEvent } from "react";
import { X } from "lucide-react";
import { cn } from "../../../shared/ui";

export interface QueryTab {
  key: number;
  name: string;
  unsaved: boolean;
}

interface QueryTabsProps {
  tabs: QueryTab[];
  active: number;
  /** The id of the element that shows a query. */
  panelId: (key: number) => string;
  onSelect: (key: number) => void;
  onClose: (key: number) => void;
}

/** The open queries. Arrow keys move between them. */
export function QueryTabs({ tabs, active, panelId, onSelect, onClose }: QueryTabsProps) {
  const handleKey = (event: KeyboardEvent<HTMLElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const index = tabs.findIndex((tab) => tab.key === active);
    const next = tabs[(index + step + tabs.length) % tabs.length]!;
    onSelect(next.key);
    event.currentTarget.querySelector<HTMLElement>(`[data-key="${next.key}"]`)?.focus();
  };

  return (
    <div role="tablist" aria-label="Queries" className="flex h-9 shrink-0 overflow-x-auto overflow-y-hidden border-b border-line bg-surface" onKeyDown={handleKey}>
      {tabs.map((tab) => {
        const selected = tab.key === active;
        return (
          <div
            key={tab.key}
            role="presentation"
            className={cn(
              "flex max-w-56 shrink-0 items-center border-r border-t-2 border-r-line border-t-transparent text-xs text-fg-muted hover:text-fg",
              selected && "border-t-accent-text bg-canvas text-fg-strong",
            )}
          >
            <button
              type="button"
              role="tab"
              data-key={tab.key}
              aria-selected={selected}
              aria-controls={panelId(tab.key)}
              tabIndex={selected ? 0 : -1}
              title={tab.name}
              className="flex h-full min-w-0 items-center gap-1.5 pl-3 pr-1"
              onClick={() => onSelect(tab.key)}
            >
              <span className="truncate">{tab.name}</span>
              {tab.unsaved ? <span role="img" aria-label="Unsaved changes" title="Unsaved changes" className="size-1.5 shrink-0 rounded-full bg-fg-muted" /> : null}
            </button>
            <button
              type="button"
              aria-label={`Close ${tab.name}`}
              className="mr-1 rounded-sm p-0.5 hover:bg-hover hover:text-fg-strong"
              onClick={() => onClose(tab.key)}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
