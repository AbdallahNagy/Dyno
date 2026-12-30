import { screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { legacyConnection } from "../../../../../../test/support/desktopBridge";

import { ConnectionsProvider } from "../../../../shared/connections";
import { StatusBarProvider, useStatusItems } from "../../../../shared/status";
import ToolHost from "../../../../shell/tool-runtime/ToolHost";
import { fetchXmlBuilderTool } from "../../tool";
import { httpServer } from "../../../../../../test/support/httpServer";
import { renderWithProviders } from "../../../../../../test/support/render";

const connection = legacyConnection("Dev Org", "https://dev.example.test", "online");
const viewId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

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

const tables = [
  {
    logicalName: "account",
    displayName: "Account",
    primaryIdAttribute: "accountid",
    primaryNameAttribute: "name",
    isCustom: false,
  },
];

const fields = [
  {
    logicalName: "name",
    displayName: "Account Name",
    attributeType: "String",
    isPrimaryId: false,
    isCustomAttribute: false,
    isInDefaultView: true,
    requiredLevel: "None",
    isValidForCreate: true,
    isValidForUpdate: true,
  },
  {
    logicalName: "telephone1",
    displayName: "Main Phone",
    attributeType: "String",
    isPrimaryId: false,
    isCustomAttribute: false,
    isInDefaultView: true,
    requiredLevel: "None",
    isValidForCreate: true,
    isValidForUpdate: true,
  },
  {
    logicalName: "statecode",
    displayName: "Status",
    attributeType: "State",
    isPrimaryId: false,
    isCustomAttribute: false,
    isInDefaultView: false,
    requiredLevel: "None",
    isValidForCreate: true,
    isValidForUpdate: true,
  },
];

const views = [
  {
    id: viewId,
    name: "Active Accounts",
    kind: "system",
    isDefault: true,
    columns: ["name", "telephone1"],
    fetchXml:
      '<fetch><entity name="account"><attribute name="name" /><attribute name="telephone1" /><filter type="and"><condition attribute="statecode" operator="eq" value="0" /></filter></entity></fetch>',
  },
];

function handlers(viewList = views) {
  return [
    http.get("http://localhost/api/metadata/entities", () => HttpResponse.json(tables)),
    http.get("http://localhost/api/metadata/entities/account/attributes", () => HttpResponse.json(fields)),
    http.get("http://localhost/api/metadata/entities/account/relationships", () => HttpResponse.json([])),
    http.get("http://localhost/api/metadata/entities/account/views", () => HttpResponse.json(viewList)),
  ];
}

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => vi.stubGlobal("ResizeObserver", TestResizeObserver));
afterAll(() => vi.unstubAllGlobals());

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

function renderLaunched(view?: { id: string; kind: "system" | "personal" }) {
  return renderWithProviders(
    <ConnectionsProvider>
      <StatusBarProvider>
        <ToolHost
          tab={{
            id: "fetchxml-builder-launch",
            toolId: "fetchxml-builder",
            title: "FetchXML Builder",
            connectionId: connection.id,
            launch: view ? { table: "account", view } : { table: "account" },
          }}
          definition={fetchXmlBuilderTool}
        />
        <StatusItemsProbe />
      </StatusBarProvider>
    </ConnectionsProvider>,
    { bridgeOverrides: toolBridge },
  );
}

describe("FetchXML Builder launched view", () => {
  beforeEach(() => {
    httpServer.use(...handlers());
  });

  it("selects the table and loads the view without running", async () => {
    renderLaunched({ id: viewId, kind: "system" });

    expect(await screen.findByDisplayValue("Account (account)")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("combobox", { name: "View" })).toHaveValue(viewId));
    expect(screen.getByRole("button", { name: "Columns" })).toHaveTextContent("2 columns");
    expect(screen.getByText("Run a query to see results.")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "tool statuses" })).toBeEmptyDOMElement();
  });

  it("keeps the table and says when the view is missing", async () => {
    httpServer.use(...handlers([]));
    renderLaunched({ id: viewId, kind: "system" });

    expect(await screen.findByDisplayValue("Account (account)")).toBeInTheDocument();
    expect(await screen.findByText("The view could not be found.")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "View" })).toHaveValue("");
    expect(screen.getByText("Run a query to see results.")).toBeInTheDocument();
  });
});
