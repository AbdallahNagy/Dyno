import { useState } from "react";
import { Alert, Button, CodeEditor, EmptyState, Select, Spinner, useToast } from "../../../shared/ui";
import type { SqlProblem, SqlToFetchXml } from "../model/types";
import { ProblemAlert } from "./ProblemAlert";

export interface Conversion {
  /** The whole editor when it was converted, to notice later changes. */
  editorText: string;
  pending: boolean;
  result: SqlToFetchXml | null;
  problem: SqlProblem | null;
}

interface FetchXmlTabProps {
  conversion: Conversion | null;
  changed: boolean;
  onUpdate: () => void;
  onGoToLine: (line: number) => void;
}

export function FetchXmlTab({ conversion, changed, onUpdate, onGoToLine }: FetchXmlTabProps) {
  if (!conversion) {
    return <EmptyState title="No FetchXML yet" description="Choose Convert, then SQL to FetchXML. It does not execute the query." />;
  }

  if (conversion.pending) {
    return (
      <div role="status" className="flex h-full items-center justify-center gap-2 p-8 text-sm text-fg-muted">
        <Spinner size={14} />
        Converting…
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2">
      {changed ? (
        <div className="flex shrink-0 items-center gap-2 text-xs text-fg-muted">
          The SQL has changed.
          <Button variant="ghost" size="sm" onClick={onUpdate}>
            Update
          </Button>
        </div>
      ) : null}
      {conversion.problem ? (
        <ProblemAlert problem={conversion.problem} onGoToLine={onGoToLine} onTryAgain={onUpdate} />
      ) : null}
      {conversion.result ? <Queries result={conversion.result} /> : null}
    </div>
  );
}

function Queries({ result: { queries, complete } }: { result: SqlToFetchXml }) {
  const { showToast } = useToast();
  const [chosen, setChosen] = useState(0);
  const query = queries[chosen];
  if (!query) {
    return <EmptyState title="This SQL needs no FetchXML" description="It does not read records from a table." />;
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(query.fetchXml);
      showToast("Copied the FetchXML.", "success");
    } catch {
      showToast("The FetchXML could not be copied.", "error");
    }
  };

  return (
    <>
      {complete ? null : (
        <Alert tone="warn" className="shrink-0">
          This FetchXML covers only part of the query. Dyno does the rest after the records arrive, so running it
          elsewhere gives different results.
        </Alert>
      )}
      <div className="flex shrink-0 items-center gap-2">
        {queries.length > 1 ? (
          <Select
            aria-label="FetchXML query"
            className="w-56"
            value={chosen}
            onChange={(event) => setChosen(Number(event.target.value))}
          >
            {queries.map((item, index) => (
              <option key={index} value={index}>
                {`${index + 1} of ${queries.length} (${item.table})`}
              </option>
            ))}
          </Select>
        ) : null}
        <Button variant="ghost" size="sm" className="ml-auto" onClick={() => void copy()}>
          Copy
        </Button>
      </div>
      <CodeEditor aria-label="FetchXML" value={query.fetchXml} readOnly folding className="min-h-0 flex-1" />
    </>
  );
}
