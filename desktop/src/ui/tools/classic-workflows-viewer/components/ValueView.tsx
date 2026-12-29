import type { ReactNode } from "react";
import { literalText, OPERATION_SIGNS, durationText, recordToken, runtimeToken, type ColumnContext, type Token } from "../model/values";
import type { Step, StepRecord, StepValue } from "../model/types";
import { useOutline } from "./outlineContext";

function RuntimeToken({ token }: { token: Token }) {
  return (
    <span title={token.title} className="rounded-sm bg-accent-soft px-1 text-accent-text">
      [{token.text}]
    </span>
  );
}

/** Marks what Dyno could not read, in its own place. */
export function Unread({ step, source }: { step: Step; source?: string }) {
  const { onShowDefinition } = useOutline();
  return (
    <span className="whitespace-normal">
      <span className="text-warn" title={source}>
        Could not be read
      </span>{" "}
      <button type="button" className="text-accent-text hover:underline" onClick={() => onShowDefinition(step)}>
        Show in definition
      </button>
    </span>
  );
}

export function RecordView({ record, step }: { record: StepRecord; step: Step }) {
  const token = recordToken(record, useOutline());
  return token ? <RuntimeToken token={token} /> : <Unread step={step} source={record.text} />;
}

interface ValueViewProps {
  value: StepValue;
  step: Step;
  /** The column the value is for or compared with, which gives a choice its label. */
  column?: ColumnContext;
  /** What to show for an empty value. */
  empty?: string;
  /** Whether the value stands inside a list or a calculation, where text needs quotes and groups need parentheses. */
  inner?: boolean;
}

export function ValueView({ value, step, column, empty = "Cleared", inner = false }: ValueViewProps) {
  const outline = useOutline();
  const items = value.items ?? [];
  const nested = (item: StepValue) => <ValueView value={item} step={step} column={column} empty={empty} inner />;
  const group = (children: ReactNode) => (inner ? <>({children})</> : <>{children}</>);

  switch (value.kind) {
    case "literal": {
      const text = literalText(value, outline.labels, column);
      return <span className="whitespace-pre-wrap">{inner && value.type === "text" ? `"${text}"` : text}</span>;
    }
    case "lookup":
      return (
        <span title={value.id}>
          {value.name ?? <span className="font-mono text-xs">{value.id}</span>}
          <span className="text-fg-muted"> ({outline.labels.table(value.table ?? "")})</span>
        </span>
      );
    case "duration":
      return <span>{durationText(value.duration)}</span>;
    case "empty":
      return <span className="italic text-fg-muted">{empty}</span>;
    case "join":
      return (
        <span className="whitespace-pre-wrap">
          {items.map((item, index) => (
            // Text and run-time values read as one line of text. A choice of values needs parentheses to stay together.
            <ValueView key={index} value={item} step={step} empty={empty} inner={item.kind !== "literal" && item.kind !== "join"} />
          ))}
        </span>
      );
    case "firstOf":
      return group(<Separated items={items} separator=" or " render={nested} />);
    case "list":
      return items.length === 0 ? (
        <span className="italic text-fg-muted">{empty}</span>
      ) : (
        <Separated items={items} separator=", " render={nested} />
      );
    case "operation":
      return group(<Separated items={items} separator={` ${OPERATION_SIGNS[value.operator ?? ""] ?? value.operator} `} render={nested} />);
    default: {
      const token = runtimeToken(value, outline);
      return token ? <RuntimeToken token={token} /> : <Unread step={step} source={value.text} />;
    }
  }
}

function Separated({ items, separator, render }: { items: StepValue[]; separator: string; render: (item: StepValue) => ReactNode }) {
  return (
    <span>
      {items.map((item, index) => (
        <span key={index}>
          {index > 0 ? separator : null}
          {render(item)}
        </span>
      ))}
    </span>
  );
}
