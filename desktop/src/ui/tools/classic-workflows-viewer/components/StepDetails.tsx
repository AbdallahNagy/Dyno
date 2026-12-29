import type { ReactNode } from "react";
import { argumentType } from "../model/settings";
import { emailColumns, unreadLabel } from "../model/steps";
import type { ColumnValue, Reference, Step, StepArgument } from "../model/types";
import { useOutline } from "./outlineContext";
import { MessageBody } from "./MessageBody";
import { RecordView, Unread, ValueView } from "./ValueView";

function Line({ label, name, children }: { label: ReactNode; name?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(8rem,12rem)_minmax(0,1fr)] gap-x-3 py-0.5">
      <dt className="min-w-0 break-words text-fg-muted">
        {label}
        {name && name !== label ? <span className="block font-mono text-xs text-fg-muted">{name}</span> : null}
      </dt>
      <dd className="m-0 min-w-0 break-words text-fg">{children}</dd>
    </div>
  );
}

function Lines({ children }: { children: ReactNode }) {
  return <dl className="m-0">{children}</dl>;
}

/** What a step does its work on and with. */
export function StepDetails({ step }: { step: Step }) {
  const { labels } = useOutline();
  switch (step.type) {
    case "update":
    case "create":
      return <Columns step={step} columns={step.columns ?? []} />;
    case "sendEmail":
      return <Email step={step} />;
    case "assign":
      return (
        <Lines>
          <RecordLine step={step} />
          <Line label="New owner">{step.owner ? <ValueView value={step.owner} step={step} /> : <Unread step={step} />}</Line>
        </Lines>
      );
    case "setState":
      return (
        <Lines>
          <RecordLine step={step} />
          <Line label={labels.column(step.table, "statecode")}>
            {step.state ? (
              <ValueView value={step.state} step={step} column={{ table: step.table, column: "statecode" }} />
            ) : (
              <Unread step={step} />
            )}
          </Line>
          <Line label={labels.column(step.table, "statuscode")}>
            {step.status ? (
              <ValueView value={step.status} step={step} column={{ table: step.table, column: "statuscode" }} />
            ) : (
              <Unread step={step} />
            )}
          </Line>
        </Lines>
      );
    case "childWorkflow":
      return (
        <Lines>
          <RecordLine step={step} />
          <Line label="Workflow">{step.childWorkflow ? <Child child={step.childWorkflow} /> : <Unread step={step} />}</Line>
          {step.inputs?.map((input) => (
            <Line key={input.name} label={input.name}>
              {input.value ? <ValueView value={input.value} step={step} empty="Not set" /> : null}
            </Line>
          ))}
        </Lines>
      );
    case "action":
      return (
        <>
          <Lines>
            <Line label="Message name">
              <span className="font-mono text-xs">{step.messageName ?? <Unread step={step} />}</span>
            </Line>
          </Lines>
          <Arguments step={step} />
        </>
      );
    case "custom":
      return (
        <>
          <Lines>
            <Line label="Activity">
              <span className="font-mono text-xs">{step.activityName}</span>
              <span className="block text-xs text-fg-muted">
                {[step.assemblyName, step.assemblyVersion].filter(Boolean).join(", ")}
              </span>
            </Line>
          </Lines>
          <Arguments step={step} />
        </>
      );
    case "stop":
      return (
        <Lines>
          <Line label="Result">
            {step.stopStatus ? (step.stopStatus === "succeeded" ? "Succeeded" : "Canceled") : <Unread step={step} />}
          </Line>
          <Line label="Message">
            {step.message ? <ValueView value={step.message} step={step} empty="None" /> : <Unread step={step} />}
          </Line>
        </Lines>
      );
    case "setArgument":
      return (
        <Lines>
          <Line label="Name">
            <span className="font-mono text-xs">{step.argumentName}</span>
          </Line>
          <Line label="Value">{step.value ? <ValueView value={step.value} step={step} /> : <Unread step={step} />}</Line>
        </Lines>
      );
    default:
      return step.columns ? <Columns step={step} columns={step.columns} /> : null;
  }
}

/** What could not be read and has no value to mark. Shown while details are closed too. */
export function UnreadParts({ step }: { step: Step }) {
  return (
    <Lines>
      {step.unread?.map((unread, index) => (
        <Line key={index} label={unreadLabel(step, unread)}>
          <Unread step={step} source={unread.text} />
        </Line>
      ))}
    </Lines>
  );
}

function RecordLine({ step }: { step: Step }) {
  return <Line label="Record">{step.record ? <RecordView record={step.record} step={step} /> : <Unread step={step} />}</Line>;
}

function Columns({ step, columns }: { step: Step; columns: ColumnValue[] }) {
  // The title names the table. Which record of that table is only clear for the one the process runs on.
  const other = step.record && step.record.kind !== "primary";
  if (columns.length === 0 && !other && step.unread) return null;
  if (columns.length === 0 && !other) return <p className="text-fg-muted">This step has no settings.</p>;
  return (
    <Lines>
      {other ? <RecordLine step={step} /> : null}
      {columns.map((column, index) => (
        <ColumnLine key={index} step={step} column={column} />
      ))}
    </Lines>
  );
}

function ColumnLine({ step, column, label }: { step: Step; column: ColumnValue; label?: string }) {
  const { labels } = useOutline();
  return (
    <Line label={label ?? labels.column(step.table, column.column)} name={column.column}>
      {step.table === "email" && column.column === "description" ? (
        <MessageBody value={column.value} step={step} />
      ) : (
        <ValueView value={column.value} step={step} column={{ table: step.table, column: column.column }} />
      )}
    </Line>
  );
}

const EMAIL_LABELS: Record<string, string> = {
  from: "From",
  to: "To",
  cc: "Cc",
  bcc: "Bcc",
  regardingobjectid: "Regarding",
  subject: "Subject",
  description: "Body",
};

function Email({ step }: { step: Step }) {
  const columns = emailColumns(step);
  return (
    <Lines>
      {step.template ? (
        <Line label="Template">
          <NamedReference reference={step.template} />
        </Line>
      ) : null}
      {step.record ? (
        <Line label={step.template ? "Record" : "Email"}>
          <RecordView record={step.record} step={step} />
        </Line>
      ) : null}
      {columns.map((column, index) => (
        <ColumnLine key={index} step={step} column={column} label={EMAIL_LABELS[column.column]} />
      ))}
      {columns.length === 0 && !step.template && !step.record && !step.unread ? (
        <p className="text-fg-muted">This step has no settings.</p>
      ) : null}
    </Lines>
  );
}

function NamedReference({ reference }: { reference: Reference }) {
  return (
    <span title={reference.id}>
      {reference.name ?? <span className="font-mono text-xs">{reference.id}</span>}
      {reference.found === false ? <span className="text-warn"> Not found in this environment</span> : null}
    </span>
  );
}

function Child({ child }: { child: Reference }) {
  const { onOpenChild } = useOutline();
  if (child.isSelf) return <span>This workflow</span>;
  if (child.found === false) return <NamedReference reference={child} />;
  return (
    <button type="button" title={child.id} className="text-left text-accent-text hover:underline" onClick={() => onOpenChild(child)}>
      {child.name ?? child.id}
    </button>
  );
}

function Arguments({ step }: { step: Step }) {
  return (
    <>
      <ArgumentGroup title="Inputs" items={step.inputs ?? []} step={step} />
      <ArgumentGroup title="Outputs" items={step.outputs ?? []} step={step} />
    </>
  );
}

function ArgumentGroup({ title, items, step }: { title: string; items: StepArgument[]; step: Step }) {
  return (
    <div className="mt-1.5">
      <p className="text-xs font-medium text-fg-muted">{title}</p>
      {items.length === 0 ? (
        <p className="text-fg-muted">None</p>
      ) : (
        <Lines>
          {items.map((item) => (
            <Line key={item.name} label={item.name}>
              {item.value ? (
                <ValueView value={item.value} step={step} empty="Not set" />
              ) : (
                // The value of an output exists only when the process runs.
                <span className="text-fg-muted">{item.type ? argumentType(item.type) : "Set when the step runs"}</span>
              )}
            </Line>
          ))}
        </Lines>
      )}
    </div>
  );
}
