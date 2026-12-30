import { Button, cn, EmptyState } from "../../../shared/ui";
import type { SqlMessage } from "../model/types";

const colors: Record<SqlMessage["kind"], string> = { info: "text-fg", warning: "text-warn", error: "text-danger" };

export function MessagesTab({ messages, onGoToLine }: { messages: SqlMessage[]; onGoToLine: (line: number) => void }) {
  if (messages.length === 0) {
    return <EmptyState title="No messages" description="Printed text, row counts, warnings and errors appear here." />;
  }

  return (
    <ol aria-label="Messages" className="h-full overflow-auto p-2 font-mono text-xs">
      {messages.map((message, index) => (
        <li key={index} className={cn("flex items-start gap-2 py-0.5", colors[message.kind])}>
          <span className="min-w-0 whitespace-pre-wrap break-words">{message.text}</span>
          {message.kind === "error" && message.line ? (
            <Button variant="ghost" size="sm" className="shrink-0 py-0 font-sans" onClick={() => onGoToLine(message.line!)}>
              Go to line {message.line}
            </Button>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
