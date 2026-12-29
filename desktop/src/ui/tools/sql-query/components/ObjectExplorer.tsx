import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, ChevronRight, CircleHelp, Columns3, Database, Folder, FolderOpen, Play, RotateCw, SquareFunction, Table2 } from "lucide-react";
import { Button, cn, ContextMenu, EmptyState, type MenuItem, SearchInput, Tooltip, useToast } from "../../../shared/ui";
import { useExplorer } from "../api/useExplorer";
import { type ExplorerRow, type ExplorerTable, type FolderId, insertionOf, rowPositions } from "../model/explorer";
import { problemOf } from "../model/problem";
import { ExplorerHelp } from "./ExplorerHelp";

const ROW_HEIGHT = 24;
/** Above this many rows, only the rows in view are rendered. */
const VIRTUALIZE_AFTER = 200;

const FOLDER_HINTS: Record<FolderId, string> = {
  tables: "Every table in this environment",
  bin: "Deleted records that can still be read, such as bin.account",
  metadata: "Tables about your tables: their columns, relationships and choices",
  programmability: "Functions you can use in a query",
  functions: "Dataverse filters for WHERE, such as createdon = lastxdays(7)",
};

interface ObjectExplorerProps {
  connectionId: string | null;
  connectionName: string;
  /** Puts a name into the open query, at the cursor. */
  onInsert: (text: string, cursorBack: number) => void;
  onSelectTop: (table: ExplorerTable) => void;
}

export function ObjectExplorer({ connectionId, ...props }: ObjectExplorerProps) {
  const [helping, setHelping] = useState(false);
  return (
    <section aria-label="Object Explorer" className="flex h-full min-h-0 flex-col bg-surface">
      {connectionId ? (
        // Another environment starts with a closed tree.
        <Explorer key={connectionId} connectionId={connectionId} onHelp={() => setHelping(true)} {...props} />
      ) : (
        <>
          <Header onHelp={() => setHelping(true)} />
          <EmptyState title="Select an environment" description="Its tables appear here." />
        </>
      )}
      {helping ? <ExplorerHelp onClose={() => setHelping(false)} /> : null}
    </section>
  );
}

function Header({ onHelp, onRefresh, busy = false }: { onHelp: () => void; onRefresh?: () => void; busy?: boolean }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line pl-3 pr-1">
      <h2 className="min-w-0 flex-1 truncate text-xs font-semibold text-fg-strong">Object Explorer</h2>
      <Tooltip content="How to use the Object Explorer">
        <Button variant="ghost" size="sm" className="px-1.5" aria-label="How to use the Object Explorer" onClick={onHelp}>
          <CircleHelp size={14} aria-hidden="true" />
        </Button>
      </Tooltip>
      <Tooltip content="Refresh tables and columns">
        <Button variant="ghost" size="sm" className="px-1.5" aria-label="Refresh tables and columns" onClick={onRefresh} disabled={!onRefresh || busy}>
          <RotateCw size={14} aria-hidden="true" className={busy ? "animate-spin motion-reduce:animate-none" : undefined} />
        </Button>
      </Tooltip>
    </div>
  );
}

type ExplorerProps = Omit<ObjectExplorerProps, "connectionId"> & { connectionId: string; onHelp: () => void };

function Explorer({ connectionId, connectionName, onInsert, onSelectTop, onHelp }: ExplorerProps) {
  const { showToast } = useToast();
  const { rows, filter, setFilter, toggle, refresh, busy } = useExplorer(connectionId, connectionName);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const treeId = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const selectedIndex = rows.findIndex((row) => row.id === selectedId);
  const selected = rows[selectedIndex];

  const virtualize = rows.length > VIRTUALIZE_AFTER;
  const virtualizer = useVirtualizer({
    count: virtualize ? rows.length : 0,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 20,
  });
  const positions = useMemo(() => rowPositions(rows), [rows]);
  const visible = virtualize
    ? virtualizer.getVirtualItems().map(({ index }) => index)
    : rows.map((_row, index) => index);

  const refreshTree = async () => {
    try {
      await refresh();
      showToast("Tables and columns refreshed.", "success");
    } catch (error) {
      showToast(problemOf(error).message, "error");
    }
  };

  // Keyboard moves keep the selected row in view. A click never moves the list.
  const [revealed, setRevealed] = useState(0);
  useEffect(() => {
    const element = scroller.current;
    if (revealed === 0 || !element || selectedIndex < 0) return;
    const top = selectedIndex * ROW_HEIGHT;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + ROW_HEIGHT > element.scrollTop + element.clientHeight) element.scrollTop = top + ROW_HEIGHT - element.clientHeight;
    // Only a key press reveals; rows that load later must not scroll the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed]);
  const moveTo = (index: number) => {
    const row = rows[Math.min(Math.max(index, 0), rows.length - 1)];
    if (!row) return;
    setSelectedId(row.id);
    setRevealed((count) => count + 1);
  };

  const activate = (row: ExplorerRow) => {
    const insertion = insertionOf(row);
    if (insertion) onInsert(insertion.text, insertion.cursorBack);
    else if ("expanded" in row) toggle(row.id);
  };
  const copyName = async (name: string) => {
    try {
      await navigator.clipboard.writeText(name);
      showToast(`Copied ${name}.`, "success");
    } catch {
      showToast("The name could not be copied.", "error");
    }
  };

  const handleKey = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const open = selected && "expanded" in selected ? selected.expanded : null;
    switch (event.key) {
      case "ArrowDown": moveTo(selectedIndex + 1); break;
      case "ArrowUp": moveTo(selectedIndex - 1); break;
      case "Home": moveTo(0); break;
      case "End": moveTo(rows.length - 1); break;
      case "ArrowRight":
        if (selected && open === false) toggle(selected.id);
        else if (open) moveTo(selectedIndex + 1);
        break;
      case "ArrowLeft":
        if (selected && open && filter === "") toggle(selected.id);
        else if (selected) moveTo(parentOf(rows, selectedIndex));
        break;
      case "Enter": if (selected) activate(selected); break;
      case "F5": void refreshTree(); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const optionId = (index: number) => `${treeId}-${index}`;
  return (
    <>
      <Header onHelp={onHelp} onRefresh={() => void refreshTree()} busy={busy} />
      <div className="shrink-0 border-b border-line p-1.5">
        <SearchInput aria-label="Filter tables and functions" placeholder="Filter by name" value={filter} onChange={setFilter} />
      </div>
      <ContextMenu items={menuFor(selected)}>
        <div
          ref={scroller}
          role="tree"
          aria-label="Objects"
          aria-busy={busy}
          aria-activedescendant={selectedIndex >= 0 ? optionId(selectedIndex) : undefined}
          tabIndex={0}
          className="min-h-0 flex-1 overflow-auto py-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-focus"
          onKeyDown={handleKey}
          onFocus={(event) => {
            if (event.target === event.currentTarget && selectedIndex < 0) setSelectedId(rows[0]?.id ?? null);
          }}
        >
          <div role="presentation" className="relative" style={{ height: rows.length * ROW_HEIGHT }}>
            {visible.map((index) => {
              const row = rows[index]!;
              return (
                <Row
                  key={row.id}
                  id={optionId(index)}
                  row={row}
                  position={positions[index]!.position}
                  setSize={positions[index]!.group.size}
                  top={index * ROW_HEIGHT}
                  selected={index === selectedIndex}
                  onSelect={() => setSelectedId(row.id)}
                  onToggle={() => toggle(row.id)}
                  onActivate={() => activate(row)}
                  onSelectTop={row.kind === "table" ? () => onSelectTop(row.table) : undefined}
                />
              );
            })}
          </div>
        </div>
      </ContextMenu>
    </>
  );

  function menuFor(row: ExplorerRow | undefined): (MenuItem | null)[] {
    if (!row || row.kind === "note") return [];
    const insertion = insertionOf(row);
    if (!insertion) return [{ label: "Refresh", shortcut: "F5", onSelect: () => void refreshTree() }];
    return [
      ...(row.kind === "table" ? [{ label: "Select Top 1000 Rows", onSelect: () => onSelectTop(row.table) }, null] : []),
      { label: "Insert into query", shortcut: "Enter", onSelect: () => onInsert(insertion.text, insertion.cursorBack) },
      { label: "Copy name", onSelect: () => void copyName(insertion.text) },
    ];
  }
}

/** The nearest row above that is one level up. */
function parentOf(rows: ExplorerRow[], index: number): number {
  let parent = index;
  while (parent > 0 && rows[parent]!.level >= rows[index]!.level) parent--;
  return parent;
}

interface RowProps {
  id: string;
  row: ExplorerRow;
  position: number;
  setSize: number;
  top: number;
  selected: boolean;
  onSelect: () => void;
  onToggle: () => void;
  onActivate: () => void;
  onSelectTop?: () => void;
}

function Row({ id, row, position, setSize, top, selected, onSelect, onToggle, onActivate, onSelectTop }: RowProps) {
  const expanded = "expanded" in row ? row.expanded : undefined;
  const Icon = iconOf(row);
  const Arrow = expanded ? ChevronDown : ChevronRight;
  const detail = row.kind === "table" ? row.table.displayName : row.kind === "column" ? row.column.displayName : null;
  return (
    <div
      id={id}
      role="treeitem"
      aria-level={row.level}
      aria-posinset={position}
      aria-setsize={setSize}
      aria-expanded={expanded}
      aria-selected={selected}
      title={titleOf(row)}
      className={cn(
        "group absolute inset-x-0 flex cursor-default select-none items-center gap-1 pr-1 text-xs text-fg hover:bg-hover",
        selected && "bg-accent-soft text-fg-strong hover:bg-accent-soft",
        row.kind === "note" && (row.error ? "text-danger" : "text-fg-muted"),
      )}
      style={{ top, height: ROW_HEIGHT, paddingLeft: (row.level - 1) * 12 + 4 }}
      onClick={onSelect}
      onDoubleClick={onActivate}
      onContextMenu={onSelect}
    >
      {expanded === undefined ? (
        <span className="w-4 shrink-0" />
      ) : (
        // Keys do this on the tree itself, so the arrow stays out of the tab order.
        <span
          data-expander=""
          aria-hidden="true"
          className="flex h-full w-4 shrink-0 items-center justify-center text-fg-muted hover:text-fg-strong"
          onClick={onToggle}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <Arrow size={14} />
        </span>
      )}
      {Icon ? <Icon size={14} aria-hidden="true" className="shrink-0 text-fg-muted" /> : null}
      <span className="min-w-0 truncate">
        {row.label}
        {detail ? <span className="ml-1.5 text-fg-muted">{detail}</span> : null}
      </span>
      {onSelectTop ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Select Top 1000 Rows from ${row.label}`}
          title="Select Top 1000 Rows"
          className="ml-auto shrink-0 rounded-sm p-1 text-ok opacity-0 hover:bg-raised group-hover:opacity-100"
          onClick={(event) => {
            event.stopPropagation();
            onSelectTop();
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <Play size={12} aria-hidden="true" className="fill-current" />
        </button>
      ) : null}
    </div>
  );
}

function iconOf(row: ExplorerRow) {
  switch (row.kind) {
    case "root": return Database;
    case "folder": return row.expanded ? FolderOpen : Folder;
    case "table": return Table2;
    case "column": return Columns3;
    case "function": return SquareFunction;
    case "note": return null;
  }
}

function titleOf(row: ExplorerRow): string {
  switch (row.kind) {
    case "folder": return FOLDER_HINTS[row.folder];
    case "table": return `${row.table.displayName ?? row.label}\nDouble-click to insert ${row.table.sql}`;
    case "column": return [row.column.displayName ?? row.label, row.column.type].filter(Boolean).join(", ") + `\nDouble-click to insert ${row.column.sql}`;
    case "function": return `${row.fn.description ?? row.label}\nDouble-click to insert ${row.fn.sql}()`;
    default: return row.label;
  }
}
