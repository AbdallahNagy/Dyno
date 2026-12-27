import { useEffect, useState } from "react";
import { Alert, Badge, Button, Field, Modal, Select } from "../../../shared/ui";
import type { ClashResolution, ImportPlan, ImportSkipped } from "../model/collectionFile";

interface ImportCollectionsModalProps {
  plan: ImportPlan | null;
  fileName: string;
  onClose: () => void;
  onImport: (resolutions: ClashResolution[]) => void;
}

/** Shows what a collection file will add and asks what to do with name clashes. */
export function ImportCollectionsModal({ plan, fileName, onClose, onImport }: ImportCollectionsModalProps) {
  const [resolutions, setResolutions] = useState<ClashResolution[]>([]);

  useEffect(() => {
    setResolutions(plan ? plan.collections.map(() => "merge") : []);
  }, [plan]);

  const queryCount = plan
    ? plan.collections.reduce((sum, collection) => sum + collection.queries.length, 0)
      + plan.ungrouped.queries.length
    : 0;
  const canImport = plan !== null && (
    queryCount > 0 || plan.collections.some((collection) => !collection.existing)
  );

  return (
    <Modal open={plan !== null} title="Import queries" description={fileName} onClose={onClose}>
      {plan ? (
        <div className="flex min-h-0 flex-col gap-3">
          <ul className="flex flex-col gap-3" aria-label="Collections to import">
            {plan.collections.map((collection, index) => (
              <li
                key={`${collection.name}-${index}`}
                className="flex flex-col gap-2 rounded-sm border border-line bg-canvas p-3"
              >
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg-strong">
                    {collection.name}
                  </span>
                  <Badge>{countLabel(collection.queries.length)}</Badge>
                  {collection.existing
                    ? <Badge tone="warn">Name in use</Badge>
                    : <Badge tone="accent">New</Badge>}
                </div>
                {collection.queries.length ? (
                  <ol className="list-decimal pl-5 text-xs text-fg">
                    {collection.queries.map((query, queryIndex) => (
                      <li key={queryIndex}>
                        {query.name}
                        <span className="text-fg-muted"> · {query.table}</span>
                      </li>
                    ))}
                  </ol>
                ) : null}
                {collection.existing && collection.queries.length ? (
                  <Field label={`"${collection.existing.name}" already exists`}>
                    <Select
                      value={resolutions[index] ?? "merge"}
                      onChange={(event) => {
                        const value = event.target.value as ClashResolution;
                        setResolutions((current) => current.map((item, i) => (i === index ? value : item)));
                      }}
                    >
                      <option value="merge">Merge: add new queries to the end</option>
                      <option value="rename">Keep both: import as a new collection</option>
                      <option value="replace">
                        Replace: delete its {countLabel(collection.existing.queryCount)} first
                      </option>
                    </Select>
                  </Field>
                ) : null}
                <SkippedList skipped={collection.skipped} />
              </li>
            ))}
            {plan.ungrouped.queries.length || plan.ungrouped.skipped.length ? (
              <li className="flex flex-col gap-2 rounded-sm border border-line bg-canvas p-3">
                <div className="flex items-center gap-2">
                  <span className="flex-1 text-sm font-medium text-fg-strong">Ungrouped</span>
                  <Badge>{countLabel(plan.ungrouped.queries.length)}</Badge>
                </div>
                <SkippedList skipped={plan.ungrouped.skipped} />
              </li>
            ) : null}
          </ul>
          <p className="text-xs text-fg-muted">
            Imported queries are not tied to an environment, so they show for every connection.
            Queries already in the target collection are skipped.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" disabled={!canImport} onClick={() => onImport(resolutions)}>
              Import
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

function SkippedList({ skipped }: { skipped: ImportSkipped[] }) {
  if (!skipped.length) return null;
  return (
    <Alert tone="warn" title={`${countLabel(skipped.length)} will be skipped`}>
      <ul className="text-xs">
        {skipped.map((item, index) => (
          <li key={index}>
            {item.name}: {item.reason}
          </li>
        ))}
      </ul>
    </Alert>
  );
}

function countLabel(count: number): string {
  return count === 1 ? "1 query" : `${count} queries`;
}
