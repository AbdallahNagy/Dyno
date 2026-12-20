import { useQueries } from "@tanstack/react-query";
import { Alert, Button, Modal, Spinner } from "../../../shared/ui";
import { apiPost } from "../../../shared/api/client";
import type { TargetPlan } from "../api/useTargetPlan";
import { DISASSOCIATE_EXPLANATION } from "../model/runState";

interface EnableDisassociateDialogProps {
  open: boolean;
  hasFilter: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function EnableDisassociateDialog({
  open,
  hasFilter,
  onCancel,
  onConfirm,
}: EnableDisassociateDialogProps) {
  return (
    <Modal open={open} onClose={onCancel} title="Turn on Disassociate?" widthClass="max-w-lg">
      <Alert tone="danger" title="Links in the target will be removed">
        {DISASSOCIATE_EXPLANATION}
      </Alert>
      <p className="text-sm text-fg">
        {hasFilter
          ? "Your filters limit which target links are in scope."
          : "No filters are set, so every link of this relationship in the target that is not in the source is removed."}
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>
          Keep Disassociate off
        </Button>
        <Button variant="danger" onClick={onConfirm}>
          Turn on Disassociate
        </Button>
      </div>
    </Modal>
  );
}

interface ConfirmDisassociateDialogProps {
  open: boolean;
  sourceConnectionId: string;
  schemaName: string;
  entity1Filter: string;
  entity2Filter: string;
  targets: { id: string; name: string }[];
  onCancel: () => void;
  onConfirm: (counts: Record<string, number>) => void;
}

export function ConfirmDisassociateDialog({
  open,
  sourceConnectionId,
  schemaName,
  entity1Filter,
  entity2Filter,
  targets,
  onCancel,
  onConfirm,
}: ConfirmDisassociateDialogProps) {
  const plans = useQueries({
    queries: targets.map((target) => ({
      queryKey: ["many-to-many", "plan-confirm", sourceConnectionId, target.id, schemaName, entity1Filter, entity2Filter],
      queryFn: () =>
        apiPost<TargetPlan>(
          "/api/many-to-many/plan",
          {
            schemaName,
            entity1Filter: entity1Filter || undefined,
            entity2Filter: entity2Filter || undefined,
            disassociate: true,
          },
          { meta: { connectionId: sourceConnectionId, targetConnectionId: target.id } },
        ),
      enabled: open,
      staleTime: 0,
      gcTime: 0,
    })),
  });

  const loading = plans.some((plan) => plan.isLoading);
  const error = plans.find((plan) => plan.error)?.error as Error | undefined;
  const ready = plans.every((plan) => plan.data);
  const blocked = plans.some((plan) => plan.data && plan.data.sourceCount === 0 && plan.data.toDisassociate > 0);

  return (
    <Modal open={open} onClose={onCancel} title="Confirm links to remove" widthClass="max-w-2xl">
      {loading && (
        <p className="flex items-center gap-2 text-sm text-fg-muted" aria-live="polite">
          <Spinner size={14} /> Checking each target…
        </p>
      )}
      {error && (
        <Alert tone="danger" title="Could not check which links would be removed">
          {error.message} Nothing has been changed.
        </Alert>
      )}
      {ready &&
        targets.map((target, index) => {
          const plan = plans[index]?.data;
          if (!plan) return null;
          return (
            <div key={target.id} className="flex flex-col gap-2">
              <p className="text-sm text-fg">
                {target.name}: {plan.toDisassociate.toLocaleString()} links will be removed
              </p>
              {plan.disassociations.length > 0 && (
                <div className="max-h-40 overflow-auto border border-line rounded-sm">
                  {plan.disassociations.map((pair) => (
                    <p key={`${pair.id1}:${pair.id2}`} className="px-3 py-1 text-xs text-fg">
                      {pair.name1 ?? pair.id1} ↔ {pair.name2 ?? pair.id2}
                    </p>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      {blocked && (
        <Alert tone="danger" title="The source returned no associations">
          Disassociate would remove every matching target link. The run is blocked until the source returns associations
          or Disassociate is turned off.
        </Alert>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="danger"
          disabled={!ready || blocked}
          onClick={() => {
            const counts: Record<string, number> = {};
            targets.forEach((target, index) => {
              counts[target.id] = plans[index]?.data?.toDisassociate ?? 0;
            });
            onConfirm(counts);
          }}
        >
          Confirm
        </Button>
      </div>
    </Modal>
  );
}
