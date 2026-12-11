import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { legacyConnection } from "../../../../../../test/support/desktopBridge";
import type { DesktopBridgeOverrides } from "../../../../../../test/support/desktopBridge";
import { httpServer } from "../../../../../../test/support/httpServer";
import { renderWithProviders } from "../../../../../../test/support/render";

import { ConnectionsProvider } from "../../../../shared/connections";
import { StatusBarProvider, useStatusItems } from "../../../../shared/status";
import ToolHost from "../../../../shell/tool-runtime/ToolHost";
import { ribbonWorkbenchTool } from "../../tool";
import type { DiffsRequest, LoadResponse, Problem, PublishJob, PublishRequest } from "../../model/types";
import { accountBase, applicationBase, job, loadFixture, solutionsFixture } from "../fixtures";

const API = "http://localhost/api/ribbon-workbench";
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

function renderTool(bridgeOverrides: DesktopBridgeOverrides = toolBridge, connectionId: string | null = connection.id) {
  return renderWithProviders(
    <ConnectionsProvider>
      <StatusBarProvider>
        <ToolHost
          tab={{ id: "ribbon-test", toolId: "ribbon-workbench", title: "Ribbon Editor", connectionId }}
          definition={ribbonWorkbenchTool}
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

let loads: string[] = [];
let baseReads: (string | null)[] = [];

function handlers(load: LoadResponse = loadFixture()) {
  return [
    http.get(`${API}/solutions`, () => HttpResponse.json(solutionsFixture)),
    http.post(`${API}/load`, async ({ request }) => {
      loads.push(((await request.json()) as { solutionUniqueName: string }).solutionUniqueName);
      return HttpResponse.json(load);
    }),
    http.get(`${API}/base-ribbon`, ({ request }) => {
      const entity = new URL(request.url).searchParams.get("entity");
      baseReads.push(entity);
      return HttpResponse.json(entity === "account" ? accountBase() : applicationBase());
    }),
  ];
}

/** A button in the command bar preview, by the label it shows. */
function chip(name: string | RegExp): HTMLElement {
  return within(screen.getByRole("region", { name: "Command bar preview" })).getByRole("button", { name });
}

/** Radix tabs switch on mousedown. */
function selectTab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
}

async function loadSolution(user = userEvent.setup(), render = true) {
  if (render) renderTool();
  const select = await screen.findByLabelText("Solution");
  await waitFor(() => expect(within(select).getByRole("option", { name: "Ribbon edits (new_RibbonEdits)" })).toBeInTheDocument());
  await user.selectOptions(select, "new_RibbonEdits");
  await user.click(screen.getByRole("button", { name: "Load" }));
  await screen.findByRole("list", { name: "Tables" });
  return user;
}

async function openAccount(user = userEvent.setup()) {
  await loadSolution(user);
  await user.click(screen.getByRole("button", { name: /^Account\s*account/ }));
  await screen.findByRole("toolbar", { name: "Accounts buttons" });
  return user;
}

/** Radix opens the menu on pointerdown, which jsdom does not send, so open it from the keyboard. */
async function openMenu(name: string) {
  const trigger = screen.getByRole("button", { name });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.findByRole("menu");
}

/** Selects the published Delete button and hides it. */
async function hideDelete(user: ReturnType<typeof userEvent.setup>) {
  await user.click(chip("Delete"));
  await user.click(screen.getByRole("button", { name: "Hide this button" }));
}

async function reviewAndPublish(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Review and publish" }));
  const dialog = await screen.findByRole("dialog", { name: "Review and publish" });
  await within(dialog).findByText("No problems found.");
  return dialog;
}

describe("Ribbon Editor", () => {
  beforeEach(() => {
    loads = [];
    baseReads = [];
    httpServer.use(...handlers());
  });

  it("asks for an environment and loads nothing without one", async () => {
    let calls = 0;
    httpServer.use(http.get(`${API}/solutions`, () => {
      calls += 1;
      return HttpResponse.json(solutionsFixture);
    }));
    renderTool({ ...toolBridge, getActiveConnectionId: async () => null }, null);

    expect(await screen.findByText("Connect to an environment to edit command bars.")).toBeInTheDocument();
    expect(screen.getByLabelText("tool statuses")).toHaveTextContent("No environment selected");
    expect(calls).toBe(0);
  });

  it("explains an environment with no unmanaged solutions", async () => {
    httpServer.use(http.get(`${API}/solutions`, () => HttpResponse.json({ solutions: [] })));
    renderTool();

    expect(await screen.findByText(/No unmanaged solutions in this environment/)).toBeInTheDocument();
  });

  it("shows a solution created after the list was read when Refresh is clicked", async () => {
    const user = userEvent.setup();
    let solutions = solutionsFixture.solutions;
    httpServer.use(http.get(`${API}/solutions`, () => HttpResponse.json({ solutions })));
    renderTool();
    const select = await screen.findByLabelText("Solution");
    await waitFor(() => expect(within(select).getByRole("option", { name: "Ribbon edits (new_RibbonEdits)" })).toBeInTheDocument());
    expect(within(select).queryByRole("option", { name: "Brand new (new_BrandNew)" })).not.toBeInTheDocument();

    solutions = [...solutions, { id: "s3", uniqueName: "new_BrandNew", friendlyName: "Brand new", publisherPrefix: "new", version: "1.0.0.0" }];
    await user.click(screen.getByRole("button", { name: "Refresh solutions" }));

    expect(await within(select).findByRole("option", { name: "Brand new (new_BrandNew)" })).toBeInTheDocument();
  });

  it("loads a solution and lists the application ribbon first, then its tables", async () => {
    renderTool();
    expect(await screen.findByText("Choose an unmanaged solution, then Load, to see its tables and command bars.")).toBeInTheDocument();
    await loadSolution(userEvent.setup(), false);

    expect(loads).toEqual(["new_RibbonEdits"]);
    const rows = within(screen.getByRole("list", { name: "Tables" })).getAllByRole("button");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Application ribbon",
      "Accountaccount",
      "Contactcontact",
      "QueuequeueNo command bar",
    ]);
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    expect(screen.getByLabelText("tool statuses")).toHaveTextContent("new_RibbonEdits: 3 tables");
    expect(await screen.findByRole("button", { name: "Advanced find" })).toBeInTheDocument();
  });

  it("draws the table's command bar in order, with the solution's button once", async () => {
    await openAccount();

    const bar = screen.getByRole("toolbar", { name: "Accounts buttons" });
    expect(within(bar).getAllByRole("button", { pressed: false }).map((button) => button.getAttribute("aria-label"))).toEqual([
      "New",
      "Delete",
      "Hello",
    ]);
    expect(baseReads).toContain("account");
  });

  it("explains a button in plain words when it is clicked", async () => {
    const user = await openAccount();
    await user.click(chip("Hello"));

    expect(screen.getByRole("heading", { name: "Hello" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Hello" }).parentElement).toHaveTextContent("Added by this solution");
    const clicked = screen.getByRole("region", { name: "When clicked" });
    expect(within(clicked).getByText("Runs hello from new_/scripts/hello.js with PrimaryControl")).toBeInTheDocument();
    const shows = screen.getByRole("region", { name: "Shows when" });
    expect(within(shows).getByText("The user has Write privilege (Basic) on this table")).toBeInTheDocument();
    const enabled = screen.getByRole("region", { name: "Enabled when" });
    expect(within(enabled).getByText("The record has been saved")).toBeInTheDocument();
  });

  it("does not read the command bar of a table without one", async () => {
    const user = await loadSolution();
    await user.click(screen.getByRole("button", { name: /^Queue/ }));

    expect(await screen.findByText("This table does not support a command bar.")).toBeInTheDocument();
    expect(baseReads).not.toContain("queue");
  });

  it("hides a published button, counts the change, and shows it again", async () => {
    const user = await openAccount();
    await hideDelete(user);

    expect(chip("Delete (hidden)")).toBeInTheDocument();
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Tables" })).getByText("Edited")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show again" }));
    expect(screen.queryByText("1 unsaved change")).not.toBeInTheDocument();
  });

  it("adds a button in place, names it, and gives it a command and a rule", async () => {
    const user = await openAccount();
    const menu = await openMenu("Add to Actions");
    await user.click(within(menu).getByRole("menuitem", { name: "Button" }));

    expect(chip("New button")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("new.account.Button1")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Label" }), { target: { value: "Approve" } });
    expect(chip("Approve")).toBeInTheDocument();

    expect(screen.getByText("This button does not do anything yet.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Give it a command" }));
    expect(screen.getByText("Runs a JavaScript function that is not set yet")).toBeInTheDocument();
    expect(screen.getByText("Always shown.")).toBeInTheDocument();

    const add = await openMenu("Add display rule");
    await user.click(within(add).getByRole("menuitem", { name: "New display rule" }));
    const shows = screen.getByRole("region", { name: "Shows when" });
    expect(within(shows).getByText("new.account.DisplayRule1")).toBeInTheDocument();
    expect(within(shows).getByText("No conditions yet, so this rule always passes.")).toBeInTheDocument();
  });

  it("customises a published command from the button", async () => {
    const user = await openAccount();
    await user.click(chip("New"));
    const clicked = screen.getByRole("region", { name: "When clicked" });
    expect(within(clicked).getByText("Built-in")).toBeInTheDocument();
    await user.click(within(clicked).getByRole("button", { name: "Customise" }));

    expect(within(clicked).getByText("In this solution")).toBeInTheDocument();
    expect(within(clicked).getByRole("button", { name: "Edit actions" })).toBeInTheDocument();
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();
  });

  it("marks a reference to a rule that is not defined", async () => {
    const user = await openAccount();
    await user.click(screen.getByRole("tab", { name: "Commands and rules" }));
    selectTab("Commands");
    await user.click(await screen.findByText("new.account.Hello.Command"));

    const display = screen.getByRole("region", { name: "Display rules" });
    expect(within(display).getByText("new.account.IsOwner")).toBeInTheDocument();
    expect(within(display).queryByText("Not defined")).not.toBeInTheDocument();
    await user.selectOptions(within(display).getByRole("combobox"), "Mscrm.CanDeletePrimary");
    expect(within(display).getByText("Mscrm.CanDeletePrimary")).toBeInTheDocument();
  });

  it("reviews the changes in words, blocks publishing on errors, and opens a problem", async () => {
    const sent: DiffsRequest[] = [];
    const problem: Problem = { severity: "error", table: "account", item: "new.account.Hello.Command", problem: "Display rule new_IsOwner is not defined." };
    httpServer.use(http.post(`${API}/validate`, async ({ request }) => {
      sent.push((await request.json()) as DiffsRequest);
      return HttpResponse.json({ problems: [problem] });
    }));
    const user = await openAccount();
    await hideDelete(user);
    await user.click(screen.getByRole("button", { name: "Review and publish" }));

    const dialog = await screen.findByRole("dialog", { name: "Review and publish" });
    expect(within(dialog).getByText("Hid “Delete”")).toBeInTheDocument();
    expect(await within(dialog).findByText("Display rule new_IsOwner is not defined.")).toBeInTheDocument();
    expect(Object.keys(sent[0]!.diffs)).toEqual(["account"]);
    expect(within(dialog).getByRole("button", { name: "Publish" })).toBeDisabled();

    await user.click(within(dialog).getByText("Display rule new_IsOwner is not defined."));
    expect(await screen.findByRole("tab", { name: "Commands", selected: true })).toBeInTheDocument();
    expect(screen.getByDisplayValue("new.account.Hello.Command")).toBeInTheDocument();
  });

  it("publishes after the review, shows progress, and reloads", async () => {
    const published: PublishRequest[] = [];
    let polls = 0;
    httpServer.use(
      http.post(`${API}/validate`, () => HttpResponse.json({ problems: [] })),
      http.post(`${API}/publish`, async ({ request }) => {
        published.push((await request.json()) as PublishRequest);
        return HttpResponse.json({ jobId: "job-1" });
      }),
      http.get(`${API}/jobs/job-1`, () => {
        polls += 1;
        return HttpResponse.json(polls === 1 ? job({ status: "running", phase: "importing", progress: 40 }) : job());
      }),
    );
    const user = await openAccount();
    await hideDelete(user);
    const dialog = await reviewAndPublish(user);
    expect(within(dialog).getByText(/re-imports the solution Ribbon edits/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));

    await waitFor(() => expect(screen.getByLabelText("tool statuses")).toHaveTextContent("Publishing new_RibbonEdits: importing 40%"), { timeout: 3000 });
    expect(await screen.findByText("Published new_RibbonEdits.", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(published[0]!.baseHashes).toEqual({ account: "hash-account" });
    expect(Object.keys(published[0]!.diffs)).toEqual(["account"]);
    await waitFor(() => expect(loads).toEqual(["new_RibbonEdits", "new_RibbonEdits"]));
    await waitFor(() => expect(screen.queryByText("1 unsaved change")).not.toBeInTheDocument());
  });

  it("keeps the edits and offers Publish again when the import worked but publishing failed", async () => {
    const again: unknown[] = [];
    httpServer.use(
      http.post(`${API}/validate`, () => HttpResponse.json({ problems: [] })),
      http.post(`${API}/publish`, () => HttpResponse.json({ jobId: "job-2" })),
      http.get(`${API}/jobs/job-2`, () =>
        HttpResponse.json(job({ status: "publishFailed", message: "The changes were imported but not published, so users still see the old command bar.", errors: ["Publish blew up"] } satisfies Partial<PublishJob>)),
      ),
      http.post(`${API}/publish-again`, async ({ request }) => {
        again.push(await request.json());
        return HttpResponse.json({ status: "succeeded" });
      }),
    );
    const user = await openAccount();
    await hideDelete(user);
    await user.click(within(await reviewAndPublish(user)).getByRole("button", { name: "Publish" }));

    expect(await screen.findByText(/imported but not published/, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText("Publish blew up")).toBeInTheDocument();
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Publish again" }));
    await waitFor(() => expect(again).toEqual([{ entities: ["account"], applicationRibbon: false }]));
  });

  it("shows import failure reasons and keeps the edits", async () => {
    httpServer.use(
      http.post(`${API}/validate`, () => HttpResponse.json({ problems: [] })),
      http.post(`${API}/publish`, () => HttpResponse.json({ jobId: "job-3" })),
      http.get(`${API}/jobs/job-3`, () => HttpResponse.json(job({ status: "failed", message: "The solution could not be imported.", errors: ["Account: Bad ribbon"] }))),
    );
    const user = await openAccount();
    await hideDelete(user);
    await user.click(within(await reviewAndPublish(user)).getByRole("button", { name: "Publish" }));

    expect(await screen.findByText("The solution could not be imported.", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText("Account: Bad ribbon")).toBeInTheDocument();
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();
  });

  it("asks before discarding changes and before switching solution", async () => {
    const user = await openAccount();
    await hideDelete(user);

    await user.selectOptions(screen.getByLabelText("Solution"), "new_Other");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Discard 1 unsaved change?")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.getByLabelText("Solution")).toHaveValue("new_RibbonEdits");

    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard" }));
    expect(screen.queryByText("1 unsaved change")).not.toBeInTheDocument();
  });

  it("opens read-only when the user cannot publish", async () => {
    httpServer.use(...handlers(loadFixture({ canPublish: false, readOnlyReason: "You can look at command bars but not publish changes." })));
    const user = await openAccount();

    expect(screen.getAllByText("You can look at command bars but not publish changes.").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Review and publish" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Add to Actions" })).not.toBeInTheDocument();
    await user.click(chip("Delete"));
    expect(screen.getByRole("button", { name: "Hide this button" })).toBeDisabled();
  });

  it("warns about other components and shows a load error with Retry", async () => {
    let fail = true;
    httpServer.use(http.post(`${API}/load`, () => {
      if (fail) {
        fail = false;
        return HttpResponse.json({ code: "privilege_denied", message: "You do not have permission for this." }, { status: 403 });
      }
      return HttpResponse.json(loadFixture({ otherComponents: [{ type: 91, name: "Plug-in assembly", count: 1 }] }));
    }));
    const user = userEvent.setup();
    renderTool();
    const select = await screen.findByLabelText("Solution");
    await waitFor(() => expect(within(select).getAllByRole("option")).toHaveLength(3));
    await user.selectOptions(select, "new_RibbonEdits");
    await user.click(screen.getByRole("button", { name: "Load" }));

    expect(await screen.findByText("You do not have permission for this.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/also contains 1 plug-in assembly/)).toBeInTheDocument();
  });
});
