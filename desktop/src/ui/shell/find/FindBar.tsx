import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";

import { Button, SearchInput, Tooltip } from "../../shared/ui";
import { useTabs } from "../tabs/useTabs";
import { clearMatches, findMatches, paintMatches, revealMatch } from "./findMatches";

/** Typing waits this long before searching, so a large tab does not slow the keystrokes down. */
export const FIND_TYPING_DELAY_MS = 120;
/** Content that changes while the bar is open is searched again after it settles. */
const CONTENT_CHANGE_DELAY_MS = 200;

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

interface FindState {
  text: string;
  scope: HTMLElement | null;
  ranges: Range[];
  index: number;
}

const EMPTY_STATE: FindState = { text: "", scope: null, ranges: [], index: -1 };

/** Browser-style find for the active tab: matches are highlighted in place, the bar shows "n of m". */
export function FindBar({ open, focusRequest, onClose, getScope }: FindBarProps) {
  const { activeTabId } = useTabs();
  const [query, setQuery] = useState("");
  const [count, setCount] = useState<FindCount | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const live = useRef({ query, getScope });
  const state = useRef<FindState>(EMPTY_STATE);

  useEffect(() => {
    live.current = { query, getScope };
  });

  const show = (index: number, reveal: boolean) => {
    const { ranges } = state.current;
    state.current.index = index;
    paintMatches(ranges, index);
    if (reveal && ranges[index]) revealMatch(ranges[index]);
    setCount({ active: index + 1, matches: ranges.length });
  };

  /** Searches the active tab. The same text in the same tab keeps the current match. */
  const search = (text: string) => {
    const scope = live.current.getScope();
    const ranges = scope && text ? findMatches(scope, text) : [];
    const previous = state.current;
    const same = previous.text === text && previous.scope === scope && previous.index >= 0;
    state.current = { text, scope, ranges, index: -1 };
    if (ranges.length === 0) {
      clearMatches();
      setCount(text ? { active: 0, matches: 0 } : null);
      return;
    }
    show(same ? Math.min(previous.index, ranges.length - 1) : 0, !same);
  };

  const clear = () => {
    state.current = EMPTY_STATE;
    clearMatches();
    setCount(null);
  };

  const step = (forward: boolean) => {
    const text = live.current.query;
    if (!text) return;
    const fresh = state.current.text !== text;
    // Picks up content that changed since the last search, or typing that has not been searched yet.
    search(text);
    const { ranges, index } = state.current;
    if (fresh || ranges.length === 0) return;
    show((index + (forward ? 1 : -1) + ranges.length) % ranges.length, true);
  };

  const close = () => {
    clear();
    onClose();
  };

  // Searches as the user types, when the bar opens with text, and when the active tab changes.
  useEffect(() => {
    if (!open || !query) {
      clear();
      return;
    }
    const timer = setTimeout(() => search(query), FIND_TYPING_DELAY_MS);
    return () => clearTimeout(timer);
    // search and clear only read refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query, activeTabId]);

  // Keeps the count and highlights right while the tab's content changes, without moving the view.
  useEffect(() => {
    if (!open || !query) return;
    const scope = getScope();
    if (!scope) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (state.current.text === live.current.query) search(live.current.query);
      }, CONTENT_CHANGE_DELAY_MS);
    });
    observer.observe(scope, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
    // getScope follows activeTabId; search only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query, activeTabId]);

  // Ctrl+F focuses the input and selects its text, whether or not the bar was open.
  useEffect(() => {
    if (!open) return;
    const field = barRef.current?.querySelector("input");
    field?.focus();
    field?.select();
  }, [open, focusRequest]);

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

  // Never leave highlights behind after the bar goes away.
  useEffect(() => () => clearMatches(), []);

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
      className="flex shrink-0 items-center justify-end gap-1 border-b border-line bg-surface px-2 py-1"
    >
      <SearchInput
        value={query}
        onChange={setQuery}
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
