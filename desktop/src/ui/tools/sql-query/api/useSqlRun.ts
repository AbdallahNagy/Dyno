import { useCallback, useEffect, useRef, useState } from "react";
import { isAnswered, isGone, problemOf } from "../model/problem";
import type { SqlConfirmation, SqlMessage, SqlProblem, SqlRunSnapshot } from "../model/types";
import { cancelQuery, confirmChange, deleteQuery, readQuery, startQuery } from "./sqlQueryApi";

const POLL_MS = 1_000;
/** Most queries end within a second or two, so the first polls come quicker. */
const FIRST_POLLS_MS = 200;
const FIRST_POLLS = 8;
/** Failed polls in a row before the query counts as lost. */
const MOST_FAILED_POLLS = 3;
/** While data changes, losing sight of the query is worse than waiting. */
const MOST_FAILED_POLLS_CHANGING = 30;

export interface SqlRun {
  /** Null until the sidecar has accepted the query, and for one it refused. */
  id: string | null;
  connectionId: string;
  sql: string;
  allowChanges: boolean;
  /** True from Run until the query has stopped, also while it cancels. */
  running: boolean;
  cancelling: boolean;
  snapshot: SqlRunSnapshot | null;
  messages: SqlMessage[];
  error: SqlProblem | null;
  /** The last question that was answered. A poll that was on its way can still bring it back. */
  answered: string | null;
  /** The sidecar dropped the results: nobody read them for an hour, or newer ones needed the memory. */
  expired: boolean;
}

interface Live {
  connectionId: string;
  id: string | null;
  cancelRequested: boolean;
  ended: boolean;
}

/** What the query waits for now. */
export function openQuestion(run: SqlRun | null): SqlConfirmation | null {
  const question = run?.running && !run.cancelling ? run.snapshot?.confirmation : null;
  return question && question.id !== run?.answered ? question : null;
}

/** Runs one query at a time for a tab, and drops its results with the next one, with the connection, or with the tab. */
export function useSqlRun(connectionId: string | null) {
  const [run, setRun] = useState<SqlRun | null>(null);
  const live = useRef<Live | null>(null);

  const drop = useCallback(() => {
    const current = live.current;
    live.current = null;
    // Nothing to tell the user: results that stay behind are dropped after an hour.
    if (current?.id) void deleteQuery(current.connectionId, current.id).catch(() => undefined);
  }, []);

  useEffect(() => {
    return () => {
      drop();
      setRun(null);
    };
  }, [connectionId, drop]);

  const start = useCallback(async (sql: string, maxRows: number, allowChanges: boolean) => {
    if (!connectionId) return;
    drop();
    const current: Live = { connectionId, id: null, cancelRequested: false, ended: false };
    live.current = current;
    const isCurrent = () => live.current === current;
    const update = (change: Partial<SqlRun>) => {
      if (isCurrent()) setRun((previous) => (previous ? { ...previous, ...change } : previous));
    };
    const end = (change: Partial<SqlRun>) => {
      current.ended = true;
      update({ ...change, running: false, cancelling: false });
    };

    setRun({
      id: null, connectionId, sql, allowChanges, running: true, cancelling: false,
      snapshot: null, messages: [], error: null, answered: null, expired: false,
    });

    try {
      current.id = await startQuery(connectionId, sql, maxRows, allowChanges);
    } catch (error) {
      const problem = problemOf(error);
      end({ error: problem, messages: [{ kind: "error", text: problem.message, line: problem.line }] });
      return;
    }

    if (!isCurrent()) {
      void deleteQuery(connectionId, current.id).catch(() => undefined);
      return;
    }
    if (current.cancelRequested) void cancelQuery(connectionId, current.id).catch(() => undefined);
    update({ id: current.id });

    const messages: SqlMessage[] = [];
    let failed = 0;
    let changing = false;
    for (let poll = 0; isCurrent(); poll++) {
      try {
        const snapshot = await readQuery(connectionId, current.id, messages.length);
        failed = 0;
        changing = snapshot.changes.some((change) => !change.ended);
        messages.push(...snapshot.messages);
        const change = { snapshot, messages: [...messages], error: snapshot.error };
        if (snapshot.status !== "running" && snapshot.status !== "cancelling") {
          end(change);
          return;
        }
        update(change);
      } catch (error) {
        if (isGone(error)) {
          end({ expired: true });
          return;
        }
        if (++failed >= (changing ? MOST_FAILED_POLLS_CHANGING : MOST_FAILED_POLLS)) {
          // Nobody can see any more what it changes.
          if (changing) void cancelQuery(connectionId, current.id).catch(() => undefined);
          end({ error: problemOf(error) });
          return;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, poll < FIRST_POLLS ? FIRST_POLLS_MS : POLL_MS));
    }
  }, [connectionId, drop]);

  const cancel = useCallback(() => {
    const current = live.current;
    if (!current || current.ended || current.cancelRequested) return;
    current.cancelRequested = true;
    setRun((previous) => (previous ? { ...previous, cancelling: true } : previous));
    if (current.id) void cancelQuery(current.connectionId, current.id).catch(() => undefined);
  }, []);

  /** Answers the question that is open. Throws when the answer did not arrive, and the question stays open. */
  const answer = useCallback(async (question: SqlConfirmation, allow: boolean) => {
    const current = live.current;
    if (!current?.id || current.ended) return;
    try {
      await confirmChange(current.connectionId, current.id, question.id, allow);
    } catch (error) {
      // The next poll says how the query ended.
      if (!isAnswered(error) && !isGone(error)) throw error;
    }
    if (live.current === current) setRun((previous) => (previous ? { ...previous, answered: question.id } : previous));
  }, []);

  const markExpired = useCallback(() => setRun((previous) => (previous ? { ...previous, expired: true } : previous)), []);

  // The effect above clears the run right after the connection changes; until then it must not show.
  const outdated = run !== null && run.connectionId !== connectionId;
  return { run: outdated ? null : run, outdated, start, cancel, answer, markExpired };
}
