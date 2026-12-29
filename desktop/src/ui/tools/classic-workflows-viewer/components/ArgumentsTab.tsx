import { Alert, Button, DataTable, EmptyState } from "../../../shared/ui";
import { argumentType } from "../model/settings";
import type { ActionArgument, ProcessResponse } from "../model/types";

const columns = [
  { key: "name", header: "Name", render: (row: ActionArgument) => <span className="font-mono">{row.isTarget ? "Target" : row.name}</span> },
  { key: "type", header: "Type", render: (row: ActionArgument) => argumentType(row.type, row.table) },
  { key: "required", header: "Required", render: (row: ActionArgument) => (row.required ? "Yes" : "No") },
  {
    key: "description",
    header: "Description",
    render: (row: ActionArgument) => (
      <>
        {row.isTarget ? <span className="block text-fg-muted">The record the action is called on</span> : null}
        {row.description}
      </>
    ),
  },
];

export function ArgumentsTab({ data, onShowDefinition }: { data: ProcessResponse; onShowDefinition: () => void }) {
  if (data.definition === "missing") return <EmptyState title="Dataverse returned no definition for this process" />;
  // The arguments are in the definition. Without it, saying there are none would be a guess.
  if (data.definition === "unreadable" && data.arguments.length === 0) {
    return (
      <Alert
        tone="warn"
        className="m-3"
        title="Dyno could not read the arguments of this action."
        action={
          <Button variant="secondary" size="sm" onClick={onShowDefinition}>
            Show definition
          </Button>
        }
      >
        {data.problem}
      </Alert>
    );
  }

  return (
    <div className="flex h-full flex-col gap-4 overflow-auto p-3 text-sm">
      <ArgumentTable title="Input arguments" direction="input" data={data} empty="This action has no input arguments." />
      <ArgumentTable title="Output arguments" direction="output" data={data} empty="This action has no output arguments." />
    </div>
  );
}

function ArgumentTable({ title, direction, data, empty }: { title: string; direction: ActionArgument["direction"]; data: ProcessResponse; empty: string }) {
  const rows = data.arguments.filter((argument) => argument.direction === direction);
  return (
    <section className="shrink-0">
      <h3 className="mb-1.5 text-sm font-medium text-fg-strong">{title}</h3>
      <DataTable columns={columns} rows={rows} getRowKey={(row) => row.name} emptyMessage={empty} />
    </section>
  );
}
