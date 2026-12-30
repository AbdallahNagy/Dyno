import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConnectionsBar } from "./ConnectionsBar";

const connections = [
  {
    id: "source",
    displayName: "Source Org",
    envUrl: "https://source.example.test",
    crmType: "online" as const,
    organization: null,
    environment: null,
    browser: null,
    legacyName: "Source Org",
    needsPassword: false,
    environmentKind: "other" as const,
    isUngrouped: true,
  },
  {
    id: "target",
    displayName: "Target Org",
    envUrl: "https://target.example.test",
    crmType: "online" as const,
    organization: null,
    environment: null,
    browser: null,
    legacyName: "Target Org",
    needsPassword: false,
    environmentKind: "other" as const,
    isUngrouped: true,
  },
];

describe("ConnectionsBar", () => {
  it("shows connection display names and adds a target", async () => {
    const onAddTarget = vi.fn();
    render(
      <ConnectionsBar
        connections={connections}
        sourceId="source"
        onSourceChange={() => undefined}
        targetIds={[]}
        targetsLabel="Target"
        renderTarget={(id) => <span>{id}</span>}
        onAddTarget={onAddTarget}
      />,
    );

    expect(screen.getByRole("combobox", { name: "Source" })).toHaveDisplayValue("Source Org");
    const add = screen.getByRole("button", { name: /Add target/ });
    fireEvent.keyDown(add, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Target Org" }));
    expect(onAddTarget).toHaveBeenCalledWith("target");
  });
});
