import { useId, useState } from "react";
import { Input, Tooltip } from "../../../shared/ui";
import { HIGHEST_ROW_LIMIT, parseRowLimit, rowLimitText } from "../model/text";

interface RowLimitInputProps {
  value: number;
  onChange: (value: number) => void;
}

/** Takes any number. What is not one leaves the limit as it was, which shows again when the user moves on. */
export function RowLimitInput({ value, onChange }: RowLimitInputProps) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <>
      <label htmlFor={id} className="whitespace-nowrap text-xs text-fg-muted">
        Row limit
      </label>
      <Tooltip content={`Most rows to show of each result, up to ${rowLimitText(HIGHEST_ROW_LIMIT)}`}>
        <Input
          id={id}
          inputMode="numeric"
          autoComplete="off"
          className="w-20 py-1 text-right text-xs"
          value={draft ?? rowLimitText(value)}
          onFocus={(event) => event.target.select()}
          onChange={(event) => {
            setDraft(event.target.value);
            // At once, so that F5 and Ctrl+Enter use it while the cursor is still here.
            const limit = parseRowLimit(event.target.value);
            if (limit !== null) onChange(limit);
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={(event) => {
            if (event.key === "Enter") setDraft(null);
          }}
        />
      </Tooltip>
    </>
  );
}
