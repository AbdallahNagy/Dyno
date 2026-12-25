import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Download,
  FolderPlus,
  GripVertical,
  MoreHorizontal,
  Upload,
} from "lucide-react";
import { Button, Checkbox, EmptyState, Menu, SearchInput } from "../../../shared/ui";
import { queriesInGroup } from "../model/queryLibrary";
import type { QueryCollection, QueryLibrary as QueryLibraryState, SavedQuery } from "../model/types";

interface QueryLibraryProps {
  library: QueryLibraryState;
  visibleQueries: SavedQuery[];
  search: string;
  onSearchChange: (value: string) => void;
  allEnvironments: boolean;
  onAllEnvironmentsChange: (value: boolean) => void;
  onReload: () => void;
  onOpen: (query: SavedQuery) => void;
  onDelete: (query: SavedQuery) => void;
  onMove: (query: SavedQuery, collectionId: string | null) => void;
  onReorder: (query: SavedQuery, toIndex: number) => void;
  onCreateCollection: () => void;
  onRenameCollection: (collection: QueryCollection) => void;
  onDeleteCollection: (collection: QueryCollection) => void;
  onExportLibrary: () => void;
  onExportCollection: (collection: QueryCollection) => void;
  onImport: () => void;
}

export function QueryLibrary({
  library,
  visibleQueries,
  search,
  onSearchChange,
  allEnvironments,
  onAllEnvironmentsChange,
  onReload,
  onOpen,
  onDelete,
  onMove,
  onReorder,
  onCreateCollection,
  onRenameCollection,
  onDeleteCollection,
  onExportLibrary,
  onExportCollection,
  onImport,
}: QueryLibraryProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const searching = search.trim().length > 0;
  const visibleIds = useMemo(() => new Set(visibleQueries.map((query) => query.id)), [visibleQueries]);

  const groups = useMemo(() => {
    const collectionGroups = library.collections.map((collection) => ({
      key: collection.id,
      collection,
      title: collection.name,
      queries: queriesInGroup(visibleQueries, collection.id),
    }));
    return [
      ...collectionGroups,
      {
        key: "ungrouped",
        collection: null,
        title: "Ungrouped",
        queries: queriesInGroup(visibleQueries, null),
      },
    ].filter((group) => {
      if (!searching) return true;
      if (group.queries.length > 0) return true;
      return group.title.toLowerCase().includes(search.trim().toLowerCase());
    });
  }, [library.collections, search, searching, visibleQueries]);

  const empty = library.queries.length === 0 && library.collections.length === 0;
  const noMatches = !empty && searching && groups.every((group) => group.queries.length === 0);

  return (
    <section aria-label="Query library" className="flex h-full min-h-0 flex-1 flex-col gap-2">
      <div className="text-xs text-fg">Query library</div>
      <div className="flex items-center gap-2 flex-wrap">
        <div className="min-w-40 flex-1">
          <SearchInput
            value={search}
            onChange={onSearchChange}
            placeholder="Search saved queries"
          />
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
      <div className="flex items-center gap-1 flex-wrap">
        <Button type="button" variant="secondary" size="sm" onClick={onCreateCollection}>
          <FolderPlus size={14} aria-hidden="true" />
          New collection
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onImport}>
          <Upload size={14} aria-hidden="true" />
          Import
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onExportLibrary}>
          <Download size={14} aria-hidden="true" />
          Export
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onReload}>
          Reload
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {empty ? (
          <EmptyState
            title="No saved queries"
            description="Save a query, or import a collection file."
          />
        ) : noMatches ? (
          <EmptyState title={searching ? "No matching queries" : "No saved queries"} />
        ) : (
          <div className="flex flex-col gap-2">
            {groups.map((group) => {
              const isCollapsed = Boolean(collapsed[group.key]) && !searching;
              return (
                <section
                  key={group.key}
                  aria-label={group.title}
                  className="rounded-sm border border-line bg-surface"
                >
                  <div className="flex items-center gap-1 px-1 py-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="px-1"
                      aria-expanded={!isCollapsed}
                      aria-label={`${isCollapsed ? "Expand" : "Collapse"} ${group.title}`}
                      onClick={() =>
                        setCollapsed((current) => ({ ...current, [group.key]: !current[group.key] }))
                      }
                    >
                      {isCollapsed ? (
                        <ChevronRight size={14} aria-hidden="true" />
                      ) : (
                        <ChevronDown size={14} aria-hidden="true" />
                      )}
                    </Button>
                    <div className="min-w-0 flex-1 truncate text-xs font-medium text-fg-strong">
                      {group.title}
                      <span className="ml-1 font-normal text-fg-muted">{group.queries.length}</span>
                    </div>
                    {group.collection ? (
                      <Menu
                        align="end"
                        trigger={
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="px-1"
                            aria-label={`${group.collection.name} collection actions`}
                          >
                            <MoreHorizontal size={14} aria-hidden="true" />
                          </Button>
                        }
                        items={[
                          { label: "Rename", onSelect: () => onRenameCollection(group.collection!) },
                          { label: "Export", onSelect: () => onExportCollection(group.collection!) },
                          null,
                          {
                            label: "Delete",
                            danger: true,
                            onSelect: () => onDeleteCollection(group.collection!),
                          },
                        ]}
                      />
                    ) : null}
                  </div>
                  {isCollapsed ? null : group.queries.length === 0 ? (
                    <p className="px-3 pb-2 text-xs text-fg-muted">No queries in this collection.</p>
                  ) : (
                    <ol className="flex flex-col">
                      {group.queries.map((query, index) => (
                        <QueryRow
                          key={query.id}
                          query={query}
                          step={index + 1}
                          collections={library.collections}
                          canMoveUp={index > 0}
                          canMoveDown={index < group.queries.length - 1}
                          onOpen={onOpen}
                          onDelete={onDelete}
                          onMove={onMove}
                          onReorder={onReorder}
                          onDropOn={(draggedId) => {
                            if (!visibleIds.has(draggedId) || draggedId === query.id) return;
                            const dragged = group.queries.find((item) => item.id === draggedId);
                            if (!dragged) return;
                            onReorder(dragged, index);
                          }}
                        />
                      ))}
                    </ol>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

function QueryRow({
  query,
  step,
  collections,
  canMoveUp,
  canMoveDown,
  onOpen,
  onDelete,
  onMove,
  onReorder,
  onDropOn,
}: {
  query: SavedQuery;
  step: number;
  collections: QueryCollection[];
  canMoveUp: boolean;
  canMoveDown: boolean;
  onOpen: (query: SavedQuery) => void;
  onDelete: (query: SavedQuery) => void;
  onMove: (query: SavedQuery, collectionId: string | null) => void;
  onReorder: (query: SavedQuery, toIndex: number) => void;
  onDropOn: (draggedId: string) => void;
}) {
  const [over, setOver] = useState(false);

  return (
    <li
      className={`border-t border-line ${over ? "bg-accent-soft" : "hover:bg-hover"}`}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        onDropOn(event.dataTransfer.getData("text/plain"));
      }}
    >
      <div className="flex items-start gap-1 px-1 py-1.5">
        <span
          draggable
          title="Drag to reorder"
          aria-label={`Drag ${query.name} to reorder`}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", query.id);
          }}
          className="mt-0.5 cursor-grab text-fg-muted hover:text-fg-strong active:cursor-grabbing"
        >
          <GripVertical size={14} aria-hidden="true" />
        </span>
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          onClick={() => onOpen(query)}
        >
          <div className="flex items-baseline gap-2">
            <span className="w-4 shrink-0 text-2xs text-fg-muted">{step}</span>
            <span className="truncate text-sm text-fg-strong">{query.name}</span>
          </div>
          <div className="pl-6 text-2xs text-fg-muted">
            {query.table}
            {query.description ? ` · ${query.description}` : ""}
            {` · ${query.environment}`}
          </div>
        </button>
        <div className="flex shrink-0 items-center">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="px-1"
            aria-label={`Move ${query.name} up`}
            disabled={!canMoveUp}
            onClick={() => onReorder(query, step - 2)}
          >
            <ChevronUp size={14} aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="px-1"
            aria-label={`Move ${query.name} down`}
            disabled={!canMoveDown}
            onClick={() => onReorder(query, step)}
          >
            <ChevronDown size={14} aria-hidden="true" />
          </Button>
          {collections.some((collection) => collection.id !== query.collectionId) || query.collectionId ? (
            <Menu
              align="end"
              trigger={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="px-1"
                  aria-label={`${query.name} query actions`}
                >
                  <MoreHorizontal size={14} aria-hidden="true" />
                </Button>
              }
              items={[
                ...collections
                  .filter((collection) => collection.id !== query.collectionId)
                  .map((collection) => ({
                    label: `Move to ${collection.name}`,
                    onSelect: () => onMove(query, collection.id),
                  })),
                ...(query.collectionId
                  ? [{ label: "Move to Ungrouped", onSelect: () => onMove(query, null) }]
                  : []),
              ]}
            />
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="px-1"
            aria-label={`Delete ${query.name}`}
            onClick={() => onDelete(query)}
          >
            Delete
          </Button>
        </div>
      </div>
    </li>
  );
}
