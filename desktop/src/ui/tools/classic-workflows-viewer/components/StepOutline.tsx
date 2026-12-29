import type { ReactNode } from "react";
import {
  CircleHelp, ChevronDown, ChevronRight, CirclePlay, CircleStop, Clock, FilePlus, Mail, Pencil, Puzzle, Split, ToggleRight, UserRound, Variable,
  Workflow, type LucideIcon,
} from "lucide-react";
import { Alert, Button, cn } from "../../../shared/ui";
import { hasDetails, stepTitle } from "../model/steps";
import type { Branch, Step } from "../model/types";
import { ConditionView } from "./ConditionView";
import { useOutline } from "./outlineContext";
import { StepDetails, UnreadParts } from "./StepDetails";

const ICONS: Partial<Record<Step["type"], LucideIcon>> = {
  update: Pencil,
  create: FilePlus,
  sendEmail: Mail,
  assign: UserRound,
  setState: ToggleRight,
  condition: Split,
  wait: Clock,
  childWorkflow: Workflow,
  action: CirclePlay,
  custom: Puzzle,
  stop: CircleStop,
  setArgument: Variable,
  unknown: CircleHelp,
};

interface StepOutlineProps {
  steps: Step[];
  isOpen: (step: Step) => boolean;
  onToggle: (step: Step) => void;
}

/** The steps as nested lists, so that their depth is announced as well as seen. */
export function StepOutline({ steps, isOpen, onToggle }: StepOutlineProps) {
  return (
    <ol className="m-0 min-w-80 list-none p-0">
      {steps.map((step, index) => (
        <StepItem key={step.number ?? `heading-${index}`} step={step} isOpen={isOpen} onToggle={onToggle} />
      ))}
    </ol>
  );
}

function Nested({ children }: { children: ReactNode }) {
  return <div className="ml-2 border-l border-line pl-3">{children}</div>;
}

function StepItem({ step, isOpen, onToggle }: Omit<StepOutlineProps, "steps"> & { step: Step }) {
  const children = step.children?.length ? (
    <Nested>
      <StepOutline steps={step.children} isOpen={isOpen} onToggle={onToggle} />
    </Nested>
  ) : null;

  if (step.type === "stage" || step.type === "group") {
    return (
      <li className="py-1">
        <h3 className="py-1 text-sm font-semibold text-fg-strong">
          {step.type === "stage" ? `Stage: ${step.label ?? "no name"}` : (step.label ?? "Steps")}
        </h3>
        {children ?? <p className="ml-2 border-l border-line pl-3 text-fg-muted">No steps in this stage</p>}
      </li>
    );
  }

  const open = isOpen(step);
  return (
    <li data-step={step.number} tabIndex={-1} className="py-1 focus:outline-none focus-visible:bg-hover">
      <StepRow step={step} open={open} onToggle={onToggle} />
      {/* What could not be read is said even while details are closed. */}
      {step.type === "unknown" ? <UnreadStep step={step} /> : null}
      {hasDetails(step) && open ? (
        <div id={`step-${step.number}-details`} className="ml-7 mt-0.5">
          <StepDetails step={step} />
        </div>
      ) : null}
      {step.unread ? (
        <div className="ml-7 mt-0.5">
          <UnreadParts step={step} />
        </div>
      ) : null}
      {step.branches?.map((branch, index) => (
        <BranchView key={index} step={step} branch={branch} index={index} isOpen={isOpen} onToggle={onToggle} />
      ))}
      {children}
    </li>
  );
}

function StepRow({ step, open, onToggle }: { step: Step; open: boolean; onToggle: (step: Step) => void }) {
  const { labels } = useOutline();
  const Icon = ICONS[step.type] ?? CircleHelp;
  const title = stepTitle(step, labels);
  const Chevron = open ? ChevronDown : ChevronRight;
  const expandable = hasDetails(step) && (step.type !== "unknown" || !!step.columns);
  return (
    <div className="flex items-start gap-2">
      <span className="w-5 shrink-0 text-right text-fg-muted tabular-nums">{step.number}</span>
      <Icon size={14} className="mt-[3px] shrink-0 text-fg-muted" aria-hidden="true" />
      <span className="min-w-0 break-words" title={step.type === "unknown" ? step.typeName : step.designerId}>
        <span className={step.label ? "text-fg-strong" : "text-fg"}>{step.label ?? title}</span>
        {step.label ? <span className="text-fg-muted"> {title}</span> : null}
      </span>
      {expandable ? (
        <button
          type="button"
          aria-expanded={open}
          aria-label={`Details of step ${step.number}`}
          className="mt-px shrink-0 rounded-sm text-fg-muted hover:bg-hover hover:text-fg-strong"
          onClick={() => onToggle(step)}
        >
          <Chevron size={16} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

function UnreadStep({ step }: { step: Step }) {
  const { onShowDefinition } = useOutline();
  return (
    <Alert
      tone="warn"
      className="ml-7 mt-1"
      action={
        <Button variant="secondary" size="sm" onClick={() => onShowDefinition(step)}>
          Show in definition
        </Button>
      }
    >
      Dyno could not read this step.{step.reason ? ` ${step.reason}` : ""}
    </Alert>
  );
}

const LEADS = { if: "If", elseIf: "Otherwise, if", else: "Otherwise" } as const;

function leadOf(branch: Branch, index: number): string {
  if (branch.kind !== "wait") return branch.kind === "if" && branch.condition?.kind === "always" ? "Always" : LEADS[branch.kind];
  const wait = branch.condition?.kind === "after" ? "wait" : "wait until";
  return index === 0 ? `W${wait.slice(1)}` : `Or ${wait}`;
}

function BranchView({ step, branch, index, isOpen, onToggle }: Omit<StepOutlineProps, "steps"> & { step: Step; branch: Branch; index: number }) {
  const { condition } = branch;
  const several = condition?.kind === "and" || condition?.kind === "or";
  return (
    <div className="ml-7 mt-1">
      <div className={cn("text-fg", !several && "break-words")}>
        <span className="font-medium text-fg-strong">{leadOf(branch, index)}</span>{" "}
        {branch.label ? <span className="text-fg-muted">{branch.label}</span> : null}{" "}
        {condition && condition.kind !== "always" ? <ConditionView condition={condition} step={step} /> : null}
      </div>
      <Nested>
        {branch.steps.length === 0 ? (
          <p className="py-1 text-fg-muted">No steps in this branch</p>
        ) : (
          <StepOutline steps={branch.steps} isOpen={isOpen} onToggle={onToggle} />
        )}
      </Nested>
    </div>
  );
}
