import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { EntityInfo } from "../../../shared/contracts/dataverse";
import { Combobox, Input, Select } from "../../../shared/ui";
import { fetchRecordsPage } from "../api/bulkDataUpdaterApi";
import { bulkDataUpdaterKeys } from "../api/queryKeys";
import { toBulkDataUpdaterError } from "../model/apiError";
import { lookupSearchXml } from "../model/fetchXml";
import type { ColumnInfo, LookupValue } from "../model/types";

/** Picks one record for a lookup column: the target table first when the lookup has several. */
export function LookupPicker({
  connectionId,
  column,
  entities,
  value,
  onChange,
}: {
  connectionId: string;
  column: ColumnInfo;
  entities: readonly EntityInfo[];
  value: LookupValue | null;
  onChange: (value: LookupValue | null) => void;
}) {
  const targets = useMemo(() => column.targets ?? [], [column.targets]);
  const [target, setTarget] = useState(value?.logicalName ?? targets[0] ?? "");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const info = entities.find((e) => e.logicalName === target);
  const records = useQuery({
    queryKey: bulkDataUpdaterKeys.lookup(connectionId, target, debounced),
    queryFn: () =>
      fetchRecordsPage(connectionId, {
        fetchXml: lookupSearchXml(target, info!.primaryIdAttribute, info!.primaryNameAttribute, debounced),
        page: 1,
        pageSize: 50,
        pagingCookie: null,
        preserveFetchXml: true,
      }),
    enabled: !!connectionId && !!info?.primaryNameAttribute,
  });

  const options = useMemo(() => {
    const list = (records.data?.records ?? []).map((record) => ({
      value: String(record[info!.primaryIdAttribute] ?? ""),
      label: String(record[info!.primaryNameAttribute] ?? "(no name)"),
    }));
    if (value && value.logicalName === target && !list.some((o) => o.value === value.id)) {
      list.unshift({ value: value.id, label: value.name });
    }
    return list.filter((o) => o.value);
  }, [info, records.data, target, value]);

  const tableLabel = (name: string) => entities.find((e) => e.logicalName === name)?.displayName ?? name;

  return (
    <div className="flex flex-col gap-1.5">
      {targets.length > 1 ? (
        <Select
          aria-label="Table"
          value={target}
          onChange={(event) => {
            setTarget(event.target.value);
            onChange(null);
          }}
        >
          {targets.map((name) => (
            <option key={name} value={name}>
              {tableLabel(name)}
            </option>
          ))}
        </Select>
      ) : null}
      <Input
        type="search"
        aria-label={`Search ${tableLabel(target)}`}
        placeholder={`Search ${tableLabel(target)}`}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <Combobox
        aria-label="Record"
        value={value?.logicalName === target ? value.id : ""}
        options={options}
        placeholder={records.isLoading ? "Loading…" : "Select a record"}
        emptyMessage={records.isError ? toBulkDataUpdaterError(records.error) : "No matching records."}
        onChange={(id) => {
          const option = options.find((o) => o.value === id);
          onChange(option ? { id, logicalName: target, name: option.label } : null);
        }}
      />
    </div>
  );
}
