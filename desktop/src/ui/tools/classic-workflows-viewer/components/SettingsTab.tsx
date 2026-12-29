import type { ReactNode } from "react";
import type { Labels } from "../model/labels";
import { STATUS_LABELS } from "../model/list";
import { MODE_LABELS, runsAsLines, SCOPE_LABELS, startLines } from "../model/settings";
import type { ClassicProcess } from "../model/types";
import { MessageName } from "./MessageName";

function Setting({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="m-0 min-w-0 break-words text-fg">{children}</dd>
    </>
  );
}

const none = <span className="text-fg-muted">None</span>;

function Named({ label, name }: { label: string; name: string }) {
  return (
    <>
      {label}
      {label === name ? null : <span className="ml-2 font-mono text-xs text-fg-muted">{name}</span>}
    </>
  );
}

/** Every setting that applies to the process. One that does not apply is left out, one without a value says None. */
export function SettingsTab({ process, labels }: { process: ClassicProcess; labels: Labels }) {
  const isAction = process.kind === "action";
  const starts = startLines(process);
  const runsAs = runsAsLines(process);
  return (
    <div className="h-full overflow-auto p-3">
      <dl className="m-0 grid grid-cols-[minmax(7rem,max-content)_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
        <Setting label="Description">
          {process.description ? <span className="whitespace-pre-wrap">{process.description}</span> : none}
        </Setting>
        <Setting label="Table">
          {process.table ? <Named label={labels.table(process.table)} name={process.table} /> : none}
        </Setting>
        <Setting label="Status">{STATUS_LABELS[process.status]}</Setting>
        <Setting label="Owner">{process.owner ?? none}</Setting>
        <Setting label="Source">{process.isManaged ? "Managed" : "Custom"}</Setting>
        {isAction ? (
          <>
            <Setting label="Message name">{process.messageName ? <MessageName name={process.messageName} /> : none}</Setting>
            <Setting label="Enable rollback">{process.enableRollback ? "Yes" : "No"}</Setting>
          </>
        ) : (
          <>
            <Setting label="Runs">{MODE_LABELS[process.mode ?? "background"]}</Setting>
            <Setting label="Starts when">
              {starts.length === 0
                ? none
                : starts.map((start) => (
                    <div key={start.text}>
                      {start.text}
                      {start.columns ? (
                        <ul className="m-0 list-none pl-4">
                          {start.columns.map((column) => (
                            <li key={column}>
                              <Named label={labels.column(process.table, column)} name={column} />
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ))}
            </Setting>
            <Setting label="Scope">{process.scope ? SCOPE_LABELS[process.scope] : none}</Setting>
            <Setting label="Runs as">
              {runsAs.length === 0 ? none : runsAs.map((line) => <div key={line}>{line}</div>)}
            </Setting>
          </>
        )}
      </dl>
    </div>
  );
}
