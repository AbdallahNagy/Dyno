import { apiDelete, apiGet, apiPost } from "../../../shared/api/client";
import type { CodeSuggestions } from "../../../shared/ui";
import type { ExplorerColumn, ExplorerObjects, ExplorerSchema } from "../model/explorer";
import type { FetchXmlToSql, SqlRow, SqlRunSnapshot, SqlToFetchXml } from "../model/types";

const BASE = "/api/sql-query";
/** Past the last message: rows only. */
const NO_MESSAGES = 2_147_483_647;
const on = (connectionId: string) => ({ meta: { connectionId } });
/** For stopping a query, which must not wait for somebody to sign in again. */
const atOnce = (connectionId: string) => ({ meta: { connectionId, anyCachedAuth: true } });

export async function startQuery(connectionId: string, sql: string, maxRows: number, allowChanges: boolean): Promise<string> {
  // A replay after a sign-in error would run the query twice.
  const { queryId } = await apiPost<{ queryId: string }>(
    `${BASE}/queries`,
    { sql, maxRows, ...(allowChanges && { allowChanges }) },
    { meta: { connectionId, noAuthRetry: true } },
  );
  return queryId;
}

export function readQuery(connectionId: string, queryId: string, messagesAfter: number): Promise<SqlRunSnapshot> {
  return apiGet(`${BASE}/queries/${queryId}`, { ...on(connectionId), params: { messagesAfter } });
}

export function cancelQuery(connectionId: string, queryId: string): Promise<SqlRunSnapshot> {
  return apiPost(`${BASE}/queries/${queryId}/cancel`, undefined, atOnce(connectionId));
}

/** Answers what the query waits for. Fails with 409 when it no longer waits. */
export async function confirmChange(connectionId: string, queryId: string, confirmationId: string, allow: boolean): Promise<void> {
  await apiPost(`${BASE}/queries/${queryId}/confirm`, { confirmationId, allow }, on(connectionId));
}

/** Stops the query if it still runs, and drops its results. */
export function deleteQuery(connectionId: string, queryId: string): Promise<void> {
  return apiDelete(`${BASE}/queries/${queryId}`, atOnce(connectionId));
}

export async function readRows(connectionId: string, queryId: string, set: number): Promise<SqlRow[]> {
  const { page } = await apiGet<SqlRunSnapshot>(`${BASE}/queries/${queryId}`, {
    ...on(connectionId),
    params: { set, messagesAfter: NO_MESSAGES },
  });
  return page?.rows ?? [];
}

export function readCsv(connectionId: string, queryId: string, set: number): Promise<string> {
  return apiGet(`${BASE}/queries/${queryId}/results/${set}.csv`, { ...on(connectionId), responseType: "text" });
}

export function convertToFetchXml(connectionId: string, sql: string): Promise<SqlToFetchXml> {
  return apiPost(`${BASE}/convert/sql-to-fetchxml`, { sql }, on(connectionId));
}

export function convertToSql(connectionId: string, fetchXml: string): Promise<FetchXmlToSql> {
  return apiPost(`${BASE}/convert/fetchxml-to-sql`, { fetchXml }, on(connectionId));
}

export async function suggest(connectionId: string, sql: string, position: number, allowChanges: boolean, signal: AbortSignal): Promise<CodeSuggestions> {
  return apiPost(`${BASE}/complete`, { sql, position, ...(allowChanges && { allowChanges }) }, { ...on(connectionId), signal });
}

export async function formatSql(connectionId: string, sql: string): Promise<string> {
  const { sql: formatted } = await apiPost<{ sql: string }>(`${BASE}/format`, { sql }, on(connectionId));
  return formatted;
}

export function readObjects(connectionId: string): Promise<ExplorerObjects> {
  return apiGet(`${BASE}/objects`, on(connectionId));
}

export function readColumns(connectionId: string, schema: ExplorerSchema, table: string): Promise<ExplorerColumn[]> {
  return apiGet(`${BASE}/objects/columns`, { ...on(connectionId), params: { schema, table } });
}

export function refreshMetadata(connectionId: string): Promise<void> {
  return apiPost(`${BASE}/metadata/refresh`, undefined, on(connectionId));
}
