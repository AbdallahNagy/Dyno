import { useId, useState, type FormEvent } from "react";
import type { ConnectionInfo } from "../../../shared/connections";
import { Alert, Button, Input, Modal } from "../../../shared/ui";
import { problemOf } from "../model/problem";
import { commandText, tableText } from "../model/text";
import type { SqlConfirmation, SqlOperation } from "../model/types";

/** Measured on Dataverse Online, on a table without plug-ins. Plug-ins make it slower. */
const ROWS_PER_MINUTE: Record<SqlOperation, number> = { INSERT: 500, UPDATE: 500, DELETE: 200 };

const VERBS: Record<SqlOperation, string> = { INSERT: "creates", UPDATE: "changes", DELETE: "deletes" };

function effectsText(operations: SqlOperation[]): string {
  const [first, ...rest] = operations;
  const verb = rest.every((operation) => operation === first) ? VERBS[first] : "changes";
  return [
    `Dyno ${verb} the rows one by one, with your permissions. Plug-ins, workflows and flows run for each row.`,
    ...(operations.includes("DELETE") ? ["Deleting a record can also delete records related to it."] : []),
    ...(operations.some((operation) => operation !== "INSERT") ? ["There is no undo."] : []),
  ].join(" ");
}

interface ConfirmChangeModalProps {
  question: SqlConfirmation;
  connection: ConnectionInfo | null;
  onAnswer: (allow: boolean) => Promise<void>;
}

/** Asks once whether a query may change data. Everything but the button that names the change means no. */
export function ConfirmChangeModal({ question, connection, onAnswer }: ConfirmChangeModalProps) {
  const fieldId = useId();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const kind = connection?.environmentKind ?? "other";
  const strict = kind === "production" || kind === "other";
  const matches = !strict || typed.replace(/[\s,.]/g, "") === String(question.rows);
  const { others, canRepeat } = question;
  // The rows of what comes after the first change are not known yet.
  const several = others.length > 0 || canRepeat;
  const command = several ? "Run all changes" : commandText(question);
  const operations = [question.operation, ...others.map(({ operation }) => operation)];
  const minutes = Math.ceil(question.rows / ROWS_PER_MINUTE[question.operation]);

  const answer = async (allow: boolean) => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await onAnswer(allow);
    } catch (error) {
      setFailure(`Your answer may not have arrived. Try again. ${problemOf(error).message}`);
    }
    setBusy(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (matches) void answer(true);
  };

  return (
    <Modal open title={several ? "Run all changes in this query?" : `${command}?`} onClose={() => void answer(false)} widthClass="max-w-lg">
      <form className="flex flex-col gap-4" onSubmit={submit}>
        {kind === "production" ? <Alert tone="warn">This is a production environment.</Alert> : null}
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          <Row label="Environment" value={connection?.displayName ?? hostOf(question.environmentUrl)} detail={connection ? hostOf(question.environmentUrl) : null} />
          {several ? (
            <Row label="First change" value={commandText(question)} detail={`${tableText(question)}${question.line ? `, line ${question.line}` : ""}`} />
          ) : (
            <>
              <Row label="Table" value={tableText(question)} />
              <Row label="Rows" value={question.rows.toLocaleString("en-US")} />
              {question.line ? <Row label="Line" value={String(question.line)} /> : null}
            </>
          )}
          {others.map(({ operation, table, statements }, index) => (
            <Row key={`${operation} ${table}`} label={index === 0 ? "Other changes" : ""} value={`${operation} on ${table}`} detail={statements > 1 ? `${statements.toLocaleString("en-US")} statements` : null} />
          ))}
        </dl>
        {several ? (
          <p className="text-sm text-fg">
            {canRepeat ? "This query has a loop, so a change can run more than once. " : null}
            Dyno does not ask again during this run. How many rows the later changes cover is only known when they run.
          </p>
        ) : null}
        <p className="text-sm text-fg">
          {effectsText(operations)}
          {minutes > 1 ? ` ${several ? "The first change" : "This"} takes about ${minutes} minutes, or longer when plug-ins run. You can stop it at any time.` : null}
        </p>
        {strict ? (
          <div className="flex flex-col gap-1">
            <label htmlFor={fieldId} className="text-sm text-fg-strong">{several ? "Type the number of rows of the first change to confirm" : "Type the number of rows to confirm"}</label>
            <Input
              id={fieldId}
              className="w-40"
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
        ) : null}
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <div className="flex justify-end gap-2">
          {/* Focused, because the Enter key that ran the query must not also answer this. */}
          <Button variant="secondary" autoFocus={!strict} disabled={busy} onClick={() => void answer(false)}>Cancel</Button>
          <Button type="submit" variant={operations.includes("DELETE") ? "danger" : "primary"} disabled={busy || !matches}>{command}</Button>
        </div>
      </form>
    </Modal>
  );
}

function hostOf(url: string): string {
  try {
    const { host, pathname } = new URL(url);
    // On-premises, the organization is part of the path.
    return host + pathname.replace(/\/$/, "");
  } catch {
    return url;
  }
}

function Row({ label, value, detail = null }: { label: string; value: string; detail?: string | null }) {
  return (
    <>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="min-w-0 break-words text-fg-strong">
        {value}
        {detail ? <span className="block text-xs text-fg-muted">{detail}</span> : null}
      </dd>
    </>
  );
}
