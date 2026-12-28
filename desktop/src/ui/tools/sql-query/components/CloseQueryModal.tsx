import { Button, Modal } from "../../../shared/ui";

interface CloseQueryModalProps {
  name: string;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}

export function CloseQueryModal({ name, onSave, onDiscard, onCancel }: CloseQueryModalProps) {
  return (
    <Modal open title="Save changes?" onClose={onCancel} widthClass="max-w-md">
      <p className="text-sm text-fg">{name} has changes that are not saved. They are lost if you do not save them.</p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button variant="secondary" onClick={onDiscard}>Don&apos;t save</Button>
        <Button onClick={onSave} autoFocus>Save</Button>
      </div>
    </Modal>
  );
}
