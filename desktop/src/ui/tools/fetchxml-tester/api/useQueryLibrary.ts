import { useCallback, useEffect, useState } from "react";
import {
  createCollection,
  deleteCollection,
  deleteQuery,
  loadLibrary,
  moveQuery,
  QUERY_LIBRARY_CHANGED_EVENT,
  renameCollection,
  reorderQuery,
  saveQuery,
  writeLibrary,
  type LibraryResult,
  type SaveQueryInput,
} from "../model/queryLibrary";
import { applyImport, type ClashAction, type CollectionFile } from "../model/queryLibraryIo";
import type { QueryLibrary } from "../model/types";

export function useQueryLibrary() {
  const [library, setLibrary] = useState<QueryLibrary>(() => loadLibrary(localStorage));

  const refresh = useCallback(() => {
    setLibrary(loadLibrary(localStorage));
  }, []);

  useEffect(() => {
    window.addEventListener("storage", refresh);
    window.addEventListener(QUERY_LIBRARY_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(QUERY_LIBRARY_CHANGED_EVENT, refresh);
    };
  }, [refresh]);

  const persist = useCallback((next: QueryLibrary) => {
    writeLibrary(localStorage, next);
    window.dispatchEvent(new Event(QUERY_LIBRARY_CHANGED_EVENT));
  }, []);

  const run = useCallback((mutate: (current: QueryLibrary) => LibraryResult | QueryLibrary): LibraryResult => {
    try {
      const current = loadLibrary(localStorage);
      const result = mutate(current);
      const next = "ok" in result ? result : { ok: true as const, library: result };
      if (!next.ok) return next;
      persist(next.library);
      return next;
    } catch {
      return { ok: false, error: "The query library could not be saved." };
    }
  }, [persist]);

  const save = useCallback((input: SaveQueryInput): LibraryResult => run((current) => saveQuery(current, input)), [run]);

  const remove = useCallback((id: string) => {
    const result = run((current) => deleteQuery(current, id));
    return result.ok;
  }, [run]);

  const addCollection = useCallback((name: string) => run((current) => createCollection(current, name)), [run]);

  const updateCollection = useCallback(
    (id: string, name: string) => run((current) => renameCollection(current, id, name)),
    [run],
  );

  const removeCollection = useCallback((id: string) => {
    const result = run((current) => deleteCollection(current, id));
    return result.ok;
  }, [run]);

  const relocate = useCallback((queryId: string, collectionId: string | null) => {
    const result = run((current) => moveQuery(current, queryId, collectionId));
    return result.ok;
  }, [run]);

  const reorder = useCallback((queryId: string, toIndex: number) => {
    const result = run((current) => reorderQuery(current, queryId, toIndex));
    return result.ok;
  }, [run]);

  const importFile = useCallback((
    file: CollectionFile,
    clashActions: Record<string, ClashAction>,
    context: { connectionId: string; environment: string },
  ) => run((current) => applyImport(current, file, clashActions, context)), [run]);

  const reload = useCallback(() => {
    try {
      refresh();
      return true;
    } catch {
      return false;
    }
  }, [refresh]);

  return {
    library,
    save,
    remove,
    addCollection,
    updateCollection,
    removeCollection,
    relocate,
    reorder,
    importFile,
    reload,
  };
}
