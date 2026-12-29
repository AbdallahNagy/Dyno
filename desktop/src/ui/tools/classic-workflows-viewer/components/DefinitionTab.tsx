import { useEffect, useMemo, useState } from "react";
import { Copy } from "lucide-react";
import { Alert, Button, CodeEditor, EmptyState, Spinner, useToast, type CodeEditorHandle } from "../../../shared/ui";
import { useDefinition } from "../api/classicWorkflowsApi";
import { toClassicWorkflowsError } from "../model/apiError";
import { layOutDefinition } from "../model/definition";
import type { DefinitionPosition } from "../model/types";

interface DefinitionTabProps {
  connectionId: string;
  processId: string;
  /** Where to open the definition, or null for the top. */
  target: DefinitionPosition | null;
}

/** The raw definition. It is read only when someone opens this tab, because it can be very large. */
export function DefinitionTab({ connectionId, processId, target }: DefinitionTabProps) {
  const { showToast } = useToast();
  const query = useDefinition(connectionId, processId);
  const xaml = query.data?.xaml;
  const definition = useMemo(() => (xaml ? layOutDefinition(xaml) : null), [xaml]);
  // In state, because the editor loads on first use and is there some time after this tab.
  const [editor, setEditor] = useState<CodeEditorHandle | null>(null);
  const line = definition && target ? definition.lineOf(target) : null;

  useEffect(() => {
    if (editor && line) editor.goToLine(line);
  }, [editor, line]);

  if (query.isPending) {
    return (
      <div role="status" aria-label="Loading the definition" className="p-3">
        <Spinner />
      </div>
    );
  }

  if (!definition || !xaml) {
    return query.isError ? (
      <Alert
        tone="danger"
        className="m-3"
        action={
          <Button variant="secondary" size="sm" onClick={() => void query.refetch()}>
            Try again
          </Button>
        }
      >
        {toClassicWorkflowsError(query.error)}
      </Alert>
    ) : (
      <EmptyState title="Dataverse returned no definition for this process" />
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(xaml);
      showToast("Definition copied.", "success");
    } catch {
      showToast("The definition could not be copied.", "error");
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-3 px-3 py-1.5">
        <Button variant="ghost" size="sm" onClick={() => void copy()}>
          <Copy size={14} aria-hidden="true" />
          Copy
        </Button>
        {definition.changed ? (
          <span className="text-xs text-fg-muted">Shown with one element per line. Copy gives the original text.</span>
        ) : null}
      </div>
      <CodeEditor
        ref={setEditor}
        value={definition.text}
        readOnly
        lineNumbers
        folding
        aria-label="Raw definition"
        className="min-h-0 flex-1"
      />
    </div>
  );
}
