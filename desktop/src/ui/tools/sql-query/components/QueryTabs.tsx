import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import { cn } from "../../../shared/ui";

export interface QueryTab {
  key: number;
  name: string;
  unsaved: boolean;
  /** Whether the query waits for an answer, which only shows once the user goes to it. */
  asking: boolean;
}

interface QueryTabsProps {
  tabs: QueryTab[];
  active: number;
  /** The id of the element that shows a query. */
  panelId: (key: number) => string;
  onSelect: (key: number) => void;
  onClose: (key: number) => void;
  /** Whether this query's name can be changed here. Says why when it cannot. */
  canRename: (key: number) => boolean;
  onRename: (key: number, name: string) => void;
}

/** The open queries. Arrow keys move between them. A double-click or F2 renames one. */
export function QueryTabs({ tabs, active, panelId, onSelect, onClose, canRename, onRename }: QueryTabsProps) {
  const strip = useRef<HTMLDivElement>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  const tabOf = (key: number) => strip.current?.querySelector<HTMLElement>(`[data-key="${key}"]`);
  const focusTab = (key: number) => tabOf(key)?.focus();
  // A new query starts at the end, which many open queries can push out of sight.
  useEffect(() => tabOf(active)?.parentElement?.scrollIntoView?.({ block: "nearest", inline: "nearest" }), [active]);
  const rename = (key: number) => {
    if (canRename(key)) setRenaming(key);
  };

  const handleKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "F2") {
      event.preventDefault();
      rename(active);
      return;
    }
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const index = tabs.findIndex((tab) => tab.key === active);
    const next = tabs[(index + step + tabs.length) % tabs.length]!;
    onSelect(next.key);
    focusTab(next.key);
  };

  return (
    <div
      ref={strip}
      role="tablist"
      aria-label="Queries"
      className="flex h-9 shrink-0 overflow-x-auto overflow-y-hidden border-b border-line bg-surface"
      onKeyDown={handleKey}
    >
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
            {renaming === tab.key ? (
              <NameInput
                name={tab.name}
                onDone={(name, byKey) => {
                  setRenaming(null);
                  if (name !== null) onRename(tab.key, name);
                  // Only when the keyboard ended it. After a click, the focus is where the user clicked.
                  if (byKey) requestAnimationFrame(() => focusTab(tab.key));
                }}
              />
            ) : (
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
                onDoubleClick={() => rename(tab.key)}
              >
                {tab.asking ? (
                  <span role="img" aria-label="Waiting for your answer" title="Waiting for your answer" className="shrink-0 font-semibold text-warn">?</span>
                ) : null}
                <span className="truncate">{tab.name}</span>
                {tab.unsaved ? <span role="img" aria-label="Unsaved changes" title="Unsaved changes" className="size-1.5 shrink-0 rounded-full bg-fg-muted" /> : null}
              </button>
            )}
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

/** Enter or leaving the field keeps the new name. Escape keeps the old one. */
function NameInput({ name, onDone }: { name: string; onDone: (name: string | null, byKey: boolean) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const [value, setValue] = useState(name);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const finish = (result: string | null, byKey: boolean) => {
    // The field also loses the focus when it goes away.
    if (done.current) return;
    done.current = true;
    onDone(result, byKey);
  };

  return (
    <input
      ref={input}
      aria-label="Query name"
      spellCheck={false}
      className="ml-2 mr-1 h-6 rounded-sm border border-focus bg-canvas px-1 text-xs text-fg focus:outline-none"
      style={{ width: `${Math.min(Math.max(value.length, 8), 24) + 3}ch` }}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => finish(value, false)}
      onKeyDown={(event) => {
        // The arrow keys belong to the text here, not to the tabs.
        event.stopPropagation();
        if (event.key === "Enter") finish(value, true);
        else if (event.key === "Escape") finish(null, true);
      }}
    />
  );
}
