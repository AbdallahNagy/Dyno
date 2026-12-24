import { useEffect, useState, type ReactNode } from "react";
import { Button } from "./Button";
import { CodeEditor } from "./CodeEditor";
import { Field } from "./Field";
import { Modal } from "./Modal";

const DEFAULT_HINT = (
  <>
    Enter the{" "}
    <code className="text-fg">&lt;filter&gt;</code> and{" "}
    <code className="text-fg">&lt;link-entity&gt;</code> elements, or
    paste full FetchXML. Leave blank to migrate all records.
  </>
);

interface FetchXmlFilterModalProps {
  open: boolean;
  onClose: () => void;
  value: string;
  onApply: (filter: string) => void;
  title?: string;
  hint?: ReactNode;
}

export function FetchXmlFilterModal({
  open,
  onClose,
  value,
  onApply,
  title = "FetchXML Filter",
  hint = DEFAULT_HINT,
}: FetchXmlFilterModalProps) {
  const [draft, setDraft] = useState(value);
  const [xmlError, setXmlError] = useState<string | null>(null);

  // Re-sync the draft each time the modal opens.
  useEffect(() => {
    if (open) {
      setDraft(value);
      setXmlError(null);
    }
  }, [open, value]);

  const validate = (val: string): boolean => {
    if (!val.trim()) {
      setXmlError(null);
      return true;
    }
    const doc = new DOMParser().parseFromString(
      `<root>${val}</root>`,
      "application/xml"
    );
    const err = doc.querySelector("parsererror");
    if (err) {
      setXmlError(err.textContent ?? "Invalid XML");
      return false;
    }
    setXmlError(null);
    return true;
  };

  const handleChange = (val: string) => {
    setDraft(val);
    if (xmlError) validate(val);
  };

  const handleApply = () => {
    if (validate(draft)) onApply(draft);
  };

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div>
        <Field
          label={
            <>
              Filter <span className="font-normal">(optional)</span>
            </>
          }
          error={xmlError || undefined}
        >
          <CodeEditor
            aria-label="Filter"
            value={draft}
            onChange={handleChange}
            placeholder={`<filter>\n  <condition attribute="statecode" operator="eq" value="0" />\n</filter>`}
            className="h-80"
          />
        </Field>
        <p className="text-xs text-fg-muted mt-1">{hint}</p>
      </div>

      <div className="flex justify-between pt-1">
        <Button variant="secondary" onClick={() => onApply("")}>
          Clear filter
        </Button>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleApply}>Apply</Button>
        </div>
      </div>
    </Modal>
  );
}
