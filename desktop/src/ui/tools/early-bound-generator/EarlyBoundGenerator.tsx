import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Group, Panel, Separator } from "react-resizable-panels";
import { FolderCode } from "lucide-react";
import { desktopBridge } from "../../platform/desktopBridge";
import { useTabConnection } from "../../shared/connections";
import { useToolStatus } from "../../shared/status";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Field,
  Input,
  SearchInput,
  Select,
  Spinner,
  ToastProvider,
  ToolSurface,
  Tooltip,
  useToast,
} from "../../shared/ui";
import { generateFiles, scanFolder, useTables } from "./api/earlyBoundApi";
import { toEarlyBoundError } from "./model/apiError";
import type { FileStatus, GenerateRequest, GenerateResponse, Project, TableSummary } from "./model/types";
import {
  DEFAULT_NAMESPACE,
  filesByTable,
  filterTables,
  findProject,
  folderName,
  isValidNamespace,
  loadProjects,
  matchTables,
  planFiles,
  rememberProject,
  saveProjects,
  setSelection,
} from "./model/view";

const noEnvironmentMessage = "Right-click this tab and choose Change connection.";

const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? "" : "s"}`;

const statusLabels: Record<FileStatus, { text: string; tone: "ok" | "accent" | "neutral" }> = {
  created: { text: "New", tone: "ok" },
  updated: { text: "Updated", tone: "accent" },
  unchanged: { text: "No changes", tone: "neutral" },
};

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export default function EarlyBoundGenerator() {
  return (
    <ToastProvider>
      <EarlyBoundGeneratorPage />
    </ToastProvider>
  );
}

function EarlyBoundGeneratorPage() {
  const { connectionId } = useTabConnection();
  const connection = connectionId || null;
  const { showToast } = useToast();
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [namespace, setNamespace] = useState(DEFAULT_NAMESPACE);
  const [folder, setFolder] = useState<string | null>(null);
  const [inFolder, setInFolder] = useState<Map<string, string>>(() => new Map());
  const [projects, setProjects] = useState<Project[]>(() => {
    const storage = browserStorage();
    return storage ? loadProjects(storage) : [];
  });
  const [result, setResult] = useState<GenerateResponse | null>(null);

  // Reset during render, so a new connection never renders with the previous project.
  const [stateConnection, setStateConnection] = useState(connection);
  if (stateConnection !== connection) {
    setStateConnection(connection);
    setFilter("");
    setSelected(new Set());
    setFolder(null);
    setInFolder(new Map());
    setResult(null);
  }

  const tablesQuery = useTables(connection);
  const tables = useMemo(() => tablesQuery.data?.tables ?? [], [tablesQuery.data]);
  const visible = useMemo(() => filterTables(tables, filter), [tables, filter]);

  const remember = (project: Project) => {
    const next = rememberProject(projects, project);
    setProjects(next);
    const storage = browserStorage();
    if (storage) saveProjects(storage, next);
  };

  const open = useMutation({
    mutationFn: (path: string) => scanFolder(connection ?? "", path),
    onSuccess: (scan) => {
      const nextNamespace = scan.namespace ?? findProject(projects, scan.folder)?.namespace ?? namespace;
      const { found, missing } = matchTables(
        tables,
        scan.files.map((file) => file.table),
      );
      setFolder(scan.folder);
      setInFolder(filesByTable(scan.files));
      setNamespace(nextNamespace);
      setSelected(new Set(found));
      setResult(null);
      remember({ folder: scan.folder, namespace: nextNamespace });
      if (missing.length > 0) {
        showToast(`In the folder but not in this environment, left alone: ${missing.join(", ")}`, "warning");
      }
    },
    onError: (error) => showToast(toEarlyBoundError(error), "error"),
  });

  const generate = useMutation({
    mutationFn: (request: GenerateRequest) => generateFiles(connection ?? "", request),
    onSuccess: (data, request) => {
      setResult(data);
      setInFolder((current) => {
        const next = new Map(current);
        for (const file of data.files) next.set(file.table, file.fileName);
        return next;
      });
      remember({ folder: data.folder, namespace: request.namespace });
      if (data.missingTables.length > 0) {
        showToast(`Not in this environment, left out: ${data.missingTables.join(", ")}`, "warning");
      }
    },
    onError: (error) => showToast(toEarlyBoundError(error), "error"),
  });

  const chooseFolder = async () => {
    try {
      const path = await desktopBridge.chooseFolder("Choose the folder for the generated files");
      if (path) open.mutate(path);
    } catch {
      showToast("Could not open the folder picker.", "error");
    }
  };

  const namespaceValid = isValidNamespace(namespace);
  const tablesReady = !!connection && tablesQuery.isSuccess && !tablesQuery.isFetching;
  const busy = open.isPending || generate.isPending;
  const canGenerate = tablesReady && !!folder && selected.size > 0 && namespaceValid && !busy;
  const generateHint = !connection
    ? noEnvironmentMessage
    : !folder
      ? "Choose an output folder first."
      : selected.size === 0
        ? "Tick at least one table."
        : !namespaceValid
          ? "Fix the namespace first."
          : "Write one C# file per ticked table into the output folder.";
  const plan = planFiles(selected, inFolder);
  const planText = [
    plan.created > 0 ? `${count(plan.created, "new file")}` : "",
    plan.regenerated > 0 ? `${plan.regenerated} regenerated` : "",
  ]
    .filter(Boolean)
    .join(", ");

  const status = useMemo(() => {
    if (!connection) return "No environment selected";
    if (tablesQuery.isFetching) return "Loading tables…";
    if (tablesQuery.isError) return "Could not load tables";
    if (open.isPending) return "Reading the folder…";
    if (generate.isPending) return `Generating ${count(selected.size, "table")}…`;
    if (!folder) return "Choose an output folder";
    if (result) return `Generated ${count(result.files.length, "file")}`;
    return `${selected.size} of ${tables.length} tables selected`;
  }, [
    connection,
    folder,
    generate.isPending,
    open.isPending,
    result,
    selected.size,
    tables.length,
    tablesQuery.isError,
    tablesQuery.isFetching,
  ]);
  useToolStatus(status);

  return (
    <ToolSurface
      bleed
      toolbar={
        <div
          role="toolbar"
          aria-label="Early Bound Generator actions"
          className="flex flex-wrap items-start gap-x-4 gap-y-2 border-b border-line bg-surface px-3 py-2"
        >
          <Field
            label="Output folder"
            help="The folder in your source code where the generated C# files go, one file per table. Dyno ticks the tables that already have a file there, so next time you only pick the folder and choose Generate. Files are never deleted, and files Dyno did not write are never overwritten."
            className="w-[30rem] max-w-full"
          >
            <div className="flex gap-2">
              <Select
                className="min-w-0 flex-1"
                value={folder ?? ""}
                disabled={!tablesReady || busy}
                title={folder ?? undefined}
                onChange={(event) => {
                  if (event.target.value) open.mutate(event.target.value);
                }}
              >
                {!folder && <option value="">Choose where the generated files go</option>}
                {folder && !findProject(projects, folder) && <option value={folder}>{folderName(folder)}</option>}
                {projects.map((project) => (
                  <option key={project.folder} value={project.folder} title={project.folder}>
                    {folderName(project.folder)} ({project.folder})
                  </option>
                ))}
              </Select>
              <Button
                type="button"
                variant="secondary"
                aria-label="Browse for an output folder"
                disabled={!tablesReady || busy}
                onClick={() => void chooseFolder()}
              >
                Browse…
              </Button>
            </div>
          </Field>
          <Field
            label="Namespace"
            help="The C# namespace of the generated classes, for example Contoso.Model. When the folder already has generated files, Dyno fills in the namespace most of them use."
            className="w-72 max-w-full"
            error={namespaceValid ? undefined : "Use a C# namespace, for example Contoso.Model."}
          >
            <Input
              value={namespace}
              onChange={(event) => setNamespace(event.target.value)}
              disabled={!connection}
              spellCheck={false}
            />
          </Field>
          {/* Spacer label keeps the action level with the inputs, not their labels. */}
          <div className="ml-auto flex flex-col gap-1">
            <span aria-hidden="true" className="text-xs">
              &nbsp;
            </span>
            <div className="flex items-center gap-3">
              {folder && planText && (
                <span className="text-xs text-fg-muted" aria-label="Generate plan">
                  {planText}
                </span>
              )}
              <Tooltip content={generateHint} side="bottom">
                <span tabIndex={canGenerate ? undefined : 0} className="inline-flex">
                  <Button
                    type="button"
                    disabled={!canGenerate}
                    onClick={() =>
                      folder && generate.mutate({ folder, namespace: namespace.trim(), tables: [...selected].sort() })
                    }
                  >
                    {generate.isPending ? "Generating…" : "Generate"}
                  </Button>
                </span>
              </Tooltip>
            </div>
          </div>
        </div>
      }
    >
      <Group orientation="horizontal" className="flex min-h-0 flex-1">
        <Panel defaultSize="40%" minSize="20%" className="flex min-h-0 min-w-0 flex-col bg-surface">
          <TablesPane
            hasConnection={!!connection}
            loading={tablesQuery.isFetching}
            errorText={tablesQuery.isError ? toEarlyBoundError(tablesQuery.error) : null}
            tables={tables}
            visible={visible}
            filter={filter}
            onFilterChange={setFilter}
            selected={selected}
            inFolder={inFolder}
            onToggle={(name, checked) => setSelected((current) => setSelection(current, [name], checked))}
            onClear={() => setSelected(new Set())}
            onRefresh={() => void tablesQuery.refetch()}
          />
        </Panel>
        <Separator
          aria-label="Resize panes"
          className="w-1 cursor-col-resize bg-raised hover:bg-accent active:bg-accent"
        />
        <Panel minSize="30%" className="flex min-h-0 min-w-0 flex-col bg-surface">
          {result ? (
            <ResultPane result={result} />
          ) : (
            <EmptyState
              icon={FolderCode}
              title={folder ? `Output folder: ${folderName(folder)}` : "No output folder"}
              description={
                folder
                  ? "Tables that already have a file in this folder are ticked. Tick more tables if you need them, then choose Generate. Each table gets its own C# file of logical names and choice values. Existing files are regenerated; files are never deleted."
                  : "Choose Browse… and pick the folder in your source code where the generated files go. Dyno reads which tables it already has, so next time you only pick the folder and choose Generate."
              }
              className="flex-1"
            />
          )}
        </Panel>
      </Group>
    </ToolSurface>
  );
}

function ResultPane({ result }: { result: GenerateResponse }) {
  const changed = result.files.filter((file) => file.status !== "unchanged").length;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-line p-3">
        <p className="text-fg">
          {changed === 0 ? "Every file was already up to date." : `${count(changed, "file")} written.`}
        </p>
        <p className="truncate font-mono text-xs text-fg-muted" title={result.folder}>
          {result.folder}
        </p>
      </div>
      <ul aria-label="Generated files" className="min-h-0 flex-1 overflow-auto">
        {result.files.map((file) => (
          <li key={file.table} className="flex items-center gap-2 px-3 py-1.5">
            <span className="min-w-0 flex-1 truncate font-mono text-fg">{file.fileName}</span>
            <span className="truncate font-mono text-xs text-fg-muted">{file.table}</span>
            <Badge tone={statusLabels[file.status].tone}>{statusLabels[file.status].text}</Badge>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TablesPane({
  hasConnection,
  loading,
  errorText,
  tables,
  visible,
  filter,
  onFilterChange,
  selected,
  inFolder,
  onToggle,
  onClear,
  onRefresh,
}: {
  hasConnection: boolean;
  loading: boolean;
  errorText: string | null;
  tables: TableSummary[];
  visible: TableSummary[];
  filter: string;
  onFilterChange: (value: string) => void;
  selected: ReadonlySet<string>;
  inFolder: ReadonlyMap<string, string>;
  onToggle: (logicalName: string, checked: boolean) => void;
  onClear: () => void;
  onRefresh: () => void;
}) {
  if (!hasConnection) {
    return <p className="p-3 text-fg-muted">{noEnvironmentMessage}</p>;
  }

  return (
    <>
      <div className="flex shrink-0 flex-col gap-2 border-b border-line p-3">
        <SearchInput value={filter} onChange={onFilterChange} placeholder="Filter tables" />
        <div className="flex items-center gap-2">
          <span className="flex-1 text-xs text-fg-muted">
            {selected.size} of {tables.length} selected
          </span>
          <Button type="button" variant="ghost" size="sm" disabled={selected.size === 0} onClick={onClear}>
            Clear
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={loading} onClick={onRefresh}>
            Refresh
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {loading ? (
          <div role="status" aria-label="Loading tables" className="p-3">
            <Spinner />
          </div>
        ) : errorText ? (
          <Alert
            tone="danger"
            className="m-3"
            action={
              <Button type="button" variant="secondary" onClick={onRefresh}>
                Retry
              </Button>
            }
          >
            {errorText}
          </Alert>
        ) : visible.length === 0 ? (
          <p className="p-3 text-fg-muted">
            {tables.length === 0 ? "No tables in this environment." : "No tables match this filter."}
          </p>
        ) : (
          <ul aria-label="Tables">
            {visible.map((table) => {
              const fileName = inFolder.get(table.logicalName);
              return (
                <li key={table.logicalName}>
                  <label className="flex cursor-pointer items-center gap-2 px-3 py-1.5 hover:bg-hover">
                    <Checkbox
                      checked={selected.has(table.logicalName)}
                      onChange={(checked) => onToggle(table.logicalName, checked)}
                      aria-label={table.displayName}
                    />
                    <span className="min-w-0 flex-1 truncate text-fg">{table.displayName}</span>
                    {fileName && (
                      <span title={fileName}>
                        <Badge>In folder</Badge>
                      </span>
                    )}
                    <span className="truncate font-mono text-xs text-fg-muted">{table.logicalName}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
