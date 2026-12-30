import { useCallback, useEffect, useMemo, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import {
  Alert,
  ConnectionsBar,
  FetchXmlFilterModal,
  Spinner,
  ToastProvider,
  ToolSurface,
  useToast,
} from "../../shared/ui";
import { useConnections, useTabConnection } from "../../shared/connections";
import { usePrimaryAction } from "../../shared/keyboard";
import { useToolStatus } from "../../shared/status";
import { RelationshipListPanel } from "./components/RelationshipListPanel";
import { RelationshipDetails } from "./components/RelationshipDetails";
import { RunOptions } from "./components/RunOptions";
import { TargetChip } from "./components/TargetChip";
import { TargetResultsTable } from "./components/TargetResultsTable";
import { PreviewModal } from "./components/PreviewModal";
import { ConfirmDisassociateDialog, EnableDisassociateDialog } from "./components/DisassociateDialogs";
import type { RelationshipInfo } from "./api/useRelationships";
import { useRunJobs, useStartRun, type ManyToManyJobStatus } from "./api/useRunJobs";
import {
  DISASSOCIATE_EXPLANATION,
  isJobActive,
  nextPendingTargets,
  settingsKey,
  targetState,
  type ManyToManySettings,
} from "./model/runState";

export default function ManyToManyMigration() {
  return (
    <ToastProvider>
      <ManyToManyMigrationPage />
    </ToastProvider>
  );
}

interface TargetJob {
  targetId: string;
  jobId: string;
  key: string;
}

const NO_RESULTS: Record<string, ManyToManyJobStatus> = {};

function ManyToManyMigrationPage() {
  const { connectionId: sourceId, setConnectionId: setSourceId } = useTabConnection();
  const { connections } = useConnections();
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [relationship, setRelationship] = useState<RelationshipInfo | null>(null);
  const [filter1, setFilter1] = useState("");
  const [filter2, setFilter2] = useState("");
  const [associate, setAssociate] = useState(true);
  const [disassociate, setDisassociate] = useState(false);
  const [enableDisassociateOpen, setEnableDisassociateOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [filterSide, setFilterSide] = useState<1 | 2 | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [jobs, setJobs] = useState<TargetJob[]>([]);
  const [resultsByKey, setResultsByKey] = useState<Record<string, Record<string, ManyToManyJobStatus>>>({});
  const [startErrors, setStartErrors] = useState<Record<string, string>>({});
  const { showToast } = useToast();
  const { mutateAsync: startRun, isPending } = useStartRun();

  const nameOf = useCallback(
    (id: string) => connections.find((c) => c.id === id)?.displayName ?? "",
    [connections],
  );

  useEffect(() => {
    setRelationship(null);
    setFilter1("");
    setFilter2("");
  }, [sourceId]);

  const settings: ManyToManySettings | null =
    relationship && sourceId
      ? {
          schemaName: relationship.schemaName,
          entity1Filter: filter1 || undefined,
          entity2Filter: filter2 || undefined,
          associate,
          disassociate,
          sourceConnectionId: sourceId,
        }
      : null;
  const key = settings ? settingsKey(settings) : null;
  const results = key ? (resultsByKey[key] ?? NO_RESULTS) : NO_RESULTS;

  const currentJobs = useMemo(() => jobs.filter((job) => job.key === key), [jobs, key]);
  const jobQueries = useRunJobs(currentJobs.map((job) => job.jobId));
  const liveJobs = useMemo(() => {
    const map: Record<string, ManyToManyJobStatus> = {};
    currentJobs.forEach((job, index) => {
      const data = jobQueries[index]?.data;
      if (data) map[job.targetId] = data;
    });
    return map;
  }, [jobQueries, currentJobs]);

  useEffect(() => {
    if (!key) return;
    setResultsByKey((current) => {
      const next = { ...(current[key] ?? {}) };
      let changed = false;
      for (const [targetId, job] of Object.entries(liveJobs)) {
        if (!isJobActive(job) && next[targetId] !== job) {
          next[targetId] = job;
          changed = true;
        }
      }
      return changed ? { ...current, [key]: next } : current;
    });
  }, [key, liveJobs]);

  const targets = targetIds.filter((id) => id !== sourceId && connections.some((c) => c.id === id));
  const runningIds = new Set(
    targets.filter((id) => liveJobs[id] && isJobActive(liveJobs[id])),
  );
  const pending = nextPendingTargets(targets, results, runningIds);
  const anyRunning = runningIds.size > 0;
  const doneCount = targets.filter((id) => results[id] && !isJobActive(results[id])).length;

  const statusContent = useMemo(() => {
    if (targets.length === 0) return null;
    return (
      <span className="inline-flex items-center gap-1">
        {anyRunning && <Spinner size={12} />}
        Many-to-Many: {doneCount} of {targets.length} targets done
      </span>
    );
  }, [anyRunning, doneCount, targets.length]);
  useToolStatus(statusContent);

  const canStart =
    !!settings &&
    pending.length > 0 &&
    (associate || disassociate) &&
    !isPending &&
    !anyRunning;

  const startTargets = async (ids: string[], confirmed?: Record<string, number>) => {
    if (!settings || !key) return;
    setStartErrors({});
    for (const targetId of ids) {
      try {
        const res = await startRun({
          ...settings,
          targetConnectionId: targetId,
          confirmedDisassociateCount: confirmed?.[targetId],
        });
        setJobs((current) => [
          ...current.filter((job) => !(job.key === key && job.targetId === targetId)),
          { targetId, jobId: res.jobId, key },
        ]);
        setResultsByKey((current) => {
          const kept = { ...(current[key] ?? {}) };
          delete kept[targetId];
          return { ...current, [key]: kept };
        });
      } catch (err) {
        const message = (err as Error).message;
        setStartErrors((current) => ({ ...current, [targetId]: message }));
        showToast(message, "error");
      }
    }
  };

  const handleStart = () => {
    if (!canStart) return;
    if (disassociate) setConfirmOpen(true);
    else void startTargets(pending);
  };

  const startLabel = anyRunning
    ? "Running…"
    : targets.length === 1
      ? `Run on ${nameOf(targets[0]!)}`
      : `Run on ${targets.length} targets`;

  usePrimaryAction({
    label: startLabel,
    enabled: canStart,
    run: handleStart,
  });

  const resultRows = targets
    .map((id) => {
      const job = liveJobs[id] ?? results[id];
      const running = runningIds.has(id);
      if (!job && !startErrors[id]) return null;
      return {
        id,
        name: nameOf(id),
        state: startErrors[id] && !job ? ("failed" as const) : targetState(job, running),
        job:
          job ??
          (startErrors[id]
            ? {
                status: "failed" as const,
                processed: 0,
                total: 0,
                associated: 0,
                alreadyLinked: 0,
                notFound: 0,
                disassociated: 0,
                failed: 1,
                errors: [{ pair: "N/A", message: startErrors[id]! }],
              }
            : undefined),
        canRetry: !anyRunning && !isPending,
      };
    })
    .filter((row) => row !== null);

  return (
    <ToolSurface bleed className="gap-4">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <ConnectionsBar
          connections={connections}
          sourceId={sourceId ?? ""}
          onSourceChange={setSourceId}
          targetIds={targets}
          targetsLabel={targets.length > 1 ? `Targets · ${doneCount} of ${targets.length} done` : "Target"}
          renderTarget={(id) => (
            <TargetChip
              name={nameOf(id)}
              state={targetState(liveJobs[id] ?? results[id], runningIds.has(id))}
              onRemove={() => setTargetIds((ids) => ids.filter((t) => t !== id))}
            />
          )}
          onAddTarget={(id) => setTargetIds((ids) => [...ids.filter((t) => t !== id), id])}
        />
        <RunOptions
          associate={associate}
          disassociate={disassociate}
          onAssociateChange={setAssociate}
          onDisassociateChange={(on) => (on ? setEnableDisassociateOpen(true) : setDisassociate(false))}
          previewDisabled={!relationship}
          onOpenPreview={() => setPreviewOpen(true)}
          startLabel={startLabel}
          startDisabled={!canStart}
          isStarting={isPending}
          onStart={handleStart}
        />
      </div>

      {disassociate && (
        <Alert tone="danger" title="Disassociate is on">
          {DISASSOCIATE_EXPLANATION}
        </Alert>
      )}

      <Group className="flex flex-1 min-h-0">
        <Panel defaultSize="35%" minSize="15%" className="flex flex-col min-h-0">
          <RelationshipListPanel
            connectionId={sourceId || null}
            selected={relationship}
            onSelect={(next) => {
              setRelationship(next);
              setFilter1("");
              setFilter2("");
            }}
          />
        </Panel>
        <Separator className="w-1 mx-1 cursor-col-resize bg-raised hover:bg-accent active:bg-accent transition-colors" />
        <Panel minSize="15%" className="flex flex-col min-h-0 gap-3 overflow-auto">
          <RelationshipDetails
            relationship={relationship}
            filter1={filter1}
            filter2={filter2}
            onEditFilter1={() => setFilterSide(1)}
            onEditFilter2={() => setFilterSide(2)}
            onClearFilter1={() => setFilter1("")}
            onClearFilter2={() => setFilter2("")}
          />
          <TargetResultsTable
            rows={resultRows}
            onRetry={(id) => {
              if (disassociate) setConfirmOpen(true);
              else void startTargets([id]);
            }}
          />
        </Panel>
      </Group>

      {relationship && (
        <FetchXmlFilterModal
          open={filterSide !== null}
          onClose={() => setFilterSide(null)}
          value={filterSide === 2 ? filter2 : filter1}
          title={
            filterSide === 2
              ? `Filter ${relationship.entity2.displayName}`
              : `Filter ${relationship.entity1.displayName}`
          }
          hint="Enter the <filter> and <link-entity> elements, or paste full FetchXML. Leave blank to include every association."
          onApply={(filter) => {
            if (filterSide === 2) setFilter2(filter);
            else setFilter1(filter);
            setFilterSide(null);
          }}
        />
      )}

      {relationship && sourceId && (
        <PreviewModal
          open={previewOpen}
          onClose={() => setPreviewOpen(false)}
          connectionId={sourceId}
          relationship={relationship}
          entity1Filter={filter1}
          entity2Filter={filter2}
          associate={associate}
          disassociate={disassociate}
          targets={targets.map((id) => ({ id, name: nameOf(id) }))}
          defaultTargetId={pending[0] ?? targets[0] ?? null}
        />
      )}

      <EnableDisassociateDialog
        open={enableDisassociateOpen}
        hasFilter={!!filter1.trim() || !!filter2.trim()}
        onCancel={() => setEnableDisassociateOpen(false)}
        onConfirm={() => {
          setDisassociate(true);
          setEnableDisassociateOpen(false);
        }}
      />

      {relationship && sourceId && (
        <ConfirmDisassociateDialog
          open={confirmOpen}
          sourceConnectionId={sourceId}
          schemaName={relationship.schemaName}
          entity1Filter={filter1}
          entity2Filter={filter2}
          targets={pending.map((id) => ({ id, name: nameOf(id) }))}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={(counts) => {
            setConfirmOpen(false);
            void startTargets(pending, counts);
          }}
        />
      )}
    </ToolSurface>
  );
}
