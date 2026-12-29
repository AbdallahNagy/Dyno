import { RotateCw } from "lucide-react";
import { Button, Combobox, SearchInput, Select, Toolbar, Tooltip, type ComboboxOption } from "../../../shared/ui";
import type { Filters, SourceFilter } from "../model/list";

interface ProcessToolbarProps {
  filters: Filters;
  onChange: (filters: Filters) => void;
  tables: ComboboxOption[];
  /** False while the tab has no environment. */
  enabled: boolean;
  refreshing: boolean;
  onRefresh: () => void;
}

export function ProcessToolbar({ filters, onChange, tables, enabled, refreshing, onRefresh }: ProcessToolbarProps) {
  const set = (change: Partial<Filters>) => onChange({ ...filters, ...change });
  return (
    <Toolbar
      aria-label="Search and filters"
      end={
        <Tooltip content="Refresh">
          <Button variant="ghost" size="sm" aria-label="Refresh" disabled={!enabled || refreshing} onClick={onRefresh}>
            <RotateCw size={14} aria-hidden="true" />
          </Button>
        </Tooltip>
      }
    >
      <fieldset disabled={!enabled} className="m-0 flex min-w-0 flex-1 flex-wrap items-center gap-2 border-0 p-0">
        <SearchInput
          value={filters.search}
          onChange={(search) => set({ search })}
          placeholder="Search by name"
          aria-label="Search by name"
          className="min-w-48 flex-1"
        />
        <Select
          aria-label="Kind"
          className="w-auto"
          value={filters.kind}
          onChange={(event) => set({ kind: event.target.value as Filters["kind"] })}
        >
          <option value="both">Workflows and actions</option>
          <option value="workflow">Workflows</option>
          <option value="action">Actions</option>
        </Select>
        <Combobox
          aria-label="Table"
          className="w-52"
          value={filters.table}
          options={tables}
          onChange={(table) => set({ table })}
          disabled={!enabled}
        />
        <Select
          aria-label="Status"
          className="w-auto"
          value={filters.status}
          onChange={(event) => set({ status: event.target.value as Filters["status"] })}
        >
          <option value="any">Any status</option>
          <option value="activated">Activated</option>
          <option value="draft">Draft</option>
        </Select>
        <Select
          aria-label="Source"
          className="w-auto"
          value={filters.source}
          onChange={(event) => set({ source: event.target.value as SourceFilter })}
        >
          <option value="custom">Custom</option>
          <option value="managed">Managed</option>
          <option value="both">Custom and managed</option>
        </Select>
      </fieldset>
    </Toolbar>
  );
}
