import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { legacyConnection } from "../../../../../../test/support/desktopBridge";
import { ConnectionsProvider } from "../../../../shared/connections";
import { StatusBarProvider, useStatusItems } from "../../../../shared/status";
import ToolHost from "../../../../shell/tool-runtime/ToolHost";
import { bulkDataUpdaterTool } from "../../tool";
import {
  accountFetch,
  accountIds,
  capabilitiesFixture,
  contactAttributes,
  entitiesFixture,
  jobId,
  pagesFixture,
  runFixture,
  viewsFixture,
} from "../fixtures";
import type { Capabilities, RunState } from "../../model/types";
import { httpServer } from "../../../../../../test/support/httpServer";
import { renderWithProviders } from "../../../../../../test/support/render";
import { codeEditorValue, setCodeEditorValue } from "../../../../../../test/support/codeEditor";
import { chooseComboboxOption } from "../../../../../../test/support/combobox";

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => vi.stubGlobal("ResizeObserver", TestResizeObserver));
afterAll(() => vi.unstubAllGlobals());

const base = "http://localhost/api/bulk-data-updater";
const connection = legacyConnection("Dev Org", "https://dev.example.test", "online");

const toolBridge = {
  getActiveConnectionId: async () => connection.id,
  getActiveConnection: async () => ({ ...connection, token: "dev-token", expiresOn: "2099-01-01T00:00:00.000Z" }),
  listConnections: async () => [connection],
  getConnection: async () => ({ ...connection, token: "dev-token", expiresOn: "2099-01-01T00:00:00.000Z" }),
};

function StatusItemsProbe() {
  const items = useStatusItems();
  return (
    <output aria-label="tool statuses">
      {items.map((item) => (
        <span key={item.id}>{item.content}</span>
      ))}
    </output>
  );
}

function renderTool() {
  return renderWithProviders(
    <ConnectionsProvider>
      <StatusBarProvider>
        <ToolHost
          tab={{ id: "bulk-data-updater-1", toolId: "bulk-data-updater", title: "Bulk Data Updater", connectionId: connection.id }}
          definition={bulkDataUpdaterTool}
        />
        <StatusItemsProbe />
      </StatusBarProvider>
    </ConnectionsProvider>,
    { bridgeOverrides: toolBridge },
  );
}

function setupHandlers(options: {
  capabilities?: () => Capabilities;
  fetchBodies?: unknown[];
  onStart?: (body: unknown) => void;
  start?: () => Response;
  run?: (after: number) => RunState;
  onCancel?: () => void;
} = {}) {
  httpServer.use(
    http.get("http://localhost/api/metadata/entities", () => HttpResponse.json(entitiesFixture)),
    http.get("http://localhost/api/metadata/entities/account/views", () => HttpResponse.json(viewsFixture)),
    http.get("http://localhost/api/metadata/entities/contact/attributes", () => HttpResponse.json(contactAttributes)),
    http.get(`${base}/capabilities`, () => HttpResponse.json(options.capabilities?.() ?? capabilitiesFixture())),
    http.post("http://localhost/api/fetch/execute", async ({ request }) => {
      const body = (await request.json()) as { page: number };
      options.fetchBodies?.push(body);
      return HttpResponse.json(pagesFixture[body.page - 1] ?? pagesFixture[1]);
    }),
    http.post(`${base}/runs`, async ({ request }) => {
      options.onStart?.(await request.json());
      return options.start?.() ?? HttpResponse.json({ jobId });
    }),
    http.get(`${base}/runs/${jobId}`, ({ request }) => {
      const after = Number(new URL(request.url).searchParams.get("after") ?? "0");
      return HttpResponse.json(options.run?.(after) ?? runFixture({ logOffset: after, logCount: after }));
    }),
    http.post(`${base}/runs/${jobId}/cancel`, () => {
      options.onCancel?.();
      return HttpResponse.json(runFixture({ status: "cancelling" }));
    }),
  );
}

function statusBar() {
  return screen.getByRole("status", { name: "tool statuses" });
}

function editor() {
  return screen.getByRole("textbox", { name: "FetchXML" });
}

async function loadAccounts() {
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Table" })).toBeEnabled());
  chooseComboboxOption(screen.getByRole("combobox", { name: "Table" }), /^Account \(account\)/);
  await waitFor(() => expect(screen.getByRole("combobox", { name: "View" })).toBeEnabled());
  chooseComboboxOption(screen.getByRole("combobox", { name: "View" }), "Active Accounts");
  expect(codeEditorValue(editor())).toBe(accountFetch);
  fireEvent.click(screen.getByRole("button", { name: "Load records" }));
  expect(await screen.findByText("Northwind")).toBeInTheDocument();
}

function runButton(name: RegExp) {
  return screen.getByRole("button", { name });
}

// Each test loads the grid through several pages and dialogs, which is slow on Windows under a full run.
describe("Bulk Data Updater", { timeout: 60_000 }, () => {
  it("asks for an environment when the tab has none", async () => {
    renderWithProviders(
      <ConnectionsProvider>
        <StatusBarProvider>
          <ToolHost
            tab={{ id: "bulk-data-updater-2", toolId: "bulk-data-updater", title: "Bulk Data Updater", connectionId: null }}
            definition={bulkDataUpdaterTool}
          />
        </StatusBarProvider>
      </ConnectionsProvider>,
      { bridgeOverrides: { ...toolBridge, getActiveConnectionId: async () => null } },
    );

    expect(await screen.findByText("Connect to an environment to update records.")).toBeInTheDocument();
  });

  it("loads every page of a view into the grid, once per record, with display-name headers", async () => {
    const fetchBodies: { page: number; pagingCookie: string | null; fetchXml: string; valueMode: string }[] = [];
    setupHandlers({ fetchBodies });
    renderTool();

    expect(screen.getByText("Choose a view or paste FetchXML, then select Load records.")).toBeInTheDocument();
    await loadAccounts();

    expect(fetchBodies.map((b) => [b.page, b.pagingCookie])).toEqual([
      [1, null],
      [2, '<cookie page="1" />'],
    ]);
    expect(fetchBodies[0]!.valueMode).toBe("formatted");
    expect(fetchBodies[0]!.fetchXml).toContain('<attribute name="accountid"');
    expect(await screen.findByRole("columnheader", { name: "Account Name" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "City" })).toBeInTheDocument();
    expect(await screen.findByRole("columnheader", { name: "Contact: Full Name" })).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox", { name: /^Select (Contoso|Fabrikam|Northwind)$/ })).toHaveLength(3);
    await waitFor(() => expect(statusBar()).toHaveTextContent("3 records, 0 selected"));
  });

  it("refuses an aggregate query in the grid", async () => {
    setupHandlers();
    renderTool();
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Table" })).toBeEnabled());

    setCodeEditorValue(
      editor(),
      "<fetch aggregate='true'><entity name='account'><attribute name='accountid' aggregate='count' alias='n'/></entity></fetch>",
    );
    fireEvent.click(screen.getByRole("button", { name: "Load records" }));

    expect(await screen.findByText("Aggregate queries return no record IDs. Remove aggregate and groupby.")).toBeInTheDocument();
  });

  it("builds a column change, confirms it, runs it, and shows the log and the end summary", async () => {
    const starts: unknown[] = [];
    let state = runFixture();
    setupHandlers({ onStart: (body) => starts.push(body), run: (after) => ({ ...state, log: state.log.slice(after), logOffset: after }) });
    renderTool();
    await loadAccounts();

    expect(runButton(/^Update 0 records$/)).toBeDisabled();
    expect(screen.getByText("Pick records in the grid.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Contoso" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Northwind" }));
    await waitFor(() => expect(statusBar()).toHaveTextContent("3 records, 2 selected"));
    expect(screen.getByText("Fix the errors above.")).toBeInTheDocument();

    chooseComboboxOption(screen.getByRole("combobox", { name: "Column" }), /^Industry/);
    chooseComboboxOption(screen.getByRole("combobox", { name: "Value" }), "Retail");
    fireEvent.click(screen.getByRole("checkbox", { name: /Only if changed/ }));
    expect(runButton(/^Update 2 records$/)).toBeEnabled();

    fireEvent.click(runButton(/^Update 2 records$/));
    const dialog = await screen.findByRole("dialog", { name: "Update records" });
    expect(within(dialog).getByText("Industry: Set to Retail, only if changed")).toBeInTheDocument();
    expect(within(dialog).getByText("Batch size 100, sent as Execute Multiple")).toBeInTheDocument();
    expect(within(dialog).getByText(/Plug-ins, classic workflows, Power Automate flows/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Update 2 records" }));

    expect(await screen.findByText("Requests appear here as batches finish.")).toBeInTheDocument();
    expect(starts).toEqual([
      {
        entity: "account",
        ids: [accountIds[0], accountIds[2]],
        changes: [{ column: "industrycode", action: "set", value: 2, onlyIfChanged: true }],
        options: { batchSize: 100, delaySeconds: 0, useUpdateMultiple: false, stopOnFirstError: false },
      },
    ]);
    expect(screen.getByRole("button", { name: "Load records" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Select Contoso" })).toBeDisabled();

    state = runFixture({
      status: "completed",
      total: 2,
      processed: 2,
      succeeded: 1,
      skipped: 0,
      failed: 1,
      secondsPerRecord: 0.25,
      logCount: 2,
      log: [
        { id: accountIds[0]!, result: "updated", message: "" },
        { id: accountIds[2]!, result: "failed", message: "Missing privilege (0x80040220)" },
      ],
    });

    expect(await screen.findByText("Finished. 1 updated, 0 skipped, 1 failed.", {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(screen.getByText("Missing privilege (0x80040220)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Northwind" })).toBeInTheDocument();
    await waitFor(() => expect(statusBar()).toHaveTextContent("Finished: 1 updated, 1 failed"));

    fireEvent.click(screen.getByRole("checkbox", { name: "Show failed only" }));
    expect(screen.queryByText("Contoso", { selector: "table span" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back to changes" }));
    expect(await screen.findByRole("button", { name: "Add column" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select Contoso" })).toBeChecked();
   });

  it("sets status with a reason that belongs to it and blocks close states", async () => {
    const starts: unknown[] = [];
    setupHandlers({ onStart: (body) => starts.push(body) });
    renderTool();
    await loadAccounts();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all records" }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Set status" }));
    expect(screen.getByText("Choose a status reason.")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Send as" })).toBeDisabled();

    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "2" } });
    expect(screen.getByText("Dyno can't set this status in bulk yet. Use the record's own close or qualify action.")).toBeInTheDocument();
    expect(runButton(/^Set status on 3 records$/)).toBeDisabled();

    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "1" } });
    const reasons = within(screen.getByRole("combobox", { name: "Status reason" })).getAllByRole("option");
    expect(reasons.map((o) => o.textContent)).toEqual(["Select a status reason", "Inactive", "Closed"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Status reason" }), { target: { value: "3" } });

    fireEvent.click(runButton(/^Set status on 3 records$/));
    const dialog = await screen.findByRole("dialog", { name: "Set status" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Set status on 3 records" }));

    await waitFor(() => expect(starts).toHaveLength(1));
    expect(starts[0]).toMatchObject({ entity: "account", status: { statecode: 1, statuscode: 3 } });
    expect((starts[0] as { ids: string[] }).ids).toHaveLength(3);
  });

  it("keeps the confirmation open with the server error when the start fails", async () => {
    setupHandlers({
      start: () => HttpResponse.json({ code: "UpdateMultipleNotSupported", message: "This table does not support Update Multiple." }, { status: 400 }),
    });
    renderTool();
    await loadAccounts();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Contoso" }));
    chooseComboboxOption(screen.getByRole("combobox", { name: "Column" }), /^Account Name/);
    fireEvent.change(screen.getByRole("textbox", { name: "Value" }), { target: { value: "Renamed" } });
    fireEvent.click(runButton(/^Update 1 records$/));
    const dialog = await screen.findByRole("dialog", { name: "Update records" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Update 1 records" }));

    expect(await within(dialog).findByText("This table does not support Update Multiple.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Update 1 records" })).toBeEnabled();
  });

  it("cancels a run after the current batch", async () => {
    let cancels = 0;
    let state = runFixture({ processed: 1, total: 3, succeeded: 1, pauseSecondsLeft: 4 });
    setupHandlers({
      run: (after) => ({ ...state, logOffset: after, log: [] }),
      onCancel: () => {
        cancels += 1;
        state = runFixture({ status: "cancelled", processed: 1, total: 3, succeeded: 1 });
      },
    });
    renderTool();
    await loadAccounts();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all records" }));
    chooseComboboxOption(screen.getByRole("combobox", { name: "Column" }), /^Account Name/);
    fireEvent.change(screen.getByRole("combobox", { name: "Action" }), { target: { value: "clear" } });
    expect(screen.getByText("Sets the column to empty.")).toBeInTheDocument();
    fireEvent.click(runButton(/^Update 3 records$/));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Update 3 records" }));

    expect(await screen.findByText("Pausing 4 s before the next batch.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Cancelling after this batch…" })).toBeDisabled();
    expect(await screen.findByText("Cancelled. 1 updated, 0 failed, 2 not run.", {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(cancels).toBe(1);
  });
});
