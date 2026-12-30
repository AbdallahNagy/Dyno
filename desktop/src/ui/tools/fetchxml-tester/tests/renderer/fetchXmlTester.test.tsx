import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { legacyConnection } from "../../../../../../test/support/desktopBridge";

import { ConnectionsProvider } from "../../../../shared/connections";
import { StatusBarProvider, useStatusItems } from "../../../../shared/status";
import ToolHost from "../../../../shell/tool-runtime/ToolHost";
import { QUERY_LIBRARY_STORAGE_KEY } from "../../model/queryLibrary";
import { SAMPLE_FETCH_XML } from "../../model/sampleQuery";
import type { QueryLibraryState } from "../../model/types";
import { fetchXmlTesterTool } from "../../tool";
import { httpServer } from "../../../../../../test/support/httpServer";
import { renderWithProviders } from "../../../../../../test/support/render";
import { codeEditorValue, setCodeEditorValue } from "../../../../../../test/support/codeEditor";

const connection = legacyConnection("Dev Org", "https://dev.example.test", "online");

const toolBridge = {
  getActiveConnectionId: async () => connection.id,
  getActiveConnection: async () => ({
    ...connection,
    token: "dev-token",
    expiresOn: "2099-01-01T00:00:00.000Z",
  }),
  listConnections: async () => [connection],
  getConnection: async () => ({
    ...connection,
    token: "dev-token",
    expiresOn: "2099-01-01T00:00:00.000Z",
  }),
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

function renderTool(
  bridgeOverrides: Record<string, unknown> = toolBridge,
  launch?: { table: string; view: { id: string; kind: "system" | "personal" } },
) {
  return renderWithProviders(
    <ConnectionsProvider>
      <StatusBarProvider>
        <ToolHost
          tab={{
            id: "fetchxml-tester-1",
            toolId: "fetchxml-tester",
            title: "FetchXML Tester",
            connectionId: connection.id,
            launch,
          }}
          definition={fetchXmlTesterTool}
        />
        <StatusItemsProbe />
      </StatusBarProvider>
    </ConnectionsProvider>,
    { bridgeOverrides },
  );
}

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => vi.stubGlobal("ResizeObserver", TestResizeObserver));
beforeEach(() => localStorage.clear());
afterAll(() => vi.unstubAllGlobals());

describe("FetchXML Tester", () => {
  it("keeps an empty query from calling Dataverse", async () => {
    renderTool();
    setCodeEditorValue(await screen.findByRole("textbox", { name: "FetchXML" }), "   ");

    expect(screen.getByRole("button", { name: "Execute" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByText("Run a query to see records.")).toBeInTheDocument();
  });

  it("runs the editor text and shows one page of rows under display names", async () => {
    let requestBody: unknown;
    let countBody: unknown;
    let answerCount = () => {};
    const counted = new Promise<void>((resolve) => { answerCount = resolve; });
    httpServer.use(
      http.post("http://localhost/api/fetch/count", async ({ request }) => {
        countBody = await request.json();
        await counted;
        return HttpResponse.json({ total: 1246, more: false });
      }),
      http.post("http://localhost/api/fetch/execute", async ({ request }) => {
        requestBody = await request.json();
        return HttpResponse.json({
          records: [{ name: "Contoso" }],
          columns: ["name", "accountid", "createdon"],
          columnTypes: { name: "value" },
          columnLabels: { name: "Account Name", accountid: "Account" },
          moreRecords: true,
          pagingCookie: "<cookie page=\"1\" />",
          totalEstimate: null,
          returnsRecords: true,
          totalMatches: null,
        });
      }),
    );

    renderTool();
    fireEvent.click(await screen.findByRole("button", { name: "Execute" }));

    expect(await screen.findByText("Contoso")).toBeInTheDocument();
    // A column without a display name keeps its logical name.
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Account Name",
      "Account",
      "createdon",
    ]);
    expect(requestBody).toEqual({
      fetchXml: SAMPLE_FETCH_XML,
      preserveFetchXml: true,
      keyColumnsOnly: true,
      valueMode: "formatted",
    });
    // The rows show at once; the total follows when it is counted.
    const results = within(screen.getByRole("region", { name: "Results" }));
    expect(results.getByText("1 record fetched - counting total matching records…")).toBeInTheDocument();
    answerCount();
    expect(await results.findByText("1 record fetched - 1,246 total matching records")).toBeInTheDocument();
    expect(countBody).toEqual({ fetchXml: SAMPLE_FETCH_XML });
    expect(screen.getByRole("status", { name: "tool statuses" })).toHaveTextContent(
      "1 record fetched - 1,246 total matching records",
    );
  });

  it("keeps the rows when the matching records cannot be counted", async () => {
    httpServer.use(
      http.post("http://localhost/api/fetch/execute", () => HttpResponse.json({
        records: [{ name: "Contoso" }],
        columns: ["name"],
        columnTypes: { name: "value" },
        moreRecords: true,
        pagingCookie: null,
        totalEstimate: null,
        returnsRecords: true,
        totalMatches: null,
      })),
      http.post("http://localhost/api/fetch/count", () => HttpResponse.json({ error: "Timed out." }, { status: 400 })),
    );

    renderTool();
    fireEvent.click(await screen.findByRole("button", { name: "Execute" }));

    const results = within(screen.getByRole("region", { name: "Results" }));
    expect(await results.findByText("1 record fetched - more records match")).toBeInTheDocument();
    expect(results.getByText("Contoso")).toBeInTheDocument();
  });

  it("shows an execute failure without replacing the last grid", async () => {
    let calls = 0;
    httpServer.use(
      http.post("http://localhost/api/fetch/execute", () => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json({
            records: [{ name: "Contoso" }],
            columns: ["name"],
            columnTypes: { name: "value" },
            moreRecords: false,
            pagingCookie: null,
            totalEstimate: null,
            returnsRecords: true,
            totalMatches: 1,
          });
        }
        return HttpResponse.json(
          { error: "Invalid FetchXML: Root element must be <fetch>" },
          { status: 400 },
        );
      }),
    );

    renderTool();
    fireEvent.click(await screen.findByRole("button", { name: "Execute" }));
    expect(await screen.findByText("Contoso")).toBeInTheDocument();

    setCodeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }), "<nope></nope>");
    fireEvent.click(screen.getByRole("button", { name: "Execute" }));

    expect(await screen.findByText("Invalid FetchXML: Root element must be <fetch>")).toBeInTheDocument();
    expect(screen.getByText("Contoso")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "tool statuses" })).toHaveTextContent(
      "1 record fetched - 1 total matching record",
    );
    expect(
      within(screen.getByRole("region", { name: "Results" })).getByText(
        "1 record fetched - 1 total matching record",
      ),
    ).toBeInTheDocument();
  });

  it("opens a result row's record in the browser when its ID is known", async () => {
    const recordId = "11111111-1111-1111-1111-111111111111";
    httpServer.use(
      http.post("http://localhost/api/fetch/execute", () => HttpResponse.json({
        records: [{ name: "Contoso" }, { name: "Total" }],
        columns: ["name"],
        columnTypes: { name: "value" },
        moreRecords: false,
        pagingCookie: null,
        totalEstimate: null,
        entityLogicalName: "account",
        recordIds: [recordId, null],
      })),
    );
    const openUrlForConnection = vi.fn(async () => ({ fallback: false }));

    renderTool({ ...toolBridge, openUrlForConnection });
    fireEvent.click(await screen.findByRole("button", { name: "Execute" }));

    const openableRow = (await screen.findByText("Contoso")).closest("tr")!;
    const inertRow = screen.getByText("Total").closest("tr")!;
    expect(openableRow).toHaveAttribute("title", "Open record in Dynamics CRM");
    expect(inertRow).not.toHaveAttribute("title");

    fireEvent.click(inertRow);
    fireEvent.click(openableRow);

    await waitFor(() => expect(openUrlForConnection).toHaveBeenCalledWith(
      connection.id,
      `https://dev.example.test/main.aspx?etn=account&pagetype=entityrecord&id=${recordId}`,
    ));
    expect(openUrlForConnection).toHaveBeenCalledTimes(1);
  });

  it("formats comments, saves a named query into a new collection, then updates it", async () => {
    renderTool();
    const editor = await screen.findByRole("textbox", { name: "FetchXML" });
    setCodeEditorValue(editor, "<fetch><entity name=\"account\"><!-- owner --><attribute name=\"name\" /></entity></fetch>");
    fireEvent.click(screen.getByRole("button", { name: "Format" }));
    expect(codeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }))).toBe([
      "<fetch>",
      "  <entity name=\"account\">",
      "    <!-- owner -->",
      "    <attribute name=\"name\" />",
      "  </entity>",
      "</fetch>",
    ].join("\n"));

    const dialog = await openSaveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Enter a name for the query.")).toBeInTheDocument();

    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: "Named accounts" } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Description" }), { target: { value: "Owner check" } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Collection" }), { target: { value: "__new__" } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "New collection name" }), {
      target: { value: "Recognition Insight deployment" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Query saved.")).toBeInTheDocument();

    const collection = libraryGroup("Recognition Insight deployment");
    expect(within(collection).getByRole("button", { name: "Step 1: Named accounts" })).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("Search saved queries"), { target: { value: "named" } });
    fireEvent.click(screen.getByRole("button", { name: "New query" }));
    expect(codeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }))).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Step 1: Named accounts" }));
    expect(codeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }))).toContain("<!-- owner -->");

    // The opened query can be updated in place, once it has changed.
    const update = { name: "Update \"Named accounts\"" };
    expect(screen.getByRole("button", update)).toBeDisabled();
    setCodeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }), "<fetch><entity name=\"lead\" /></fetch>");
    fireEvent.click(screen.getByRole("button", update));
    expect(await screen.findByText("Updated \"Named accounts\".")).toBeInTheDocument();
    expect(screen.getByRole("button", update)).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText("Search saved queries"), { target: { value: "" } });
    const stored = JSON.parse(localStorage.getItem(QUERY_LIBRARY_STORAGE_KEY)!) as QueryLibraryState;
    expect(stored.queries.map((query) => [query.name, query.table])).toEqual([["Named accounts", "lead"]]);

    fireEvent.click(screen.getByRole("button", { name: "Delete Named accounts saved query" }));
    expect(within(libraryGroup("Recognition Insight deployment")).getByText(/No queries yet/)).toBeInTheDocument();
  });

  it("starts a new, empty query when the user clicks away from the selected one", async () => {
    localStorage.setItem(QUERY_LIBRARY_STORAGE_KEY, JSON.stringify(deploymentLibrary()));
    renderTool();
    const editorText = () => codeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }));
    const beside = () => screen.getByRole("list", { name: "Collections" }).parentElement!;

    // Nothing is selected yet, so clicking away leaves the text alone.
    await screen.findByRole("button", { name: "Step 1: Accounts" });
    fireEvent.click(beside());
    expect(editorText()).toBe(SAMPLE_FETCH_XML);
    expect(screen.getByRole("button", { name: "New query" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Step 1: Accounts" }));
    expect(screen.getByRole("button", { name: "Save as new" })).toBeInTheDocument();
    // Folding a collection is not clicking away.
    fireEvent.click(within(libraryGroup("Deploy")).getByRole("button", { name: /^Deploy/ }));
    expect(screen.getByRole("button", { name: "Update \"Accounts\"" })).toBeInTheDocument();
    fireEvent.click(beside());
    expect(editorText()).toBe("");
    expect(screen.queryByRole("button", { name: /^Update/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("asks before leaving a selected query with unsaved changes", async () => {
    localStorage.setItem(QUERY_LIBRARY_STORAGE_KEY, JSON.stringify(deploymentLibrary()));
    renderTool();
    const editorText = () => codeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }));
    const changed = "<fetch><entity name=\"task\" /></fetch>";
    fireEvent.click(await screen.findByRole("button", { name: "Step 1: Accounts" }));
    setCodeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }), changed);

    // Clicking the query being edited keeps the changes.
    fireEvent.click(screen.getByRole("button", { name: "Step 1: Accounts" }));
    expect(editorText()).toBe(changed);

    fireEvent.click(screen.getByRole("button", { name: "New query" }));
    const dialog = await screen.findByRole("dialog", { name: "Discard changes" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(editorText()).toBe(changed);

    fireEvent.click(screen.getByRole("button", { name: "Step 2: Contacts" }));
    const again = await screen.findByRole("dialog", { name: "Discard changes" });
    fireEvent.click(within(again).getByRole("button", { name: "Discard changes" }));
    expect(editorText()).toContain("contact");
    expect(screen.getByRole("button", { name: "Update \"Contacts\"" })).toBeDisabled();
  });

  it("reorders a collection with the keyboard and keeps the order", async () => {
    localStorage.setItem(QUERY_LIBRARY_STORAGE_KEY, JSON.stringify(deploymentLibrary()));
    renderTool();

    const rowNames = () => within(libraryGroup("Deploy"))
      .getAllByRole("button", { name: /^Step \d+:/ })
      .map((button) => button.getAttribute("aria-label"));
    await waitFor(() => expect(rowNames()).toEqual(["Step 1: Accounts", "Step 2: Contacts", "Step 3: Leads"]));

    fireEvent.keyDown(screen.getByRole("button", { name: "Step 1: Accounts" }), { key: "ArrowDown", altKey: true });
    expect(rowNames()).toEqual(["Step 1: Contacts", "Step 2: Accounts", "Step 3: Leads"]);

    fireEvent.keyDown(screen.getByRole("button", { name: "Step 3: Leads" }), { key: "ArrowUp", altKey: true });
    expect(rowNames()).toEqual(["Step 1: Contacts", "Step 2: Leads", "Step 3: Accounts"]);
    fireEvent.keyDown(screen.getByRole("button", { name: "Step 1: Contacts" }), { key: "ArrowUp", altKey: true });
    expect(rowNames()).toEqual(["Step 1: Contacts", "Step 2: Leads", "Step 3: Accounts"]);

    const stored = JSON.parse(localStorage.getItem(QUERY_LIBRARY_STORAGE_KEY)!) as QueryLibraryState;
    expect([...stored.queries].sort((left, right) => left.order - right.order).map((query) => query.name))
      .toEqual(["Contacts", "Leads", "Accounts"]);
  });

  it("exports a collection and imports it back with its order, resolving the name clash", async () => {
    localStorage.setItem(QUERY_LIBRARY_STORAGE_KEY, JSON.stringify(deploymentLibrary()));
    const clicked: HTMLAnchorElement[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
    renderTool();

    fireEvent.click(await screen.findByRole("button", { name: "Export Deploy" }));
    click.mockRestore();
    expect(clicked).toHaveLength(1);
    expect(clicked[0]!.download).toBe("deploy.fetchxml.json");
    const exported = decodeURIComponent(clicked[0]!.href.slice(clicked[0]!.href.indexOf(",") + 1));
    expect(JSON.parse(exported)).toMatchObject({
      format: "dyno.fetchxml-collection",
      collections: [{ name: "Deploy", queries: [{ name: "Accounts" }, { name: "Contacts" }, { name: "Leads" }] }],
    });

    fireEvent.change(screen.getByLabelText("Query collection file"), {
      target: { files: [new File([exported], "deploy.fetchxml.json", { type: "application/json" })] },
    });
    const dialog = await screen.findByRole("dialog", { name: "Import queries" });
    expect(within(dialog).getByText("Name in use")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole("combobox", { name: "\"Deploy\" already exists" }), {
      target: { value: "rename" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));

    expect(await screen.findByText("Imported 3 queries.")).toBeInTheDocument();
    const imported = libraryGroup("Deploy (2)");
    expect(within(imported).getAllByRole("button", { name: /^Step \d+:/ }).map((button) => (
      button.getAttribute("aria-label")
    ))).toEqual(["Step 1: Accounts", "Step 2: Contacts", "Step 3: Leads"]);
    expect(within(imported).getAllByText(/Any environment/)).toHaveLength(3);
  });

  it("always saves a new query, and leaves no collection behind when a save fails", async () => {
    localStorage.setItem(QUERY_LIBRARY_STORAGE_KEY, JSON.stringify(deploymentLibrary()));
    const stored = () => JSON.parse(localStorage.getItem(QUERY_LIBRARY_STORAGE_KEY)!) as QueryLibraryState;
    renderTool();

    fireEvent.click(await screen.findByRole("button", { name: "Step 1: Accounts" }));
    const copyDialog = await openSaveDialog();
    expect(within(copyDialog).getByRole("textbox", { name: "Name" })).toHaveValue("");
    fireEvent.change(within(copyDialog).getByRole("combobox", { name: "Collection" }), { target: { value: "deploy" } });
    fireEvent.change(within(copyDialog).getByRole("textbox", { name: "Name" }), { target: { value: "Accounts again" } });
    fireEvent.click(within(copyDialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Query saved.")).toBeInTheDocument();
    expect(within(libraryGroup("Deploy")).getByRole("button", { name: "Step 1: Accounts" })).toBeInTheDocument();
    expect(within(libraryGroup("Deploy")).getByRole("button", { name: "Step 4: Accounts again" })).toBeInTheDocument();

    setCodeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }), "<fetch>");
    const dialog = await openSaveDialog();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: "Tasks" } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Collection" }), { target: { value: "__new__" } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "New collection name" }), { target: { value: "Later" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(stored().collections.map((collection) => collection.name)).toEqual(["Deploy"]);

    // Correcting the query and saving again works.
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    setCodeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }), "<fetch><entity name=\"task\" /></fetch>");
    const retry = await openSaveDialog();
    fireEvent.change(within(retry).getByRole("textbox", { name: "Name" }), { target: { value: "Tasks" } });
    fireEvent.change(within(retry).getByRole("combobox", { name: "Collection" }), { target: { value: "__new__" } });
    fireEvent.change(within(retry).getByRole("textbox", { name: "New collection name" }), { target: { value: "Later" } });
    fireEvent.click(within(retry).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(stored().collections.map((collection) => collection.name)).toEqual(["Deploy", "Later"]));
  });

  it("does not offer to replace a collection when the file has no valid queries", async () => {
    localStorage.setItem(QUERY_LIBRARY_STORAGE_KEY, JSON.stringify(deploymentLibrary()));
    renderTool();
    const file = JSON.stringify({
      format: "dyno.fetchxml-collection",
      version: 1,
      collections: [{ name: "Deploy", queries: [{ name: "Broken", fetchXml: "<fetch>" }] }],
    });
    fireEvent.change(await screen.findByLabelText("Query collection file"), {
      target: { files: [new File([file], "deploy.json", { type: "application/json" })] },
    });
    const dialog = await screen.findByRole("dialog", { name: "Import queries" });
    expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(dialog).getByText("1 query will be skipped")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Import" })).toBeDisabled();
  });

  it("loads a launched view's FetchXML without running it", async () => {
    const viewId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    httpServer.use(
      http.get("http://localhost/api/metadata/entities/account/views", () =>
        HttpResponse.json([
          {
            id: viewId,
            name: "Active Accounts",
            kind: "system",
            isDefault: true,
            columns: ["name"],
            fetchXml: '<fetch><entity name="account"><attribute name="name" /></entity></fetch>',
          },
        ]),
      ),
    );

    renderTool(toolBridge, { table: "account", view: { id: viewId, kind: "system" } });

    await waitFor(() =>
      expect(codeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }))).toBe(
        ["<fetch>", '  <entity name="account">', '    <attribute name="name" />', "  </entity>", "</fetch>"].join("\n"),
      ),
    );
    expect(screen.getByText("Run a query to see records.")).toBeInTheDocument();
  });

  it("keeps the sample query when the launched view is missing", async () => {
    httpServer.use(http.get("http://localhost/api/metadata/entities/account/views", () => HttpResponse.json([])));

    renderTool(toolBridge, {
      table: "account",
      view: { id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", kind: "personal" },
    });

    expect(await screen.findByText("The view could not be found.")).toBeInTheDocument();
    expect(codeEditorValue(await screen.findByRole("textbox", { name: "FetchXML" }))).toBe(SAMPLE_FETCH_XML);
    expect(screen.getByText("Run a query to see records.")).toBeInTheDocument();
  });
});

async function openSaveDialog() {
  const save = { name: /^Save( as new)?$/ };
  await waitFor(() => expect(screen.getByRole("button", save)).toBeEnabled());
  fireEvent.click(screen.getByRole("button", save));
  return screen.findByRole("dialog", { name: /^Save (as new )?query$/ });
}

function libraryGroup(name: string) {
  return within(screen.getByRole("list", { name: "Collections" })).getByRole("listitem", { name });
}

function deploymentLibrary(): QueryLibraryState & { version: number } {
  const query = (id: string, name: string, table: string, order: number) => ({
    id,
    name,
    table,
    description: "",
    environment: "Dev Org",
    connectionId: connection.id,
    fetchXml: `<fetch>\n  <entity name="${table}" />\n</fetch>`,
    savedAt: "2026-09-01T00:00:00.000Z",
    collectionId: "deploy",
    order,
  });
  return {
    version: 1,
    collections: [{ id: "deploy", name: "Deploy", createdAt: "2026-09-01T00:00:00.000Z" }],
    queries: [query("c", "Contacts", "contact", 1), query("a", "Accounts", "account", 0), query("l", "Leads", "lead", 2)],
  };
}

