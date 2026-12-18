import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";

import { desktopBridge, type FindInPageResult } from "../../platform/desktopBridge";
import { Button, SearchInput, Tooltip } from "../../shared/ui";
import { useTabs } from "../tabs/useTabs";
import { isolateForFind } from "./isolateForFind";

/** Typing waits this long before searching. Each search moves focus out of the input for a moment. */
export const FIND_TYPING_DELAY_MS = 150;
/** Gives the page back if Chromium never sends a final result. */
const ISOLATION_TIMEOUT_MS = 1500;

interface FindBarProps {
  open: boolean;
  /** Changes on every Ctrl+F, which focuses the input and selects its text. */
  focusRequest: number;
  onClose: () => void;
  /** The active tab's content. Only matches inside it are found. */
  getScope: () => HTMLElement | null;
}

interface FindCount {
  active: number;
  matches: number;
}

interface FindSession {
  /** A search ran since the last clear, so Next and Previous can continue it. */
  running: boolean;
  /** Results arriving after a clear belong to the old search. */
  cleared: boolean;
  /** Request id of the newest search; null while its id is still on the way. */
  latestId: number | null;
  /** Bumped per request so only the newest one sets latestId. */
  seq: number;
  /** Final result that arrived before its request id did. */
  lastFinalId: number;
  restore: (() => void) | null;
  timeout: ReturnType<typeof setTimeout> | null;
  refocus: boolean;
}

/** Browser-style find for the active tab: Chromium highlights the matches, the bar shows "n of m". */
export function FindBar({ open, focusRequest, onClose, getScope }: FindBarProps) {
  const { activeTabId } = useTabs();
  const [query, setQuery] = useState("");
  const [count, setCount] = useState<FindCount | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const composing = useRef(false);
  const live = useRef({ open, query, getScope });
  const session = useRef<FindSession>({
    running: false,
    cleared: true,
    latestId: null,
    seq: 0,
    lastFinalId: -1,
    restore: null,
    timeout: null,
    refocus: false,
  });

  useEffect(() => {
    live.current = { open, query, getScope };
  });

  const input = () => barRef.current?.querySelector("input") ?? null;

  const endIsolation = (refocus: boolean) => {
    const current = session.current;
    if (current.timeout) clearTimeout(current.timeout);
    current.timeout = null;
    current.restore?.();
    current.restore = null;
    if (refocus && current.refocus && live.current.open) input()?.focus();
    current.refocus = false;
  };

  const cancelTyping = () => {
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = null;
  };

  const runFind = (text: string, forward: boolean, newSearch: boolean) => {
    const current = session.current;
    const scope = live.current.getScope();
    if (!text) return;
    if (!scope) {
      setCount({ active: 0, matches: 0 });
      return;
    }
    const refocus = barRef.current?.contains(document.activeElement) ?? false;
    endIsolation(false);
    current.restore = isolateForFind(scope);
    current.refocus = refocus;
    current.timeout = setTimeout(() => endIsolation(true), ISOLATION_TIMEOUT_MS);
    const findNext = newSearch || !current.running;
    current.running = true;
    current.cleared = false;
    current.latestId = null;
    const seq = ++current.seq;
    void desktopBridge.findInPage(text, { forward, findNext }).then(
      (id) => {
        if (seq !== current.seq) return;
        current.latestId = id;
        if (current.lastFinalId >= id) endIsolation(true);
      },
      () => {
        if (seq === current.seq) endIsolation(true);
      },
    );
  };

  const clearFind = () => {
    const current = session.current;
    cancelTyping();
    endIsolation(false);
    if (current.running) void desktopBridge.stopFindInPage("clearSelection");
    current.running = false;
    current.cleared = true;
    current.seq += 1;
    current.latestId = null;
    current.lastFinalId = -1;
    setCount(null);
  };

  const step = (forward: boolean) => {
    const text = live.current.query;
    if (!text) return;
    // A search still waiting on typing runs now, from the top.
    if (typingTimer.current) {
      cancelTyping();
      runFind(text, true, true);
      return;
    }
    runFind(text, forward, false);
  };

  const close = () => {
    clearFind();
    onClose();
  };

  const changeQuery = (value: string) => {
    setQuery(value);
    cancelTyping();
    if (!value) {
      clearFind();
      return;
    }
    const search = () => {
      if (composing.current) {
        typingTimer.current = setTimeout(search, FIND_TYPING_DELAY_MS);
        return;
      }
      typingTimer.current = null;
      runFind(value, true, true);
    };
    typingTimer.current = setTimeout(search, FIND_TYPING_DELAY_MS);
  };

  // Results come from main for every request; keep the newest search's.
  useEffect(() => {
    if (!open) return;
    return desktopBridge.onFoundInPage((result: FindInPageResult) => {
      const current = session.current;
      if (current.cleared) return;
      if (current.latestId !== null && result.requestId < current.latestId) return;
      setCount({ active: result.activeMatchOrdinal, matches: result.matches });
      if (!result.finalUpdate) return;
      if (current.latestId === null) {
        current.lastFinalId = Math.max(current.lastFinalId, result.requestId);
      } else {
        endIsolation(true);
      }
    });
    // endIsolation only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Ctrl+F focuses the input and selects its text, whether or not the bar was open.
  useEffect(() => {
    if (!open) return;
    const field = input();
    field?.focus();
    field?.select();
  }, [open, focusRequest]);

  // Reopening with text searches it again, as a browser does.
  useEffect(() => {
    if (open && live.current.query) runFind(live.current.query, true, true);
    // runFind only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Switching or closing the active tab drops the old tab's highlights and count.
  const previousTab = useRef(activeTabId);
  useEffect(() => {
    if (previousTab.current === activeTabId) return;
    previousTab.current = activeTabId;
    clearFind();
    // clearFind only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId]);

  // F3 and Shift+F3 step through matches wherever focus is.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "F3" || event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      step(!event.shiftKey);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
    // step only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Never leave the page inert or highlighted after the bar goes away.
  useEffect(
    () => () => {
      if (typingTimer.current) clearTimeout(typingTimer.current);
      const current = session.current;
      if (current.timeout) clearTimeout(current.timeout);
      current.restore?.();
      current.restore = null;
    },
    [],
  );

  if (!open) return null;

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      if (event.ctrlKey || event.altKey || event.metaKey || event.nativeEvent.isComposing) return;
      event.preventDefault();
      // Keeps the shell from running the tool's primary action.
      event.stopPropagation();
      step(!event.shiftKey);
    }
  };

  const status =
    !query || count === null ? "" : count.matches === 0 ? "No results" : `${count.active} of ${count.matches}`;

  return (
    <div
      ref={barRef}
      role="search"
      aria-label="Find in tab"
      onKeyDown={onKeyDown}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      className="flex shrink-0 items-center justify-end gap-1 border-b border-line bg-surface px-2 py-1"
    >
      <SearchInput
        value={query}
        onChange={changeQuery}
        placeholder="Find in tab"
        aria-label="Find in tab"
        className="w-64"
      />
      <span role="status" aria-live="polite" className="min-w-16 px-1 text-xs text-fg-muted tabular-nums">
        {status}
      </span>
      <Tooltip content="Previous match (Shift+Enter)" side="bottom">
        <Button
          variant="ghost"
          size="sm"
          aria-label="Previous match"
          disabled={!query}
          onClick={() => step(false)}
          className="px-1.5"
        >
          <ChevronUp size={14} aria-hidden="true" />
        </Button>
      </Tooltip>
      <Tooltip content="Next match (Enter)" side="bottom">
        <Button
          variant="ghost"
          size="sm"
          aria-label="Next match"
          disabled={!query}
          onClick={() => step(true)}
          className="px-1.5"
        >
          <ChevronDown size={14} aria-hidden="true" />
        </Button>
      </Tooltip>
      <Tooltip content="Close (Escape)" side="bottom">
        <Button variant="ghost" size="sm" aria-label="Close find" onClick={close} className="px-1.5">
          <X size={14} aria-hidden="true" />
        </Button>
      </Tooltip>
    </div>
  );
}
