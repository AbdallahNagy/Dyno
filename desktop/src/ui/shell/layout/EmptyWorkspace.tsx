import { Fragment } from "react";
import { Plus } from "lucide-react";

import { cn, DynoMark } from "../../shared/ui";
import { SHELL_SHORTCUT_LIST, type ShellShortcut } from "../keyboard/shellShortcuts";

interface EmptyWorkspaceProps {
  sidebarVisible: boolean;
  /** Left out once a connection is saved, or while the list loads. */
  onAddConnection?: () => void;
  onOpenCommandPalette: () => void;
  onToggleSidebar: () => void;
  onOpenSettings: () => void;
}

const keycapClassName =
  "flex h-5 min-w-5 items-center justify-center rounded-sm bg-raised font-sans transition-colors group-hover:bg-hover group-active:bg-line";

/** One row: a label, and its shortcut's keys, or a plus for an action that has no shortcut. */
function ActionRow({ shortcut, label, onRun }: { shortcut?: ShellShortcut; label: string; onRun: () => void }) {
  const keys = SHELL_SHORTCUT_LIST.find((entry) => entry.id === shortcut)?.keys[0];

  return (
    <button
      type="button"
      aria-keyshortcuts={keys?.replace("Ctrl", "Control")}
      className="group flex h-8 w-full items-center justify-between gap-6 rounded-md px-2.5 text-sm text-fg-muted transition-colors hover:bg-raised hover:text-fg-strong active:bg-hover"
      onClick={onRun}
    >
      <span className="truncate">{label}</span>
      <span aria-hidden="true" className="flex shrink-0 items-center gap-1 text-xs">
        {keys ? (
          keys.split("+").map((key, index) => (
            <Fragment key={key}>
              {index > 0 ? <span>+</span> : null}
              <kbd className={cn(keycapClassName, "px-1.5")}>{key}</kbd>
            </Fragment>
          ))
        ) : (
          <span className={keycapClassName}>
            <Plus size={12} />
          </span>
        )}
      </span>
    </button>
  );
}

/** What the main area shows when no tab is open, as when the app starts: shortcuts that also work as buttons. */
export default function EmptyWorkspace({
  sidebarVisible,
  onAddConnection,
  onOpenCommandPalette,
  onToggleSidebar,
  onOpenSettings,
}: EmptyWorkspaceProps) {
  return (
    <div className="flex min-h-0 flex-1 select-none overflow-auto p-6">
      <div className="m-auto flex w-60 flex-col items-center gap-7">
        <DynoMark size={56} />
        <div role="group" aria-label="Shortcuts" className="w-full">
          {onAddConnection ? <ActionRow label="Add connection" onRun={onAddConnection} /> : null}
          <ActionRow shortcut="toggle-quick-open" label="Search tools" onRun={onOpenCommandPalette} />
          <ActionRow
            shortcut="toggle-sidebar"
            label={sidebarVisible ? "Hide sidebar" : "Show sidebar"}
            onRun={onToggleSidebar}
          />
          <ActionRow shortcut="open-settings" label="Open settings" onRun={onOpenSettings} />
        </div>
      </div>
    </div>
  );
}
