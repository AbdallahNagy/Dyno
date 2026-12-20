import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { legacyConnection } from "../../../../../../test/support/desktopBridge";

import { ConnectionsProvider } from "../../../../shared/connections";
import { StatusBarProvider, useStatusItems } from "../../../../shared/status";
import ToolHost from "../../../../shell/tool-runtime/ToolHost";
import { manyToManyMigrationTool } from "../../tool";
import { httpServer } from "../../../../../../test/support/httpServer";
import { renderWithProviders } from "../../../../../../test/support/render";
import { setCodeEditorValue } from "../../../../../../test/support/codeEditor";

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const sourceConnection = legacyConnection("NN Source", "https://source.example.test", "online");
const targetConnection = legacyConnection("NN Target", "https://target.example.test", "online");
const uatConnection = legacyConnection("NN UAT", "https://uat.example.test", "online");

const relationship = {
  schemaName: "systemuserroles_association",
  entity1: { logicalName: "systemuser", displayName: "User" },
  entity2: { logicalName: "role", displayName: "Security Role" },
  intersectEntity: "systemuserroles",
  entity1IntersectAttribute: "systemuserid",
  entity2IntersectAttribute: "roleid",
  isCustom: false,
  isManaged: true,
  isSelfReferential: false,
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

beforeAll(() => vi.stubGlobal("ResizeObserver", TestResizeObserver));
afterAll(() => vi.unstubAllGlobals());

function mockApi(options?: { failStartFor?: string }) {
  const requests: { body: unknown; source: string | null; target: string | null }[] = [];
  httpServer.use(
    http.get("http://localhost/api/many-to-many/relationships", () => HttpResponse.json([relationship])),
    http.post("http://localhost/api/many-to-many/preview", () =>
      HttpResponse.json({
        pairs: [
          {
            id1: "00000000-0000-0000-0000-0000000000a1",
            name1: "Ada",
            id2: "00000000-0000-0000-0000-0000000000b1",
            name2: "Admin",
          },
        ],
        pagingCookie: null,
        moreRecords: false,
      }),
    ),
    http.post("http://localhost/api/many-to-many/count", () => HttpResponse.json({ count: 1 })),
    http.post("http://localhost/api/many-to-many/classify", async ({ request }) => {
      const body = (await request.json()) as { pairs: { id1: string; id2: string }[] };
      return HttpResponse.json({
        actions: body.pairs.map((p) => ({ ...p, action: "associate", missingSide: null })),
      });
    }),
    http.post("http://localhost/api/many-to-many/plan", () =>
      HttpResponse.json({
        sourceCount: 1,
        toAssociate: 1,
        alreadyLinked: 0,
        notFound: 0,
        toDisassociate: 2,
        disassociations: [
          {
            id1: "00000000-0000-0000-0000-0000000000a1",
            name1: "Ada",
            id2: "00000000-0000-0000-0000-0000000000b2",
            name2: "Sales",
          },
        ],
      }),
    ),
    http.post("http://localhost/api/many-to-many/run", async ({ request }) => {
      const target = request.headers.get("X-Target-Environment-Url");
      if (options?.failStartFor && target === options.failStartFor) {
        return HttpResponse.json({ error: "Target refused the run." }, { status: 400 });
      }
      requests.push({
        body: await request.json(),
        source: request.headers.get("X-Environment-Url"),
        target,
      });
      return HttpResponse.json({ jobId: `job-${requests.length}` });
    }),
    http.get("http://localhost/api/many-to-many/jobs/:jobId", () =>
      HttpResponse.json({
        status: "completed",
        processed: 1,
        total: 1,
        associated: 1,
        alreadyLinked: 0,
        notFound: 0,
        disassociated: 0,
        failed: 0,
        errors: [],
      }),
    ),
  );
  return requests;
}

function renderTool() {
  const connections = [sourceConnection, targetConnection, uatConnection];
  renderWithProviders(
    <ConnectionsProvider>
      <StatusBarProvider>
        <ToolHost
          tab={{
            id: "many-to-many-characterization",
            toolId: "many-to-many-migration",
            title: "Many-to-Many Migration",
            connectionId: sourceConnection.id,
          }}
          definition={manyToManyMigrationTool}
        />
        <StatusItemsProbe />
      </StatusBarProvider>
    </ConnectionsProvider>,
    {
      bridgeOverrides: {
        getActiveConnectionId: async () => sourceConnection.id,
        getActiveConnection: async () => ({
          ...sourceConnection,
          token: "source-active-token",
          expiresOn: "2099-01-01T00:00:00.000Z",
        }),
        listConnections: async () => connections,
        getConnection: async (name) => ({
          ...(connections.find((c) => c.id === name) ?? targetConnection),
          token: `${name}-token`,
          expiresOn: "2099-01-01T00:00:00.000Z",
        }),
      },
    },
  );
}

async function addTarget(name: string) {
  const trigger = await screen.findByRole("button", { name: /^Add/ });
  await waitFor(() => expect(trigger).toBeEnabled());
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name }));
}

describe("Many-to-Many Migration", () => {
  it("chooses a relationship, sets a filter, previews, and runs on two targets", async () => {
    const requests = mockApi();
    renderTool();

    await addTarget("NN Target");
    await addTarget("NN UAT");
    fireEvent.click(await screen.findByRole("button", { name: /systemuserroles_association/ }));

    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]!);
    const dialog = await screen.findByRole("dialog", { name: "Filter User" });
    setCodeEditorValue(within(dialog).getByRole("textbox", { name: "Filter" }), "<filter />");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.getByText("Filter set")).toBeVisible());

    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const preview = await screen.findByRole("dialog", { name: /Preview/ });
    expect(await within(preview).findByText("Ada")).toBeVisible();
    expect(within(preview).getByText("1 association")).toBeVisible();
    // Compares with the first target without the user choosing it, as Data Migration does.
    expect(within(preview).getByLabelText("Target")).toHaveDisplayValue("NN Target");
    expect(within(preview).queryByRole("option", { name: "— none —" })).toBeNull();
    expect(await within(preview).findByText(/1 to associate/)).toBeVisible();
    // Each row says what the run does with it in the compared target.
    expect(within(preview).getByRole("columnheader", { name: "Action" })).toBeVisible();
    expect(await within(preview).findByText("Associate")).toBeVisible();
    fireEvent.click(within(preview).getByRole("button", { name: "Close" }));

    fireEvent.click(screen.getByRole("button", { name: "Run on 2 targets" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests.map((r) => r.target)).toEqual([targetConnection.envUrl, uatConnection.envUrl]);
    expect(await screen.findByRole("cell", { name: "NN Target" })).toBeVisible();
    expect(screen.getByRole("cell", { name: "NN UAT" })).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("status", { name: "tool statuses" })).toHaveTextContent(
        "Many-to-Many: 2 of 2 targets done",
      ),
    );
  });

  it("requires the confirm dialog for disassociate and sends each target's count", async () => {
    const requests = mockApi();
    renderTool();

    await addTarget("NN Target");
    fireEvent.click(await screen.findByRole("button", { name: /systemuserroles_association/ }));
    fireEvent.click(screen.getByRole("switch", { name: "Disassociate" }));
    fireEvent.click(
      within(await screen.findByRole("dialog", { name: "Turn on Disassociate?" })).getByRole("button", {
        name: "Turn on Disassociate",
      }),
    );
    await waitFor(() => expect(screen.getByText("Disassociate is on")).toBeVisible());

    fireEvent.click(screen.getByRole("button", { name: "Run on NN Target" }));
    const confirm = await screen.findByRole("dialog", { name: "Confirm links to remove" });
    expect(await within(confirm).findByText("NN Target: 2 links will be removed")).toBeVisible();
    expect(requests).toHaveLength(0);
    fireEvent.click(within(confirm).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]?.body).toMatchObject({
      schemaName: "systemuserroles_association",
      associate: true,
      disassociate: true,
      confirmedDisassociateCount: 2,
    });
  });

  it("starts the other target when one start fails", async () => {
    const requests = mockApi({ failStartFor: targetConnection.envUrl });
    renderTool();

    await addTarget("NN Target");
    await addTarget("NN UAT");
    fireEvent.click(await screen.findByRole("button", { name: /systemuserroles_association/ }));
    fireEvent.click(screen.getByRole("button", { name: "Run on 2 targets" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]?.target).toBe(uatConnection.envUrl);
  });
});
