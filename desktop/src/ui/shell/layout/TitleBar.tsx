import { useEffect, useState } from "react";
import { Copy, Minus, PanelLeft, Square, X } from "lucide-react";

import AppIcon from "../../assets/icons/dyno-icon.svg";
import { desktopBridge } from "../../platform/desktopBridge";
import { SHELL_SHORTCUT_LIST } from "../keyboard/shellShortcuts";
import { UpdateButton } from "./UpdateButton";
import { TITLE_BAR_MENU_LABELS, TITLE_BAR_MENUS, type TitleBarMenuId } from "./titleBarMenus";

interface TitleBarProps {
  sidebarVisible: boolean;
  onToggleSidebar: () => void;
  onOpenCommandPalette: () => void;
}

const COMMAND_PALETTE_SHORTCUT =
  SHELL_SHORTCUT_LIST.find((entry) => entry.id === "toggle-quick-open")?.keys[0] ?? "";

// Window controls keep the arrow cursor, as in every Windows title bar.
const WINDOW_CONTROL = "flex w-11 cursor-default items-center justify-center hover:bg-hover hover:text-fg-strong";

function popupMenu(menuId: TitleBarMenuId, target: HTMLElement) {
  const rect = target.getBoundingClientRect();
  void desktopBridge.popupAppMenu(menuId, rect.left, rect.bottom);
}

const TitleBar = ({ sidebarVisible, onToggleSidebar, onOpenCommandPalette }: TitleBarProps) => {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void desktopBridge.isWindowMaximized().then((value) => {
      if (!cancelled) {
        setMaximized(value);
      }
    });
    const unsubscribe = desktopBridge.onWindowMaximizedChanged(setMaximized);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  return (
    <header
      data-testid="title-bar"
      className="app-drag relative flex h-8 shrink-0 items-stretch bg-surface text-fg text-xs select-none border-b border-line"
    >
      <div className="app-no-drag flex items-stretch">
        <span className="flex items-center pl-2 pr-1">
          <img src={AppIcon} alt="Dyno" className="h-5 w-5" />
        </span>
        {TITLE_BAR_MENUS.map((menuId) => (
          <button
            key={menuId}
            type="button"
            aria-haspopup="menu"
            aria-label={TITLE_BAR_MENU_LABELS[menuId]}
            className="px-2.5 hover:bg-hover hover:text-fg-strong"
            onClick={(event) => popupMenu(menuId, event.currentTarget)}
          >
            {TITLE_BAR_MENU_LABELS[menuId]}
          </button>
        ))}

        <button
          type="button"
          aria-label={sidebarVisible ? "Hide sidebar" : "Show sidebar"}
          aria-pressed={sidebarVisible}
          title={sidebarVisible ? "Hide sidebar" : "Show sidebar"}
          className={`flex w-8 items-center justify-center hover:bg-hover hover:text-fg-strong ml-12 ${sidebarVisible ? "text-accent-text" : ""
            }`}
          onClick={onToggleSidebar}
        >
          <PanelLeft size={16} aria-hidden="true" />
        </button>
      </div>

      <div
        className="flex-1"
        onDoubleClick={() => {
          void desktopBridge.toggleMaximizeWindow();
        }}
      />

      <button
        type="button"
        aria-label="Open command palette"
        title={`Open command palette (${COMMAND_PALETTE_SHORTCUT})`}
        className="app-no-drag absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-sm px-2 py-0.5 text-fg-muted hover:bg-hover hover:text-fg-strong"
        onClick={onOpenCommandPalette}
        onDoubleClick={(event) => {
          event.stopPropagation();
        }}
      >
        Dyno
      </button>

      <div className="app-no-drag ml-auto flex items-stretch">
        <UpdateButton />
        <button
          type="button"
          aria-label="Minimize"
          title="Minimize"
          className={WINDOW_CONTROL}
          onClick={() => {
            void desktopBridge.minimizeWindow();
          }}
        >
          <Minus size={14} strokeWidth={1.5} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label={maximized ? "Restore" : "Maximize"}
          title={maximized ? "Restore" : "Maximize"}
          className={WINDOW_CONTROL}
          onClick={() => {
            void desktopBridge.toggleMaximizeWindow();
          }}
        >
          {maximized ? (
            <Copy size={12} strokeWidth={1.5} className="-scale-x-100" aria-hidden="true" />
          ) : (
            <Square size={12} strokeWidth={1.5} aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          aria-label="Close"
          title="Close"
          className={WINDOW_CONTROL}
          onClick={() => {
            void desktopBridge.closeWindow();
          }}
        >
          <X size={14} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
};

export default TitleBar;
