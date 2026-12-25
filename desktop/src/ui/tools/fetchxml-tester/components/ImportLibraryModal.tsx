import { useEffect, useState } from "react";
import { Alert, Button, Field, Modal, Select } from "../../../shared/ui";
import type { ClashAction, ImportPreview } from "../model/queryLibraryIo";

interface ImportLibraryModalProps {
  open: boolean;
  preview: ImportPreview | null;
  error: string | null;
  onClose: () => void;
  onImport: (clashActions: Record<string, ClashAction>) => void;
}

export function ImportLibraryModal({
  open,
  preview,
  error,
  onClose,
  onImport,
}: ImportLibraryModalProps) {
  const clashes = preview?.collections.filter((collection) => collection.clash) ?? [];
  const [actions, setActions] = useState<Record<string, ClashAction>>({});

  useEffect(() => {
    if (!open) return;
    const next: Record<string, ClashAction> = {};
    for (const collection of preview?.collections ?? []) {
      if (collection.clash) next[collection.name] = "merge";
    }
    setActions(next);
  }, [open, preview]);

  return (
    <Modal open={open} title="Import queries" onClose={onClose} widthClass="max-w-xl">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {preview ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-fg">
            {preview.queryCount === 1 ? "1 query" : `${preview.queryCount} queries`}
            {preview.collections.length
              ? ` in ${preview.collections.length === 1 ? "1 collection" : `${preview.collections.length} collections`}`
              : ""}
            {preview.ungroupedCount ? `, plus ${preview.ungroupedCount} ungrouped` : ""}
            .
          </p>
          <ul className="flex flex-col gap-2">
            {preview.collections.map((collection) => (
              <li key={collection.name} className="rounded-sm border border-line bg-canvas px-3 py-2">
                <div className="text-sm text-fg-strong">{collection.name}</div>
                <div className="text-xs text-fg-muted">
                  {collection.queryCount === 1 ? "1 query" : `${collection.queryCount} queries`}
                  {collection.clash ? " · name already used" : ""}
                </div>
                {collection.clash ? (
                  <Field label={`If "${collection.name}" already exists`} className="mt-2">
                    <Select
                      value={actions[collection.name] ?? "merge"}
                      onChange={(event) =>
                        setActions((current) => ({
                          ...current,
                          [collection.name]: event.target.value as ClashAction,
                        }))
                      }
                    >
                      <option value="merge">Merge into the existing collection</option>
                      <option value="rename">Import as a new collection</option>
                      <option value="replace">Replace the existing collection</option>
                    </Select>
                  </Field>
                ) : null}
              </li>
            ))}
            {preview.ungroupedCount ? (
              <li className="rounded-sm border border-line bg-canvas px-3 py-2">
                <div className="text-sm text-fg-strong">Ungrouped</div>
                <div className="text-xs text-fg-muted">
                  {preview.ungroupedCount === 1 ? "1 query" : `${preview.ungroupedCount} queries`}
                </div>
              </li>
            ) : null}
          </ul>
          {clashes.length === 0 && preview.queryCount === 0 && preview.collections.length === 0 ? (
            <Alert tone="info">This file has no queries to import.</Alert>
          ) : null}
        </div>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          onClick={() => onImport(actions)}
          disabled={!preview || Boolean(error)}
        >
          Import
        </Button>
      </div>
    </Modal>
  );
}
