import { useMemo, useRef, useState, type RefObject } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Alert, Badge, Button, EmptyState, Spinner, Tabs } from "../../../shared/ui";
import type { EntityInfo } from "../../../shared/contracts/dataverse";
import { useLabels } from "../api/classicWorkflowsApi";
import { isGone, toClassicWorkflowsError } from "../model/apiError";
import type { Labels } from "../model/labels";
import { KIND_LABELS } from "../model/list";
import { runSentence } from "../model/settings";
import { tablesIn } from "../model/steps";
import type { ClassicProcess, DefinitionPosition, ProcessResponse, Reference, Step } from "../model/types";
import { ArgumentsTab } from "./ArgumentsTab";
import { DefinitionTab } from "./DefinitionTab";
import { MessageName } from "./MessageName";
import { OutlineContext, type Outline } from "./outlineContext";
import { StatusBadge } from "./ProcessList";
import { SettingsTab } from "./SettingsTab";
import { StepsTab, type StepsView } from "./StepsTab";

const NO_STEPS: Step[] = [];

interface ProcessViewProps {
  connectionId: string;
  processId: string;
  /** The process as the list or a link knows it, shown until the whole one is there. */
  known: ClassicProcess | null;
  name: string;
  query: UseQueryResult<ProcessResponse>;
  tables: EntityInfo[] | undefined;
  backTo: string | null;
  onBack: () => void;
  onOpenChild: (child: Reference) => void;
  scrollTop: RefObject<number>;
  showDetails: boolean;
  onShowDetailsChange: (showDetails: boolean) => void;
}

/** The open process. The page gives it a key, so that nothing of one process shows under the name of another. */
export function ProcessView({
  connectionId,
  processId,
  known,
  name,
  query,
  tables,
  backTo,
  onBack,
  onOpenChild,
  scrollTop,
  showDetails,
  onShowDetailsChange,
}: ProcessViewProps) {
  const { data } = query;
  const process = data?.process ?? known;
  const [tab, setTab] = useState("steps");
  const [target, setTarget] = useState<DefinitionPosition | null>(null);
  const [changed, setChanged] = useState<StepsView["changed"]>(() => new Map());
  const names = useMemo(() => tablesIn(data?.steps ?? NO_STEPS, process?.table), [data?.steps, process?.table]);
  const labels = useLabels(connectionId, tables, names);

  const showDefinition = (step?: Step) => {
    setTarget(step?.line ? { line: step.line, position: step.position ?? 1 } : null);
    setTab("definition");
  };
  // Handlers go through a ref, so that a new one does not render every step again.
  const handlers = useRef({ showDefinition, onOpenChild });
  handlers.current = { showDefinition, onOpenChild };
  const outline = useMemo<Outline>(
    () => ({
      labels,
      primaryTable: process?.table,
      onShowDefinition: (step) => handlers.current.showDefinition(step),
      onOpenChild: (child) => handlers.current.onOpenChild(child),
    }),
    [labels, process?.table],
  );

  const back = backTo ? (
    <Button variant="ghost" size="sm" className="mb-1 max-w-full self-start" onClick={onBack}>
      <ArrowLeft size={14} className="shrink-0" aria-hidden="true" />
      <span className="truncate" title={backTo}>
        Back to {backTo}
      </span>
    </Button>
  ) : null;

  if (query.isError && isGone(query.error)) {
    return (
      <div className="flex h-full min-h-0 flex-col p-3">
        {back}
        <EmptyState title="This process no longer exists" />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex max-h-[45%] shrink-0 flex-col gap-1 overflow-y-auto px-3 pb-2 pt-3">
        {back}
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="min-w-0 break-words text-base font-semibold text-fg-strong">{process?.name ?? name}</h2>
          {process ? (
            <>
              <Badge>{KIND_LABELS[process.kind]}</Badge>
              <StatusBadge status={process.status} />
              {process.isManaged ? <Badge>Managed</Badge> : null}
            </>
          ) : null}
        </div>
        {process ? <Sentence process={process} labels={labels} /> : null}
      </header>
      {query.isError ? (
        <Alert
          tone="danger"
          className="mx-3 mb-2"
          action={
            <Button variant="secondary" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
              Try again
            </Button>
          }
        >
          {toClassicWorkflowsError(query.error)}
        </Alert>
      ) : null}
      {data ? (
        <OutlineContext.Provider value={outline}>
          <Tabs
            aria-label="Process details"
            className="min-h-0 flex-1"
            value={tab}
            onValueChange={(next) => {
              setTarget(null);
              setTab(next);
            }}
            items={[
              {
                value: "steps",
                label: "Steps",
                content: (
                  <StepsTab
                    data={data}
                    view={{ showDetails, changed }}
                    onViewChange={(view) => {
                      setChanged(view.changed);
                      if (view.showDetails !== showDetails) onShowDetailsChange(view.showDetails);
                    }}
                    scrollTop={scrollTop}
                    onShowDefinition={() => showDefinition()}
                  />
                ),
              },
              { value: "settings", label: "Settings", content: <SettingsTab process={data.process} labels={labels} /> },
              ...(data.process.kind === "action"
                ? [
                    {
                      value: "arguments",
                      label: "Arguments",
                      content: <ArgumentsTab data={data} onShowDefinition={() => showDefinition()} />,
                    },
                  ]
                : []),
              {
                value: "definition",
                label: "Definition",
                content: <DefinitionTab connectionId={connectionId} processId={processId} target={target} />,
              },
            ]}
          />
        </OutlineContext.Provider>
      ) : query.isFetching ? (
        <div role="status" aria-label={`Loading ${name}`} className="p-3">
          <Spinner />
        </div>
      ) : null}
    </div>
  );
}

function Sentence({ process, labels }: { process: ClassicProcess; labels: Labels }) {
  const { before, messageName, after } = runSentence(process, labels);
  return (
    <p className="text-sm text-fg">
      {before}
      {messageName ? <MessageName name={messageName} /> : null}
      {after}
    </p>
  );
}
