import type { ReactNode } from "react";
import { cn } from "./cn";

interface ToolSurfaceProps {
  children?: ReactNode;
  /** Row above the body, usually a shared `Toolbar`. */
  toolbar?: ReactNode;
  /** Row below the body, such as a footer or summary line. */
  statusbar?: ReactNode;
  /** Drop the body padding for full-width grids, split panes and editors. */
  bleed?: boolean;
  /** Let the body scroll vertically instead of clipping, for document-like pages. */
  scroll?: boolean;
  /** Extra classes for the body, for example `gap-4`. */
  className?: string;
}

/**
 * Root of every tool body. Owns the canvas background that matches the active tab,
 * the full-height flex layout, and the optional toolbar and status rows.
 */
export function ToolSurface({ children, toolbar, statusbar, bleed = false, scroll = false, className }: ToolSurfaceProps) {
  return (
    <div data-tool-surface="" className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas text-fg">
      {/* The toolbar sits right under the active tab, so it takes the tab's canvas color too. */}
      {toolbar ? <div className="shrink-0 [&>[role=toolbar]]:bg-canvas">{toolbar}</div> : null}
      <div
        data-tool-surface-body=""
        className={cn("flex min-h-0 min-w-0 flex-1 flex-col", scroll ? "overflow-y-auto" : "overflow-hidden", !bleed && "p-4", className)}
      >
        {children}
      </div>
      {statusbar ? <div className="shrink-0 border-t border-line bg-surface">{statusbar}</div> : null}
    </div>
  );
}
