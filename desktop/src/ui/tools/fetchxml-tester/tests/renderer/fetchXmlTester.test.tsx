import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { legacyConnection } from "../../../../../../test/support/desktopBridge";

import { ConnectionsProvider } from "../../../../shared/connections";
import { StatusBarProvider, useStatusItems } from "../../../../shared/status";
import ToolHost from "../../../../shell/tool-runtime/ToolHost";
import { QUERY_LIBRARY_STORAGE_KEY } from "../../model/queryLibrary";
import { SAMPLE_FETCH_XML } from "../../model/sampleQuery";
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
beforeEach(() => localStorage.removeItem(QUERY_LIBRARY_STORAGE_KEY));
afterAll(() => vi.unstubAllGlobals());

describe("FetchXML Tester", () => {
  it("keeps an empty query from calling Dataverse", async () => {
    renderTool();
    setCodeEditorValue(await screen.findByRole("textbox", { name: "FetchXML" }), "   ");

    expect(screen.getByRole("button", { name: "Execute" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByText("Run a query to see records.")).toBeInTheDocument();
  });

  it("runs the editor text unchanged and shows one page of rows", async () => {
    let requestBody: unknown;
    httpServer.use(
      http.post("http://localhost/api/fetch/execute", async ({ request }) => {
        requestBody = await request.json();
        return HttpResponse.json({
          records: [{ name: "Contoso" }],
          columns: ["name"],
          columnTypes: { name: "value" },
          moreRecords: true,
          pagingCookie: "<cookie page=\"1\" />",
          totalEstimate: null,
        });
      }),
    );

    renderTool();
    fireEvent.click(await screen.findByRole("button", { name: "Execute" }));

    expect(await screen.findByText("Contoso")).toBeInTheDocument();
    expect(requestBody).toEqual({
      fetchXml: SAMPLE_FETCH_XML,
      preserveFetchXml: true,
      valueMode: "raw",
    });
    expect(screen.getByRole("status", { name: "tool statuses" })).toHaveTextContent(
      "Number of rows returned: 1 (More records: true)",
    );
    expect(
      within(screen.getByRole("region", { name: "Results" })).getByText(
        "Results - Number of rows returned: 1 (More records: true)",
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: "Show formatted values" }));
    expect(screen.getByText("Contoso")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Execute" }));
    await waitFor(() => expect(requestBody).toMatchObject({ valueMode: "formatted" }));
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
      "Number of rows returned: 1 (More records: false)",
    );
    expect(
      within(screen.getByRole("region", { name: "Results" })).getByText(
        "Results - Number of rows returned: 1 (More records: false)",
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

  it("hides and shows the query library panel", async () => {
    renderTool();
    expect(await screen.findByRole("region", { name: "Query library" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Hide query library" }));
    expect(screen.queryByRole("region", { name: "Query library" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show query library" }));
    expect(screen.getByRole("region", { name: "Query library" })).toBeInTheDocument();
  });

  it("formats comments, then saves and reloads the query", async () => {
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

    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(screen.getByRole("heading", { name: "Save query" })).toBeInTheDocument();
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Named accounts" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Query description" }), {
      target: { value: "Owner accounts" },
    });
    await waitFor(() => {
      const saveButtons = screen.getAllByRole("button", { name: "Save" });
      fireEvent.click(saveButtons[saveButtons.length - 1]!);
      expect(screen.getByText("Query saved.")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText("Search saved queries"), {
      target: { value: "Named accounts" },
    });
    expect(screen.getByText("Named accounts")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Named accounts"));
    setCodeEditorValue(screen.getByRole("textbox", { name: "FetchXML" }), "<fetch><entity name=\"contact\" /></fetch>");
    fireEvent.click(screen.getByText("Named accounts"));
    expect(
      codeEditorValue(screen.getByRole("textbox", { name: "FetchXML" })),
    ).toContain("<!-- owner -->");

    fireEvent.click(screen.getByRole("button", { name: "Delete Named accounts" }));
    expect(screen.getByText("No saved queries")).toBeInTheDocument();
  });

  it("keeps collection order and round-trips an exported library", async () => {
    const savedFiles: string[] = [];
    renderTool({
      ...toolBridge,
      saveTextFile: async (request: { content: string }) => {
        savedFiles.push(request.content);
        return true;
      },
      openTextFile: async () => ({ name: "library.json", content: savedFiles[0] ?? "" }),
    });

    fireEvent.click(await screen.findByRole("button", { name: "New collection" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Deployment" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByRole("region", { name: "Deployment" })).toBeInTheDocument();

    const editor = screen.getByRole("textbox", { name: "FetchXML" });
    setCodeEditorValue(editor, "<fetch><entity name=\"account\"><attribute name=\"name\" /></entity></fetch>");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Accounts" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Collection" }), { target: { value: screen.getByRole("option", { name: "Deployment" }).getAttribute("value") } });
    fireEvent.click(screen.getAllByRole("button", { name: "Save" }).at(-1)!);
    expect(await screen.findByText("Accounts")).toBeInTheDocument();

    setCodeEditorValue(editor, "<fetch><entity name=\"contact\"><attribute name=\"fullname\" /></entity></fetch>");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Contacts" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Collection" }), { target: { value: screen.getByRole("option", { name: "Deployment" }).getAttribute("value") } });
    fireEvent.click(screen.getAllByRole("button", { name: "Save" }).at(-1)!);
    expect(await screen.findByText("Contacts")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Move Contacts up" }));
    const deployment = screen.getByRole("region", { name: "Deployment" });
    expect(within(deployment).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      expect.stringContaining("1Contacts"),
      expect.stringContaining("2Accounts"),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(await screen.findByText("Query library exported.")).toBeInTheDocument();
    expect(savedFiles[0]).toContain("\"name\": \"Contacts\"");
    expect(savedFiles[0]).not.toContain("connectionId");

    fireEvent.click(screen.getByRole("button", { name: "Delete Contacts" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Accounts" }));
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    const importDialog = await screen.findByRole("dialog", { name: "Import queries" });
    fireEvent.click(within(importDialog).getByRole("button", { name: "Import" }));
    expect(await screen.findByText("Queries imported.")).toBeInTheDocument();
    expect(screen.getByText("Contacts")).toBeInTheDocument();
    expect(screen.getByText("Accounts")).toBeInTheDocument();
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
