import { useId, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Download,
  FolderPlus,
  GripVertical,
  Pencil,
  RefreshCw,
  Trash2,
  Upload,
  type LucideIcon,
} from "lucide-react";
import { Badge, Button, Checkbox, cn, SearchInput, Tooltip, useToast } from "../../../shared/ui";
import { downloadTextFile } from "../api/downloadTextFile";
import type { QueryLibraryApi } from "../api/useQueryLibrary";
import {
  exportCollectionFile,
  exportFileName,
  planImport,
  type ClashResolution,
  type ImportPlan,
} from "../model/collectionFile";
import { groupLibrary, type LibraryGroup, type LibraryGroupRow } from "../model/queryLibrary";
import type { QueryCollection, SavedQuery } from "../model/types";
import { CollectionNameModal } from "./CollectionNameModal";
import { ConfirmModal } from "./ConfirmModal";
import { ImportCollectionsModal } from "./ImportCollectionsModal";
import { QueryDetailsModal, type QueryDetailsValue } from "./QueryDetailsModal";

const UNGROUPED_KEY = "ungrouped";
const DRAG_TYPE = "application/x-dyno-fetchxml-query";

interface QueryLibraryProps {
  library: QueryLibraryApi;
  connectionId: string;
  legacyName?: string | null;
  search: string;
  onSearchChange: (value: string) => void;
  allEnvironments: boolean;
  onAllEnvironmentsChange: (value: boolean) => void;
  /** The library query the editor holds, highlighted in the list. */
  activeQueryId: string | null;
  onOpen: (query: SavedQuery) => void;
  /** Creates a collection named by the user and returns its id, or an error. */
  onCreateCollection: (name: string) => { ok: true; id: string } | { ok: false; error: string };
}

type CollectionDialog =
  | { kind: "create" }
  | { kind: "rename"; collection: QueryCollection }
  | { kind: "delete"; collection: QueryCollection; count: number };

type DropTarget =
  | { kind: "row"; id: string; position: "before" | "after" }
  | { kind: "group"; key: string };

export function QueryLibrary({
  library,
  connectionId,
  legacyName,
  search,
  onSearchChange,
  allEnvironments,
  onAllEnvironmentsChange,
  activeQueryId,
  onOpen,
  onCreateCollection,
}: QueryLibraryProps) {
  const { showToast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [collectionDialog, setCollectionDialog] = useState<CollectionDialog | null>(null);
  const [editing, setEditing] = useState<SavedQuery | null>(null);
  const [importState, setImportState] = useState<{ plan: ImportPlan; fileName: string } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);

  const groups = useMemo(
    () => groupLibrary(library.library, { connectionId, legacyName, allEnvironments, search }),
    [allEnvironments, connectionId, legacyName, library.library, search],
  );
  const searching = search.trim().length > 0;

  const report = (result: { ok: true } | { ok: false; error: string }) => {
    if (!result.ok) showToast(result.error, "error");
    return result.ok;
  };

  const toggleGroup = (key: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // -- Collections ----------------------------------------------------------

  const submitCollectionName = (name: string): string | null => {
    if (collectionDialog?.kind === "create") {
      const created = onCreateCollection(name);
      if (!created.ok) return created.error;
    } else if (collectionDialog?.kind === "rename") {
      const renamed = library.renameCollection(collectionDialog.collection.id, name);
      if (!renamed.ok) return renamed.error;
    }
    setCollectionDialog(null);
    return null;
  };

  const confirmDeleteCollection = () => {
    if (collectionDialog?.kind !== "delete") return;
    if (report(library.removeCollection(collectionDialog.collection.id))) {
      showToast(`Deleted "${collectionDialog.collection.name}".`, "success");
    }
    setCollectionDialog(null);
  };

  // -- Export and import ----------------------------------------------------

  const exportCollection = (collection?: QueryCollection) => {
    downloadTextFile(
      exportFileName(collection?.name),
      exportCollectionFile(library.library, { collectionId: collection?.id }),
    );
  };

  const readImportFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    void file.text().then(
      (text) => {
        const planned = planImport(library.library, text);
        if (!planned.ok) {
          showToast(planned.error, "error");
          return;
        }
        setImportState({ plan: planned.plan, fileName: file.name });
      },
      () => showToast("The file could not be read.", "error"),
    );
  };

  const runImport = (resolutions: ClashResolution[]) => {
    if (!importState) return;
    const result = library.importPlan(importState.plan, resolutions);
    setImportState(null);
    if (!result.ok) {
      showToast(result.error, "error");
      return;
    }
    const { added, duplicates } = result.summary;
    const skipped = duplicates ? ` ${countLabel(duplicates)} already existed.` : "";
    showToast(`Imported ${countLabel(added)}.${skipped}`, "success");
  };

  // -- Queries --------------------------------------------------------------

  const submitDetails = (value: QueryDetailsValue): string | null => {
    if (!editing) return null;
    let collectionId = value.collectionId;
    if (value.newCollectionName !== undefined) {
      const created = onCreateCollection(value.newCollectionName);
      if (!created.ok) return created.error;
      collectionId = created.id;
    }
    const updated = library.updateDetails(editing.id, {
      name: value.name,
      description: value.description,
      collectionId,
    });
    if (!updated.ok) return updated.error;
    setEditing(null);
    return null;
  };

  const moveWithinGroup = (group: LibraryGroup, index: number, direction: -1 | 1) => {
    const row = group.rows[index];
    const neighbor = group.rows[index + direction];
    if (!row || !neighbor) return;
    report(library.move(row.query.id, neighbor.query.id, direction < 0 ? "before" : "after"));
  };

  // -- Drag and drop --------------------------------------------------------

  const draggedId = (event: DragEvent) => dragId ?? (event.dataTransfer.getData(DRAG_TYPE) || null);

  const endDrag = () => {
    setDragId(null);
    setDropTarget(null);
  };

  const dropOnRow = (event: DragEvent, target: SavedQuery, position: "before" | "after") => {
    event.preventDefault();
    const id = draggedId(event);
    endDrag();
    if (id && id !== target.id) report(library.move(id, target.id, position));
  };

  const dropOnGroup = (event: DragEvent, collectionId: string | null) => {
    event.preventDefault();
    const id = draggedId(event);
    endDrag();
    if (id) report(library.moveToCollection(id, collectionId));
  };

  const emptyMessage = searching ? "No matching queries" : "No saved queries";

  return (
    <section aria-label="Query library" className="flex h-full min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-1">
        <div className="flex-1 text-xs text-fg">Query library</div>
        <IconButton icon={FolderPlus} label="New collection" onClick={() => setCollectionDialog({ kind: "create" })} />
        <IconButton icon={Upload} label="Import queries" onClick={() => fileRef.current?.click()} />
        <IconButton
          icon={Download}
          label="Export library"
          onClick={() => exportCollection()}
          disabled={library.library.queries.length === 0 && library.library.collections.length === 0}
        />
        <IconButton
          icon={RefreshCw}
          label="Reload"
          onClick={() => {
            if (!library.reload()) showToast("The query library could not be reloaded.", "error");
          }}
        />
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          aria-label="Query collection file"
          onChange={readImportFile}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-40 flex-1">
          <SearchInput value={search} onChange={onSearchChange} placeholder="Search saved queries" />
        </div>
        <label className="flex items-center gap-2 text-xs text-fg">
          <Checkbox
            checked={allEnvironments}
            onChange={onAllEnvironmentsChange}
            id="fetchxml-tester-all-environments"
          />
          All environments
        </label>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {groups.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-fg-muted">{emptyMessage}</p>
        ) : (
          <ul className="flex flex-col gap-1" aria-label="Collections">
            {groups.map((group) => {
              const key = group.collection?.id ?? UNGROUPED_KEY;
              const name = group.collection?.name ?? "Ungrouped";
              const open = searching || !collapsed.has(key);
              const isDropTarget = dropTarget?.kind === "group" && dropTarget.key === key;
              return (
                <li key={key} aria-label={name} className="flex flex-col">
                  <div
                    className={cn(
                      "group/header flex items-center gap-1 rounded-sm px-1 py-0.5",
                      isDropTarget && "bg-accent-soft",
                    )}
                    onDragOver={(event) => {
                      if (!dragId) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      if (!isDropTarget) setDropTarget({ kind: "group", key });
                    }}
                    onDragLeave={() => {
                      if (isDropTarget) setDropTarget(null);
                    }}
                    onDrop={(event) => dropOnGroup(event, group.collection?.id ?? null)}
                  >
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => toggleGroup(key)}
                      className="flex min-w-0 flex-1 items-center gap-1 rounded-sm px-1 py-1 text-left text-xs font-medium text-fg-strong hover:bg-hover"
                    >
                      {open
                        ? <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-fg-muted" />
                        : <ChevronRight size={14} aria-hidden="true" className="shrink-0 text-fg-muted" />}
                      <span className="truncate">{name}</span>
                      <Badge className="ml-1">{group.total}</Badge>
                    </button>
                    {group.collection ? (
                      <CollectionActions
                        collection={group.collection}
                        onExport={() => exportCollection(group.collection ?? undefined)}
                        onRename={(collection) => setCollectionDialog({ kind: "rename", collection })}
                        onDelete={(collection) => setCollectionDialog({
                          kind: "delete",
                          collection,
                          count: group.total,
                        })}
                      />
                    ) : null}
                  </div>
                  {open ? (
                    group.rows.length ? (
                      <ol aria-label={`${name} queries`} className="flex flex-col">
                        {group.rows.map((row, index) => (
                          <QueryRow
                            key={row.query.id}
                            row={row}
                            active={row.query.id === activeQueryId}
                            dragging={row.query.id === dragId}
                            dropPosition={dropTarget?.kind === "row" && dropTarget.id === row.query.id
                              ? dropTarget.position
                              : null}
                            canMoveUp={row.step !== null && index > 0}
                            canMoveDown={row.step !== null && index < group.rows.length - 1}
                            onOpen={() => onOpen(row.query)}
                            onMoveUp={() => moveWithinGroup(group, index, -1)}
                            onMoveDown={() => moveWithinGroup(group, index, 1)}
                            onEdit={() => setEditing(row.query)}
                            onDelete={() => report(library.remove(row.query.id))}
                            onDragStart={(event) => {
                              event.dataTransfer.setData(DRAG_TYPE, row.query.id);
                              event.dataTransfer.effectAllowed = "move";
                              setDragId(row.query.id);
                            }}
                            onDragEnd={endDrag}
                            onDragOver={(event) => {
                              // Reorder only inside collections; Ungrouped lists newest first.
                              if (!dragId || row.step === null) return;
                              event.preventDefault();
                              event.dataTransfer.dropEffect = "move";
                              const rect = event.currentTarget.getBoundingClientRect();
                              const position = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
                              if (
                                dropTarget?.kind !== "row"
                                || dropTarget.id !== row.query.id
                                || dropTarget.position !== position
                              ) {
                                setDropTarget({ kind: "row", id: row.query.id, position });
                              }
                            }}
                            onDrop={(event) => {
                              if (row.step === null) return;
                              const position = dropTarget?.kind === "row" && dropTarget.id === row.query.id
                                ? dropTarget.position
                                : "before";
                              dropOnRow(event, row.query, position);
                            }}
                          />
                        ))}
                      </ol>
                    ) : (
                      <p className="py-1 pl-7 text-xs text-fg-muted">
                        {group.total
                          ? "No queries for this environment"
                          : "No queries yet. Save one here or drag one onto the name."}
                      </p>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <CollectionNameModal
        open={collectionDialog?.kind === "create" || collectionDialog?.kind === "rename"}
        title={collectionDialog?.kind === "rename" ? "Rename collection" : "New collection"}
        initialName={collectionDialog?.kind === "rename" ? collectionDialog.collection.name : ""}
        submitLabel={collectionDialog?.kind === "rename" ? "Rename" : "Create"}
        onClose={() => setCollectionDialog(null)}
        onSubmit={submitCollectionName}
      />
      <ConfirmModal
        open={collectionDialog?.kind === "delete"}
        title="Delete collection"
        confirmLabel="Delete collection"
        onClose={() => setCollectionDialog(null)}
        onConfirm={confirmDeleteCollection}
      >
        {collectionDialog?.kind === "delete" ? (
          <p>
            Delete &quot;{collectionDialog.collection.name}&quot;?
            {collectionDialog.count
              ? ` Its ${countLabel(collectionDialog.count)} move to Ungrouped.`
              : ""}
          </p>
        ) : null}
      </ConfirmModal>
      <QueryDetailsModal
        open={editing !== null}
        title="Edit query"
        initial={{
          name: editing?.name ?? "",
          description: editing?.description ?? "",
          collectionId: editing?.collectionId ?? null,
        }}
        collections={library.library.collections}
        onClose={() => setEditing(null)}
        onSubmit={submitDetails}
      />
      <ImportCollectionsModal
        plan={importState?.plan ?? null}
        fileName={importState?.fileName ?? ""}
        onClose={() => setImportState(null)}
        onImport={runImport}
      />
    </section>
  );
}

interface QueryRowProps {
  row: LibraryGroupRow;
  active: boolean;
  dragging: boolean;
  dropPosition: "before" | "after" | null;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onOpen: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onDragStart: (event: DragEvent<HTMLLIElement>) => void;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLLIElement>) => void;
  onDrop: (event: DragEvent<HTMLLIElement>) => void;
}

function QueryRow({
  row,
  active,
  dragging,
  dropPosition,
  canMoveUp,
  canMoveDown,
  onOpen,
  onMoveUp,
  onMoveDown,
  onEdit,
  onDelete,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: QueryRowProps) {
  const { query, step } = row;
  const detailsId = useId();
  const handleKeyDown = (event: KeyboardEvent) => {
    if (!event.altKey) return;
    if (event.key === "ArrowUp" && canMoveUp) {
      event.preventDefault();
      onMoveUp();
    } else if (event.key === "ArrowDown" && canMoveDown) {
      event.preventDefault();
      onMoveDown();
    }
  };

  return (
    <li
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={cn(
        "group/row flex items-stretch gap-1 rounded-sm border-y-2 border-transparent pl-1",
        "hover:bg-hover focus-within:bg-hover",
        active && "bg-accent-soft",
        dragging && "opacity-50",
        dropPosition === "before" && "border-t-accent",
        dropPosition === "after" && "border-b-accent",
      )}
    >
      <GripVertical
        size={14}
        aria-hidden="true"
        className="mt-2 shrink-0 cursor-grab text-fg-muted opacity-0 group-hover/row:opacity-100"
      />
      {step !== null ? (
        <span aria-hidden="true" className="mt-1.5 w-5 shrink-0 text-right text-xs tabular-nums text-fg-muted">
          {step}
        </span>
      ) : null}
      <button
        type="button"
        onClick={onOpen}
        onKeyDown={handleKeyDown}
        aria-label={step !== null ? `Step ${step}: ${query.name}` : query.name}
        aria-describedby={detailsId}
        aria-current={active ? "true" : undefined}
        aria-keyshortcuts={step !== null ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
        title={query.description || undefined}
        className="flex min-w-0 flex-1 flex-col items-start py-1 text-left"
      >
        <span className="w-full truncate text-sm text-fg-strong">{query.name}</span>
        <span id={detailsId} className="w-full truncate text-xs text-fg-muted">
          {[query.table, query.environment || "Any environment", formatSavedAt(query.savedAt)].join(" · ")}
        </span>
      </button>
      <div className="flex shrink-0 items-center opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100">
        {step !== null ? (
          <>
            <IconButton icon={ArrowUp} label={`Move ${query.name} up`} onClick={onMoveUp} disabled={!canMoveUp} />
            <IconButton
              icon={ArrowDown}
              label={`Move ${query.name} down`}
              onClick={onMoveDown}
              disabled={!canMoveDown}
            />
          </>
        ) : null}
        <IconButton icon={Pencil} label={`Edit ${query.name}`} onClick={onEdit} />
        <IconButton icon={Trash2} label={`Delete ${query.name} saved query`} onClick={onDelete} />
      </div>
    </li>
  );
}

function CollectionActions({
  collection,
  onExport,
  onRename,
  onDelete,
}: {
  collection: QueryCollection;
  onExport: () => void;
  onRename: (collection: QueryCollection) => void;
  onDelete: (collection: QueryCollection) => void;
}) {
  return (
    <div className="flex shrink-0 items-center opacity-0 group-hover/header:opacity-100 group-focus-within/header:opacity-100">
      <IconButton icon={Download} label={`Export ${collection.name}`} onClick={onExport} />
      <IconButton icon={Pencil} label={`Rename ${collection.name}`} onClick={() => onRename(collection)} />
      <IconButton icon={Trash2} label={`Delete ${collection.name} collection`} onClick={() => onDelete(collection)} />
    </div>
  );
}

function IconButton({
  icon: Icon,
  label,
  onClick,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Tooltip content={label}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="px-1.5"
        aria-label={label}
        onClick={(event) => {
          event.stopPropagation();
          onClick();
        }}
        disabled={disabled}
      >
        <Icon size={14} aria-hidden="true" />
      </Button>
    </Tooltip>
  );
}

function formatSavedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString();
}

function countLabel(count: number): string {
  return count === 1 ? "1 query" : `${count} queries`;
}
