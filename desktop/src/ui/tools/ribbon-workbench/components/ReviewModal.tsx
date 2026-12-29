import { CircleAlert, CircleCheck, Eye, EyeOff, Minus, Pencil, Plus, TriangleAlert, type LucideIcon } from "lucide-react";
import { Alert, Button, Modal, Spinner, cn } from "../../../shared/ui";
import { changeText, type Change, type ChangeVerb } from "../model/changes";
import type { ComponentCount, Problem } from "../model/types";

const VERB_ICONS: Record<ChangeVerb, LucideIcon> = {
  added: Plus,
  changed: Pencil,
  removed: Minus,
  hidden: EyeOff,
  shown: Eye,
};

interface ReviewModalProps {
  open: boolean;
  friendlyName: string;
  changeList: { key: string; name: string; changes: Change[] }[];
  /** Null while the check runs. */
  problems: Problem[] | null;
  checking: boolean;
  checkError: string | null;
  tableName: (key: string) => string;
  otherComponents: ComponentCount[];
  canPublish: boolean;
  onSelectProblem: (problem: Problem) => void;
  onPublish: () => void;
  onClose: () => void;
}

export function ReviewModal(props: ReviewModalProps) {
  const errors = props.problems?.filter((problem) => problem.severity === "error") ?? [];
  const warnings = props.problems?.filter((problem) => problem.severity === "warning") ?? [];
  const blocked = props.checking || props.problems === null || errors.length > 0 || !props.canPublish;

  return (
    <Modal open={props.open} title="Review and publish" onClose={props.onClose} widthClass="max-w-2xl">
      <div className="flex max-h-[60vh] flex-col gap-4 overflow-auto">
        <section aria-label="Pending changes" className="flex flex-col gap-3">
          {props.changeList.map((table) => (
            <div key={table.key} className="flex flex-col gap-1">
              <h4 className="text-sm font-semibold text-fg-strong">{table.name}</h4>
              <ul className="flex flex-col gap-0.5">
                {table.changes.map((change, index) => {
                  const Icon = VERB_ICONS[change.verb];
                  return (
                    <li key={`${change.kind}:${change.id}:${index}`} className="flex items-center gap-2 text-sm text-fg">
                      <Icon
                        size={14}
                        aria-hidden="true"
                        className={cn(
                          change.verb === "added" && "text-ok",
                          change.verb === "removed" && "text-danger",
                          (change.verb === "changed" || change.verb === "hidden" || change.verb === "shown") && "text-fg-muted",
                        )}
                      />
                      {changeText(change)}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </section>

        <section aria-label="Check" className="flex flex-col gap-2 border-t border-line pt-3">
          {props.checkError && !props.checking ? (
            <Alert tone="danger">{`The changes could not be checked: ${props.checkError}`}</Alert>
          ) : props.checking || props.problems === null ? (
            <p className="flex items-center gap-2 text-sm text-fg-muted" role="status">
              <Spinner /> Checking the changes…
            </p>
          ) : props.problems.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-ok">
              <CircleCheck size={16} aria-hidden="true" /> No problems found.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {[...errors, ...warnings].map((problem, index) => (
                <li key={index}>
                  <button
                    type="button"
                    onClick={() => props.onSelectProblem(problem)}
                    className="flex w-full items-start gap-2 rounded-sm px-1 py-0.5 text-left text-sm hover:bg-hover"
                  >
                    {problem.severity === "error" ? (
                      <CircleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-danger" />
                    ) : (
                      <TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-warn" />
                    )}
                    <span className="flex-1 text-fg">
                      {problem.problem}
                      <span className="ml-1 text-xs text-fg-muted">{props.tableName(problem.table)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {errors.length > 0 ? <p className="text-xs text-fg-muted">Fix the errors before publishing. Click one to go to it.</p> : null}
        </section>

        <p className="text-xs text-fg-muted">
          {`Publishing re-imports the solution ${props.friendlyName} and publishes only the changed tables. It can take several minutes.`}
        </p>
        {props.otherComponents.length > 0 ? (
          <Alert tone="warn">
            {`This solution also contains ${props.otherComponents
              .map((component) => `${component.count} ${component.name.toLowerCase()}`)
              .join(", ")}, which are imported again too. A solution that holds only the tables you edit is faster and safer.`}
          </Alert>
        ) : null}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={props.onClose}>
          Keep editing
        </Button>
        <Button disabled={blocked} onClick={props.onPublish}>
          Publish
        </Button>
      </div>
    </Modal>
  );
}
