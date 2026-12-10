import type { EntityInfo } from "../../../shared/contracts/dataverse";
import type { Capabilities, ColumnInfo, FetchPage, RunState, ViewInfo } from "../model/types";

export const jobId = "40000000-0000-0000-0000-000000000001";
export const accountIds = [
  "a0000000-0000-0000-0000-000000000001",
  "a0000000-0000-0000-0000-000000000002",
  "a0000000-0000-0000-0000-000000000003",
];

export const entitiesFixture: EntityInfo[] = [
  { logicalName: "account", displayName: "Account", primaryIdAttribute: "accountid", primaryNameAttribute: "name", isCustom: false },
  { logicalName: "contact", displayName: "Contact", primaryIdAttribute: "contactid", primaryNameAttribute: "fullname", isCustom: false },
];

export const accountFetch =
  '<fetch><entity name="account"><attribute name="name" /><attribute name="address1_city" /><link-entity name="contact" from="contactid" to="primarycontactid"><attribute name="fullname" /></link-entity></entity></fetch>';

export const viewsFixture: ViewInfo[] = [
  { id: "v1", name: "Active Accounts", kind: "system", isDefault: true, fetchXml: accountFetch },
  { id: "v2", name: "My Accounts", kind: "personal", isDefault: false, fetchXml: '<fetch><entity name="account"><attribute name="name" /></entity></fetch>' },
];

function column(partial: Partial<ColumnInfo> & Pick<ColumnInfo, "logicalName" | "displayName" | "kind">): ColumnInfo {
  return { updatable: true, isSecured: false, ...partial };
}

export function capabilitiesFixture(overrides: Partial<Capabilities> = {}): Capabilities {
  return {
    entity: "account",
    primaryIdAttribute: "accountid",
    primaryNameAttribute: "name",
    updateMultiple: true,
    blockedReason: null,
    columns: [
      column({ logicalName: "accountid", displayName: "Account", kind: "other", updatable: false }),
      column({ logicalName: "name", displayName: "Account Name", kind: "text", maxLength: 160 }),
      column({ logicalName: "address1_city", displayName: "City", kind: "text", maxLength: 80 }),
      column({ logicalName: "description", displayName: "Description", kind: "memo", maxLength: 2000 }),
      column({
        logicalName: "industrycode",
        displayName: "Industry",
        kind: "choice",
        options: [
          { value: 1, label: "Accounting" },
          { value: 2, label: "Retail" },
        ],
      }),
      column({ logicalName: "numberofemployees", displayName: "Employees", kind: "integer", minValue: 0, maxValue: 1000 }),
    ],
    states: [
      { value: 0, label: "Active", blocked: false, reasons: [{ value: 1, label: "Active" }] },
      {
        value: 1,
        label: "Inactive",
        blocked: false,
        reasons: [
          { value: 2, label: "Inactive" },
          { value: 3, label: "Closed" },
        ],
      },
      { value: 2, label: "Won", blocked: true, reasons: [{ value: 4, label: "Won" }] },
    ],
    ...overrides,
  };
}

export const contactAttributes = [{ logicalName: "fullname", displayName: "Full Name" }];

export const pagesFixture: FetchPage[] = [
  {
    records: [
      { accountid: accountIds[0], name: "Contoso", address1_city: "Seattle", "contact1.fullname": "Ada Lovelace" },
      { accountid: accountIds[1], name: "Fabrikam", address1_city: "Oslo", "contact1.fullname": "Alan Turing" },
    ],
    moreRecords: true,
    pagingCookie: "<cookie page=\"1\" />",
  },
  {
    records: [
      // A one-to-many join repeats a record; the grid keeps it once.
      { accountid: accountIds[1], name: "Fabrikam", address1_city: "Oslo", "contact1.fullname": "Grace Hopper" },
      { accountid: accountIds[2], name: "Northwind", address1_city: "Cairo", "contact1.fullname": null },
    ],
    moreRecords: false,
    pagingCookie: null,
  },
];

export function runFixture(overrides: Partial<RunState> = {}): RunState {
  return {
    status: "running",
    total: 3,
    processed: 0,
    succeeded: 0,
    skipped: 0,
    failed: 0,
    startedAt: "2026-12-09T10:00:00.0000000+00:00",
    estimatedSecondsRemaining: null,
    secondsPerRecord: null,
    pauseSecondsLeft: null,
    message: null,
    logOffset: 0,
    logCount: 0,
    log: [],
    ...overrides,
  };
}
