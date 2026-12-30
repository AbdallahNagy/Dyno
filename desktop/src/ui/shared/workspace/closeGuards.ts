import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useToolRuntime } from "../../shell/tool-runtime/useToolRuntime";

/** Asked before work is cut off that cannot be undone or taken up again. */
interface LeaveQuestion {
  /** What is still going on, one line for each tab. */
  messages: string[];
  onStop: () => void;
}

/** What each busy tab is doing, by tab id. */
const guards = new Map<string, string>();
let question: LeaveQuestion | null = null;
const listeners = new Set<() => void>();

function ask(next: LeaveQuestion | null) {
  question = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/**
 * Goes on at once, unless one of these tabs is in the middle of something that would be cut off. Then the user decides.
 * Null means every tab.
 */
export function leaveTabs(tabIds: readonly string[] | null, goOn: () => void) {
  const busy = [...guards.keys()].filter((id) => tabIds === null || tabIds.includes(id));
  if (busy.length === 0) {
    goOn();
    return;
  }
  ask({
    messages: busy.map((id) => guards.get(id)!),
    onStop: () => {
      // Asked once is enough, also when closing the window is what follows.
      for (const id of busy) guards.delete(id);
      ask(null);
      goOn();
    },
  });
}

/** The open question, for the shell to show. */
export function useLeaveQuestion() {
  return { question: useSyncExternalStore(subscribe, () => question), onStay: () => ask(null) };
}

/**
 * While `message` is set, Dyno asks before it closes this tab, moves it to another environment, or closes itself. Use
 * it only for work that is lost halfway, such as changing records. The message says what is going on.
 */
export function useCloseGuard(message: string | null) {
  const { instanceId } = useToolRuntime();
  const guarded = message !== null;
  const latest = useRef(message);
  useLayoutEffect(() => {
    latest.current = message;
    // Only while it still guards: the user may have said to stop.
    if (message !== null && guards.has(instanceId)) guards.set(instanceId, message);
  }, [instanceId, message]);
  useEffect(() => {
    if (!guarded) return;
    guards.set(instanceId, latest.current ?? "");
    return () => {
      guards.delete(instanceId);
    };
  }, [instanceId, guarded]);
}

/** Holds back the window while a tab is guarded. The main process then asks. See `closeQuestion.ts` there. */
export function useWindowCloseGuard() {
  useEffect(() => {
    const hold = (event: BeforeUnloadEvent) => {
      if (guards.size > 0) event.preventDefault();
    };
    window.addEventListener("beforeunload", hold);
    return () => window.removeEventListener("beforeunload", hold);
  }, []);
}
