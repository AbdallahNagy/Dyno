import { useEffect, useRef, useState } from "react";
import { desktopBridge, type ToolWork } from "../../platform/desktopBridge";
import { useToolRuntime } from "../../shell/tool-runtime/useToolRuntime";

/** Also the most work a crash can lose. */
const SAVE_EVERY_MS = 1_000;

export interface SavedWorkOptions<T> {
  /**
   * Turns what was saved into work to go on with. It comes from disk and maybe from an older version, so check all of
   * it. Null leaves it alone.
   */
  restore: (data: unknown) => T | null | Promise<T | null>;
  /** Called once when saving starts to fail. */
  onSaveFailed?: (error: unknown) => void;
}

export interface SavedWork<T> {
  /** What an earlier tab left behind, or null to start fresh. */
  restored: T | null;
  /**
   * Call after every change. `take` is called when it is time to save, and when the tab or Dyno closes, so it must read
   * current values from refs. Null means that there is nothing worth keeping.
   */
  changed: (take: () => T | null) => void;
}

/** Work that an open tab has. Another tab must not open it too. */
const inUse = new Set<string>();
const claimOf = (toolId: string, id: string) => `${toolId}/${id}`;

/** Work from the same environment comes first, then the newest. */
function inOrder(works: ToolWork[], connectionId: string | null): ToolWork[] {
  return [...works.filter((work) => work.connectionId === connectionId), ...works.filter((work) => work.connectionId !== connectionId)];
}

/**
 * Keeps a tab's unfinished work, so that it is there again after the tab or Dyno closed. Null while it loads: render
 * nothing yet. Each open tab has work of its own, and a new tab takes over what a closed one left behind.
 * Never put passwords, tokens or Dataverse records in it. See desktop/docs/saved-work.md.
 */
export function useSavedWork<T>(options: SavedWorkOptions<T>): SavedWork<T> | null {
  const { toolId, connectionId } = useToolRuntime();
  const latest = useRef({ ...options, connectionId });
  latest.current = { ...options, connectionId };
  const [work, setWork] = useState<SavedWork<T> | null>(null);

  useEffect(() => {
    let closed = false;
    let id: string | null = null;
    /** What is on disk, null for nothing, undefined when unknown. */
    let written: string | null | undefined = null;
    let failing = false;
    let take: (() => T | null) | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const release = () => {
      if (id) inUse.delete(claimOf(toolId, id));
    };

    const flush = () => {
      clearTimeout(timer);
      timer = undefined;
      if (!id || !take) return;
      const data = take();
      const connection = latest.current.connectionId;
      const text = data === null ? null : JSON.stringify([connection, data]);
      if (text === written) return;
      written = text;
      const saving = data === null ? desktopBridge.removeToolWork(toolId, id) : desktopBridge.saveToolWork(toolId, id, connection, data);
      saving.then(
        () => {
          failing = false;
        },
        (error: unknown) => {
          // The next change tries again, even one back to the same text.
          written = undefined;
          if (!failing) latest.current.onSaveFailed?.(error);
          failing = true;
        },
      );
    };

    const load = async () => {
      let restored: T | null = null;
      const works = await desktopBridge.listToolWork(toolId).catch(() => []);
      for (const candidate of inOrder(works, latest.current.connectionId)) {
        if (closed) return;
        if (inUse.has(claimOf(toolId, candidate.id))) continue;
        id = candidate.id;
        inUse.add(claimOf(toolId, id));
        restored = await Promise.resolve(candidate.data).then((data) => latest.current.restore(data)).catch(() => null);
        if (restored !== null) {
          written = undefined;
          break;
        }
        release();
        id = null;
      }
      if (closed) return release();
      if (!id) {
        id = crypto.randomUUID();
        inUse.add(claimOf(toolId, id));
      }
      setWork({
        restored,
        changed: (next) => {
          take = next;
          // Not put off by later changes, or someone who types on would never be saved.
          timer ??= setTimeout(flush, SAVE_EVERY_MS);
        },
      });
    };
    void load();

    window.addEventListener("beforeunload", flush);
    return () => {
      closed = true;
      window.removeEventListener("beforeunload", flush);
      flush();
      release();
      setWork(null);
    };
  }, [toolId]);

  return work;
}
