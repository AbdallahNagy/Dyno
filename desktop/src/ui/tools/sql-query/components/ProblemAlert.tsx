import { Alert, Button } from "../../../shared/ui";
import type { SqlProblem } from "../model/types";

interface ProblemAlertProps {
  problem: SqlProblem;
  onGoToLine: (line: number) => void;
  onTryAgain: () => void;
}

export function ProblemAlert({ problem, onGoToLine, onTryAgain }: ProblemAlertProps) {
  const { code, message, line } = problem;
  if (code === "notAllowed") {
    return (
      <Alert tone="warn" title="SQL Query only reads data">
        {message}
      </Alert>
    );
  }

  if (code === "connection") {
    return (
      <Alert tone="danger" action={<Button variant="secondary" size="sm" onClick={onTryAgain}>Try again</Button>}>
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
