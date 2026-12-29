import type { Condition, Step, StepValue } from "../model/types";
import { operatorText } from "../model/operators";
import type { ColumnContext } from "../model/values";
import { useOutline } from "./outlineContext";
import { Unread, ValueView } from "./ValueView";

/** A condition written out. Several tests take one line each, so it is clear what belongs together. */
export function ConditionView({ condition, step }: { condition: Condition; step: Step }) {
  switch (condition.kind) {
    case "test":
      return <Test condition={condition} step={step} />;
    case "always":
      return <span>always</span>;
    case "and":
    case "or":
      return (
        <ul className="border-l border-line pl-3">
          {(condition.items ?? []).map((item, index) => (
            <li key={index} className="flex gap-2">
              {index > 0 ? <span className="shrink-0 text-fg-muted">{condition.kind}</span> : null}
              <div className="min-w-0">
                <ConditionView condition={item} step={step} />
              </div>
            </li>
          ))}
        </ul>
      );
    case "after":
    case "until":
      return <Values values={condition.values ?? []} separator=", " step={step} />;
    case "unknown":
      return <Unread step={step} source={condition.text} />;
  }
}

function Test({ condition, step }: { condition: Condition; step: Step }) {
  const { primaryTable } = useOutline();
  const { left, values = [] } = condition;
  const operator = operatorText(condition.operator ?? "");
  const column: ColumnContext | undefined =
    left?.kind === "column" && left.column
      ? { table: left.table ?? (left.record?.kind === "primary" ? primaryTable : left.record?.table), column: left.column }
      : undefined;
  return (
    <span>
      {left ? <ValueView value={left} step={step} empty="empty" /> : <Unread step={step} />} {operator.before}
      {values.length > 0 ? (
        <>
          {" "}
          <Values values={values} separator={operator.separator} step={step} column={column} />
        </>
      ) : null}
      {operator.after ? ` ${operator.after}` : null}
    </span>
  );
}

function Values({ values, separator, step, column }: { values: StepValue[]; separator: string; step: Step; column?: ColumnContext }) {
  return (
    <>
      {values.map((value, index) => (
        <span key={index}>
          {index > 0 ? separator : null}
          <ValueView value={value} step={step} column={column} empty="empty" />
        </span>
      ))}
    </>
  );
}
