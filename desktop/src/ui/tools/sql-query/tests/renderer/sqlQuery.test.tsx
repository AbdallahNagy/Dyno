import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  codeEditorValue,
  selectedInCodeEditor,
  selectInCodeEditor,
  setCodeEditorValue,
  undoInCodeEditor,
} from "../../../../../../test/support/codeEditor";
import { legacyConnection } from "../../../../../../test/support/desktopBridge";
import { httpServer } from "../../../../../../test/support/httpServer";
import { renderWithProviders } from "../../../../../../test/support/render";
import { ConnectionsProvider } from "../../../../shared/connections";
import { StatusBarProvider, useStatusItems } from "../../../../shared/status";
import ToolHost from "../../../../shell/tool-runtime/ToolHost";
import type { SqlRow, SqlRunSnapshot } from "../../model/types";
import { sqlQueryTool } from "../../tool";

const API = "http://localhost/api/sql-query";
const dev = legacyConnection("Dev Org", "https://dev.example.test", "online");
const test = legacyConnection("Test Org", "https://test.example.test", "online");
const EXAMPLE = "SELECT TOP 10 name, createdon FROM account ORDER BY createdon DESC";

const finished: SqlRunSnapshot = {
  status: "completed", elapsedMs: 2_300, progress: null, messageOffset: 0, messages: [], resultSets: [], error: null, page: null,
};

/** The sidecar as the tool sees it: what it was sent, and the answer to every poll. */
class FakeSidecar {
  started: { sql: string; maxRows: number }[] = [];
  deleted: string[] = [];
  cancelled: string[] = [];
  polls = 0;
  snapshot: SqlRunSnapshot = finished;
  rows: SqlRow[][] = [];

  constructor() {
    httpServer.use(
      http.post(`${API}/queries`, async ({ request }) => {
        this.started.push((await request.json()) as { sql: string; maxRows: number });
        return HttpResponse.json({ queryId: `run-${this.started.length}` });
      }),
      http.get(`${API}/queries/:id`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        const set = params.get("set");
        if (set === null) this.polls++;
        const after = Number(params.get("messagesAfter"));
        return HttpResponse.json({
          ...this.snapshot,
          messages: this.snapshot.messages.slice(after),
          page: set === null ? null : { set: Number(set), after: 0, rows: this.rows[Number(set)] ?? [] },
        });
      }),
      http.post(`${API}/queries/:id/cancel`, ({ params }) => {
        this.cancelled.push(params.id as string);
        return HttpResponse.json(this.snapshot);
      }),
      http.delete(`${API}/queries/:id`, ({ params }) => {
        this.deleted.push(params.id as string);
        return new HttpResponse(null, { status: 204 });
      }),
    );
  }

  /** One result set of names. */
  answer(names: string[], change: Partial<SqlRunSnapshot> = {}, truncated = false) {
    this.rows = [names.map((name) => [name])];
    this.snapshot = {
      ...finished,
      resultSets: [{ columns: [{ name: "name", type: "nvarchar" }], rowCount: names.length, truncated }],
      messages: [{ kind: "info", text: `${names.length} rows` }],
      ...change,
    };
  }
}

function Statuses() {
  return <output aria-label="tool statuses">{useStatusItems().map((item) => <span key={item.id}>{item.content}</span>)}</output>;
}

function Host({ connectionId }: { connectionId: string | null }) {
  const [connection, setConnection] = useState(connectionId);
  return (
    <ConnectionsProvider>
      <StatusBarProvider>
        <button onClick={() => setConnection(test.id)}>Use Test Org</button>
        <ToolHost
          tab={{ id: "sql-query-1", toolId: "sql-query", title: "SQL Query", connectionId: connection ?? "" }}
          definition={sqlQueryTool}
        />
        <Statuses />
      </StatusBarProvider>
    </ConnectionsProvider>
  );
}

function renderTool(connectionId: string | null = dev.id, bridge: Record<string, unknown> = {}) {
  const authOf = (connection: typeof dev) => ({ ...connection, token: "token", expiresOn: "2099-01-01T00:00:00.000Z" });
  return renderWithProviders(<Host connectionId={connectionId} />, {
    bridgeOverrides: {
      getActiveConnectionId: async () => connectionId,
      getActiveConnection: async () => authOf(dev),
      listConnections: async () => [dev, test],
      getConnection: async (id: string) => authOf(id === test.id ? test : dev),
      ...bridge,
    },
  });
}

const editor = () => screen.findByRole("textbox", { name: "SQL" });
const button = (name: string) => screen.getByRole("button", { name });
const status = () => screen.getByLabelText("tool statuses");

async function run(sql: string) {
  setCodeEditorValue(await editor(), sql);
  await waitFor(() => expect(button("Run")).toBeEnabled());
  fireEvent.click(button("Run"));
}

const writeText = vi.fn(async () => undefined);

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
beforeEach(() => writeText.mockClear());
afterAll(() => vi.unstubAllGlobals());

describe("SQL Query", () => {
  it("opens with an empty, focused editor and an example to start from", async () => {
    renderTool();

    expect(await editor()).toHaveFocus();
    expect(button("Run")).toBeDisabled();
    expect(button("Show FetchXML")).toBeDisabled();
    expect(await screen.findByText("Run a query to see its results")).toBeInTheDocument();
    expect(status()).toBeEmptyDOMElement();

    fireEvent.click(button("Insert example"));
    expect(codeEditorValue(await editor())).toBe(EXAMPLE);
    expect(screen.queryByRole("button", { name: "Insert example" })).not.toBeInTheDocument();
  });

  it("needs an environment, but still lets the user write", async () => {
    renderTool(null);
    setCodeEditorValue(await editor(), "SELECT 1");

    expect(screen.getByText("Select an environment")).toBeInTheDocument();
    for (const name of ["Run", "Show FetchXML", "Paste FetchXML", "Refresh tables and columns"]) expect(button(name)).toBeDisabled();
    await waitFor(() => expect(status()).toHaveTextContent("No environment selected"));
  });

  it("credits SQL 4 CDS and links to it", async () => {
    const openExternalUrl = vi.fn(async () => undefined);
    renderTool(dev.id, { openExternalUrl });

    expect(screen.getByRole("contentinfo")).toHaveTextContent("Powered by SQL 4 CDS by Mark Carrington");
    expect(screen.getByRole("contentinfo")).toHaveTextContent("Read-only. Times are in UTC unless the column is time-zone independent.");
    fireEvent.click(button("SQL 4 CDS"));
    expect(openExternalUrl).toHaveBeenCalledWith("https://github.com/MarkMpn/Sql4Cds");
  });

  it("shows the rows as the query returned them", async () => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = {
      ...finished,
      resultSets: [{
        columns: [{ name: "accountid", type: "entityreference" }, { name: "name", type: "nvarchar" }, { name: "name", type: "nvarchar" }, { name: "", type: "int" }],
        rowCount: 2,
        truncated: false,
      }],
    };
    sidecar.rows = [[
      [{ id: "11111111-0000-0000-0000-000000000000", table: "account" }, "Contoso", null, ""],
      [{ id: "22222222-0000-0000-0000-000000000000", table: null }, "Adventure", "x", "1"],
    ]];
    const openUrlForConnection = vi.fn(async () => ({ fallback: false }));
    renderTool(dev.id, { openUrlForConnection });
    await run("SELECT * FROM account");

    const table = await screen.findByRole("table");
    expect(within(table).getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["accountid", "name", "name", "(No name)"]);
    const [, first, second] = within(table).getAllByRole("row");
    expect(within(first!).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["11111111-0000-0000-0000-000000000000", "Contoso", "NULL", ""]);
    expect(within(second!).getByText("Adventure")).toHaveAttribute("title", "Adventure");
    expect(screen.getByText("2 rows in 2.3 s", { selector: "[role=status]" })).toBeInTheDocument();
    await waitFor(() => expect(status()).toHaveTextContent("2 rows in 2.3 s"));
    expect(sidecar.started).toEqual([{ sql: "SELECT * FROM account", maxRows: 5000 }]);

    // Only the ID whose table is known can be opened.
    fireEvent.click(button("Open account record"));
    await waitFor(() => expect(openUrlForConnection).toHaveBeenCalledWith(
      dev.id,
      "https://dev.example.test/main.aspx?etn=account&pagetype=entityrecord&id=11111111-0000-0000-0000-000000000000",
    ));
  });

  it("copies and exports every row, and says when there are more", async () => {
    const sidecar = new FakeSidecar();
    sidecar.answer(["Contoso", "Zoë"], {}, true);
    httpServer.use(http.get(`${API}/queries/run-1/results/0.csv`, () => new HttpResponse("name\r\nContoso\r\nZoë\r\n", { headers: { "Content-Type": "text/csv" } })));
    const saveTextFile = vi.fn(async () => true);
    renderTool(dev.id, { saveTextFile });
    fireEvent.change(screen.getByLabelText("Row limit"), { target: { value: "1000" } });
    await run("SELECT name FROM account");

    expect(await screen.findByText("Stopped at 2 rows. The query has more. Raise the row limit or add a WHERE clause.")).toBeInTheDocument();
    expect(sidecar.started[0]!.maxRows).toBe(1000);
    await waitFor(() => expect(status()).toHaveTextContent("Stopped at 2 rows"));

    await waitFor(() => expect(button("Copy")).toBeEnabled());
    fireEvent.click(button("Copy"));
    expect(await screen.findByText("Copied 2 rows.")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("name\r\nContoso\r\nZoë");

    fireEvent.click(button("Export CSV"));
    expect(await screen.findByText("Exported the first 2 rows.")).toBeInTheDocument();
    expect(saveTextFile).toHaveBeenCalledWith("sql-query-results.csv", "\uFEFFname\r\nContoso\r\nZoë\r\n");
  });

  it("says nothing when the user cancels the save dialog", async () => {
    new FakeSidecar().answer(["Contoso"]);
    const saveTextFile = vi.fn(async () => false);
    httpServer.use(http.get(`${API}/queries/run-1/results/0.csv`, () => new HttpResponse("name\r\n")));
    renderTool(dev.id, { saveTextFile });
    await run("SELECT name FROM account");

    fireEvent.click(await screen.findByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(saveTextFile).toHaveBeenCalled());
    await waitFor(() => expect(button("Export CSV")).toBeEnabled());
    expect(screen.queryByText(/^Exported/)).not.toBeInTheDocument();
  });

  it("switches between result sets", async () => {
    const sidecar = new FakeSidecar();
    const columns = [{ name: "n", type: "int" }];
    sidecar.snapshot = { ...finished, resultSets: [{ columns, rowCount: 1, truncated: false }, { columns, rowCount: 2, truncated: false }] };
    sidecar.rows = [[["10"]], [["20"], ["30"]]];
    renderTool();
    await run("SELECT 10; SELECT 20 UNION SELECT 30");

    const picker = await screen.findByLabelText("Result set");
    expect(within(picker).getAllByRole("option").map((option) => option.textContent)).toEqual(["1 of 2 (1 row)", "2 of 2 (2 rows)"]);
    expect(await screen.findByRole("cell", { name: "10" })).toBeInTheDocument();

    fireEvent.change(picker, { target: { value: "1" } });
    expect(await screen.findByRole("cell", { name: "30" })).toBeInTheDocument();
  });

  it("runs only the selection, with the lines above it left blank", async () => {
    const sidecar = new FakeSidecar();
    sidecar.answer(["x"]);
    renderTool();
    setCodeEditorValue(await editor(), "SELECT 1\n\nSELECT 2");
    selectInCodeEditor(await editor(), 10, 18);

    fireEvent.click(await screen.findByRole("button", { name: "Run selection" }));

    await waitFor(() => expect(sidecar.started).toEqual([{ sql: "\n\nSELECT 2", maxRows: 5000 }]));
    expect(await editor()).toHaveFocus();
  });

  it("shows progress, and stops when asked", async () => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = { ...finished, status: "running", elapsedMs: 8_100, progress: { table: "account", records: 12_000, waitSeconds: null } };
    renderTool();
    await run("SELECT COUNT(*) FROM account");

    expect(await screen.findByText("Reading account, 12,000 records, 8 s")).toBeInTheDocument();
    await waitFor(() => expect(status()).toHaveTextContent("Running query… 8 s"));
    expect(button("Run")).toBeDisabled();

    fireEvent.click(button("Cancel"));
    expect(button("Cancelling…")).toBeDisabled();
    await waitFor(() => expect(sidecar.cancelled).toEqual(["run-1"]));

    sidecar.snapshot = { ...finished, status: "cancelled" };
    expect(await screen.findByText("Query cancelled.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Cancel/ })).not.toBeInTheDocument();
    await waitFor(() => expect(status()).toHaveTextContent("Query cancelled"));
  });

  it("keeps finished results next to an error, and leads to its line", async () => {
    const sidecar = new FakeSidecar();
    const error = { code: "sql" as const, message: "Divide by zero error encountered.", line: 2 };
    sidecar.answer(["kept"], { status: "failed", error, messages: [{ kind: "info", text: "1 row" }, { kind: "error", text: error.message, line: 2 }] });
    const { container } = renderTool();
    await run("SELECT 'kept'\nSELECT 1 / 0");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Line 2Divide by zero error encountered.");
    expect(await screen.findByRole("cell", { name: "kept" })).toBeInTheDocument();
    expect(container.querySelector(".cm-line.cm-errorLine")).toHaveTextContent("SELECT 1 / 0");
    await waitFor(() => expect(status()).toHaveTextContent("Query failed on line 2"));

    fireEvent.click(within(alert).getByRole("button", { name: "Go to line 2" }));
    expect(await editor()).toHaveFocus();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Messages" }));
    expect(within(screen.getByRole("list", { name: "Messages" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "1 row", "Divide by zero error encountered.Go to line 2",
    ]);

    setCodeEditorValue(await editor(), "SELECT 'kept'\nSELECT 1");
    expect(container.querySelector(".cm-errorLine")).toBeNull();
  });

  it("says that it only reads when the SQL would change data", async () => {
    const sidecar = new FakeSidecar();
    httpServer.use(http.post(`${API}/queries`, () =>
      HttpResponse.json({ code: "notAllowed", message: "Line 1 uses UPDATE. Nothing was run.", line: 1, statement: "UPDATE" }, { status: 422 })));
    renderTool();
    await run("UPDATE account SET name = 'x'");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-tone", "warn");
    expect(alert).toHaveTextContent("SQL Query only reads dataLine 1 uses UPDATE. Nothing was run.");
    expect(sidecar.polls).toBe(0);
  });

  it("offers to try the same SQL again after a connection failure", async () => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = { ...finished, status: "failed", error: { code: "connection", message: "The server did not answer." } };
    renderTool();
    await run("SELECT name FROM account");
    const alert = await screen.findByRole("alert");
    setCodeEditorValue(await editor(), "SELECT 2");

    sidecar.answer(["Contoso"]);
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("cell", { name: "Contoso" })).toBeInTheDocument();
    expect(sidecar.started.map((body) => body.sql)).toEqual(["SELECT name FROM account", "SELECT name FROM account"]);
    await waitFor(() => expect(sidecar.deleted).toEqual(["run-1"]));
  });

  it("opens Messages when a script returns no result set, and says when results are empty", async () => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = { ...finished, messages: [{ kind: "info", text: "hello" }] };
    renderTool();
    await run("PRINT 'hello'");
    expect(await screen.findByText("hello")).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Results" }));
    expect(screen.getByText("The query returned no result set")).toBeInTheDocument();

    sidecar.answer([]);
    await run("SELECT name FROM account WHERE 1 = 0");
    expect(await screen.findByText("No rows returned")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /name/ })).toBeInTheDocument();
  });

  it("says when the results are gone", async () => {
    new FakeSidecar();
    httpServer.use(http.get(`${API}/queries/:id`, () => new HttpResponse(null, { status: 404 })));
    renderTool();
    await run("SELECT 1");

    expect(await screen.findByText("These results are no longer available. Run the query again.")).toBeInTheDocument();
  });

  it("drops results when the environment changes, and keeps the SQL", async () => {
    const sidecar = new FakeSidecar();
    sidecar.answer(["Contoso"]);
    renderTool();
    await run("SELECT name FROM account");
    await screen.findByRole("cell", { name: "Contoso" });

    fireEvent.click(button("Use Test Org"));

    expect(screen.queryByRole("cell", { name: "Contoso" })).not.toBeInTheDocument();
    expect(await screen.findByText("Run the query again to see results from Test Org.")).toBeInTheDocument();
    expect(codeEditorValue(await editor())).toBe("SELECT name FROM account");
    await waitFor(() => expect(sidecar.deleted).toEqual(["run-1"]));
  });

  it("drops the query when the tab closes", async () => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = { ...finished, status: "running" };
    const { unmount } = renderTool();
    await run("SELECT 1");
    await waitFor(() => expect(sidecar.polls).toBeGreaterThan(0));

    unmount();

    await waitFor(() => expect(sidecar.deleted).toEqual(["run-1"]));
  });

  it("converts SQL to FetchXML without running it, and notices later changes", async () => {
    const sidecar = new FakeSidecar();
    const converted: string[] = [];
    httpServer.use(http.post(`${API}/convert/sql-to-fetchxml`, async ({ request }) => {
      converted.push(((await request.json()) as { sql: string }).sql);
      return HttpResponse.json({ queries: [{ table: "account", fetchXml: "<fetch>\n  <a />\n</fetch>" }, { table: "contact", fetchXml: "<fetch />" }], complete: false });
    }));
    renderTool();
    setCodeEditorValue(await editor(), "SELECT 1");
    await waitFor(() => expect(button("Show FetchXML")).toBeEnabled());
    fireEvent.click(button("Show FetchXML"));

    const output = await screen.findByRole("textbox", { name: "FetchXML" });
    expect(codeEditorValue(output)).toBe("<fetch>\n  <a />\n</fetch>");
    expect(screen.getByRole("alert")).toHaveTextContent("This FetchXML covers only part of the query.");
    fireEvent.change(screen.getByLabelText("FetchXML query"), { target: { value: "1" } });
    expect(screen.getByRole("option", { name: "2 of 2 (contact)" })).toBeInTheDocument();
    expect(codeEditorValue(output)).toBe("<fetch />");
    expect(screen.queryByText("The SQL has changed.")).not.toBeInTheDocument();

    setCodeEditorValue(await editor(), "SELECT 2");
    expect(screen.getByText("The SQL has changed.")).toBeInTheDocument();
    fireEvent.click(button("Update"));
    await waitFor(() => expect(converted).toEqual(["SELECT 1", "SELECT 2"]));
    await waitFor(() => expect(screen.queryByText("The SQL has changed.")).not.toBeInTheDocument());
    expect(sidecar.started).toEqual([]);
  });

  it("adds pasted FetchXML as selected SQL that one undo removes", async () => {
    let fail = true;
    httpServer.use(http.post(`${API}/convert/fetchxml-to-sql`, () =>
      fail
        ? HttpResponse.json({ code: "sql", message: "The FetchXML must start with a fetch element." }, { status: 422 })
        : HttpResponse.json({ sql: "SELECT name\r\nFROM   account;", warnings: ["The SQL uses lastxdays."] })));
    renderTool();
    setCodeEditorValue(await editor(), "SELECT 1");
    await waitFor(() => expect(button("Paste FetchXML")).toBeEnabled());
    fireEvent.click(button("Paste FetchXML"));

    const dialog = await screen.findByRole("dialog", { name: "Convert FetchXML to SQL" });
    expect(within(dialog).getByRole("button", { name: "Convert" })).toBeDisabled();
    const field = within(dialog).getByRole("textbox", { name: "FetchXML" });
    setCodeEditorValue(field, "<x/>");
    fireEvent.click(within(dialog).getByRole("button", { name: "Convert" }));
    expect(await within(dialog).findByText("The FetchXML must start with a fetch element.")).toBeInTheDocument();
    expect(codeEditorValue(field)).toBe("<x/>");

    fail = false;
    fireEvent.click(within(dialog).getByRole("button", { name: "Convert" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const sql = await editor();
    expect(codeEditorValue(sql)).toBe("SELECT 1\n\nSELECT name\nFROM   account;");
    expect(selectedInCodeEditor(sql)).toBe("SELECT name\nFROM   account;");
    expect(button("Run selection")).toBeInTheDocument();
    expect(screen.getByText("The SQL uses lastxdays.")).toBeInTheDocument();
    undoInCodeEditor(sql);
    expect(codeEditorValue(sql)).toBe("SELECT 1");
  });

  it("refreshes tables and columns", async () => {
    const refreshed = vi.fn();
    httpServer.use(http.post(`${API}/metadata/refresh`, () => {
      refreshed();
      return new HttpResponse(null, { status: 204 });
    }));
    renderTool();
    await act(async () => fireEvent.click(button("Refresh tables and columns")));

    expect(await screen.findByText("Tables and columns refreshed.")).toBeInTheDocument();
    expect(refreshed).toHaveBeenCalledOnce();
  });
});
