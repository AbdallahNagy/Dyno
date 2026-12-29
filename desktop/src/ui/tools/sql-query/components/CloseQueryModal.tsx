import { useState } from "react";
import { Button, Modal } from "../../../shared/ui";

interface CloseQueryModalProps {
  name: string;
  /** Ends when the save does. The user may close the question before that. */
  onSave: () => Promise<void>;
  onDiscard: () => void;
  onCancel: () => void;
}

export function CloseQueryModal({ name, onSave, onDiscard, onCancel }: CloseQueryModalProps) {
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    await onSave();
    setSaving(false);
  };
  return (
    <Modal open title="Save changes?" onClose={onCancel} widthClass="max-w-md">
      <p className="text-sm text-fg">{name} has changes that are not saved. They are lost if you do not save them.</p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button variant="secondary" onClick={onDiscard}>Don&apos;t save</Button>
        <Button onClick={() => void save()} disabled={saving} autoFocus>{saving ? "Saving…" : "Save"}</Button>
      </div>
    </Modal>
  );
}
