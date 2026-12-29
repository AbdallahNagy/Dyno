import { useMemo, useState } from "react";
import { cn } from "../../../shared/ui";
import { isLongBody, messageLines } from "../model/messageBody";
import type { Step, StepValue } from "../model/types";
import { isUnread } from "../model/values";
import { Unread, ValueView } from "./ValueView";

/** An email body as text. It is never shown as HTML, so nothing in it loads or runs. */
export function MessageBody({ value, step }: { value: StepValue; step: Step }) {
  const [whole, setWhole] = useState(false);
  const lines = useMemo(() => messageLines(value), [value]);
  if (value.kind === "empty") return <ValueView value={value} step={step} />;
  // A body that is one unread value has no text around it.
  if (value.kind === "unknown") return <Unread step={step} source={value.text} />;
  const long = isLongBody(lines);
  return (
    <div>
      <div className={cn("whitespace-pre-wrap break-words", long && !whole && "line-clamp-[12]")}>
        {lines.map((line, index) => (
          <div key={index}>
            {line.length === 0
              ? "\u00a0"
              : line.map((part, position) =>
                  typeof part === "string" ? part : <ValueView key={position} value={part} step={step} inner />,
                )}
          </div>
        ))}
      </div>
      {long ? (
        <button type="button" className="mt-1 text-accent-text hover:underline" onClick={() => setWhole(!whole)}>
          {whole ? "Show less" : "Show full message"}
        </button>
      ) : null}
      {long && !whole && isUnread(value) ? <p className="text-warn">A part of this message could not be read.</p> : null}
    </div>
  );
}
