import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { codeEditorValue, setCodeEditorValue } from "../../../../../../test/support/codeEditor";
import { describedConnection } from "../../../../../../test/support/desktopBridge";
import { httpServer } from "../../../../../../test/support/httpServer";
import { renderWithProviders } from "../../../../../../test/support/render";
import { ConnectionsProvider } from "../../../../shared/connections";
import { StatusBarProvider } from "../../../../shared/status";
import { LeaveQuestion } from "../../../../shell/tabs/LeaveQuestion";
import { TabProvider } from "../../../../shell/tabs/TabContext";
import { useTabs } from "../../../../shell/tabs/useTabs";
import ToolHost from "../../../../shell/tool-runtime/ToolHost";
import type { SqlChange, SqlConfirmation, SqlRunSnapshot } from "../../model/types";
import { sqlQueryTool } from "../../tool";
import { API, button, editor, FakeSidecar, finished, renderTool, run, status } from "../../../../../../test/support/sqlQuery";

const dev = describedConnection("dev", "Contoso", "dev", "https://contoso-dev.crm4.dynamics.com");
const prod = describedConnection("prod", "Contoso", "prod", "https://contoso.crm4.dynamics.com");
const other = describedConnection("other", "Contoso", "Alex", "https://contoso-alex.crm4.dynamics.com");
const UPDATE = "UPDATE account SET name = 'x' WHERE name = 'y'";

const question: SqlConfirmation = {
  id: "q1", operation: "UPDATE", table: "account", displayName: "Account", rows: 1_200, line: 1, environmentUrl: dev.envUrl,
  others: [], canRepeat: false,
};
const change: SqlChange = {
  operation: "UPDATE", table: "account", displayName: "Account", rows: 1_200, changed: 120, missing: 0, unknown: 0, ended: false,
};
const asking: SqlRunSnapshot = { ...finished, status: "running", confirmation: question };
const changing: SqlRunSnapshot = { ...finished, status: "running", elapsedMs: 8_000, changes: [change] };

const bridge = () => {
  const all = [dev, prod, other];
  return {
    listConnections: async () => all,
    getConnection: async (id: string) => ({ ...all.find((item) => item.id === id)!, token: "token", expiresOn: "2099-01-01T00:00:00.000Z" }),
  };
};
const openTool = (connection = dev) => renderTool(connection.id, bridge());
const allow = () => screen.getByRole("switch", { name: "Allow changes" });
async function runChange(sql = UPDATE) {
  await editor();
  fireEvent.click(allow());
  await run(sql);
}

beforeAll(() => vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }));
beforeEach(() => httpServer.use(http.get(`${API}/objects`, () => HttpResponse.json({ tables: [], recycleBin: [], metadata: [], functions: [] }))));
afterAll(() => vi.unstubAllGlobals());

describe("SQL Query changing data", () => {
  it("only reads until the user allows changes for this query", async () => {
    const sidecar = new FakeSidecar();
    httpServer.use(http.post(`${API}/queries`, async ({ request }) => {
      const body = (await request.json()) as FakeSidecar["started"][number];
      sidecar.started.push(body);
      return body.allowChanges
        ? HttpResponse.json({ queryId: "run-1" })
        : HttpResponse.json({ code: "changesOff", message: "Line 1 uses UPDATE. Nothing was run.", line: 1, statement: "UPDATE" }, { status: 422 });
    }));
    openTool();
    await run(UPDATE);
    expect(allow()).not.toBeChecked();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This query changes data");
    expect(alert).toHaveTextContent("Line 1 uses UPDATE. Nothing was run. Allow changes to execute it.");
    fireEvent.click(within(alert).getByRole("button", { name: "Allow changes" }));

    // Allowing does not run anything yet.
    expect(allow()).toBeChecked();
    expect(screen.getByText("Changes are allowed now. Execute the query again.")).toBeInTheDocument();
    expect(sidecar.started).toEqual([{ sql: UPDATE, maxRows: 1000 }]);
    fireEvent.click(button("Execute"));
    await waitFor(() => expect(sidecar.started[1]).toEqual({ sql: UPDATE, maxRows: 1000, allowChanges: true }));

    // Another query starts by only reading.
    fireEvent.click(button("New Query"));
    expect(allow()).not.toBeChecked();
  });

  it("asks with the environment, the table and the number of rows, and changes nothing before that", async () => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = asking;
    openTool();
    await runChange();

    const dialog = await screen.findByRole("dialog", { name: "Update 1,200 rows?" });
    for (const text of ["Contoso · dev", "contoso-dev.crm4.dynamics.com", "Account (account)", "1,200"]) expect(within(dialog).getByText(text)).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Plug-ins, workflows and flows run for each row. There is no undo. This takes about 3 minutes, or longer when plug-ins run.");
    // The Enter key that ran the query must not confirm.
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(sidecar.answered).toEqual([]);

    fireEvent.click(within(dialog).getByRole("button", { name: "Update 1,200 rows" }));
    await waitFor(() => expect(sidecar.answered).toEqual([{ confirmationId: "q1", allow: true }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    sidecar.snapshot = changing;
    expect(await screen.findByText("Updating Account (account), 120 of 1,200 rows, 8 s")).toBeInTheDocument();
    await waitFor(() => expect(status()).toHaveTextContent("Updating Account (account), 120 of 1,200 rows"));

    sidecar.snapshot = {
      ...finished, changes: [{ ...change, changed: 1_200, ended: true }],
      messages: [{ kind: "info", text: "Updated 1,200 rows in Account (account)." }],
    };
    expect(await screen.findByText("Updated 1,200 rows in Account (account).")).toBeInTheDocument();
    await waitFor(() => expect(status()).toHaveTextContent("Query completed successfully · 1,200 rows changed"));
  });

  it("asks once for a script with several changes, and says what else it holds", async () => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = {
      ...asking,
      confirmation: {
        ...question, rows: 1, line: null, canRepeat: true,
        others: [{ operation: "UPDATE", table: "account", statements: 11 }, { operation: "DELETE", table: "contact", statements: 1 }],
      },
    };
    openTool();
    await runChange();

    const dialog = await screen.findByRole("dialog", { name: "Run all changes in this query?" });
    for (const text of ["Update 1 row", "Account (account)", "UPDATE on account", "11 statements", "DELETE on contact"]) expect(within(dialog).getByText(text)).toBeInTheDocument();
    expect(dialog).toHaveTextContent("This query has a loop, so a change can run more than once. Dyno does not ask again during this run.");
    expect(dialog).toHaveTextContent("Dyno changes the rows one by one");
    expect(dialog).toHaveTextContent("Deleting a record can also delete records related to it. There is no undo.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Run all changes" }));
    await waitFor(() => expect(sidecar.answered).toEqual([{ confirmationId: "q1", allow: true }]));

    const done: SqlChange = { ...change, rows: 7, changed: 7, ended: true };
    sidecar.snapshot = { ...changing, changes: [done, { ...change, rows: 2, changed: 1 }] };
    await waitFor(() => expect(status()).toHaveTextContent("Updating Account (account), 1 of 2 rows (7 changed before)"), { timeout: 3_000 });

    // Between two statements, closing would still cut the script off.
    sidecar.snapshot = { ...changing, changes: [done] };
    await waitFor(() => expect(status()).toHaveTextContent("7 rows changed so far"), { timeout: 3_000 });
    fireEvent.click(button("Close Query 1"));
    expect(await screen.findByRole("dialog", { name: "Stop changing data?" })).toHaveTextContent("7 rows changed so far");
  }, 15_000);

  it.each(["Cancel", "Close"])("takes %s for a no", async (name) => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = { ...asking, confirmation: { ...question, operation: "DELETE", rows: 1 } };
    openTool();
    await runChange("DELETE FROM account WHERE name = 'x'");
    const dialog = await screen.findByRole("dialog", { name: "Delete 1 row?" });
    expect(dialog).toHaveTextContent("Deleting a record can also delete records related to it. There is no undo.");

    fireEvent.click(within(dialog).getByRole("button", { name }));

    await waitFor(() => expect(sidecar.answered).toEqual([{ confirmationId: "q1", allow: false }]));
    expect(await screen.findByText("Query stopped. It changed no data.")).toBeInTheDocument();
  });

  it.each([
    [prod, "This is a production environment."],
    // Nobody said what kind of environment this is.
    [other, "Type the number of rows to confirm"],
  ])("wants the number of rows typed for %o", async (connection, text) => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = { ...asking, confirmation: { ...question, environmentUrl: connection.envUrl } };
    openTool(connection);
    await runChange();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(text)).toBeInTheDocument();
    const field = within(dialog).getByLabelText("Type the number of rows to confirm");
    const confirm = within(dialog).getByRole("button", { name: "Update 1,200 rows" });
    expect(field).toHaveFocus();

    for (const typed of ["", "120", "12000", "yes"]) {
      fireEvent.change(field, { target: { value: typed } });
      expect(confirm).toBeDisabled();
      fireEvent.submit(field);
    }
    expect(sidecar.answered).toEqual([]);
    fireEvent.change(field, { target: { value: "1,200" } });
    fireEvent.submit(field);
    await waitFor(() => expect(sidecar.answered).toEqual([{ confirmationId: "q1", allow: true }]));
  });

  it("keeps the question open when the answer does not arrive", async () => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = asking;
    openTool();
    await runChange();
    httpServer.use(http.post(`${API}/queries/:id/confirm`, () => new HttpResponse(null, { status: 500 }), { once: true }));
    const confirm = await screen.findByRole("button", { name: "Update 1,200 rows" });

    fireEvent.click(confirm);
    expect(await screen.findByText(/^Your answer may not have arrived\. Try again\./)).toBeInTheDocument();
    fireEvent.click(confirm);
    await waitFor(() => expect(sidecar.answered).toHaveLength(1));
  });

  it("says what was changed when a query fails partway, and does not offer to run it again", async () => {
    const sidecar = new FakeSidecar();
    openTool();
    for (const code of ["sql", "connection"] as const) {
      sidecar.snapshot = {
        ...finished, status: "failed", error: { code, message: "A plug-in said no." },
        changes: [{ ...change, table: "contact", displayName: null, rows: 2, changed: 2, ended: true }, { ...change, ended: true, unknown: 1 }],
      };
      if (code === "sql") await runChange();
      else fireEvent.click(button("Execute"));
      await waitFor(() => expect(sidecar.started.length).toBe(code === "sql" ? 1 : 2));
      await waitFor(() => expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
        "Updated 2 rows in contact.",
        "Updated 120 of 1,200 rows in Account (account). 1,079 were not updated. For 1 Dataverse did not answer, so it may or may not be updated.",
      ]));
      expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    }
  });

  it("allows no changes in the next environment, or for a file opened in the same query", async () => {
    new FakeSidecar();
    const { unmount } = renderTool(dev.id, { ...bridge(), openTextFile: async () => ({ id: "f1", name: "a.sql", version: "1", content: "DELETE FROM account" }) });
    await editor();
    fireEvent.click(allow());
    fireEvent.click(button("Open a saved query"));
    await waitFor(async () => expect(codeEditorValue(await editor())).toBe("DELETE FROM account"));
    expect(allow()).not.toBeChecked();

    fireEvent.click(allow());
    fireEvent.click(button("Use Test Org"));
    await waitFor(() => expect(allow()).not.toBeChecked());

    // And none after the tool opened again.
    fireEvent.click(allow());
    unmount();
    renderTool(dev.id, bridge());
    await editor();
    expect(allow()).not.toBeChecked();
  });

  it("marks a query in the background that waits for an answer, and asks once it shows", async () => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = { ...finished, status: "running" };
    openTool();
    await runChange();
    fireEvent.click(button("New Query"));
    sidecar.snapshot = asking;

    expect(await screen.findByRole("img", { name: "Waiting for your answer" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /Query 1/ }));
    expect(await screen.findByRole("dialog", { name: "Update 1,200 rows?" })).toBeInTheDocument();
  });

  it("asks before closing a query cuts off its change, and then about unsaved SQL", async () => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = changing;
    openTool();
    await runChange();
    await waitFor(() => expect(status()).toHaveTextContent("Updating Account"));

    fireEvent.click(button("Close Query 1"));
    let dialog = await screen.findByRole("dialog", { name: "Stop changing data?" });
    expect(dialog).toHaveTextContent("Updating Account (account), 120 of 1,200 rows");
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep running" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(button("Close Query 1"));
    fireEvent.click(await screen.findByRole("button", { name: "Stop the change" }));
    dialog = await screen.findByRole("dialog", { name: "Save changes?" });
    // The change stops at once, whatever becomes of the SQL.
    await waitFor(() => expect(sidecar.cancelled).toEqual(["run-1"]));
    expect(sidecar.deleted).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Don't save" }));
    await waitFor(() => expect(sidecar.deleted).toEqual(["run-1"]));
  });

  it("tries again to stop a change, and says when it cannot", async () => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = changing;
    openTool();
    await runChange();
    await waitFor(() => expect(status()).toHaveTextContent("Updating Account"));

    let tries = 0;
    httpServer.use(http.post(`${API}/queries/:id/cancel`, () => {
      tries++;
      return new HttpResponse(null, { status: 500 });
    }));
    fireEvent.click(button("Stop"));
    expect(await screen.findByText("Query 1 could not be stopped and is still running. Press Stop again.", undefined, { timeout: 10_000 })).toBeInTheDocument();
    expect(tries).toBe(5);

    httpServer.resetHandlers();
    const working = new FakeSidecar();
    fireEvent.click(button("Stop"));
    await waitFor(() => expect(working.cancelled).toEqual(["run-1"]));
    await waitFor(() => expect(status()).toHaveTextContent("Query completed"));
  }, 30_000);

  it("counts a change as running from the moment it is allowed, also when nothing is heard any more", async () => {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = asking;
    openTool();
    await runChange();
    const confirm = await screen.findByRole("button", { name: "Update 1,200 rows" });
    httpServer.use(http.get(`${API}/queries/:id`, () => new HttpResponse(null, { status: 500 })));

    fireEvent.click(confirm);
    await waitFor(() => expect(sidecar.answered).toHaveLength(1));
    // Longer than a query that only reads may be silent.
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    expect(status()).toHaveTextContent("Updating Account (account), 0 of 1,200 rows");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    fireEvent.click(button("Close Query 1"));
    fireEvent.click(await screen.findByRole("button", { name: "Stop the change" }));
    await waitFor(() => expect(sidecar.cancelled).toEqual(["run-1"]));
    fireEvent.click(await screen.findByRole("button", { name: "Don't save" }));
    await waitFor(() => expect(sidecar.deleted).toEqual(["run-1"]));
  }, 30_000);
});

/** Two tabs of the tool in the real tab state, the way the shell shows them. */
function Tabs() {
  const { tabs, activeTabId, addTab, closeTab, closeOtherTabs, closeAllTabs, setActiveTab, setTabConnection } = useTabs();
  const add = (id: string) => addTab({ id, toolId: "sql-query", title: id, connectionId: dev.id });
  return (
    <>
      <button onClick={() => add("one")}>Open one</button>
      <button onClick={() => add("two")}>Open two</button>
      <button onClick={() => setActiveTab("one")}>Show one</button>
      <button onClick={() => closeTab("one")}>Close one</button>
      <button onClick={() => closeOtherTabs("two")}>Close others</button>
      <button onClick={closeAllTabs}>Close all</button>
      <button onClick={() => setTabConnection("one", dev.id)}>Stay in dev</button>
      <button onClick={() => setTabConnection("one", prod.id)}>Move to prod</button>
      <output aria-label="open tabs">{tabs.map((tab) => `${tab.id}:${tab.connectionId}`).join(" ")}</output>
      {tabs.map((tab) => (
        <section key={tab.id} aria-label={tab.id} hidden={tab.id !== activeTabId}>
          <ToolHost tab={tab} definition={sqlQueryTool} />
        </section>
      ))}
    </>
  );
}

describe("SQL Query in tabs", () => {
  const openTabs = () => screen.getByLabelText("open tabs").textContent;
  async function openOne(snapshot: SqlRunSnapshot) {
    const sidecar = new FakeSidecar();
    sidecar.snapshot = snapshot;
    renderWithProviders(
      <ConnectionsProvider><StatusBarProvider><TabProvider><Tabs /><LeaveQuestion /></TabProvider></StatusBarProvider></ConnectionsProvider>,
      { bridgeOverrides: { getActiveConnectionId: async () => dev.id, ...bridge() } },
    );
    fireEvent.click(button("Open one"));
    setCodeEditorValue(await editor(), UPDATE);
    await waitFor(() => expect(button("Execute")).toBeEnabled());
    fireEvent.click(allow());
    fireEvent.click(button("Execute"));
    return sidecar;
  }

  it.each(["Close one", "Close others", "Close all", "Move to prod"])("asks before %s cuts off a change", async (name) => {
    const sidecar = await openOne(changing);
    await screen.findByText(/^Updating Account/, { selector: "[role=status]" });
    fireEvent.click(button("Open two"));
    fireEvent.click(button("Stay in dev"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(button(name));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Query 1: Updating Account (account), 120 of 1,200 rows");
    fireEvent.click(button("Keep running"));
    expect(openTabs()).toBe("one:dev two:dev");
    expect(sidecar.deleted).toEqual([]);

    fireEvent.click(button(name));
    fireEvent.click(await screen.findByRole("button", { name: "Stop the change" }));
    expect(openTabs()).toBe({ "Move to prod": "one:prod two:dev", "Close all": "" }[name] ?? "two:dev");
    await waitFor(() => expect(sidecar.deleted).toEqual(["run-1"]));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("holds the window back only while data changes", async () => {
    const sidecar = await openOne(changing);
    const closes = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    await waitFor(() => expect(closes()).toBe(false));

    sidecar.snapshot = { ...finished, changes: [{ ...change, changed: 1_200, ended: true }] };
    await waitFor(() => expect(closes()).toBe(true), { timeout: 3_000 });
  });

  it("does not ask over another tab, and closing the tab counts as a no", async () => {
    const sidecar = await openOne({ ...finished, status: "running" });
    fireEvent.click(button("Open two"));
    sidecar.snapshot = asking;
    const polls = sidecar.polls;
    await waitFor(() => expect(sidecar.polls).toBeGreaterThan(polls + 1), { timeout: 4_000 });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(button("Show one"));
    expect(await screen.findByRole("dialog", { name: "Update 1,200 rows?" })).toBeInTheDocument();
    fireEvent.click(screen.getByText("Close one"));
    await waitFor(() => expect(sidecar.deleted).toEqual(["run-1"]));
    expect(sidecar.answered).toEqual([]);
  });
});
