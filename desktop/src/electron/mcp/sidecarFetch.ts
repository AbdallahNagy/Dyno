import { request } from "node:http";

/**
 * fetch for the local sidecar, without fetch's own limit: Node's fetch gives up when an answer takes longer than
 * 5 minutes, while importing a solution on-premises can take 30. The import then went on, but the agent was told the
 * sidecar could not be reached. The caller's signal still cancels.
 */
export const sidecarFetch = (async (url: string, init: RequestInit = {}) =>
  new Promise<Response>((resolve, reject) => {
    const req = request(
      url,
      { method: init.method, headers: init.headers as Record<string, string>, signal: init.signal ?? undefined },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("error", reject);
        res.on("end", () => {
          const status = res.statusCode ?? 500;
          const headers = new Headers();
          for (const [name, value] of Object.entries(res.headers)) {
            if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
          }
          // A Response with one of these statuses may not have a body.
          resolve(new Response([204, 205, 304].includes(status) ? null : Buffer.concat(chunks), { status, headers }));
        });
      },
    );
    req.on("error", reject);
    req.end(init.body as string | undefined);
  })) as typeof fetch;
