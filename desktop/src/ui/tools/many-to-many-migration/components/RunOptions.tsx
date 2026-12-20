import { Button, Checkbox, Spinner, Switch } from "../../../shared/ui";

interface RunOptionsProps {
  associate: boolean;
  disassociate: boolean;
  onAssociateChange: (value: boolean) => void;
  onDisassociateChange: (value: boolean) => void;
  previewDisabled: boolean;
  onOpenPreview: () => void;
  startLabel: string;
  startDisabled: boolean;
  isStarting: boolean;
  onStart: () => void;
}

export function RunOptions({
  associate,
  disassociate,
  onAssociateChange,
  onDisassociateChange,
  previewDisabled,
  onOpenPreview,
  startLabel,
  startDisabled,
  isStarting,
  onStart,
}: RunOptionsProps) {
  return (
    <div className="flex items-center gap-4 flex-wrap">
      <label className="flex items-center gap-2 cursor-pointer">
        <Checkbox checked={associate} onChange={onAssociateChange} />
        <span className="text-sm text-fg">Associate</span>
      </label>
      <label className="flex items-center gap-2 cursor-pointer">
        <Switch
          checked={disassociate}
          onChange={onDisassociateChange}
          aria-label="Disassociate"
        />
        <span className={`text-sm ${disassociate ? "text-danger font-medium" : "text-fg"}`}>Disassociate</span>
      </label>
      <Button variant="secondary" onClick={onOpenPreview} disabled={previewDisabled}>
        Preview
      </Button>
      <Button onClick={onStart} disabled={startDisabled} className="max-w-80">
        {isStarting ? (
          <>
            <Spinner size={14} />
            &nbsp;Starting…
          </>
        ) : (
          startLabel
        )}
      </Button>
    </div>
  );
}
