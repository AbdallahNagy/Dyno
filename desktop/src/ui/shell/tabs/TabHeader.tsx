import type { ReactNode } from "react";
import { X } from "lucide-react";

import { Tooltip, cn } from "../../shared/ui";

interface TabProps {
  id: string;
  title: string;
  /** Drawn before the title, usually the tool's icon. */
  icon?: ReactNode;
  /** Display name of the tab's connection. */
  connectionLabel?: string | null;
  /** The tab works against production; the header turns red so it is hard to miss. */
  production?: boolean;
  active?: boolean;
  /** The tab is being dragged along the strip. */
  dragging?: boolean;
  onClick?: () => void;
  onClose?: () => void;
  onContextMenu?: (event: React.MouseEvent) => void;
  onPointerDown?: (event: React.PointerEvent) => void;
}

/** The connection name in a small chip, red for production. */
function ConnectionChip({
  label,
  production,
  active = false,
  truncate = false,
}: {
  label: string;
  production: boolean;
  active?: boolean;
  /** Cut long names in the tab; the hover card shows them in full. */
  truncate?: boolean;
}) {
  return (
    <span
      data-tab-connection=""
      className={cn(
        "rounded-sm px-1.5 text-2xs",
        truncate ? "max-w-48 shrink-0 truncate" : "break-words",
        production ? "bg-danger-soft font-semibold text-danger" : active ? "bg-hover text-fg" : "bg-raised text-fg",
      )}
    >
      {label}
    </span>
  );
}

function Tab({
  id,
  title,
  icon,
  connectionLabel,
  production = false,
  active = false,
  dragging = false,
  onClick,
  onClose,
  onContextMenu,
  onPointerDown,
}: TabProps) {
  const label = connectionLabel
    ? `${title}, ${connectionLabel}${production ? " (production)" : ""}`
    : title;

  return (
    <div
      role="presentation"
      data-tab-id={id}
      data-active={active}
      data-production={production || undefined}
      data-dragging={dragging || undefined}
      onContextMenu={onContextMenu}
      onPointerDown={onPointerDown}
      onMouseDown={(event) => {
        // Middle click closes the tab; stop Windows from starting autoscroll.
        if (event.button === 1) event.preventDefault();
      }}
      onAuxClick={(event) => {
        if (event.button === 1) onClose?.();
      }}
      className={cn(
        "group relative flex h-8 max-w-96 shrink-0 select-none items-center rounded-t-lg",
        "transition-colors duration-100 motion-reduce:transition-none",
        // The active tab has the tool body's color and an outline that the cover below opens, so the two join.
        active ? "z-[1] bg-canvas text-fg-strong shadow-[0_0_0_1px_var(--color-line)]" : "text-fg-muted hover:text-fg-strong",
        dragging && "z-10 bg-raised text-fg-strong shadow-lg",
      )}
    >
      {active ? (
        <>
          <span aria-hidden="true" className="tab-flare tab-flare-left" />
          <span aria-hidden="true" className="tab-flare tab-flare-right" />
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5 bg-canvas" />
        </>
      ) : (
        // Inactive tabs have no border, only a soft fill on hover. Production tabs keep a red fill.
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-x-0.5 top-0.5 bottom-1 rounded-md transition-colors duration-100 motion-reduce:transition-none",
            production ? "bg-danger-soft group-hover:bg-danger/20" : "group-hover:bg-hover",
          )}
        />
      )}
      {production && active ? (
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-2 top-0 h-0.5 rounded-b-sm bg-danger" />
      ) : null}
      <Tooltip
        side="bottom"
        disabled={dragging}
        content={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="font-semibold text-fg-strong">{title}</span>
            {connectionLabel ? <ConnectionChip label={connectionLabel} production={production} active /> : null}
          </span>
        }
      >
        <button
          type="button"
          role="tab"
          aria-selected={active}
          aria-label={label}
          tabIndex={active ? 0 : -1}
          onClick={onClick}
          className="relative flex h-full min-w-0 flex-1 items-center gap-2 pl-3 pr-1.5 text-left"
        >
          {icon}
          <span className="truncate">{title}</span>
          {connectionLabel ? (
            <ConnectionChip label={connectionLabel} production={production} active={active} truncate />
          ) : null}
        </button>
      </Tooltip>
      {onClose && (
        <button
          type="button"
          data-tab-close=""
          aria-label={`Close ${title}`}
          onClick={(event) => {
            event.stopPropagation();
            onClose();
          }}
          className={cn(
            "relative mr-1.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-sm text-fg-muted",
            "hover:bg-line-strong hover:text-fg-strong focus-visible:opacity-100 group-hover:opacity-100",
            active ? "opacity-100" : "opacity-0",
          )}
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export default Tab;
