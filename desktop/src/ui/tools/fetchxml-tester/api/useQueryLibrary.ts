import { useCallback, useEffect, useState } from "react";
import { applyImport, type ClashResolution, type ImportPlan, type ImportSummary } from "../model/collectionFile";
import {
  createCollection,
  deleteCollection,
  deleteQuery,
  loadLibrary,
  moveQuery,
  moveQueryToCollection,
  QUERY_LIBRARY_CHANGED_EVENT,
  renameCollection,
  saveQuery,
  updateQueryDetails,
  updateQueryFetchXml,
  writeLibrary,
  type LibraryResult,
  type QueryDetails,
  type SaveQueryInput,
  type SaveQueryResult,
} from "../model/queryLibrary";
import type { QueryLibraryState } from "../model/types";

const WRITE_FAILED = "The query library could not be saved.";

/** The saved query library in localStorage, shared by every FetchXML Tester tab. */
export function useQueryLibrary() {
  const [library, setLibrary] = useState<QueryLibraryState>(() => loadLibrary(localStorage));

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

  /** Applies a change to the stored library, so edits from another tab are not lost. */
  const commit = useCallback(<T extends { ok: true; library: QueryLibraryState } | { ok: false; error: string }>(
    change: (current: QueryLibraryState) => T,
  ): T | { ok: false; error: string } => {
    const result = change(loadLibrary(localStorage));
    if (!result.ok) return result;
    try {
      writeLibrary(localStorage, result.library);
    } catch {
      return { ok: false, error: WRITE_FAILED };
    }
    window.dispatchEvent(new Event(QUERY_LIBRARY_CHANGED_EVENT));
    return result;
  }, []);

  const save = useCallback(
    (input: SaveQueryInput): SaveQueryResult => commit((current) => saveQuery(current, input)),
    [commit],
  );

  const updateFetchXml = useCallback(
    (id: string, fetchXml: string): LibraryResult =>
      commit((current) => updateQueryFetchXml(current, id, fetchXml)),
    [commit],
  );

  const updateDetails = useCallback(
    (id: string, details: QueryDetails): LibraryResult =>
      commit((current) => updateQueryDetails(current, id, details)),
    [commit],
  );

  const remove = useCallback(
    (id: string): LibraryResult => commit((current) => ({ ok: true, library: deleteQuery(current, id) })),
    [commit],
  );

  const move = useCallback(
    (id: string, targetId: string, position: "before" | "after"): LibraryResult =>
      commit((current) => ({ ok: true, library: moveQuery(current, id, targetId, position) })),
    [commit],
  );

  const moveToCollection = useCallback(
    (id: string, collectionId: string | null): LibraryResult =>
      commit((current) => ({ ok: true, library: moveQueryToCollection(current, id, collectionId) })),
    [commit],
  );

  const addCollection = useCallback(
    (name: string): LibraryResult => commit((current) => createCollection(current, name)),
    [commit],
  );

  const rename = useCallback(
    (id: string, name: string): LibraryResult => commit((current) => renameCollection(current, id, name)),
    [commit],
  );

  const removeCollection = useCallback(
    (id: string): LibraryResult => commit((current) => ({ ok: true, library: deleteCollection(current, id) })),
    [commit],
  );

  const importPlan = useCallback(
    (
      plan: ImportPlan,
      resolutions: readonly ClashResolution[],
    ): { ok: true; summary: ImportSummary } | { ok: false; error: string } => {
      const applied = applyImport(loadLibrary(localStorage), plan, resolutions);
      const result = commit(() => ({ ok: true as const, library: applied.library }));
      return result.ok ? { ok: true, summary: applied.summary } : result;
    },
    [commit],
  );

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
    updateFetchXml,
    updateDetails,
    remove,
    move,
    moveToCollection,
    addCollection,
    renameCollection: rename,
    removeCollection,
    importPlan,
    reload,
  };
}

export type QueryLibraryApi = ReturnType<typeof useQueryLibrary>;
