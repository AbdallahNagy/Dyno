import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { Alert, Button, EmptyState, Switch } from "../../../shared/ui";
import { countLabel, summarize } from "../model/steps";
import type { ProcessResponse, Step } from "../model/types";
import { StepOutline } from "./StepOutline";

export interface StepsView {
  showDetails: boolean;
  /** Steps the user opened or closed one by one. */
  changed: ReadonlyMap<number, boolean>;
}

interface StepsTabProps {
  data: ProcessResponse;
  view: StepsView;
  onViewChange: (view: StepsView) => void;
  /** Where the list was scrolled to, kept while another tab or process is shown. */
  scrollTop: RefObject<number>;
  onShowDefinition: () => void;
}

export function StepsTab({ data, view, onViewChange, scrollTop, onShowDefinition }: StepsTabProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastUnread = useRef(-1);
  const { count, unread } = useMemo(() => summarize(data.steps), [data.steps]);

  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollTop.current;
  }, [scrollTop]);

  if (data.definition === "missing") {
    return <EmptyState title="Dataverse returned no definition for this process" />;
  }

  if (data.definition === "unreadable") {
    return (
      <Alert
        tone="warn"
        className="m-3"
        title="Dyno could not read the steps of this process."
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

  if (data.steps.length === 0) return <EmptyState title="This process has no steps" />;

  const isOpen = (step: Step) => view.changed.get(step.number ?? -1) ?? view.showDetails;
  const change = (number: number, open: boolean) =>
    onViewChange({ ...view, changed: new Map(view.changed).set(number, open) });

  const goToNextUnread = () => {
    lastUnread.current = (lastUnread.current + 1) % unread.length;
    const number = unread[lastUnread.current]!;
    if (!(view.changed.get(number) ?? view.showDetails)) change(number, true);
    const step = scrollRef.current?.querySelector<HTMLElement>(`[data-step="${number}"]`);
    step?.scrollIntoView({ block: "start" });
    step?.focus({ preventScroll: true });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-3 py-1.5 text-xs text-fg-muted">
        <span>{countLabel(count)}</span>
        {unread.length > 0 ? (
          <button type="button" className="text-warn hover:underline" onClick={goToNextUnread}>
            {unread.length} could not be read
          </button>
        ) : null}
        <label className="ml-auto flex items-center gap-2">
          Show details
          <Switch
            size="sm"
            aria-label="Show details"
            checked={view.showDetails}
            onChange={(showDetails) => onViewChange({ showDetails, changed: new Map() })}
          />
        </label>
      </div>
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-auto p-3 text-sm"
        onScroll={(event) => {
          scrollTop.current = event.currentTarget.scrollTop;
        }}
      >
        {data.notes.map((note) => (
          <Alert key={note} tone="info" className="mb-2">
            {note}
          </Alert>
        ))}
        {unread.length > 0 && !data.madeInDesigner ? (
          <Alert tone="info" className="mb-2">
            This process was not made in the classic designer, so its definition can have parts Dyno does not know.
          </Alert>
        ) : null}
        <StepOutline steps={data.steps} isOpen={isOpen} onToggle={(step) => change(step.number ?? -1, !isOpen(step))} />
      </div>
    </div>
  );
}
