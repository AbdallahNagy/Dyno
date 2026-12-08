import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Toolbar, ToolSurface } from "../../src/ui/shared/ui";

const TOOLS_DIR = join(__dirname, "../../src/ui/tools");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "tests" ? [] : sourceFiles(path);
    return /\.tsx$/.test(name) ? [path] : [];
  });
}

describe("ToolSurface", () => {
  it("renders the toolbar, padded body and status row on the canvas background", () => {
    const { container } = render(
      <ToolSurface toolbar={<Toolbar aria-label="Actions">tools</Toolbar>} statusbar={<span>3 rows</span>}>
        <p>content</p>
      </ToolSurface>,
    );
    const root = container.querySelector("[data-tool-surface]");
    expect(root).toHaveClass("bg-canvas", "h-full", "min-h-0", "flex-col");
    expect(screen.getByRole("toolbar", { name: "Actions" })).toBeInTheDocument();
    expect(screen.getByText("3 rows")).toBeInTheDocument();

    const body = container.querySelector("[data-tool-surface-body]");
    expect(body).toHaveClass("p-4");
    expect(body).toContainElement(screen.getByText("content"));
  });

  it("drops the body padding when bleed is set and keeps extra body classes", () => {
    const { container } = render(
      <ToolSurface bleed className="gap-4">
        <p>grid</p>
      </ToolSurface>,
    );
    const body = container.querySelector("[data-tool-surface-body]");
    expect(body).not.toHaveClass("p-4");
    expect(body).toHaveClass("gap-4");
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("is used by every built-in tool", () => {
    const toolDirs = readdirSync(TOOLS_DIR).filter((name) => statSync(join(TOOLS_DIR, name)).isDirectory());
    expect(toolDirs.length).toBeGreaterThan(0);
    const missing = toolDirs.filter(
      (dir) => !sourceFiles(join(TOOLS_DIR, dir)).some((file) => readFileSync(file, "utf8").includes("<ToolSurface")),
    );
    expect(missing).toEqual([]);
  });
});
