import { Button, Modal } from "../ui";

interface StillChangingModalProps {
  messages: string[];
  onStay: () => void;
  onStop: () => void;
}

/** Asked before a change to data is cut off halfway. */
export function StillChangingModal({ messages, onStay, onStop }: StillChangingModalProps) {
  return (
    <Modal open title="Stop changing data?" onClose={onStay} widthClass="max-w-md">
      {messages.map((message, index) => (
        <p key={index} className="text-sm text-fg-strong">{message}</p>
      ))}
      <p className="text-sm text-fg">
        If you go on, Dyno stops after the row it is working on. Rows that are already changed stay changed, and the
        rest stay as they are.
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onStay} autoFocus>Keep running</Button>
        <Button variant="danger" onClick={onStop}>Stop the change</Button>
      </div>
    </Modal>
  );
}
