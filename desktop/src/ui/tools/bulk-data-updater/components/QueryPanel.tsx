import { useRef, type ChangeEvent } from "react";
import { FolderOpen } from "lucide-react";
import { Alert, Button, CodeEditor, Combobox, Field, Toolbar, type ComboboxOption } from "../../../shared/ui";

export function QueryPanel({
  tableOptions,
  tablesLoading,
  table,
  onTableChange,
  viewOptions,
  viewsLoading,
  view,
  onViewChange,
  metadataError,
  onRetryMetadata,
  fetchXml,
  onFetchXmlChange,
  onOpenFile,
  canLoad,
  onLoad,
  disabled,
}: {
  tableOptions: ComboboxOption[];
  tablesLoading: boolean;
  table: string;
  onTableChange: (value: string) => void;
  viewOptions: ComboboxOption[];
  viewsLoading: boolean;
  view: string;
  onViewChange: (value: string) => void;
  metadataError: string | null;
  onRetryMetadata: () => void;
  fetchXml: string;
  onFetchXmlChange: (value: string) => void;
  onOpenFile: (text: string) => void;
  canLoad: boolean;
  onLoad: () => void;
  disabled: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);

  const readFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    void file.text().then(onOpenFile);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas">
      <div className="shrink-0 border-b border-line bg-surface px-3 py-1.5">
        <h2 className="text-xs font-medium text-fg-muted">Query</h2>
      </div>
      <Toolbar
        aria-label="Query"
        className="items-end"
        end={
          <>
            <Button
              variant="ghost"
              disabled={disabled}
              onClick={() => fileRef.current?.click()}
            >
              <FolderOpen size={14} aria-hidden="true" />
              Open file
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".xml,.fetchxml,text/xml"
              className="hidden"
              aria-label="FetchXML file"
              onChange={readFile}
            />
            <Button variant="primary" disabled={!canLoad || disabled} onClick={onLoad}>
              Load records
            </Button>
          </>
        }
      >
        <Field label="Table" className="min-w-0 flex-1">
          <Combobox
            value={table}
            options={tableOptions}
            onChange={onTableChange}
            placeholder={tablesLoading ? "Loading…" : "Select a table"}
            disabled={tablesLoading || disabled}
          />
        </Field>
        <Field label="View" className="min-w-0 flex-1">
          <Combobox
            value={view}
            options={viewOptions}
            onChange={onViewChange}
            placeholder={viewsLoading ? "Loading…" : "Select a view"}
            disabled={!table || viewsLoading || disabled}
            emptyMessage="No views for this table. Paste FetchXML instead."
          />
        </Field>
      </Toolbar>
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        {metadataError ? (
          <Alert
            tone="danger"
            action={
              <Button variant="secondary" size="sm" onClick={onRetryMetadata}>
                Retry
              </Button>
            }
          >
            {metadataError}
          </Alert>
        ) : null}
        <CodeEditor
          aria-label="FetchXML"
          value={fetchXml}
          onChange={disabled ? undefined : onFetchXmlChange}
          onSubmit={canLoad && !disabled ? onLoad : undefined}
          readOnly={disabled}
          className="min-h-24 flex-1"
        />
      </div>
    </div>
  );
}
