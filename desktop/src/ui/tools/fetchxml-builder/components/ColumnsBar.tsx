import { useId } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Field, Select, Spinner, cn } from "../../../shared/ui";
import type { EntityView, FieldMetadata } from "../model/types";

interface ColumnsBarProps {
  columns: string[];
  fields: FieldMetadata[];
  views: EntityView[];
  viewsLoading: boolean;
  viewsError: string | null;
  selectedViewId: string;
  onSelectView: (view: EntityView) => void;
  onEditColumns: () => void;
}

/** View picker and a compact column summary that opens the column picker. */
export function ColumnsBar({
  columns,
  fields,
  views,
  viewsLoading,
  viewsError,
  selectedViewId,
  onSelectView,
  onEditColumns,
}: ColumnsBarProps) {
  const columnsId = useId();
  const displayNames = new Map(fields.map((field) => [field.logicalName, field.displayName]));
  const systemViews = views.filter((view) => view.kind === "system");
  const personalViews = views.filter((view) => view.kind === "personal");
  const columnNames = columns.map((column) => displayNames.get(column) ?? column);
  const summary =
    columns.length === 0 ? "All columns" : `${columns.length} column${columns.length === 1 ? "" : "s"}`;
  const summaryTitle = columns.length === 0 ? "The query returns every column" : columnNames.join(", ");

  return (
    <>
      <Field label="View" className="shrink-0 min-w-0" error={viewsError ?? undefined}>
        <div className="flex items-center gap-2 min-w-0">
          <Select
            value={selectedViewId}
            onChange={(event) => {
              const view = views.find((candidate) => candidate.id === event.target.value);
              if (view) onSelectView(view);
            }}
            disabled={viewsLoading || views.length === 0}
            className="w-72 shrink-0 [&>select]:truncate [&>select]:bg-raised"
          >
            <option value="">
              {viewsLoading ? "Loading views…" : views.length === 0 ? "No views" : "— select a view —"}
            </option>
            {systemViews.length > 0 && (
              <optgroup label="System views">
                {systemViews.map((view) => (
                  <option key={view.id} value={view.id}>
                    {view.name}{view.isDefault ? " (default)" : ""}
                  </option>
                ))}
              </optgroup>
            )}
            {personalViews.length > 0 && (
              <optgroup label="My views">
                {personalViews.map((view) => (
                  <option key={view.id} value={view.id}>
                    {view.name}
                  </option>
                ))}
              </optgroup>
            )}
          </Select>
          {viewsLoading && <Spinner size={14} />}
        </div>
      </Field>

      <Field label="Columns" id={columnsId} className="shrink-0 min-w-0">
        <button
          id={columnsId}
          type="button"
          onClick={onEditColumns}
          title={summaryTitle}
          className={cn(
            "w-72 shrink-0 flex items-center gap-2 rounded-sm border border-line bg-raised",
            "pl-2 pr-2 py-1.5 text-sm text-fg text-left",
            "hover:bg-hover focus:outline-none focus:border-focus",
          )}
        >
          <span className="truncate flex-1 min-w-0">{summary}</span>
          <SlidersHorizontal size={14} className="shrink-0 text-fg-muted" aria-hidden="true" />
        </button>
      </Field>
    </>
  );
}
