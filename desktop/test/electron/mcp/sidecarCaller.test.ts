import { describe, expect, it, vi } from "vitest";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { createSidecarCaller } from "../../../src/electron/mcp/sidecarCaller";
import { sidecarFetch } from "../../../src/electron/mcp/sidecarFetch";
import type { ResolvedConnection } from "../../../src/electron/mcp/types";

const conn: ResolvedConnection = {
  displayName: "A · Dev",
  auth: { id: "id-dev", envUrl: "https://a.crm.dynamics.com", crmType: "online", token: "SECRET-TOKEN" },
  allowsChanges: false,
};

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

describe("sidecarFetch", () => {
  async function serve(listener: RequestListener) {
    const server = createServer(listener);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/x`, close: () => server.closeAllConnections() };
  }

  it("sends the request and answers like fetch", async () => {
    const { url, close } = await serve((req, res) => {
      let body = "";
      req.on("data", (part) => (body += part));
      req.on("end", () => res.writeHead(429, { "Retry-After": "7" }).end(JSON.stringify({ method: req.method, secret: req.headers["x-local-secret"], body })));
    });
    const response = await sidecarFetch(url, { method: "POST", headers: { "X-Local-Secret": "s" }, body: '{"a":"é"}' });
    expect([response.ok, response.status, response.headers.get("retry-after")]).toEqual([false, 429, "7"]);
    expect(await response.json()).toEqual({ method: "POST", secret: "s", body: '{"a":"é"}' });
    close();
  });

  it("stops when the caller cancels, and fails when nothing answers", async () => {
    const { url, close } = await serve(() => undefined);
    const cancel = new AbortController();
    const waiting = sidecarFetch(url, { signal: cancel.signal });
    cancel.abort();
    await expect(waiting).rejects.toThrow(/abort/i);
    close();
    await expect(sidecarFetch("http://127.0.0.1:1/x")).rejects.toThrow();
  });
});

describe("createSidecarCaller", () => {
  it("sends the secret and connection headers", async () => {
    const fetchFake = vi.fn(async () => json(200, { ok: 1 }));
    const call = createSidecarCaller({ baseUrl: "http://127.0.0.1:1", secret: "s3", fetch: fetchFake as never });
    expect(await call(conn, "POST", "/api/community-tools/data/fetch", { a: 1 })).toEqual({ ok: 1 });
    const [url, init] = fetchFake.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:1/api/community-tools/data/fetch");
    expect(init.headers).toMatchObject({
      "X-Local-Secret": "s3",
      Authorization: "Bearer SECRET-TOKEN",
      "X-Environment-Url": "https://a.crm.dynamics.com",
      "Content-Type": "application/json",
    });
    expect(init.body).toBe('{"a":1}');
  });

  it("maps a sidecar error body to an agent error", async () => {
    const fetchFake = vi.fn(async () => json(502, { code: "DataverseFault", message: "Boom", dataverseCode: 5 }));
    const call = createSidecarCaller({ baseUrl: "http://x", secret: "s", fetch: fetchFake as never });
    await expect(call(conn, "GET", "/p")).rejects.toMatchObject({
      code: "DataverseFault",
      message: "Boom",
      extra: { dataverseCode: 5 },
    });
  });

  it("flags errors built from the sidecar's message as untrusted, and others not", async () => {
    const withBody = createSidecarCaller({ baseUrl: "http://x", secret: "s", fetch: vi.fn(async () => json(400, { code: "InvalidRequest", message: "bad" })) as never });
    await expect(withBody(conn, "GET", "/p")).rejects.toMatchObject({ untrusted: true });
    const noBody = createSidecarCaller({ baseUrl: "http://x", secret: "s", fetch: vi.fn(async () => new Response("<html>", { status: 500 })) as never });
    await expect(noBody(conn, "GET", "/p")).rejects.toMatchObject({ untrusted: false });
  });

  it("maps NotFound to InvalidRequest", async () => {
    const fetchFake = vi.fn(async () => json(404, { code: "NotFound", message: "Solution 'X' was not found." }));
    const call = createSidecarCaller({ baseUrl: "http://x", secret: "s", fetch: fetchFake as never });
    await expect(call(conn, "POST", "/api/agent/schema/tables", {})).rejects.toMatchObject({ code: "InvalidRequest" });
  });

  it("passes PublisherRequired through with its hint", async () => {
    const fetchFake = vi.fn(async () => json(400, { code: "PublisherRequired", message: "A publisher is required. Publishers: contoso (new)." }));
    const call = createSidecarCaller({ baseUrl: "http://x", secret: "s", fetch: fetchFake as never });
    await expect(call(conn, "POST", "/api/agent/schema/tables", {})).rejects.toMatchObject({
      code: "PublisherRequired",
      message: "A publisher is required. Publishers: contoso (new).",
      hint: "Ask the user which publisher to use.",
    });
  });

  it("maps PermissionDenied to DataverseFault", async () => {
    const fetchFake = vi.fn(async () => json(403, { code: "PermissionDenied", message: "No" }));
    const call = createSidecarCaller({ baseUrl: "http://x", secret: "s", fetch: fetchFake as never });
    await expect(call(conn, "GET", "/p")).rejects.toMatchObject({ code: "DataverseFault" });
  });

  it("reads Retry-After from a 429", async () => {
    const fetchFake = vi.fn(async () => json(429, { code: "Throttled", message: "Slow down" }, { "Retry-After": "7" }));
    const call = createSidecarCaller({ baseUrl: "http://x", secret: "s", fetch: fetchFake as never });
    await expect(call(conn, "GET", "/p")).rejects.toMatchObject({ code: "Throttled", extra: { retryAfterSeconds: 7 } });
  });

  it("turns an unknown failure into Internal without leaking details", async () => {
    const fetchFake = vi.fn(async () => {
      throw new Error("connect ECONNREFUSED with SECRET-TOKEN");
    });
    const call = createSidecarCaller({ baseUrl: "http://x", secret: "s", fetch: fetchFake as never });
    const err = (await call(conn, "GET", "/p").catch((e: unknown) => e)) as Error;
    expect(err).toMatchObject({ code: "Internal" });
    expect(err.message).not.toContain("SECRET-TOKEN");
  });

  it("maps a body without a known code to Internal", async () => {
    const fetchFake = vi.fn(async () => new Response("<html>", { status: 500 }));
    const call = createSidecarCaller({ baseUrl: "http://x", secret: "s", fetch: fetchFake as never });
    await expect(call(conn, "GET", "/p")).rejects.toMatchObject({ code: "Internal" });
  });

  it("retries a 401 once for GET and for fetch and retrieve", async () => {
    for (const [method, path] of [
      ["GET", "/api/community-tools/metadata/tables"],
      ["POST", "/api/community-tools/data/fetch"],
      ["POST", "/api/community-tools/data/retrieve"],
    ] as const) {
      const fetchFake = vi.fn()
        .mockResolvedValueOnce(json(401, { code: "NoConnection", message: "expired" }))
        .mockResolvedValueOnce(json(200, { ok: true }));
      const refresh = vi.fn(async (c: ResolvedConnection) => ({ ...c, auth: { ...c.auth, token: "NEW" } }));
      const call = createSidecarCaller({ baseUrl: "http://x", secret: "s", fetch: fetchFake as never, refresh });
      expect(await call(conn, method, path, {})).toEqual({ ok: true });
      expect((fetchFake.mock.calls[1][1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer NEW" });
    }
  });

  it("does not retry a 401 on other POST paths", async () => {
    const fetchFake = vi.fn(async () => json(401, { code: "NoConnection", message: "expired" }));
    const refresh = vi.fn();
    const call = createSidecarCaller({ baseUrl: "http://x", secret: "s", fetch: fetchFake as never, refresh });
    await expect(call(conn, "POST", "/api/community-tools/data/create", {})).rejects.toMatchObject({ code: "NoConnection" });
    expect(fetchFake).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });
});
