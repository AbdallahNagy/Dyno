import { describe, expect, it, vi } from "vitest";
import { trustSystemCertificates } from "../../src/electron/systemCertificates.ts";

function fakeApi(stores: { default: string[]; system: string[] }) {
  return {
    getCACertificates: vi.fn((store?: string) => stores[(store ?? "default") as "default" | "system"]),
    setDefaultCACertificates: vi.fn(),
  };
}

describe("trustSystemCertificates", () => {
  it("adds the system roots, such as an antivirus root, to the bundled roots", () => {
    const api = fakeApi({ default: ["bundled-root", "shared-root"], system: ["shared-root", "antivirus-root"] });

    expect(trustSystemCertificates(api as never)).toBe(true);
    expect(api.setDefaultCACertificates).toHaveBeenCalledWith(["bundled-root", "shared-root", "antivirus-root"]);
  });

  it("leaves the bundled roots alone when the system store is empty", () => {
    const api = fakeApi({ default: ["bundled-root"], system: [] });

    expect(trustSystemCertificates(api as never)).toBe(false);
    expect(api.setDefaultCACertificates).not.toHaveBeenCalled();
  });

  it("keeps starting when the system store cannot be read", () => {
    const api = fakeApi({ default: ["bundled-root"], system: [] });
    api.getCACertificates.mockImplementation(() => {
      throw new Error("store unavailable");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(trustSystemCertificates(api as never)).toBe(false);
    expect(api.setDefaultCACertificates).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("makes HTTPS trust a root installed only in the operating system", async () => {
    const tls = await import("node:tls");
    const before = tls.getCACertificates("default");
    try {
      trustSystemCertificates();
      const after = tls.getCACertificates("default");
      for (const root of tls.getCACertificates("system")) expect(after).toContain(root);
    } finally {
      tls.setDefaultCACertificates(before);
    }
  });
});
