import { useEffect, useState } from "react";
import { Button, Field, Input, Modal } from "../../../shared/ui";

interface CollectionNameModalProps {
  open: boolean;
  title: string;
  initialName?: string;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: (name: string) => void;
}

export function CollectionNameModal({
  open,
  title,
  initialName = "",
  confirmLabel,
  onClose,
  onConfirm,
}: CollectionNameModalProps) {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(initialName);
    setError(null);
  }, [initialName, open]);

  const handleConfirm = () => {
    if (!name.trim()) {
      setError("Enter a name for this collection.");
      return;
    }
    onConfirm(name.trim());
  };

  return (
    <Modal open={open} title={title} onClose={onClose}>
      <Field label="Name" error={error}>
        <Input
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (error) setError(null);
          }}
          maxLength={80}
          autoFocus
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" onClick={handleConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
