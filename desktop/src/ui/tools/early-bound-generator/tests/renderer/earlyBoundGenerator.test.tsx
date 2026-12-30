import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { legacyConnection } from "../../../../../../test/support/desktopBridge";

import { ConnectionsProvider } from "../../../../shared/connections";
import { StatusBarProvider, useStatusItems } from "../../../../shared/status";
import ToolHost from "../../../../shell/tool-runtime/ToolHost";
import { earlyBoundGeneratorTool } from "../../tool";
import { tablesFixture } from "../fixtures";
import type { DesktopBridgeOverrides } from "../../../../../../test/support/desktopBridge";
import { httpServer } from "../../../../../../test/support/httpServer";
import { renderWithProviders } from "../../../../../../test/support/render";

const connection = legacyConnection("Dev Org", "https://dev.example.test", "online");
const projectFolder = "C:\\src\\Contoso\\Model";

const toolBridge = {
  getActiveConnectionId: async () => connection.id,
  getActiveConnection: async () => ({
    ...connection,
    token: "dev-token",
    expiresOn: "2099-01-01T00:00:00.000Z",
  }),
  listConnections: async () => [connection],
  getConnection: async (id: string) => ({
    id,
    envUrl: connection.envUrl,
    crmType: "online" as const,
    token: "dev-token",
    expiresOn: "2099-01-01T00:00:00.000Z",
  }),
  chooseFolder: async () => projectFolder,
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
  bridgeOverrides: DesktopBridgeOverrides = toolBridge,
  connectionId: string | null = connection.id,
) {
  return renderWithProviders(
    <ConnectionsProvider>
      <StatusBarProvider>
        <ToolHost
          tab={{
            id: "early-bound-generator-test",
            toolId: "early-bound-generator",
            title: "Early Bound Generator",
            connectionId,
          }}
          definition={earlyBoundGeneratorTool}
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
afterAll(() => vi.unstubAllGlobals());

const tablesUrl = "http://localhost/api/early-bound/tables";
const folderUrl = "http://localhost/api/early-bound/folder";
const generateUrl = "http://localhost/api/early-bound/generate";
const statusText = () => screen.getByLabelText("tool statuses");

function folderResponse(files: Array<[string, string]>, namespace: string | null = "Contoso.Model") {
  return { folder: projectFolder, namespace, files: files.map(([table, fileName]) => ({ table, fileName })) };
}

async function chooseProjectFolder() {
  const button = screen.getByRole("button", { name: "Browse for an output folder" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}

describe("Early Bound Generator", () => {
  beforeEach(() => {
    localStorage.clear();
    httpServer.use(http.get(tablesUrl, () => HttpResponse.json(tablesFixture)));
  });

  it("asks for an environment and loads nothing", async () => {
    let calls = 0;
    httpServer.use(
      http.get(tablesUrl, () => {
        calls += 1;
        return HttpResponse.json(tablesFixture);
      }),
    );
    renderTool({ ...toolBridge, getActiveConnectionId: async () => null }, null);

    expect(await screen.findByText("Right-click this tab and choose Change connection.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Browse for an output folder" })).toBeDisabled();
    expect(statusText()).toHaveTextContent("No environment selected");
    expect(calls).toBe(0);
  });

  it("needs an output folder before it can generate", async () => {
    renderTool();
    const list = await screen.findByRole("list", { name: "Tables" });

    fireEvent.click(within(list).getByRole("checkbox", { name: "Account" }));

    expect(screen.getByRole("button", { name: "Generate" })).toBeDisabled();
    expect(statusText()).toHaveTextContent("Choose an output folder");
    expect(screen.queryByRole("button", { name: "Select shown" })).not.toBeInTheDocument();
  });

  it("explains the output folder and namespace behind help icons", async () => {
    renderTool();
    await screen.findByRole("list", { name: "Tables" });

    expect(screen.getByRole("button", { name: "About Output folder" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "About Namespace" })).toBeInTheDocument();
    expect(screen.getByLabelText("Output folder")).toHaveAccessibleName("Output folder");
  });

  it("opens a folder, ticks the tables it holds, and regenerates them with new ones", async () => {
    let body: unknown = null;
    httpServer.use(
      http.post(folderUrl, () => HttpResponse.json(folderResponse([["account", "Account.cs"]], "Contoso.Plugins.Model"))),
      http.post(generateUrl, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({
          folder: projectFolder,
          files: [
            { table: "account", fileName: "Account.cs", status: "updated" },
            { table: "new_project", fileName: "new_Project.cs", status: "created" },
          ],
          missingTables: [],
        });
      }),
    );
    renderTool();
    const list = await screen.findByRole("list", { name: "Tables" });

    await chooseProjectFolder();

    await waitFor(() => expect(screen.getByText("1 of 3 selected")).toBeInTheDocument());
    expect(within(list).getByRole("checkbox", { name: "Account" })).toBeChecked();
    expect(within(list).getByText("In folder")).toBeInTheDocument();
    expect(screen.getByLabelText("Namespace")).toHaveValue("Contoso.Plugins.Model");

    fireEvent.click(within(list).getByRole("checkbox", { name: "Project" }));
    expect(screen.getByLabelText("Generate plan")).toHaveTextContent("1 new file, 1 regenerated");
    fireEvent.click(screen.getByRole("button", { name: "Generate" }));

    const files = await screen.findByRole("list", { name: "Generated files" });
    expect(body).toEqual({ folder: projectFolder, namespace: "Contoso.Plugins.Model", tables: ["account", "new_project"] });
    expect(within(files).getByText("new_Project.cs")).toBeInTheDocument();
    expect(within(files).getByText("New")).toBeInTheDocument();
    expect(within(files).getByText("Updated")).toBeInTheDocument();
    expect(statusText()).toHaveTextContent("Generated 2 files");
    expect(within(list).getAllByText("In folder")).toHaveLength(2);
  });

  it("remembers the project so it can be picked again", async () => {
    httpServer.use(http.post(folderUrl, () => HttpResponse.json(folderResponse([["contact", "Contact.cs"]]))));
    const first = renderTool();
    await screen.findByRole("list", { name: "Tables" });
    await chooseProjectFolder();
    await waitFor(() => expect(screen.getByText("1 of 3 selected")).toBeInTheDocument());
    first.unmount();

    renderTool();
    await screen.findByRole("list", { name: "Tables" });
    const picker = screen.getByLabelText("Output folder");
    await waitFor(() => expect(picker).toBeEnabled());
    expect(within(picker).getByRole("option", { name: `Model (${projectFolder})` })).toBeInTheDocument();

    fireEvent.change(picker, { target: { value: projectFolder } });

    await waitFor(() => expect(screen.getByText("1 of 3 selected")).toBeInTheDocument());
    expect(screen.getByRole("checkbox", { name: "Contact" })).toBeChecked();
  });

  it("warns about tables in the folder that this environment does not have", async () => {
    httpServer.use(
      http.post(folderUrl, () => HttpResponse.json(folderResponse([["account", "Account.cs"], ["new_gone", "new_Gone.cs"]]))),
    );
    renderTool();
    await screen.findByRole("list", { name: "Tables" });

    await chooseProjectFolder();

    expect(
      await screen.findByText("In the folder but not in this environment, left alone: new_gone"),
    ).toBeInTheDocument();
    expect(screen.getByText("1 of 3 selected")).toBeInTheDocument();
  });

  it("does nothing when the folder picker is cancelled", async () => {
    let scans = 0;
    httpServer.use(
      http.post(folderUrl, () => {
        scans += 1;
        return HttpResponse.json(folderResponse([]));
      }),
    );
    renderTool({ ...toolBridge, chooseFolder: async () => null });
    await screen.findByRole("list", { name: "Tables" });

    await chooseProjectFolder();

    await waitFor(() => expect(statusText()).toHaveTextContent("Choose an output folder"));
    expect(scans).toBe(0);
  });

  it("blocks an invalid namespace", async () => {
    httpServer.use(http.post(folderUrl, () => HttpResponse.json(folderResponse([]))));
    renderTool();
    const list = await screen.findByRole("list", { name: "Tables" });
    await chooseProjectFolder();
    await waitFor(() => expect(statusText()).toHaveTextContent("0 of 3 tables selected"));
    fireEvent.click(within(list).getByRole("checkbox", { name: "Account" }));

    fireEvent.change(screen.getByLabelText("Namespace"), { target: { value: "1 bad" } });

    expect(screen.getByText("Use a C# namespace, for example Contoso.Model.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate" })).toBeDisabled();
  });

  it("shows the sidecar message when generation fails", async () => {
    httpServer.use(
      http.post(folderUrl, () => HttpResponse.json(folderResponse([]))),
      http.post(generateUrl, () =>
        HttpResponse.json(
          { message: "Contact.cs is already in the folder and was not generated for contact. Move or rename it, then generate again." },
          { status: 400 },
        ),
      ),
    );
    renderTool();
    const list = await screen.findByRole("list", { name: "Tables" });
    await chooseProjectFolder();
    await waitFor(() => expect(statusText()).toHaveTextContent("0 of 3 tables selected"));
    fireEvent.click(within(list).getByRole("checkbox", { name: "Contact" }));
    fireEvent.click(screen.getByRole("button", { name: "Generate" }));

    expect(await screen.findByText(/Contact.cs is already in the folder/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Generated files" })).not.toBeInTheDocument();
  });

  it("shows a retry when the table list fails", async () => {
    httpServer.use(
      http.get(tablesUrl, () => HttpResponse.json({ message: "Access denied." }, { status: 400 })),
    );
    renderTool();

    expect(await screen.findByText("Access denied.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(statusText()).toHaveTextContent("Could not load tables");
  });
});
