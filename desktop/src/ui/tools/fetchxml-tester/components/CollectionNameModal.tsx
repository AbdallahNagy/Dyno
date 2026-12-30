import { useEffect, useState, type FormEvent } from "react";
import { Button, Field, Input, Modal } from "../../../shared/ui";
import { COLLECTION_NAME_MAX_LENGTH } from "../model/queryLibrary";

interface CollectionNameModalProps {
  open: boolean;
  title: string;
  initialName?: string;
  submitLabel: string;
  onClose: () => void;
  /** Returns an error to show, or null when it worked. */
  onSubmit: (name: string) => string | null;
}

export function CollectionNameModal({
  open,
  title,
  initialName = "",
  submitLabel,
  onClose,
  onSubmit,
}: CollectionNameModalProps) {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(initialName);
    setError(null);
  }, [open, initialName]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setError(onSubmit(name));
  };

  return (
    <Modal open={open} title={title} onClose={onClose} widthClass="max-w-md">
      <form className="flex flex-col gap-3" onSubmit={handleSubmit} noValidate>
        <Field label="Collection name" error={error ?? undefined}>
          <Input
            value={name}
            maxLength={COLLECTION_NAME_MAX_LENGTH}
            onChange={(event) => setName(event.target.value)}
            placeholder="For example: Recognition Insight deployment"
            autoFocus
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">{submitLabel}</Button>
        </div>
      </form>
    </Modal>
  );
}
