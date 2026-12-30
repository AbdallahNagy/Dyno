import { useState } from "react";
import { Button, CodeEditor, Field, Modal } from "../../../shared/ui";
import { convertToSql } from "../api/sqlQueryApi";
import { problemOf } from "../model/problem";
import type { FetchXmlToSql } from "../model/types";

interface PasteFetchXmlModalProps {
  connectionId: string;
  onClose: () => void;
  onConverted: (result: FetchXmlToSql) => void;
}

/** Render it only while open, so it starts empty each time. */
export function PasteFetchXmlModal({ connectionId, onClose, onConverted }: PasteFetchXmlModalProps) {
  const [fetchXml, setFetchXml] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = fetchXml.trim().length > 0 && !busy;

  const convert = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      onConverted(await convertToSql(connectionId, fetchXml));
    } catch (failure) {
      setError(problemOf(failure).message);
      setBusy(false);
    }
  };

  return (
    <Modal open title="Convert FetchXML to SQL" onClose={onClose} busy={busy} busyLabel="Converting…">
      <Field label="FetchXML" error={error}>
        <CodeEditor
          aria-label="FetchXML"
          className="h-64"
          value={fetchXml}
          onChange={(value) => {
            setFetchXml(value);
            setError(null);
          }}
          onSubmit={() => void convert()}
          autoFocus
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void convert()} disabled={!ready}>
          Convert
        </Button>
      </div>
    </Modal>
  );
}
