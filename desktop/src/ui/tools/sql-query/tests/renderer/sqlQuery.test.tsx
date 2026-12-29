import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  codeEditorValue,
  selectedInCodeEditor,
  selectInCodeEditor,
  setCodeEditorValue,
  typeInCodeEditor,
  undoInCodeEditor,
} from "../../../../../../test/support/codeEditor";
import { fakeToolWork } from "../../../../../../test/support/toolWork";
import { legacyConnection } from "../../../../../../test/support/desktopBridge";
import { httpServer } from "../../../../../../test/support/httpServer";
import { renderWithProviders } from "../../../../../../test/support/render";
import type { DesktopBridge, TextFile } from "../../../../platform/desktopBridge";
import { ConnectionsProvider } from "../../../../shared/connections";
import { StatusBarProvider, useStatusItems } from "../../../../shared/status";
import ToolHost from "../../../../shell/tool-runtime/ToolHost";
import type { ExplorerObjects } from "../../model/explorer";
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
  const [open, setOpen] = useState(true);
  return (
    <ConnectionsProvider>
      <StatusBarProvider>
        <button onClick={() => setConnection(test.id)}>Use Test Org</button>
        <button onClick={() => setOpen(!open)}>{open ? "Close the tool" : "Open the tool"}</button>
        {open ? (
          <ToolHost
            tab={{ id: "sql-query-1", toolId: "sql-query", title: "SQL Query", connectionId: connection ?? "" }}
            definition={sqlQueryTool}
          />
        ) : null}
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
  await waitFor(() => expect(button("Execute")).toBeEnabled());
  fireEvent.click(button("Execute"));
}

/** Opens a toolbar menu and picks from it. */
async function choose(menu: string, item: string | RegExp) {
  await waitFor(() => expect(button(menu)).toBeEnabled());
  fireEvent.keyDown(button(menu), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}

const objects: ExplorerObjects = {
  tables: [
    { name: "account", displayName: "Account", sql: "account" },
    { name: "contact", displayName: "Contact", sql: "contact" },
  ],
  recycleBin: [{ name: "account", displayName: "Account", sql: "bin.account" }],
  metadata: [{ name: "entity", displayName: null, sql: "metadata.entity" }],
  functions: [
    { name: "lastxdays", description: "In the last days", parameters: ["value"], sql: "lastxdays" },
    { name: "today", description: "Today", parameters: [], sql: "today" },
  ],
};
const row = (name: string | RegExp) => screen.getByRole("treeitem", { name });
const rowNames = () => within(screen.getByRole("tree", { name: "Objects" })).getAllByRole("treeitem").map((item) => item.textContent);
const expand = (name: string | RegExp) => fireEvent.click(row(name).querySelector("[data-expander]")!);
const queryTabs = () => within(screen.getByRole("tablist", { name: "Queries" })).getAllByRole("tab").map((item) => item.textContent);
const press = async (key: string, change: Record<string, unknown> = {}) => fireEvent.keyDown(await editor(), { key, code: `Key${key.toUpperCase()}`, ...change });

const writeText = vi.fn(async () => undefined);

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
beforeEach(() => {
  writeText.mockClear();
  httpServer.use(http.get(`${API}/objects`, () => HttpResponse.json(objects)));
});
afterAll(() => vi.unstubAllGlobals());

describe("SQL Query", () => {
  it("opens with an empty, focused editor and an example to start from", async () => {
    renderTool();

    expect(await editor()).toHaveFocus();
    expect(button("Execute")).toBeDisabled();
    expect(button("Format")).toBeDisabled();
    expect(await screen.findByText("Execute a query to see its results")).toBeInTheDocument();
    expect(status()).toBeEmptyDOMElement();

    fireEvent.click(button("Insert example"));
    expect(codeEditorValue(await editor())).toBe(EXAMPLE);
    expect(screen.queryByRole("button", { name: "Insert example" })).not.toBeInTheDocument();
  });

  it("needs an environment, but still lets the user write", async () => {
    renderTool(null);
    setCodeEditorValue(await editor(), "SELECT 1");

    expect(screen.getAllByText("Select an environment")).toHaveLength(2);
    for (const name of ["Execute", "Convert", "Format", "Refresh tables and columns"]) expect(button(name)).toBeDisabled();
    await waitFor(() => expect(status()).toHaveTextContent("No environment selected"));
  });

  it("credits SQL 4 CDS and links to it", async () => {
    const openExternalUrl = vi.fn(async () => undefined);
    renderTool(dev.id, { openExternalUrl });
    await editor();

    fireEvent.click(button("SQL 4 CDS by Mark Carrington"));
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
    expect(within(table).getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Row", "accountid", "name", "name", "(No name)"]);
    const [, first, second] = within(table).getAllByRole("row");
    expect(within(first!).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["1", "11111111-0000-0000-0000-000000000000", "Contoso", "NULL", ""]);
    expect(within(second!).getByText("Adventure")).toHaveAttribute("title", "Adventure");
    expect(screen.getByText(/2 rows in 2\.3 s/, { selector: "[role=status]" })).toBeInTheDocument();
    await waitFor(() => expect(status()).toHaveTextContent("Query completed successfully · 2 rows · 2.3 s"));
    expect(sidecar.started).toEqual([{ sql: "SELECT * FROM account", maxRows: 1000 }]);

    // Only the ID whose table is known can be opened.
    expect(screen.queryByRole("button", { name: /^22222222/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle("Open this account record in the browser"));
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
    await editor();
    fireEvent.change(screen.getByLabelText("Row limit"), { target: { value: "2,500" } });
    await run("SELECT name FROM account");

    expect(await screen.findByText("Stopped at 2 rows. The query has more. Raise the row limit or add a WHERE clause.")).toBeInTheDocument();
    expect(sidecar.started[0]!.maxRows).toBe(2500);
    await waitFor(() => expect(status()).toHaveTextContent("Query completed, with more rows than the limit · 2 rows"));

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

  it("executes only the selection, with the lines above it left blank", async () => {
    const sidecar = new FakeSidecar();
    sidecar.answer(["x"]);
    renderTool();
    setCodeEditorValue(await editor(), "SELECT 1\n\nSELECT 2");
    selectInCodeEditor(await editor(), 10, 18);

    fireEvent.click(button("Execute"));

    await waitFor(() => expect(sidecar.started).toEqual([{ sql: "\n\nSELECT 2", maxRows: 1000 }]));
    expect(await editor()).toHaveFocus();
  });

  it("shows progress, and stops when asked", async () => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = { ...finished, status: "running", elapsedMs: 8_100, progress: { table: "account", records: 12_000, waitSeconds: null } };
    renderTool();
    await run("SELECT COUNT(*) FROM account");

    expect(await screen.findByText("Reading account, 12,000 records, 8 s")).toBeInTheDocument();
    await waitFor(() => expect(status()).toHaveTextContent("Executing query… 8 s"));
    expect(button("Execute")).toBeDisabled();

    fireEvent.click(button("Stop"));
    expect(button("Stopping…")).toBeDisabled();
    await waitFor(() => expect(sidecar.cancelled).toEqual(["run-1"]));

    sidecar.snapshot = { ...finished, status: "cancelled" };
    expect(await screen.findByText("Query stopped.")).toBeInTheDocument();
    expect(button("Stop")).toBeDisabled();
    await waitFor(() => expect(status()).toHaveTextContent("Query stopped"));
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

    expect(await screen.findByText("These results are no longer available. Execute the query again.")).toBeInTheDocument();
  });

  it("drops results when the environment changes, and keeps the SQL", async () => {
    const sidecar = new FakeSidecar();
    sidecar.answer(["Contoso"]);
    renderTool();
    await run("SELECT name FROM account");
    await screen.findByRole("cell", { name: "Contoso" });

    fireEvent.click(button("Use Test Org"));

    expect(screen.queryByRole("cell", { name: "Contoso" })).not.toBeInTheDocument();
    expect(await screen.findByText("Execute the query again to see results from Test Org.")).toBeInTheDocument();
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
    await choose("Convert", "SQL to FetchXML");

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
    await choose("Convert", "FetchXML to SQL…");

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
    expect(screen.getByText("The SQL uses lastxdays.")).toBeInTheDocument();
    undoInCodeEditor(sql);
    expect(codeEditorValue(sql)).toBe("SELECT 1");
  });

  it("refreshes tables and columns", async () => {
    const refreshed = vi.fn();
    httpServer.use(http.post(`${API}/metadata/refresh`, () => {
      refreshed();
      httpServer.use(http.get(`${API}/objects`, () => HttpResponse.json({ ...objects, tables: [{ name: "new_table", displayName: "New", sql: "new_table" }] })));
      return new HttpResponse(null, { status: 204 });
    }));
    renderTool();
    await screen.findByRole("treeitem", { name: "Tables" });
    expand("Tables");
    expect(row(/^account/)).toBeInTheDocument();
    await act(async () => fireEvent.click(button("Refresh tables and columns")));

    expect(await screen.findByText("Tables and columns refreshed.")).toBeInTheDocument();
    expect(refreshed).toHaveBeenCalledOnce();
    expect(await screen.findByRole("treeitem", { name: /^new_table/ })).toBeInTheDocument();
  });

  it("formats the SQL as one step that can be undone", async () => {
    let fail = false;
    httpServer.use(http.post(`${API}/format`, () =>
      fail
        ? HttpResponse.json({ code: "sql", message: "Incorrect syntax near 'fro'.", line: 2 }, { status: 422 })
        : HttpResponse.json({ sql: "SELECT name\r\nFROM   account;" })));
    const { container } = renderTool();
    const sql = await editor();
    setCodeEditorValue(sql, "select name from account");
    fireEvent.click(button("Format"));

    await waitFor(() => expect(codeEditorValue(sql)).toBe("SELECT name\nFROM   account;"));
    undoInCodeEditor(sql);
    expect(codeEditorValue(sql)).toBe("select name from account");

    fail = true;
    setCodeEditorValue(sql, "select name\nfro account");
    await waitFor(() => expect(button("Format")).toBeEnabled());
    fireEvent.click(button("Format"));
    expect(await screen.findByText("The SQL could not be formatted. Line 2: Incorrect syntax near 'fro'.")).toBeInTheDocument();
    expect(container.querySelector(".cm-line.cm-errorLine")).toHaveTextContent("fro account");
    expect(codeEditorValue(sql)).toBe("select name\nfro account");
  });
});

describe("Object Explorer", () => {
  it("shows the environment's folders, and what is in them", async () => {
    renderTool();
    await screen.findByRole("treeitem", { name: "Tables" });
    expect(rowNames()).toEqual(["Dev Org", "Tables", "Recycle Bin", "Metadata", "Programmability"]);

    expand("Tables");
    expect(rowNames()).toEqual(["Dev Org", "Tables", "accountAccount", "contactContact", "Recycle Bin", "Metadata", "Programmability"]);
    expand("Tables");
    expect(rowNames()).toHaveLength(5);
  });

  it("puts a name into the query on double-click, at the cursor", async () => {
    httpServer.use(http.get(`${API}/objects/columns`, ({ request }) => {
      const { searchParams } = new URL(request.url);
      expect([searchParams.get("schema"), searchParams.get("table")]).toEqual(["dbo", "account"]);
      return HttpResponse.json([{ name: "name", displayName: "Account Name", type: "String", sql: "name" }, { name: "key", displayName: null, type: "String", sql: "[key]" }]);
    }));
    renderTool();
    await screen.findByRole("treeitem", { name: "Tables" });
    const sql = await editor();
    setCodeEditorValue(sql, "SELECT\nFROM");
    selectInCodeEditor(sql, 11, 11);

    expand("Tables");
    // One click only selects.
    fireEvent.click(row(/^account/));
    expect(row(/^account/)).toHaveAttribute("aria-selected", "true");
    expect(codeEditorValue(sql)).toBe("SELECT\nFROM");
    fireEvent.doubleClick(row(/^account/));
    expect(codeEditorValue(sql)).toBe("SELECT\nFROM account");
    expect(sql).toHaveFocus();

    expand(/^account/);
    selectInCodeEditor(sql, 6, 6);
    fireEvent.doubleClick(await screen.findByRole("treeitem", { name: /^key/ }));
    expect(codeEditorValue(sql)).toBe("SELECT [key]\nFROM account");

    // The cursor waits for the number of days.
    setCodeEditorValue(sql, "WHERE createdon =");
    selectInCodeEditor(sql, 17, 17);
    expand("Programmability");
    expand("Filter Functions");
    fireEvent.doubleClick(row("lastxdays"));
    typeInCodeEditor(sql, "7");
    expect(codeEditorValue(sql)).toBe("WHERE createdon = lastxdays(7)");
  });

  it("selects the top rows of a table in the blank query, and then in a new one", async () => {
    const sidecar = new FakeSidecar();
    sidecar.answer(["Contoso"]);
    renderTool();
    await screen.findByRole("treeitem", { name: "Recycle Bin" });
    expand("Recycle Bin");
    fireEvent.click(button("Select Top 1000 Rows from account"));

    expect(await screen.findByRole("cell", { name: "Contoso" })).toBeInTheDocument();
    expect(queryTabs()).toEqual(["Query 1"]);
    expect(sidecar.started.map(({ sql }) => sql)).toEqual(["SELECT TOP 1000 *\nFROM bin.account"]);

    fireEvent.contextMenu(row(/^account/));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Select Top 1000 Rows" }));
    await waitFor(() => expect(sidecar.started).toHaveLength(2));
    expect(queryTabs()).toEqual(["Query 1", "Query 2"]);
    // Nobody wrote it, so there is nothing to lose.
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("filters by name and display name", async () => {
    renderTool();
    await screen.findByRole("treeitem", { name: "Tables" });
    const filter = screen.getByLabelText("Filter tables and functions");

    fireEvent.change(filter, { target: { value: "ACC" } });
    expect(rowNames()).toEqual(["Dev Org", "Tables", "accountAccount", "Recycle Bin", "accountAccount"]);
    fireEvent.change(filter, { target: { value: "lastx" } });
    expect(rowNames()).toEqual(["Dev Org", "Programmability", "Filter Functions", "lastxdays"]);
    fireEvent.change(filter, { target: { value: "nope" } });
    expect(rowNames()).toEqual(["Dev Org", "Nothing has this name."]);
  });

  it("works with the keyboard", async () => {
    renderTool();
    await screen.findByRole("treeitem", { name: "Tables" });
    const tree = screen.getByRole("tree", { name: "Objects" });
    const current = () => document.getElementById(tree.getAttribute("aria-activedescendant")!)?.textContent;
    act(() => tree.focus());
    expect(current()).toBe("Dev Org");

    for (const [key, expected] of [
      ["ArrowDown", "Tables"], ["ArrowRight", "Tables"], ["ArrowRight", "accountAccount"], ["End", "Programmability"],
      ["Home", "Dev Org"], ["ArrowDown", "Tables"], ["ArrowDown", "accountAccount"],
    ] as const) {
      fireEvent.keyDown(tree, { key });
      expect(current()).toBe(expected);
    }
    fireEvent.keyDown(tree, { key: "Enter" });
    expect(codeEditorValue(await editor())).toBe("account");
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(current()).toBe("Tables");
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(rowNames()).toHaveLength(5);
  });

  it("says what went wrong, and that a refresh tries again", async () => {
    let fail = true;
    httpServer.use(
      http.get(`${API}/objects`, () => (fail ? HttpResponse.json({ code: "connection", message: "The server did not answer." }, { status: 502 }) : HttpResponse.json(objects))),
      http.post(`${API}/metadata/refresh`, () => new HttpResponse(null, { status: 204 })),
    );
    renderTool();
    expect(await screen.findByText("The server did not answer. Refresh to try again.")).toBeInTheDocument();

    fail = false;
    fireEvent.click(button("Refresh tables and columns"));
    expect(await screen.findByRole("treeitem", { name: "Tables" })).toBeInTheDocument();
  });

  it("does not say that it refreshed when it did not", async () => {
    renderTool();
    await screen.findByRole("treeitem", { name: "Tables" });
    httpServer.use(
      http.post(`${API}/metadata/refresh`, () => new HttpResponse(null, { status: 204 })),
      http.get(`${API}/objects`, () => HttpResponse.json({ code: "connection", message: "The server did not answer." }, { status: 502 })),
    );
    fireEvent.click(button("Refresh tables and columns"));
    expect(await screen.findByText("The server did not answer.")).toBeInTheDocument();
    expect(screen.queryByText("Tables and columns refreshed.")).not.toBeInTheDocument();
  });

  it("tells screen readers where a row stands", async () => {
    renderTool();
    await screen.findByRole("treeitem", { name: "Tables" });
    expand("Tables");
    const place = (name: string | RegExp) => ["aria-level", "aria-posinset", "aria-setsize"].map((attribute) => row(name).getAttribute(attribute));
    expect(place(/^contact/)).toEqual(["3", "2", "2"]);
    expect(place("Recycle Bin")).toEqual(["2", "2", "4"]);
  });

  it("can be hidden, and explains itself", async () => {
    renderTool();
    fireEvent.click(await screen.findByRole("button", { name: "How to use the Object Explorer" }));
    expect(await screen.findByRole("dialog", { name: "Using the Object Explorer" })).toHaveTextContent("Recycle Bin");
    fireEvent.click(button("Close"));

    fireEvent.click(button("Object Explorer"));
    expect(screen.queryByRole("tree")).not.toBeInTheDocument();
  });
});

describe("queries and files", () => {
  it("keeps several queries, each with its own SQL and results", async () => {
    const sidecar = new FakeSidecar();
    sidecar.answer(["Contoso"]);
    renderTool();
    await run("SELECT 1");
    await screen.findByRole("cell", { name: "Contoso" });

    fireEvent.click(button("New Query"));
    expect(queryTabs()).toEqual(["Query 1", "Query 2"]);
    expect(codeEditorValue(await editor())).toBe("");
    expect(screen.queryByRole("cell", { name: "Contoso" })).not.toBeInTheDocument();
    await waitFor(() => expect(status()).toBeEmptyDOMElement());

    fireEvent.keyDown(screen.getByRole("tab", { name: "Query 2" }), { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: /^Query 1/ })).toHaveAttribute("aria-selected", "true");
    expect(codeEditorValue(await editor())).toBe("SELECT 1");
    expect(screen.getByRole("cell", { name: "Contoso" })).toBeInTheDocument();
    expect(sidecar.deleted).toEqual([]);

    // A blank query closes without a question.
    fireEvent.click(button("Close Query 2"));
    expect(queryTabs()).toEqual(["Query 1"]);
  });

  it("saves a query as a file, and after that to the same file", async () => {
    const saveTextFileAs = vi.fn(async () => ({ id: "file-1", name: "accounts.sql", version: "v1" }));
    const writeTextFile = vi.fn(async () => "v2");
    renderTool(dev.id, { saveTextFileAs, writeTextFile });
    setCodeEditorValue(await editor(), "SELECT 1");
    expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();

    fireEvent.click(button("Save query"));
    expect(await screen.findByText("Saved accounts.sql.")).toBeInTheDocument();
    expect(saveTextFileAs).toHaveBeenCalledWith("sql", "Query 1.sql", "SELECT 1");
    expect(queryTabs()).toEqual(["accounts.sql"]);
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();

    setCodeEditorValue(await editor(), "SELECT 2");
    await press("s", { ctrlKey: true });
    await waitFor(() => expect(writeTextFile).toHaveBeenCalledWith("file-1", "SELECT 2", "v1"));
    await waitFor(() => expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument());

    setCodeEditorValue(await editor(), "SELECT 3");
    await press("s", { ctrlKey: true });
    await waitFor(() => expect(writeTextFile).toHaveBeenCalledWith("file-1", "SELECT 3", "v2"));

    // The key's place on the keyboard counts, so this works while typing Arabic.
    fireEvent.keyDown(await editor(), { key: "س", code: "KeyS", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(saveTextFileAs).toHaveBeenLastCalledWith("sql", "accounts.sql", "SELECT 3"));
  });

  it("opens a saved query, and shows one that is already open instead of opening it twice", async () => {
    const openTextFile = vi.fn(async () => ({ id: "file-1", name: "accounts.sql", version: "v1", content: "SELECT 1\nFROM account" }));
    renderTool(dev.id, { openTextFile });
    await editor();

    fireEvent.click(button("Open a saved query"));
    await waitFor(() => expect(queryTabs()).toEqual(["accounts.sql"]));
    expect(codeEditorValue(await editor())).toBe("SELECT 1\nFROM account");
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();

    setCodeEditorValue(await editor(), "SELECT 2");
    await press("n", { ctrlKey: true });
    await press("o", { ctrlKey: true });
    await waitFor(() => expect(openTextFile).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("tab", { name: /^accounts\.sql/ })).toHaveAttribute("aria-selected", "true"));
    expect(codeEditorValue(await editor())).toBe("SELECT 2");
  });

  it("asks before it drops changes", async () => {
    const saveTextFileAs = vi.fn(async (): Promise<TextFile | null> => null);
    renderTool(dev.id, { saveTextFileAs });
    setCodeEditorValue(await editor(), "SELECT 1");

    fireEvent.click(button("Close Query 1"));
    let dialog = await screen.findByRole("dialog", { name: "Save changes?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(codeEditorValue(await editor())).toBe("SELECT 1");

    // Cancelling the save dialog keeps the query too.
    fireEvent.click(button("Close Query 1"));
    dialog = await screen.findByRole("dialog", { name: "Save changes?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(saveTextFileAs).toHaveBeenCalledOnce();
    expect(codeEditorValue(await editor())).toBe("SELECT 1");

    fireEvent.click(button("Close Query 1"));
    dialog = await screen.findByRole("dialog", { name: "Save changes?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Don't save" }));
    expect(await screen.findByText("No query is open")).toBeInTheDocument();
  });

  it("opens nothing by itself after the last query closed", async () => {
    const sidecar = new FakeSidecar();
    sidecar.answer(["x"]);
    renderTool();
    await editor();

    fireEvent.click(button("Close Query 1"));
    expect(screen.getByText("No query is open")).toBeInTheDocument();
    expect(screen.queryByRole("tablist", { name: "Queries" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "SQL" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Execute" })).not.toBeInTheDocument();

    // A name has nowhere to go, and says so.
    await screen.findByRole("treeitem", { name: "Tables" });
    expand("Tables");
    fireEvent.doubleClick(row(/^account/));
    expect(await screen.findByText("No query is open. Press New Query first.")).toBeInTheDocument();
    expect(screen.getByText("No query is open")).toBeInTheDocument();

    // The shortcuts still work.
    expect(document.activeElement).toHaveTextContent("New Query");
    fireEvent.keyDown(document.activeElement!, { key: "n", code: "KeyN", ctrlKey: true });
    expect(queryTabs()).toEqual(["Query 1"]);
    expect(codeEditorValue(await editor())).toBe("");

    fireEvent.click(button("Close Query 1"));
    fireEvent.click(button("Select Top 1000 Rows from account"));
    expect(queryTabs()).toEqual(["Query 1"]);
    await waitFor(() => expect(sidecar.started.map(({ sql }) => sql)).toEqual(["SELECT TOP 1000 *\nFROM account"]));
  });

  it("numbers a new query with the lowest free number", async () => {
    renderTool();
    await editor();
    fireEvent.click(button("New Query"));
    fireEvent.click(button("New Query"));
    expect(queryTabs()).toEqual(["Query 1", "Query 2", "Query 3"]);

    fireEvent.click(button("Close Query 2"));
    fireEvent.click(button("New Query"));
    expect(queryTabs()).toEqual(["Query 1", "Query 3", "Query 2"]);
  });

  it("renames a query on double-click, and suggests that name for the file", async () => {
    const saveTextFileAs = vi.fn(async () => ({ id: "file-1", name: "accounts.sql", version: "v1" }));
    renderTool(dev.id, { saveTextFileAs });
    await editor();
    const name = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Query name" });

    fireEvent.doubleClick(screen.getByRole("tab", { name: "Query 1" }));
    expect(name()).toHaveFocus();
    expect([name().selectionStart, name().selectionEnd]).toEqual([0, 7]);
    fireEvent.change(name(), { target: { value: "  Active   accounts " } });
    fireEvent.keyDown(name(), { key: "Enter" });
    expect(queryTabs()).toEqual(["Active accounts"]);

    // Escape and an empty name keep the old one.
    fireEvent.keyDown(screen.getByRole("tab", { name: "Active accounts" }), { key: "F2" });
    fireEvent.change(name(), { target: { value: "x" } });
    fireEvent.keyDown(name(), { key: "Escape" });
    expect(queryTabs()).toEqual(["Active accounts"]);
    fireEvent.doubleClick(screen.getByRole("tab", { name: "Active accounts" }));
    fireEvent.change(name(), { target: { value: " " } });
    fireEvent.blur(name());
    expect(queryTabs()).toEqual(["Active accounts"]);

    fireEvent.click(button("Save query"));
    await waitFor(() => expect(saveTextFileAs).toHaveBeenCalledWith("sql", "Active accounts.sql", ""));
    await waitFor(() => expect(queryTabs()).toEqual(["accounts.sql"]));

    // From now on it has the name of its file.
    fireEvent.doubleClick(screen.getByRole("tab", { name: "accounts.sql" }));
    expect(await screen.findByText("This query is the file accounts.sql. Use Save as… to give it another name.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Query name" })).not.toBeInTheDocument();
  });

  it("brings the queries back when the tool opens again", async () => {
    const sidecar = new FakeSidecar();
    renderTool(dev.id, fakeToolWork());
    setCodeEditorValue(await editor(), "SELECT 1");
    fireEvent.change(screen.getByLabelText("Row limit"), { target: { value: "250" } });
    fireEvent.click(button("New Query"));
    fireEvent.doubleClick(screen.getByRole("tab", { name: "Query 2" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Query name" }), { target: { value: "Contacts" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Query name" }), { key: "Enter" });
    fireEvent.click(screen.getByRole("tab", { name: /^Query 1/ }));

    // At once: what was typed last must not be lost.
    fireEvent.click(button("Close the tool"));
    fireEvent.click(button("Open the tool"));
    expect(codeEditorValue(await editor())).toBe("SELECT 1");
    expect(queryTabs()).toEqual(["Query 1", "Contacts"]);
    expect(screen.getByRole("tab", { name: /^Query 1/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByLabelText("Unsaved changes")).toHaveLength(1);
    expect(screen.getByLabelText("Row limit")).toHaveValue("250");
    // Opening must not run anything.
    expect(sidecar.started).toEqual([]);

    // Closed queries stay closed.
    fireEvent.click(button("Close Contacts"));
    fireEvent.click(button("Close Query 1"));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Don't save" }));
    fireEvent.click(button("Close the tool"));
    fireEvent.click(button("Open the tool"));
    expect(codeEditorValue(await editor())).toBe("");
    expect(queryTabs()).toEqual(["Query 1"]);
  });

  it("goes on with files, and keeps the text of one that is gone", async () => {
    const files: Record<string, (TextFile & { content: string }) | null> = {
      same: { id: "same", name: "same.sql", version: "v9", content: "SELECT 'new on disk'" },
      gone: null,
    };
    const query = (fileId: string, text: string, savedText: string) => ({ name: `${fileId}.sql`, fileId, fileVersion: "v1", text, savedText, rowLimit: 1000 });
    const writeTextFile = vi.fn(async () => "v2");
    renderTool(dev.id, {
      ...fakeToolWork({ version: 1, active: 0, queries: [query("same", "SELECT 1", "SELECT 1"), query("gone", "SELECT 2", "SELECT 2"), query("changed", "SELECT 3b", "SELECT 3"), query("offline", "SELECT 4", "SELECT 4")] }),
      reopenTextFile: async (id: string) => {
        if (id === "offline") throw new Error("offline.sql could not be reached (ETIMEDOUT).");
        return files[id] ?? null;
      },
      writeTextFile,
    });

    expect(codeEditorValue(await editor())).toBe("SELECT 'new on disk'");
    const unsaved = () => screen.getAllByRole("tab").filter((tab) => within(tab).queryByLabelText("Unsaved changes")).map((tab) => tab.textContent);
    expect(unsaved()).toEqual(["gone.sql", "changed.sql"]);

    fireEvent.click(screen.getByRole("tab", { name: /^changed/ }));
    await press("s", { ctrlKey: true });
    await waitFor(() => expect(writeTextFile).toHaveBeenCalledWith("changed", "SELECT 3b", "v1"));

    // What is gone or out of reach is still the same file.
    fireEvent.click(screen.getByRole("tab", { name: /^gone/ }));
    await press("s", { ctrlKey: true });
    await waitFor(() => expect(writeTextFile).toHaveBeenCalledWith("gone", "SELECT 2", "v1"));
    fireEvent.click(screen.getByRole("tab", { name: "offline.sql" }));
    expect(codeEditorValue(await editor())).toBe("SELECT 4");
  });

  it("knows a save that finished after the tool closed", async () => {
    const writeTextFile = vi.fn(async () => "v3");
    renderTool(dev.id, {
      ...fakeToolWork({ version: 1, active: 0, queries: [{ name: "a.sql", fileId: "a", fileVersion: "v1", text: "SELECT 2", savedText: "SELECT 1", rowLimit: 1000 }] }),
      reopenTextFile: async () => ({ id: "a", name: "a.sql", version: "v2", content: "SELECT 2" }),
      writeTextFile,
    });
    expect(codeEditorValue(await editor())).toBe("SELECT 2");
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
    setCodeEditorValue(await editor(), "SELECT 3");
    await press("s", { ctrlKey: true });
    await waitFor(() => expect(writeTextFile).toHaveBeenCalledWith("a", "SELECT 3", "v2"));
  });

  it("does not wait long for a file on a slow drive", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderTool(dev.id, {
        ...fakeToolWork({ version: 1, active: 0, queries: [{ name: "slow.sql", fileId: "slow", fileVersion: "v1", text: "SELECT 1", rowLimit: 1000 }] }),
        reopenTextFile: () => new Promise(() => undefined),
      });
      expect(await screen.findByText("Opening your queries…")).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(codeEditorValue(await editor())).toBe("SELECT 1");
      expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("notices that an open file changed on disk", async () => {
    let file = { id: "file-1", name: "accounts.sql", version: "v1", content: "SELECT 1" };
    const writeTextFile = vi.fn(async () => "v3");
    renderTool(dev.id, { openTextFile: async () => file, writeTextFile });
    await editor();
    fireEvent.click(button("Open a saved query"));
    await waitFor(() => expect(queryTabs()).toEqual(["accounts.sql"]));

    // Nothing was changed here, so the newer text takes its place.
    file = { ...file, version: "v2", content: "SELECT 2" };
    fireEvent.click(button("Open a saved query"));
    await waitFor(async () => expect(codeEditorValue(await editor())).toBe("SELECT 2"));

    setCodeEditorValue(await editor(), "SELECT 'mine'");
    file = { ...file, version: "v3", content: "SELECT 'theirs'" };
    fireEvent.click(button("Open a saved query"));
    expect(await screen.findByText(/^accounts\.sql was changed since you opened it\. Your own changes are still here\./)).toBeInTheDocument();
    expect(codeEditorValue(await editor())).toBe("SELECT 'mine'");
    // Seeing the newer file is not the same as agreeing to replace it.
    await press("s", { ctrlKey: true });
    await waitFor(() => expect(writeTextFile).toHaveBeenCalledWith("file-1", "SELECT 'mine'", "v2"));
  });

  it("keeps what was typed while the file dialog was open", async () => {
    let answer!: (file: TextFile & { content: string }) => void;
    const file = { id: "file-1", name: "accounts.sql", version: "v1", content: "SELECT 1" };
    const openTextFile = vi.fn(() => new Promise<TextFile & { content: string }>((resolve) => (answer = resolve)));
    renderTool(dev.id, { openTextFile });
    await editor();
    fireEvent.click(button("Open a saved query"));
    await waitFor(() => expect(openTextFile).toHaveBeenCalledOnce());
    setCodeEditorValue(await editor(), "SELECT 'typed'");
    await act(async () => answer(file));
    expect(queryTabs()).toEqual(["Query 1", "accounts.sql"]);

    fireEvent.click(button("Open a saved query"));
    await waitFor(() => expect(openTextFile).toHaveBeenCalledTimes(2));
    setCodeEditorValue(await editor(), "SELECT 'typed too'");
    await act(async () => answer({ ...file, version: "v2", content: "SELECT 2" }));
    expect(codeEditorValue(await editor())).toBe("SELECT 'typed too'");
  });

  it("saves twice in a row with the newest text and version", async () => {
    let finish!: () => void;
    const writeTextFile = vi.fn(async () => "v3");
    writeTextFile.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (finish = resolve));
      return "v2";
    });
    renderTool(dev.id, { openTextFile: async () => ({ id: "file-1", name: "accounts.sql", version: "v1", content: "SELECT 1" }), writeTextFile });
    await editor();
    fireEvent.click(button("Open a saved query"));
    await waitFor(() => expect(queryTabs()).toEqual(["accounts.sql"]));

    setCodeEditorValue(await editor(), "SELECT 2");
    await press("s", { ctrlKey: true });
    setCodeEditorValue(await editor(), "SELECT 3");
    await press("s", { ctrlKey: true });
    await waitFor(() => expect(writeTextFile).toHaveBeenCalledOnce());
    await act(async () => finish());
    await waitFor(() => expect(writeTextFile.mock.calls).toEqual([["file-1", "SELECT 2", "v1"], ["file-1", "SELECT 3", "v2"]]));
    await waitFor(() => expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument());
  });

  /** Opens a file whose first save ends only when the test says so. */
  async function openSlowFile(bridge: Record<string, unknown> = {}) {
    let finish!: () => void;
    const writeTextFile = vi.fn<DesktopBridge["writeTextFile"]>(async () => "v9");
    writeTextFile.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (finish = resolve));
      return "v2";
    });
    renderTool(dev.id, { openTextFile: async () => ({ id: "file-1", name: "accounts.sql", version: "v1", content: "SELECT 1" }), writeTextFile, ...bridge });
    await editor();
    fireEvent.click(button("Open a saved query"));
    await waitFor(() => expect(queryTabs()).toEqual(["accounts.sql"]));
    setCodeEditorValue(await editor(), "SELECT 2");
    return { writeTextFile, finish: () => act(async () => finish()) };
  }

  it.each([
    ["the user went on typing", "SELECT 3"],
    ["the user only changed their mind", "SELECT 2"],
  ])("keeps a query whose closing was cancelled while it was still saving, when %s", async (_name, text) => {
    const { writeTextFile, finish } = await openSlowFile();
    fireEvent.click(button("Close accounts.sql"));
    const dialog = await screen.findByRole("dialog", { name: "Save changes?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writeTextFile).toHaveBeenCalledOnce());
    expect(within(dialog).getByRole("button", { name: "Saving…" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    setCodeEditorValue(await editor(), text);
    await finish();

    expect(await screen.findByText("Saved accounts.sql.")).toBeInTheDocument();
    expect(queryTabs()).toEqual(["accounts.sql"]);
    expect(codeEditorValue(await editor())).toBe(text);
  });

  it("asks again about what was typed during a save that was to close the query", async () => {
    const { writeTextFile, finish } = await openSlowFile();
    fireEvent.click(button("Close accounts.sql"));
    let dialog = await screen.findByRole("dialog", { name: "Save changes?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writeTextFile).toHaveBeenCalledOnce());
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    setCodeEditorValue(await editor(), "SELECT 3");
    fireEvent.click(button("Close accounts.sql"));
    await finish();

    dialog = await screen.findByRole("dialog", { name: "Save changes?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("No query is open")).toBeInTheDocument();
    expect(writeTextFile).toHaveBeenLastCalledWith("file-1", "SELECT 3", "v2");
  });

  it("can save as another file while the first one does not answer", async () => {
    const { writeTextFile, finish } = await openSlowFile({ saveTextFileAs: async () => ({ id: "file-2", name: "copy.sql", version: "c1" }) });
    await press("s", { ctrlKey: true });
    await waitFor(() => expect(writeTextFile).toHaveBeenCalledOnce());
    await press("s", { ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(queryTabs()).toEqual(["copy.sql"]));

    // Later saves go to the new file, and the old one does not come back.
    setCodeEditorValue(await editor(), "SELECT 3");
    await press("s", { ctrlKey: true });
    await waitFor(() => expect(writeTextFile).toHaveBeenLastCalledWith("file-2", "SELECT 3", "c1"));
    await finish();
    expect(queryTabs()).toEqual(["copy.sql"]);
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
  });

  /** Save as… answers only when the test says so, with the file of that name. */
  function slowSaveAs() {
    const answers = new Map<string, () => Promise<void>>();
    const written: [string, string][] = [];
    return {
      written,
      answer: (name: string) => answers.get(name)!(),
      ask: async (name: string) => {
        next = name;
        await press("s", { ctrlKey: true, shiftKey: true });
        await waitFor(() => expect(answers.has(name)).toBe(true));
      },
      saveTextFileAs: (_kind: string, _suggested: string, text: string) =>
        new Promise<TextFile>((resolve) => {
          const name = next;
          answers.set(name, () => act(async () => {
            written.push([name, text]);
            resolve({ id: name, name, version: "s1" });
          }));
        }),
    };
  }
  let next = "";
  const openFile = async () => ({ id: "a.sql", name: "a.sql", version: "v1", content: "original" });

  it("does not touch the first file when the query closes during a slow Save as…", async () => {
    const slow = slowSaveAs();
    const writeTextFile = vi.fn(async () => "v2");
    renderTool(dev.id, { openTextFile: openFile, saveTextFileAs: slow.saveTextFileAs, writeTextFile });
    await editor();
    fireEvent.click(button("Open a saved query"));
    await waitFor(() => expect(queryTabs()).toEqual(["a.sql"]));
    setCodeEditorValue(await editor(), "copy text");
    await slow.ask("copy.sql");

    // Typing on and saving waits too: the text belongs in the copy.
    setCodeEditorValue(await editor(), "copy text 2");
    await press("s", { ctrlKey: true });
    fireEvent.click(button("Close a.sql"));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Save" }));
    await act(async () => undefined);
    expect(writeTextFile).not.toHaveBeenCalled();

    await slow.answer("copy.sql");
    expect(await screen.findByText("No query is open")).toBeInTheDocument();
    expect(slow.written).toEqual([["copy.sql", "copy text"]]);
    expect(writeTextFile.mock.calls).toEqual([["copy.sql", "copy text 2", "s1"], ["copy.sql", "copy text 2", "v2"]]);
  });

  it.each(["Don't save", "Cancel", "the tool closes"])("writes nothing to the first file when a slow Save as… ends after: %s", async (choice) => {
    const slow = slowSaveAs();
    const writeTextFile = vi.fn(async () => "v2");
    renderTool(dev.id, { openTextFile: openFile, saveTextFileAs: slow.saveTextFileAs, writeTextFile });
    await editor();
    fireEvent.click(button("Open a saved query"));
    await waitFor(() => expect(queryTabs()).toEqual(["a.sql"]));
    setCodeEditorValue(await editor(), "copy text");
    await slow.ask("copy.sql");
    setCodeEditorValue(await editor(), "copy text 2");
    if (choice === "the tool closes") {
      await press("s", { ctrlKey: true });
      fireEvent.click(button("Close the tool"));
      await slow.answer("copy.sql");
      await waitFor(() => expect(writeTextFile.mock.calls).toEqual([["copy.sql", "copy text 2", "s1"]]));
      return;
    }
    fireEvent.click(button("Close a.sql"));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    fireEvent.click(dialog.getByRole("button", { name: choice }));
    await slow.answer("copy.sql");
    expect(writeTextFile).not.toHaveBeenCalled();
    if (choice === "Cancel") expect(screen.getByRole("tab", { name: /^copy\.sql/ })).toContainElement(screen.getByLabelText("Unsaved changes"));
    else expect(screen.getByText("No query is open")).toBeInTheDocument();
  });

  it("stays with the file of the last Save as… when an earlier one answers late", async () => {
    const slow = slowSaveAs();
    const writeTextFile = vi.fn(async () => "v2");
    renderTool(dev.id, { openTextFile: async () => ({ id: "slow.sql", name: "slow.sql", version: "v1", content: "other" }), saveTextFileAs: slow.saveTextFileAs, writeTextFile });
    await editor();
    fireEvent.click(button("Open a saved query"));
    await waitFor(() => expect(queryTabs()).toEqual(["slow.sql"]));
    await press("n", { ctrlKey: true });
    setCodeEditorValue(await editor(), "SELECT 1");
    await slow.ask("slow.sql");
    await slow.ask("fast.sql");
    await slow.answer("fast.sql");
    setCodeEditorValue(await editor(), "SELECT 2");
    await press("s", { ctrlKey: true });
    await waitFor(() => expect(writeTextFile).toHaveBeenLastCalledWith("fast.sql", "SELECT 2", "s1"));

    await slow.answer("slow.sql");
    await waitFor(() => expect(queryTabs()).toEqual(["slow.sql", "fast.sql"]));
    // The late one still replaced the file of the first query, which must not look saved.
    const [first, second] = [screen.getByRole("tab", { name: /^slow/ }), screen.getByRole("tab", { name: /^fast/ })];
    await waitFor(() => expect(within(first).getByLabelText("Unsaved changes")).toBeInTheDocument());
    expect(within(second).queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("does not give a file that was opened in a blank query the name of a save that ends late", async () => {
    const slow = slowSaveAs();
    renderTool(dev.id, { openTextFile: openFile, saveTextFileAs: slow.saveTextFileAs });
    await editor();
    await slow.ask("empty.sql");
    fireEvent.click(button("Open a saved query"));
    await waitFor(() => expect(queryTabs()).toEqual(["a.sql"]));
    await slow.answer("empty.sql");
    expect(await screen.findByText("Saved empty.sql.")).toBeInTheDocument();
    expect(queryTabs()).toEqual(["a.sql"]);
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("does not write to the new file what was typed after the last save", async () => {
    const { writeTextFile, finish } = await openSlowFile({ saveTextFileAs: async () => ({ id: "file-2", name: "copy.sql", version: "c1" }) });
    await press("s", { ctrlKey: true });
    await waitFor(() => expect(writeTextFile).toHaveBeenCalledOnce());
    await press("s", { ctrlKey: true });
    await press("s", { ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(queryTabs()).toEqual(["copy.sql"]));
    setCodeEditorValue(await editor(), "SELECT 'experiment'");
    await finish();

    // The second save was asked for before that, for the first file.
    await waitFor(() => expect(writeTextFile.mock.calls).toEqual([["file-1", "SELECT 2", "v1"], ["file-1", "SELECT 2", "v2"]]));
    expect(queryTabs()).toEqual(["copy.sql"]);
    expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();
  });

  it("goes on with the saves before a Save as… that was cancelled", async () => {
    const { writeTextFile, finish } = await openSlowFile({ saveTextFileAs: async () => null });
    await press("s", { ctrlKey: true });
    await waitFor(() => expect(writeTextFile).toHaveBeenCalledOnce());
    await press("s", { ctrlKey: true, shiftKey: true });
    setCodeEditorValue(await editor(), "SELECT 3");
    await press("s", { ctrlKey: true });
    await act(async () => undefined);
    expect(writeTextFile).toHaveBeenCalledOnce();
    await finish();
    await waitFor(() => expect(writeTextFile.mock.calls).toEqual([["file-1", "SELECT 2", "v1"], ["file-1", "SELECT 3", "v2"]]));
  });

  it("shows a query as unsaved when another one replaced its file", async () => {
    renderTool(dev.id, {
      openTextFile: async () => ({ id: "file-1", name: "accounts.sql", version: "v1", content: "SELECT 1" }),
      saveTextFileAs: async () => ({ id: "file-1", name: "accounts.sql", version: "v2" }),
    });
    await editor();
    fireEvent.click(button("Open a saved query"));
    await waitFor(() => expect(queryTabs()).toEqual(["accounts.sql"]));
    await press("n", { ctrlKey: true });
    setCodeEditorValue(await editor(), "SELECT 2");
    await press("s", { ctrlKey: true });

    await waitFor(() => expect(queryTabs()).toEqual(["accounts.sql", "accounts.sql"]));
    const [replaced, saved] = screen.getAllByRole("tab", { name: /^accounts\.sql/ });
    expect(within(replaced!).getByLabelText("Unsaved changes")).toBeInTheDocument();
    expect(within(saved!).queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("puts the cursor in the query that shows after another one closed", async () => {
    renderTool();
    setCodeEditorValue(await editor(), "SELECT 1");
    fireEvent.click(button("New Query"));
    button("Close Query 2").focus();
    fireEvent.click(button("Close Query 2"));
    expect(await editor()).toHaveFocus();
    expect(codeEditorValue(await editor())).toBe("SELECT 1");
  });

  it("says when the queries cannot be kept", async () => {
    renderTool(dev.id, { saveToolWork: async () => { throw new Error("Error invoking remote method 'tool-work-save': Error: The disk is full."); } });
    setCodeEditorValue(await editor(), "SELECT 1");
    expect(await screen.findByText("Your queries are not being kept for next time. The disk is full. Save them as files before you close this tab.", undefined, { timeout: 3_000 })).toBeInTheDocument();
  });

  it("takes any row limit, and keeps the last one when the text is not a number", async () => {
    const sidecar = new FakeSidecar();
    sidecar.answer(["x"]);
    renderTool();
    setCodeEditorValue(await editor(), "SELECT 1");
    await waitFor(() => expect(button("Execute")).toBeEnabled());
    const limit = () => screen.getByLabelText("Row limit");
    expect(limit()).toHaveValue("1,000");

    // F5 uses the number while the cursor is still in the field.
    fireEvent.change(limit(), { target: { value: "2750" } });
    fireEvent.keyDown(limit(), { key: "F5" });
    await waitFor(() => expect(sidecar.started.map(({ maxRows }) => maxRows)).toEqual([2750]));
    fireEvent.blur(limit());
    expect(limit()).toHaveValue("2,750");

    fireEvent.change(limit(), { target: { value: "many" } });
    fireEvent.blur(limit());
    expect(limit()).toHaveValue("2,750");

    fireEvent.change(limit(), { target: { value: "5000000" } });
    fireEvent.keyDown(limit(), { key: "Enter" });
    expect(limit()).toHaveValue("100,000");
  });

  it("says why a file could not be opened or saved", async () => {
    renderTool(dev.id, {
      openTextFile: async () => { throw new Error("Error invoking remote method 'text-file-open': Error: This file is larger than 5 MB."); },
      saveTextFileAs: async () => { throw new Error("Error invoking remote method 'text-file-save-as': Error: accounts.sql is read-only, or you have no access to it."); },
    });
    setCodeEditorValue(await editor(), "SELECT 1");

    fireEvent.click(button("Open a saved query"));
    expect(await screen.findByText("The file could not be opened. This file is larger than 5 MB.")).toBeInTheDocument();
    fireEvent.click(button("Save query"));
    expect(await screen.findByText("The query could not be saved. accounts.sql is read-only, or you have no access to it.")).toBeInTheDocument();
    expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();
  });

  it("executes on F5, but not from a dialog", async () => {
    const sidecar = new FakeSidecar();
    sidecar.answer(["x"]);
    renderTool();
    setCodeEditorValue(await editor(), "SELECT 1");
    await waitFor(() => expect(button("Execute")).toBeEnabled());

    fireEvent.click(button("How to use the Object Explorer"));
    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "F5" });
    fireEvent.click(button("Close"));
    fireEvent.keyDown(await editor(), { key: "F5" });
    expect(await screen.findByRole("cell", { name: "x" })).toBeInTheDocument();
    expect(sidecar.started).toHaveLength(1);
  });
});
