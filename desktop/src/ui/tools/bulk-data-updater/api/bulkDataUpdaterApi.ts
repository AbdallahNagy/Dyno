import { apiGet, apiPost } from "../../../shared/api/client";
import type { EntityInfo } from "../../../shared/contracts/dataverse";
import type {
  AttributeSummary,
  Capabilities,
  FetchPage,
  RunState,
  StartRunRequest,
  StartRunResponse,
  ViewInfo,
} from "../model/types";

const base = "/api/bulk-data-updater";

function connection(connectionId: string) {
  return { meta: { connectionId } };
}

/** Non-idempotent calls must not be replayed by the 401 refresh. */
function mutation(connectionId: string) {
  return { meta: { connectionId, noAuthRetry: true } };
}

export function fetchEntities(connectionId: string) {
  return apiGet<EntityInfo[]>("/api/metadata/entities", connection(connectionId));
}

export function fetchViews(connectionId: string, entity: string) {
  return apiGet<ViewInfo[]>(
    `/api/metadata/entities/${encodeURIComponent(entity)}/views`,
    connection(connectionId),
  );
}

/** Display names for a linked table's columns in the records grid. */
export function fetchAttributes(connectionId: string, entity: string) {
  return apiGet<AttributeSummary[]>(
    `/api/metadata/entities/${encodeURIComponent(entity)}/attributes`,
    connection(connectionId),
  );
}

export function fetchCapabilities(connectionId: string, entity: string) {
  return apiGet<Capabilities>(
    `${base}/capabilities?entity=${encodeURIComponent(entity)}`,
    connection(connectionId),
  );
}

export interface FetchPageRequest {
  fetchXml: string;
  page: number;
  pageSize: number;
  pagingCookie: string | null;
  /** Send the query as is, for a query with top, which cannot be paged. */
  preserveFetchXml: boolean;
}

export function fetchRecordsPage(connectionId: string, request: FetchPageRequest, signal?: AbortSignal) {
  return apiPost<FetchPage>(
    "/api/fetch/execute",
    { ...request, valueMode: "formatted" },
    { ...connection(connectionId), signal },
  );
}

export function startRun(connectionId: string, body: StartRunRequest) {
  return apiPost<StartRunResponse>(`${base}/runs`, body, mutation(connectionId));
}

export function fetchRun(connectionId: string, jobId: string, after: number) {
  return apiGet<RunState>(
    `${base}/runs/${encodeURIComponent(jobId)}?after=${after}`,
    connection(connectionId),
  );
}

export function cancelRun(connectionId: string, jobId: string) {
  return apiPost<RunState>(
    `${base}/runs/${encodeURIComponent(jobId)}/cancel`,
    undefined,
    connection(connectionId),
  );
}
