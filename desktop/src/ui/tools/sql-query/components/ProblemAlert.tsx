import { Alert, Button } from "../../../shared/ui";
import type { SqlProblem } from "../model/types";

interface ProblemAlertProps {
  problem: SqlProblem;
  onGoToLine: (line: number) => void;
  /** Null when the same SQL should not simply run again. */
  onTryAgain: (() => void) | null;
  /** Null when changes are allowed, or cannot be allowed here. */
  onAllowChanges?: (() => void) | null;
}

export function ProblemAlert({ problem, onGoToLine, onTryAgain, onAllowChanges = null }: ProblemAlertProps) {
  const { code, message, line } = problem;
  if (code === "changesOff") {
    return onAllowChanges ? (
      <Alert
        tone="warn"
        title="This query changes data"
        action={<Button variant="secondary" size="sm" onClick={onAllowChanges}>Allow changes</Button>}
      >
        {message} Allow changes to execute it. Dyno then asks once each time you execute it, before it changes anything.
      </Alert>
    ) : (
      <Alert>Changes are allowed now. Execute the query again.</Alert>
    );
  }

  if (code === "notAllowed") {
    return (
      <Alert tone="warn" title="SQL Query does not run this">
        {message}
      </Alert>
    );
  }

  if (code === "connection") {
    return (
      <Alert tone="danger" action={onTryAgain ? <Button variant="secondary" size="sm" onClick={onTryAgain}>Try again</Button> : undefined}>
        {message}
      </Alert>
    );
  }

  return (
    <Alert
      tone="danger"
      title={line ? `Line ${line}` : undefined}
      action={line ? <Button variant="secondary" size="sm" onClick={() => onGoToLine(line)}>Go to line {line}</Button> : undefined}
    >
      <span className="whitespace-pre-wrap">{message}</span>
    </Alert>
  );
}
