import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";

import { useRelationships } from "../../api/useRelationships";
import { usePairCount, usePreviewPairs } from "../../api/usePreviewPairs";
import { useTargetPlan } from "../../api/useTargetPlan";
import { useRunJobs, useStartRun } from "../../api/useRunJobs";
import { httpServer } from "../../../../../../test/support/httpServer";
import {
  createFakeDesktopBridge,
  installDesktopBridge,
} from "../../../../../../test/support/desktopBridge";
import { createTestQueryClient } from "../../../../../../test/support/render";

function createQueryWrapper(queryClient: ReturnType<typeof createTestQueryClient>) {
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe("Many-to-Many Migration API", () => {
  it("loads relationships with the source connection", async () => {
    let environmentHeader: string | null = null;
    httpServer.use(
      http.get("http://localhost/api/many-to-many/relationships", ({ request }) => {
        environmentHeader = request.headers.get("X-Environment-Url");
        return HttpResponse.json([]);
      }),
    );
    installDesktopBridge(
      createFakeDesktopBridge({
        getConnection: async (name) => ({
          id: name,
          envUrl: "https://source.example.test",
          crmType: "online",
          token: "token",
          expiresOn: "2099-01-01T00:00:00.000Z",
        }),
      }),
    );
    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useRelationships("Source"), {
      wrapper: createQueryWrapper(queryClient),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(environmentHeader).toBe("https://source.example.test");
  });

  it("previews pairs and counts them", async () => {
    let previewBody: unknown;
    let countBody: unknown;
    httpServer.use(
      http.post("http://localhost/api/many-to-many/preview", async ({ request }) => {
        previewBody = await request.json();
        return HttpResponse.json({ pairs: [], pagingCookie: null, moreRecords: false });
      }),
      http.post("http://localhost/api/many-to-many/count", async ({ request }) => {
        countBody = await request.json();
        return HttpResponse.json({ count: 4 });
      }),
    );
    installDesktopBridge(
      createFakeDesktopBridge({
        getConnection: async (name) => ({
          id: name,
          envUrl: "https://source.example.test",
          crmType: "online",
          token: "token",
          expiresOn: "2099-01-01T00:00:00.000Z",
        }),
      }),
    );
    const queryClient = createTestQueryClient();
    const wrapper = createQueryWrapper(queryClient);
    const preview = renderHook(
      () => usePreviewPairs({ connectionId: "Source", schemaName: "systemuserroles_association", page: 1 }),
      { wrapper },
    );
    const count = renderHook(
      () => usePairCount({ connectionId: "Source", schemaName: "systemuserroles_association" }),
      { wrapper },
    );
    await waitFor(() => expect(preview.result.current.isSuccess).toBe(true));
    await waitFor(() => expect(count.result.current.isSuccess).toBe(true));
    expect(previewBody).toEqual({ schemaName: "systemuserroles_association", page: 1 });
    expect(countBody).toEqual({ schemaName: "systemuserroles_association" });
  });

  it("loads a target plan with both connections", async () => {
    let targetHeader: string | null = null;
    let body: unknown;
    httpServer.use(
      http.post("http://localhost/api/many-to-many/plan", async ({ request }) => {
        body = await request.json();
        targetHeader = request.headers.get("X-Target-Environment-Url");
        return HttpResponse.json({
          sourceCount: 1,
          toAssociate: 1,
          alreadyLinked: 0,
          notFound: 0,
          toDisassociate: 0,
          disassociations: [],
        });
      }),
    );
    installDesktopBridge(
      createFakeDesktopBridge({
        getConnection: async (name) => ({
          id: name,
          envUrl: `https://${name.toLowerCase()}.example.test`,
          crmType: "online",
          token: `${name}-token`,
          expiresOn: "2099-01-01T00:00:00.000Z",
        }),
      }),
    );
    const queryClient = createTestQueryClient();
    const { result } = renderHook(
      () =>
        useTargetPlan({
          connectionId: "Source",
          targetConnectionId: "Target",
          schemaName: "systemuserroles_association",
          disassociate: false,
        }),
      { wrapper: createQueryWrapper(queryClient) },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(body).toEqual({ schemaName: "systemuserroles_association", disassociate: false });
    expect(targetHeader).toBe("https://target.example.test");
  });

  it("starts a run and polls only while the job is active", async () => {
    let runBody: unknown;
    httpServer.use(
      http.post("http://localhost/api/many-to-many/run", async ({ request }) => {
        runBody = await request.json();
        return HttpResponse.json({ jobId: "job-1" });
      }),
      http.get("http://localhost/api/many-to-many/jobs/job-1", () =>
        HttpResponse.json({
          status: "running",
          processed: 1,
          total: 2,
          associated: 1,
          alreadyLinked: 0,
          notFound: 0,
          disassociated: 0,
          failed: 0,
          errors: [],
        }),
      ),
    );
    installDesktopBridge(
      createFakeDesktopBridge({
        getActiveConnection: async () => ({
          id: "Source",
          envUrl: "https://source.example.test",
          crmType: "online",
          token: "source-token",
          expiresOn: "2099-01-01T00:00:00.000Z",
        }),
        getConnection: async (name) => ({
          id: name,
          envUrl: `https://${name.toLowerCase()}.example.test`,
          crmType: "online",
          token: `${name}-token`,
          expiresOn: "2099-01-01T00:00:00.000Z",
        }),
      }),
    );
    const queryClient = createTestQueryClient();
    const wrapper = createQueryWrapper(queryClient);
    const start = renderHook(() => useStartRun(), { wrapper });
    await act(async () => {
      await start.result.current.mutateAsync({
        schemaName: "systemuserroles_association",
        associate: true,
        disassociate: false,
        sourceConnectionId: "Source",
        targetConnectionId: "Target",
      });
    });
    expect(runBody).toEqual({
      schemaName: "systemuserroles_association",
      associate: true,
      disassociate: false,
    });

    const jobs = renderHook(() => useRunJobs(["job-1"]), { wrapper });
    await waitFor(() => expect(jobs.result.current[0]?.data?.status).toBe("running"));
  });
});
