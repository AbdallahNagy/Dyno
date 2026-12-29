import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isAnswered, isGone, problemOf } from "../model/problem";
import type { SqlChange, SqlConfirmation, SqlMessage, SqlProblem, SqlRunSnapshot } from "../model/types";
import { cancelQuery, confirmChange, deleteQuery, readQuery, startQuery } from "./sqlQueryApi";

const POLL_MS = 1_000;
/** Most queries end within a second or two, so the first polls come quicker. */
const FIRST_POLLS_MS = 200;
const FIRST_POLLS = 8;
/** Failed polls in a row before the query counts as lost. */
const MOST_FAILED_POLLS = 3;
/** While data changes, losing sight of the query is worse than waiting. */
const MOST_FAILED_POLLS_CHANGING = 30;
/** Waits between tries to stop a query. */
const STOP_RETRIES_MS = [300, 700, 1_500, 3_000];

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

/** A change the user allowed, until the sidecar reports on it. */
interface Allowed {
  change: SqlChange;
  /** How many statements had changed data before it. */
  after: number;
  /** Whether the request with the answer has ended. */
  sent: boolean;
}

interface Live {
  connectionId: string;
  id: string | null;
  cancelRequested: boolean;
  ended: boolean;
  /** Statements that changed data, as of the last poll. */
  changes: number;
  /** Whether one of them still runs. */
  changing: boolean;
  allowed: Allowed | null;
}

/** Whether the request got through, or there is nothing left to stop. Tries again, because data may be changing. */
async function arrives(send: () => Promise<unknown>): Promise<boolean> {
  for (const wait of [...STOP_RETRIES_MS, null]) {
    try {
      await send();
      return true;
    } catch (error) {
      if (isGone(error)) return true;
      if (wait === null) return false;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return false;
}

/** What the query waits for now. */
export function openQuestion(run: SqlRun | null): SqlConfirmation | null {
  const question = run?.running && !run.cancelling ? run.snapshot?.confirmation : null;
  return question && question.id !== run?.answered ? question : null;
}

/** With the change that was just allowed, which counts as running from then on. */
function withAllowed(snapshot: SqlRunSnapshot, allowed: Allowed | null): SqlRunSnapshot {
  return allowed ? { ...snapshot, changes: [...snapshot.changes.slice(0, allowed.after), allowed.change] } : snapshot;
}

/**
 * Runs one query at a time for a tab, and drops its results with the next one, with the connection, or with the tab.
 * `onStopFailed` hears about a query that could not be stopped and goes on.
 */
export function useSqlRun(connectionId: string | null, onStopFailed: () => void) {
  const [run, setRun] = useState<SqlRun | null>(null);
  const live = useRef<Live | null>(null);
  const stopFailed = useRef(onStopFailed);
  useLayoutEffect(() => {
    stopFailed.current = onStopFailed;
  });

  const drop = useCallback(() => {
    const current = live.current;
    live.current = null;
    if (!current?.id) return;
    const send = () => deleteQuery(current.connectionId, current.id!);
    // Nothing to tell the user: a query that only reads ends by itself, and its results are dropped after an hour.
    void (current.changing ? arrives(send) : send().catch(() => undefined));
  }, []);

  const sendCancel = useCallback(async (current: Live) => {
    if (await arrives(() => cancelQuery(current.connectionId, current.id!))) return;
    if (live.current !== current || current.ended) return;
    current.cancelRequested = false;
    setRun((previous) => (previous ? { ...previous, cancelling: false } : previous));
    stopFailed.current();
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
    const current: Live = { connectionId, id: null, cancelRequested: false, ended: false, changes: 0, changing: false, allowed: null };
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
    if (current.cancelRequested) void sendCancel(current);
    update({ id: current.id });

    const messages: SqlMessage[] = [];
    let failed = 0;
    for (let poll = 0; isCurrent(); poll++) {
      try {
        // A poll that was on its way while the user answered can still bring the question back.
        const answered = current.allowed?.sent ? current.allowed : null;
        const read = await readQuery(connectionId, current.id, messages.length);
        failed = 0;
        const ended = read.status !== "running" && read.status !== "cancelling";
        if (current.allowed && (ended || read.changes.length > current.allowed.after || (read.confirmation && current.allowed === answered))) current.allowed = null;
        current.changes = read.changes.length;
        const snapshot = withAllowed(read, current.allowed);
        current.changing = snapshot.changes.some((change) => !change.ended);
        messages.push(...snapshot.messages);
        const change = { snapshot, messages: [...messages], error: snapshot.error };
        if (ended) {
          end(change);
          return;
        }
        update(change);
      } catch (error) {
        if (isGone(error)) {
          end({ expired: true });
          return;
        }
        if (++failed >= (current.changing ? MOST_FAILED_POLLS_CHANGING : MOST_FAILED_POLLS)) {
          // Nobody can see any more what it changes.
          if (current.changing) void arrives(() => cancelQuery(connectionId, current.id!));
          end({ error: problemOf(error) });
          return;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, poll < FIRST_POLLS ? FIRST_POLLS_MS : POLL_MS));
    }
  }, [connectionId, drop, sendCancel]);

  const cancel = useCallback(() => {
    const current = live.current;
    if (!current || current.ended || current.cancelRequested) return;
    current.cancelRequested = true;
    setRun((previous) => (previous ? { ...previous, cancelling: true } : previous));
    if (current.id) void sendCancel(current);
  }, [sendCancel]);

  /** Answers the question that is open. Throws when the answer did not arrive, and the question stays open. */
  const answer = useCallback(async (question: SqlConfirmation, allow: boolean) => {
    const current = live.current;
    if (!current?.id || current.ended) return;
    const { operation, table, displayName, rows } = question;
    const allowed: Allowed | null = allow
      ? { change: { operation, table, displayName, rows, changed: 0, missing: 0, unknown: 0, ended: false }, after: current.changes, sent: false }
      : null;
    if (allowed) {
      current.allowed = allowed;
      current.changing = true;
      setRun((previous) => (previous?.snapshot ? { ...previous, snapshot: withAllowed(previous.snapshot, allowed) } : previous));
    }
    try {
      await confirmChange(current.connectionId, current.id, question.id, allow);
    } catch (error) {
      // The next poll says how the query ended.
      if (!isAnswered(error) && !isGone(error)) throw error;
      // An earlier yes can have arrived although it seemed to fail. This no is what counts.
      if (!allow && live.current === current) cancel();
    } finally {
      if (allowed) allowed.sent = true;
    }
    if (live.current === current) setRun((previous) => (previous ? { ...previous, answered: question.id } : previous));
  }, [cancel]);

  const markExpired = useCallback(() => setRun((previous) => (previous ? { ...previous, expired: true } : previous)), []);

  // The effect above clears the run right after the connection changes; until then it must not show.
  const outdated = run !== null && run.connectionId !== connectionId;
  return { run: outdated ? null : run, outdated, start, cancel, answer, markExpired };
}
