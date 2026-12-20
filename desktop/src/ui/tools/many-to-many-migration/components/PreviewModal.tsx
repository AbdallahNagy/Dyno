import { useEffect, useState } from "react";
import { Badge, DataTable, Field, Modal, Select, Spinner } from "../../../shared/ui";
import { useClassifyPairs } from "../api/useClassifyPairs";
import { pairActionLabels, pairActionTones, plannedPairAction, type PairAction } from "../model/pairAction";
import { usePairCount, usePreviewPairs } from "../api/usePreviewPairs";
import { useTargetPlan } from "../api/useTargetPlan";
import type { RelationshipInfo } from "../api/useRelationships";

interface PreviewModalProps {
  open: boolean;
  onClose: () => void;
  connectionId: string;
  relationship: RelationshipInfo;
  entity1Filter: string;
  entity2Filter: string;
  associate: boolean;
  disassociate: boolean;
  targets: { id: string; name: string }[];
  /** The target compared against when the dialog opens. */
  defaultTargetId: string | null;
}

const PAGE_SIZE = 50;

export function PreviewModal({
  open,
  onClose,
  connectionId,
  relationship,
  entity1Filter,
  entity2Filter,
  associate,
  disassociate,
  targets,
  defaultTargetId,
}: PreviewModalProps) {
  const [page, setPage] = useState(1);
  const [pagingCookieStack, setPagingCookieStack] = useState<(string | null)[]>([null]);
  const [targetId, setTargetId] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setPage(1);
      setPagingCookieStack([null]);
      setTargetId(defaultTargetId);
    }
  }, [open, defaultTargetId]);

  const currentCookie = pagingCookieStack[page - 1] ?? undefined;
  const comparedTarget = targets.find((t) => t.id === targetId) ?? null;
  const filters = {
    schemaName: relationship.schemaName,
    entity1Filter: entity1Filter || undefined,
    entity2Filter: entity2Filter || undefined,
  };

  const preview = usePreviewPairs(
    open
      ? {
          connectionId,
          ...filters,
          pageSize: PAGE_SIZE,
          pagingCookie: currentCookie,
          page,
        }
      : null,
  );
  const count = usePairCount(open ? { connectionId, ...filters } : null);
  const plan = useTargetPlan(
    open && comparedTarget
      ? {
          connectionId,
          targetConnectionId: comparedTarget.id,
          ...filters,
          disassociate,
        }
      : null,
  );

  const goNext = () => {
    if (!preview.data?.pagingCookie) return;
    setPagingCookieStack((prev) => [...prev, preview.data.pagingCookie]);
    setPage((p) => p + 1);
  };

  const goPrev = () => {
    if (page <= 1) return;
    setPagingCookieStack((prev) => prev.slice(0, -1));
    setPage((p) => p - 1);
  };

  const pagePairs = preview.data?.pairs ?? [];
  const classified = useClassifyPairs(
    open && comparedTarget && pagePairs.length > 0
      ? {
          connectionId,
          targetConnectionId: comparedTarget.id,
          schemaName: relationship.schemaName,
          pairs: pagePairs.map(({ id1, id2 }) => ({ id1, id2 })),
        }
      : null,
  );
  const statusByPair = new Map(
    (classified.data?.actions ?? []).map((a) => [`${a.id1}:${a.id2}`, a] as const),
  );
  const rows = pagePairs.map((pair) => {
    const status = statusByPair.get(`${pair.id1}:${pair.id2}`);
    return {
      ...pair,
      planned: plannedPairAction(associate, status?.action),
      missingSide: status?.missingSide ?? null,
    };
  });
  const missingTable = (side: 1 | 2 | null) =>
    side === 1 ? relationship.entity1.displayName : side === 2 ? relationship.entity2.displayName : null;

  return (
    <Modal open={open} onClose={onClose} title={`Preview — ${relationship.schemaName}`} widthClass="max-w-4xl">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex flex-col gap-0.5">
          <p className="text-sm font-medium text-fg-strong" aria-live="polite">
            {count.isLoading
              ? "Counting associations…"
              : count.error
                ? "Could not count the associations."
                : count.data
                  ? `${count.data.count.toLocaleString()} ${count.data.count === 1 ? "association" : "associations"}`
                  : null}
          </p>
          {plan.data && comparedTarget && (
            <p className="text-xs text-fg-muted">
              {plan.data.toAssociate.toLocaleString()} to associate · {plan.data.alreadyLinked.toLocaleString()} already
              linked · {plan.data.notFound.toLocaleString()} record not found
              {disassociate ? ` · ${plan.data.toDisassociate.toLocaleString()} to disassociate` : ""}
            </p>
          )}
        </div>
        <div className="flex items-end gap-3">
          {preview.isFetching && <Spinner size={14} />}
          {targets.length > 0 && (
            <Field label="Target">
              <Select
                value={comparedTarget?.id ?? ""}
                onChange={(e) => setTargetId(e.target.value || null)}
                className="w-64"
              >
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>
      </div>

      {classified.error && (
        <p className="text-sm text-danger bg-danger-soft border border-danger rounded-sm px-3 py-2">
          {(classified.error as Error).message}
        </p>
      )}

      {preview.error && (
        <p className="text-sm text-danger bg-danger-soft border border-danger rounded-sm px-3 py-2">
          {(preview.error as Error).message}
        </p>
      )}

      {/* The table scrolls inside the dialog so the pager stays below it. */}
      <DataTable
        className="flex-1 min-h-48"
        columns={[
          {
            key: "action",
            header: "Action",
            width: "9rem",
            render: (row) => (
              <ActionBadge
                planned={row.planned}
                checking={!!comparedTarget && classified.isLoading}
                missingTable={missingTable(row.missingSide)}
              />
            ),
          },
          {
            key: "name1",
            header: relationship.entity1.displayName,
            render: (row) => (
              <span title={`${row.name1 ?? ""} (${row.id1})`}>{row.name1 ?? row.id1}</span>
            ),
          },
          {
            key: "name2",
            header: relationship.entity2.displayName,
            render: (row) => (
              <span title={`${row.name2 ?? ""} (${row.id2})`}>{row.name2 ?? row.id2}</span>
            ),
          },
        ]}
        rows={rows}
        getRowKey={(row) => `${row.id1}:${row.id2}`}
        emptyMessage="No associations match the filters."
      />

      <div className="flex items-center justify-end gap-3 pt-1">
        <button
          type="button"
          onClick={goPrev}
          disabled={page <= 1 || preview.isLoading}
          className="text-xs text-fg-muted hover:text-fg-strong disabled:opacity-40 disabled:cursor-not-allowed"
        >
          ← Previous
        </button>
        <span className="text-xs text-fg-muted">Page {page}</span>
        <button
          type="button"
          onClick={goNext}
          disabled={!preview.data?.moreRecords || preview.isLoading}
          className="text-xs text-fg-muted hover:text-fg-strong disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Next →
        </button>
      </div>
    </Modal>
  );
}

function ActionBadge({
  planned,
  checking,
  missingTable,
}: {
  planned: PairAction | null;
  checking: boolean;
  missingTable: string | null;
}) {
  if (!planned) return <span className="text-fg-muted">{checking ? "Checking…" : "—"}</span>;
  return (
    <span title={planned === "notFound" && missingTable ? `The ${missingTable} record is not in the target` : undefined}>
      <Badge tone={pairActionTones[planned]}>{pairActionLabels[planned]}</Badge>
    </span>
  );
}
