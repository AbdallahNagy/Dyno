/* eslint-disable react-refresh/only-export-components -- test support */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { expect } from "vitest";

import { setCodeEditorValue } from "./codeEditor";
import { legacyConnection } from "./desktopBridge";
import { httpServer } from "./httpServer";
import { renderWithProviders } from "./render";
import { ConnectionsProvider } from "../../src/ui/shared/connections";
import { StatusBarProvider, useStatusItems } from "../../src/ui/shared/status";
import ToolHost from "../../src/ui/shell/tool-runtime/ToolHost";
import type { SqlRow, SqlRunSnapshot } from "../../src/ui/tools/sql-query/model/types";
import { sqlQueryTool } from "../../src/ui/tools/sql-query/tool";

export const API = "http://localhost/api/sql-query";
export const dev = legacyConnection("Dev Org", "https://dev.example.test", "online");
export const test = legacyConnection("Test Org", "https://test.example.test", "online");

export const finished: SqlRunSnapshot = {
  status: "completed", elapsedMs: 2_300, progress: null, messageOffset: 0, messages: [], resultSets: [], error: null, page: null,
  confirmation: null, changes: [],
};

/** The sidecar as the tool sees it: what it was sent, and the answer to every poll. */
export class FakeSidecar {
  started: { sql: string; maxRows: number; allowChanges?: boolean }[] = [];
  /** The answers to questions. An answer that says no cancels the query, as the sidecar does. */
  answered: { confirmationId: string; allow: boolean }[] = [];
  deleted: string[] = [];
  cancelled: string[] = [];
  polls = 0;
  snapshot: SqlRunSnapshot = finished;
  rows: SqlRow[][] = [];

  constructor() {
    httpServer.use(
      http.post(`${API}/queries`, async ({ request }) => {
        this.started.push((await request.json()) as FakeSidecar["started"][number]);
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
      http.post(`${API}/queries/:id/confirm`, async ({ request }) => {
        const answer = (await request.json()) as FakeSidecar["answered"][number];
        this.answered.push(answer);
        this.snapshot = { ...this.snapshot, confirmation: null, ...(!answer.allow && { status: "cancelled" }) };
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

export function renderTool(connectionId: string | null = dev.id, bridge: Record<string, unknown> = {}) {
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

export const editor = () => screen.findByRole("textbox", { name: "SQL" });
export const button = (name: string) => screen.getByRole("button", { name });
export const status = () => screen.getByLabelText("tool statuses");

export async function run(sql: string) {
  setCodeEditorValue(await editor(), sql);
  await waitFor(() => expect(button("Execute")).toBeEnabled());
  fireEvent.click(button("Execute"));
}

/** Opens a toolbar menu and picks from it. */
export async function choose(menu: string, item: string | RegExp) {
  await waitFor(() => expect(button(menu)).toBeEnabled());
  fireEvent.keyDown(button(menu), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}
