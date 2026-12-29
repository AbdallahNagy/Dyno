import { Copy } from "lucide-react";
import { Button, useToast } from "../../../shared/ui";

/** An action's message name with its copy button. */
export function MessageName({ name }: { name: string }) {
  const { showToast } = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(name);
      showToast("Message name copied.", "success");
    } catch {
      showToast("The message name could not be copied.", "error");
    }
  };

  return (
    <span className="inline-flex items-center gap-0.5">
      <span className="break-all font-mono">{name}</span>
      <Button variant="ghost" size="sm" className="px-1 py-0.5" aria-label="Copy message name" onClick={() => void copy()}>
        <Copy size={12} aria-hidden="true" />
      </Button>
    </span>
  );
}
