import type { ReactNode } from "react";
import { Button, Modal } from "../../../shared/ui";

interface ConfirmModalProps {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: () => void;
}

export function ConfirmModal({ open, title, children, confirmLabel, onClose, onConfirm }: ConfirmModalProps) {
  return (
    <Modal open={open} title={title} onClose={onClose} widthClass="max-w-md">
      <div className="flex flex-col gap-3">
        <div className="text-sm text-fg">{children}</div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="danger" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
