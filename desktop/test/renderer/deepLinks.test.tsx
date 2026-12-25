import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DeepLinkRequest } from "../../src/ui/platform/desktopBridge";
import { useDeepLinks } from "../../src/ui/shell/layout/useDeepLinks";
import { createFakeDesktopBridge, installDesktopBridge } from "../support/desktopBridge";

const request: DeepLinkRequest = { toolId: "attribute-explorer", connectionId: "prod", table: "account" };

function setup(queue: Array<DeepLinkRequest | null>) {
  let announce: () => void = () => undefined;
  const unsubscribe = vi.fn();
  installDesktopBridge(
    createFakeDesktopBridge({
      takeDeepLinkRequest: async () => queue.shift() ?? null,
      onDeepLinkRequest: (callback) => {
        announce = callback;
        return unsubscribe;
      },
    }),
  );
  const openTool = vi.fn();
  const hook = renderHook(() => useDeepLinks(openTool));
  return { openTool, hook, unsubscribe, announce: () => announce() };
}

describe("useDeepLinks", () => {
  it("opens the tool a link asked for before the window loaded", async () => {
    const { openTool } = setup([request]);
    await waitFor(() =>
      expect(openTool).toHaveBeenCalledWith("attribute-explorer", { connectionId: "prod", launch: { table: "account" } }),
    );
  });

  it("opens the tool for each later link and stops listening on unmount", async () => {
    const queue: Array<DeepLinkRequest | null> = [null];
    const { openTool, announce, hook, unsubscribe } = setup(queue);
    await waitFor(() => expect(queue).toHaveLength(0));
    expect(openTool).not.toHaveBeenCalled();

    queue.push({ ...request, table: "contact" });
    act(() => announce());
    await waitFor(() => expect(openTool).toHaveBeenCalledOnce());
    expect(openTool.mock.calls[0][1]).toMatchObject({ launch: { table: "contact" } });

    hook.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("passes a launched view through to the tool", async () => {
    const view = { id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", kind: "system" as const };
    const { openTool } = setup([
      { toolId: "fetchxml-builder", connectionId: "prod", table: "account", view },
    ]);
    await waitFor(() =>
      expect(openTool).toHaveBeenCalledWith("fetchxml-builder", {
        connectionId: "prod",
        launch: { table: "account", view },
      }),
    );
  });
});
