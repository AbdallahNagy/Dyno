import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { codeEditorValue, selectedInCodeEditor } from "../../../../../../test/support/codeEditor";
import { legacyConnection } from "../../../../../../test/support/desktopBridge";
import { httpServer } from "../../../../../../test/support/httpServer";
import { renderWithProviders } from "../../../../../../test/support/render";
import { ConnectionsProvider } from "../../../../shared/connections";
import { StatusBarProvider, useStatusItems } from "../../../../shared/status";
import ToolHost from "../../../../shell/tool-runtime/ToolHost";
import type { ProcessListResponse, ProcessResponse } from "../../model/types";
import { classicWorkflowsTool } from "../../tool";
import {
  actionFixture, approveAction, childFixture, childWorkflow, columnsFixture, listFixture, managedAction, oneLineXaml, orderFixture, orderWorkflow, tablesFixture,
} from "../fixtures";

const connection = legacyConnection("Dev Org", "https://dev.example.test", "online");
const LIST = "http://localhost/api/classic-workflows";

const toolBridge = {
  getActiveConnectionId: async () => connection.id,
  getActiveConnection: async () => ({ ...connection, token: "dev-token", expiresOn: "2099-01-01T00:00:00.000Z" }),
  listConnections: async () => [connection],
  getConnection: async (id: string) => ({
    id,
    envUrl: id === "Other Org" ? "https://other.example.test" : connection.envUrl,
    crmType: "online" as const,
    token: "dev-token",
    expiresOn: "2099-01-01T00:00:00.000Z",
  }),
};

function Statuses() {
  return <output aria-label="tool statuses">{useStatusItems().map((item) => <span key={item.id}>{item.content}</span>)}</output>;
}

function Host({ connectionId }: { connectionId: string | null }) {
  return (
    <ConnectionsProvider>
      <StatusBarProvider>
        <ToolHost
          tab={{ id: "viewer-test", toolId: "classic-workflows-viewer", title: "Classic Workflows Viewer", connectionId }}
          definition={classicWorkflowsTool}
        />
        <Statuses />
      </StatusBarProvider>
    </ConnectionsProvider>
  );
}

function renderTool(connectionId: string | null = connection.id) {
  return renderWithProviders(<Host connectionId={connectionId} />, { bridgeOverrides: toolBridge });
}

const problem = (status: number, message: string) => () => HttpResponse.json({ code: "x", message }, { status });
const listOf = (body: ProcessListResponse) => http.get(LIST, () => HttpResponse.json(body));
const processOf = (id: string, body: ProcessResponse) => http.get(`${LIST}/${id}`, () => HttpResponse.json(body));

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const writeText = vi.fn(async () => {});

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  Element.prototype.scrollIntoView = vi.fn();
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  writeText.mockClear();
  httpServer.use(
    listOf(listFixture),
    processOf(orderWorkflow.id, orderFixture),
    processOf(childWorkflow.id, childFixture),
    processOf(approveAction.id, actionFixture),
    http.get(`${LIST}/:id/xaml`, () => HttpResponse.json({ xaml: oneLineXaml })),
    http.get("http://localhost/api/metadata/entities", () => HttpResponse.json(tablesFixture)),
    http.get("http://localhost/api/metadata/entities/:table/attributes", ({ params }) => HttpResponse.json(columnsFixture[String(params.table)] ?? [])),
  );
});

const status = () => screen.getByLabelText("tool statuses");
const openTab = (name: string) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });

/** Clicks the name in the list, whose button carries the full name as its title. A child link has the id there. */
async function openProcess(name: string) {
  fireEvent.click(await screen.findByTitle(name));
}

async function openOrder() {
  await openProcess(orderWorkflow.name);
  await screen.findByText("12 steps");
}

const step = (number: number) => {
  const item = document.querySelector<HTMLElement>(`[data-step="${number}"]`);
  if (!item) throw new Error(`Step ${number} is not on screen.`);
  return item;
};

describe("Classic Workflows Viewer", () => {
  it("asks for an environment and reads nothing without one", async () => {
    let calls = 0;
    httpServer.use(http.get(LIST, () => {
      calls += 1;
      return HttpResponse.json(listFixture);
    }));
    renderTool(null);

    expect(await screen.findByText("Select an environment")).toBeInTheDocument();
    for (const control of [screen.getByLabelText("Search by name"), ...["Kind", "Table", "Status", "Source"].map((name) => screen.getByLabelText(name))]) {
      expect(control).toBeDisabled();
    }
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
    expect(status()).toHaveTextContent("No environment selected");
    expect(calls).toBe(0);
  });

  it("lists custom processes and says how many managed ones are hidden", async () => {
    renderTool();
    expect(await screen.findByText(/3 of 3 processes · 1 managed hidden/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: managedAction.name })).not.toBeInTheDocument();
    expect(status()).toHaveTextContent("3 of 3 processes");
    expect(screen.getByText("Select a workflow or action")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(await screen.findByRole("button", { name: managedAction.name })).toBeInTheDocument();
    expect(screen.getByLabelText("Source")).toHaveValue("both");
    expect(screen.getByText("4 of 4 processes", { selector: "p" })).toBeInTheDocument();
  });

  it("filters without reading again and keeps the open process", async () => {
    let calls = 0;
    httpServer.use(http.get(LIST, () => {
      calls += 1;
      return HttpResponse.json(listFixture);
    }));
    renderTool();
    await openOrder();
    fireEvent.change(screen.getByLabelText("Search by name"), { target: { value: "approve" } });
    expect(screen.getByText("1 of 3 processes", { selector: "p" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: orderWorkflow.name })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: orderWorkflow.name })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search by name"), { target: { value: "zzz" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear search and filters" }));
    expect(screen.getByRole("button", { name: orderWorkflow.name })).toBeInTheDocument();
    expect(calls).toBe(1);
  });

  it("offers the other source when only that one matches", async () => {
    httpServer.use(listOf({ items: [managedAction], truncated: false }));
    renderTool();
    expect(await screen.findByText("No custom processes match")).toBeInTheDocument();
    expect(screen.getByText("1 managed one does.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show managed" }));
    expect(screen.getByRole("button", { name: managedAction.name })).toBeInTheDocument();
  });

  it("sorts by a header and turns around on the next click", async () => {
    renderTool();
    await screen.findByRole("button", { name: orderWorkflow.name });
    const names = () => screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[0]!.textContent);
    expect(names()).toEqual(["Approve order", "Check the customer", "Order follow-up"]);
    fireEvent.click(within(screen.getByRole("columnheader", { name: "Name" })).getByRole("button"));
    expect(names()).toEqual(["Order follow-up", "Check the customer", "Approve order"]);
  });

  it("says the list may be limited to the person's own processes when it is empty", async () => {
    httpServer.use(listOf({ items: [], truncated: false }));
    renderTool();
    expect(await screen.findByText("No classic workflows or actions")).toBeInTheDocument();
    expect(screen.getByText(/may only let you see your own processes/)).toBeInTheDocument();
  });

  it("says when the list is not complete", async () => {
    httpServer.use(listOf({ ...listFixture, truncated: true }));
    renderTool();
    expect(await screen.findByText("Only the first 4 processes were loaded, so this list is not complete.")).toBeInTheDocument();
    expect(screen.getByText(/3 of 3 loaded processes/, { selector: "p" })).toBeInTheDocument();
  });

  it("shows why the list failed, and keeps the old one when a refresh fails", async () => {
    let fail = true;
    httpServer.use(http.get(LIST, () => (fail ? problem(403, "You do not have permission to read processes in this environment.")() : HttpResponse.json(listFixture))));
    renderTool();
    expect(await screen.findByRole("alert")).toHaveTextContent("You do not have permission to read processes in this environment.");
    expect(status()).toHaveTextContent("Could not load processes");

    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: orderWorkflow.name })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled());

    fail = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: orderWorkflow.name })).toBeInTheDocument();
  });
});

describe("the open process", () => {
  it("shows every step with its values, conditions and branches", async () => {
    renderTool();
    await openOrder();
    expect(screen.getByText(/Runs in the background on Order when a record is created/)).toBeInTheDocument();
    await waitFor(() => expect(step(1)).toHaveTextContent("Status Reasonstatuscode"));
    expect(Array.from(document.querySelectorAll("[data-step]"), (item) => item.getAttribute("data-step"))).toEqual(
      Array.from({ length: 12 }, (_, index) => String(index + 1)),
    );

    expect(step(1)).toHaveTextContent("Mark it Update Order");
    expect(step(1)).toHaveTextContent("Pending (2)");
    expect(step(1)).toHaveTextContent("Dear [Order: Customer > First Name],");
    expect(within(step(1)).getByText("Cleared")).toHaveClass("italic");
    expect(step(2)).toHaveTextContent("If [Order: Status Reason] equals Pending (2)and[Order: Order Name] contains data");
    expect(step(2)).toHaveTextContent("Otherwise, if Could not be read");
    expect(within(step(2)).getByText("No steps in this branch")).toBeInTheDocument();
    expect(step(3)).toHaveTextContent("InputsNoneOutputsSumDecimal number");
    expect(step(7)).toHaveTextContent("Wait until [Step 3: Sum] is greater than 5");
    expect(step(7)).toHaveTextContent("Or wait 3 days 1 hour");
    expect(step(8)).toHaveTextContent(/To.*Subject.*Body.*Priority/);
    expect(step(8)).toHaveTextContent("Open it (https://example.test/?id=[OrderId])");
    expect(step(8)).toHaveTextContent("Sample Account (Account)");
    expect(step(9)).toHaveTextContent("Submitted (1)");
    expect(step(10)).toHaveTextContent('[Order: Owner] or "none"');
  });

  it("never shows an email as live HTML", async () => {
    renderTool();
    await openOrder();
    expect(document.querySelector("img[src*='tracker']")).toBeNull();
    expect(document.querySelector("script")).toBeNull();
    expect((window as { hacked?: boolean }).hacked).toBeUndefined();
  });

  it("keeps the place of what could not be read, and the steps inside it", async () => {
    renderTool();
    await openOrder();
    expect(step(1)).toHaveTextContent("discountamountCould not be read Show in definition");
    expect(within(step(5)).getByRole("alert")).toHaveTextContent("Dyno could not read this step. It is new.");
    expect(within(step(5)).getByText("Stop workflow")).toBeInTheDocument();
    expect(step(6)).toHaveTextContent("Canceled");
    expect(status()).toHaveTextContent(`${orderWorkflow.name}: 12 steps, 3 could not be read`);

    const next = screen.getByRole("button", { name: "3 could not be read" });
    fireEvent.click(next);
    expect(step(1)).toHaveFocus();
    fireEvent.click(next);
    expect(step(2)).toHaveFocus();
    fireEvent.click(next);
    expect(step(5)).toHaveFocus();
    fireEvent.click(next);
    expect(step(1)).toHaveFocus();
  });

  it("says what is not certain about a step, also while details are closed", async () => {
    const own = { kind: "primary" } as const;
    httpServer.use(
      processOf(orderWorkflow.id, {
        ...orderFixture,
        steps: [
          { number: 1, type: "update", table: "salesorder", record: own, columns: [], unread: [{ part: "columns", text: "Odd may set other columns" }] },
          {
            number: 2, type: "update", table: "salesorder", record: own,
            columns: [{ column: "name", value: { kind: "literal", type: "text", text: "Set" } }], unread: [{ part: "columns" }],
          },
          { number: 3, type: "sendEmail", table: "email", record: own, columns: [], unread: [{ part: "template", text: "Pick(1)" }] },
          { number: 4, type: "condition", branches: [{ kind: "if", condition: { kind: "unknown" }, steps: [] }], unread: [{ part: "wait", text: "[flag]" }] },
          { number: 5, type: "childWorkflow", record: own },
        ],
      }),
    );
    renderTool();
    await openProcess(orderWorkflow.name);
    await screen.findByText("5 steps");
    expect(step(1)).toHaveTextContent("ColumnsCould not be read");
    expect(step(1)).not.toHaveTextContent("This step has no settings.");
    expect(step(2)).toHaveTextContent("Other columnsCould not be read");
    expect(step(3)).toHaveTextContent("TemplateCould not be read");
    expect(step(4)).toHaveTextContent("Whether this step waitsCould not be read");
    expect(step(5)).toHaveTextContent("WorkflowCould not be read");
    expect(screen.getByRole("button", { name: "5 could not be read" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", { name: "Show details" }));
    expect(step(2)).not.toHaveTextContent("Set");
    expect(step(2)).toHaveTextContent("Other columnsCould not be read");
  });

  it("hides and shows details for all steps and for one", async () => {
    renderTool();
    await openOrder();
    fireEvent.click(screen.getByRole("switch", { name: "Show details" }));
    expect(screen.queryByText("Cleared")).not.toBeInTheDocument();
    expect(step(2)).toHaveTextContent("Otherwise, if Could not be read");
    expect(within(step(5)).getByRole("button", { name: "Show in definition" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Details of step 1" }));
    expect(screen.getByText("Cleared")).toBeInTheDocument();
    expect(screen.queryByText("Submitted (1)")).not.toBeInTheDocument();
  });

  it("opens the definition at the step that could not be read, and copies the original", async () => {
    renderTool();
    const position = oneLineXaml.indexOf("Odd") + 1;
    httpServer.use(processOf(orderWorkflow.id, { ...orderFixture, steps: [{ number: 1, type: "unknown", typeName: "Odd", line: 1, position }] }));
    await openProcess(orderWorkflow.name);
    fireEvent.click(await screen.findByRole("button", { name: "Show in definition" }));

    const editor = await waitFor(() => {
      const element = screen.getByLabelText("Raw definition");
      expect(codeEditorValue(element)).toContain("\n    <Odd>");
      return element;
    });
    await waitFor(() => expect(editor).toHaveFocus());
    expect(selectedInCodeEditor(editor)).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByText("Definition copied.")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(oneLineXaml);
  });

  it("follows a child workflow and comes back to the same place", async () => {
    renderTool();
    await openOrder();
    const scroller = () => step(1).closest<HTMLElement>(".overflow-auto")!;
    scroller().scrollTop = 120;
    fireEvent.scroll(scroller());

    expect(within(step(11)).getByText("This workflow").tagName).toBe("SPAN");
    expect(step(12)).toHaveTextContent("Not found in this environment");
    fireEvent.click(within(step(4)).getByRole("button", { name: childWorkflow.name }));
    expect(await screen.findByText("1 step")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: childWorkflow.name })).toBeInTheDocument();
    expect(scroller().scrollTop).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: `Back to ${orderWorkflow.name}` }));
    expect(await screen.findByText("12 steps")).toBeInTheDocument();
    expect(scroller().scrollTop).toBe(120);
    expect(screen.queryByRole("button", { name: /^Back to/ })).not.toBeInTheDocument();
  });

  it("forgets where it came from when a process is opened from the list", async () => {
    renderTool();
    await openOrder();
    fireEvent.click(within(step(4)).getByRole("button", { name: childWorkflow.name }));
    await screen.findByRole("button", { name: `Back to ${orderWorkflow.name}` });
    await openProcess(approveAction.name);
    await screen.findByText("This process has no steps");
    expect(screen.queryByRole("button", { name: /^Back to/ })).not.toBeInTheDocument();
  });

  it("shows the name at once and never the steps of the process before", async () => {
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    httpServer.use(http.get(`${LIST}/${childWorkflow.id}`, async () => {
      await held;
      return HttpResponse.json(childFixture);
    }));
    renderTool();
    await openOrder();
    await openProcess(childWorkflow.name);
    expect(screen.getByRole("heading", { name: childWorkflow.name })).toBeInTheDocument();
    expect(screen.queryByText("12 steps")).not.toBeInTheDocument();
    expect(status()).toHaveTextContent(`Loading ${childWorkflow.name}…`);

    await openProcess(orderWorkflow.name);
    await screen.findByText("12 steps");
    await act(async () => answer());
    expect(screen.getByRole("heading", { name: orderWorkflow.name })).toBeInTheDocument();
    expect(screen.getByText("12 steps")).toBeInTheDocument();
  });

  it("shows settings that apply and leaves out the others", async () => {
    renderTool();
    await openOrder();
    openTab("Settings");
    const settings = () => screen.getByRole("tabpanel").textContent;
    await waitFor(() => expect(settings()).toContain("Status Reasonstatuscode"));
    expect(settings()).toContain("First line\nSecond line");
    expect(settings()).toContain("RunsIn the background");
    expect(settings()).toContain("The person who starts it, when it runs on demand");
    expect(settings()).toContain("ScopeOrganization");
    expect(settings()).not.toContain("Enable rollback");
    expect(screen.queryByRole("tab", { name: "Arguments" })).not.toBeInTheDocument();

    await openProcess(approveAction.name);
    await screen.findByText("This process has no steps");
    openTab("Settings");
    expect(settings()).toContain("Enable rollbackYes");
    expect(settings()).toContain("DescriptionNone");
    for (const label of ["Runs as", "Scope", "Starts when"]) expect(settings()).not.toContain(label);
  });

  it("shows the arguments of an action and copies its message name", async () => {
    renderTool();
    await openProcess(approveAction.name);
    await screen.findByText("This process has no steps");
    fireEvent.click(screen.getByRole("button", { name: "Copy message name" }));
    expect(await screen.findByText("Message name copied.")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("new_ApproveOrder");

    openTab("Arguments");
    const [input, output] = screen.getByRole("tabpanel").querySelectorAll("section");
    expect(input).toHaveTextContent("TargetRecord (salesorder)YesThe record the action is called on");
    expect(input).toHaveTextContent("ReasonTextNoWhy");
    expect(output).toHaveTextContent("ApprovedYes or noNo");
  });

  it("tells a missing definition from an unreadable one", async () => {
    httpServer.use(
      processOf(orderWorkflow.id, { ...orderFixture, definition: "missing", steps: [] }),
      processOf(approveAction.id, { ...actionFixture, definition: "unreadable", problem: "It is not XML.", steps: [], arguments: [] }),
    );
    renderTool();
    await openProcess(orderWorkflow.name);
    expect(await screen.findByText("Dataverse returned no definition for this process")).toBeInTheDocument();

    await openProcess(approveAction.name);
    expect(await screen.findByText("Dyno could not read the steps of this process.")).toBeInTheDocument();
    expect(screen.getByText("It is not XML.")).toBeInTheDocument();
    openTab("Settings");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Enable rollback");
    openTab("Steps");
    fireEvent.click(screen.getByRole("button", { name: "Show definition" }));
    expect(await screen.findByRole("button", { name: "Copy" })).toBeInTheDocument();
  });

  it("shows a failed process next to a working list, and one that is gone", async () => {
    let answer: () => Response = problem(400, "Dataverse is busy.");
    httpServer.use(http.get(`${LIST}/${orderWorkflow.id}`, () => answer()));
    renderTool();
    await openProcess(orderWorkflow.name);
    expect(await screen.findByRole("alert", undefined, { timeout: 5000 })).toHaveTextContent("Dataverse is busy.");
    expect(status()).toHaveTextContent(`Could not load ${orderWorkflow.name}`);
    expect(screen.getByRole("heading", { name: orderWorkflow.name })).toBeInTheDocument();

    answer = () => HttpResponse.json(orderFixture);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("12 steps");

    answer = problem(404, "This workflow or action was not found in this environment.");
    await waitFor(() => expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("This process no longer exists")).toBeInTheDocument();
  });

  it("starts over in another environment", async () => {
    const { rerender } = renderTool();
    await openOrder();
    fireEvent.change(screen.getByLabelText("Search by name"), { target: { value: "order" } });
    httpServer.use(listOf({ items: [childWorkflow], truncated: false }));
    rerender(<Host connectionId="Other Org" />);
    expect(await screen.findByRole("button", { name: childWorkflow.name })).toBeInTheDocument();
    expect(screen.getByLabelText("Search by name")).toHaveValue("");
    expect(screen.queryByRole("heading", { name: orderWorkflow.name })).not.toBeInTheDocument();
  });
});
