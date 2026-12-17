import { useId, type ReactNode } from "react";
import { CircleHelp } from "lucide-react";
import { FieldContext } from "./useFieldControl";
import { cn } from "./cn";
import { Tooltip } from "./Tooltip";

interface FieldProps {
  label: ReactNode;
  children: ReactNode;
  hint?: ReactNode;
  /** Longer explanation behind a help icon next to the label, for where a hint line would not fit. */
  help?: ReactNode;
  error?: ReactNode;
  /** Use when the control needs a specific id, for example for tests. */
  id?: string;
  className?: string;
}

/** Labels one form control and shows its hint or error. */
export function Field({ label, children, hint, help, error, id, className }: FieldProps) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [hint && !error ? hintId : undefined, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <FieldContext.Provider value={{ id: controlId, describedBy, invalid: Boolean(error) }}>
      <div className={cn("flex flex-col gap-1", className)}>
        <div className="flex items-center gap-1">
          <label htmlFor={controlId} className="text-xs font-medium text-fg-muted">
            {label}
          </label>
          {help ? (
            // Outside the label, so the control's accessible name stays the label alone.
            <Tooltip content={help} delay={0}>
              <button
                type="button"
                aria-label={typeof label === "string" ? `About ${label}` : "About this field"}
                className="inline-flex rounded-sm text-fg-muted hover:text-fg"
              >
                <CircleHelp size={12} aria-hidden="true" />
              </button>
            </Tooltip>
          ) : null}
        </div>
        {children}
        {hint && !error ? (
          <p id={hintId} className="text-xs text-fg-muted">
            {hint}
          </p>
        ) : null}
        {error ? (
          <p id={errorId} className="text-xs text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </FieldContext.Provider>
  );
}
