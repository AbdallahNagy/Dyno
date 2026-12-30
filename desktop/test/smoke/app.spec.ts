import { _electron as electron, expect, test } from "@playwright/test";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

import { createIsolatedUserDataDir } from "./isolatedUserData";

const desktopDir = fileURLToPath(new URL("../..", import.meta.url));
const mainWindowUrl = "http://localhost:5123/";

test("launches the desktop app with an isolated profile and opens FetchXML Builder", async () => {
  const isolatedUserData = await createIsolatedUserDataDir();
  let electronApp: Awaited<ReturnType<typeof electron.launch>> | undefined;

  try {
    electronApp = await electron.launch({
      args: [
        `--user-data-dir=${isolatedUserData.path}`,
        "--host-resolver-rules=MAP localhost 127.0.0.1",
        ".",
      ],
      cwd: desktopDir,
      env: {
        ...process.env,
        NODE_ENV: "development",
        // Never send crash reports from automated runs.
        SENTRY_DSN: "",
      },
    });

    const electronUserDataPath = await electronApp.evaluate(({ app }) => app.getPath("userData"));
    expect(resolve(electronUserDataPath)).toBe(resolve(isolatedUserData.path));

    await expect
      .poll(
        () => electronApp?.windows().some((window) => window.url() === mainWindowUrl),
        { timeout: 60_000 },
      )
      .toBe(true);

    const mainWindow = electronApp.windows().find((window) => window.url() === mainWindowUrl);
    expect(mainWindow).toBeDefined();
    if (!mainWindow) return;

    await expect(mainWindow.getByRole("group", { name: "Shortcuts" })).toBeVisible({ timeout: 30_000 });
    await expect(mainWindow.getByRole("button", { name: "File" })).toBeVisible();
    await expect(mainWindow.getByRole("button", { name: "Close", exact: true })).toBeVisible();
    await expect(mainWindow.getByRole("searchbox", { name: "Search tools" })).toBeVisible();

    // The first layout runs in the small hidden window. Maximizing it must not stretch the sidebar.
    const isMaximized = () =>
      electronApp?.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((window) => window.isMaximized()));
    await expect.poll(isMaximized, { timeout: 15_000 }).toBe(true);
    await expect
      .poll(async () => Math.round((await mainWindow.getByTestId("shell-sidebar").boundingBox())?.width ?? 0))
      .toBe(220);

    await mainWindow.getByRole("button", { name: "Open command palette" }).click();
    await expect(mainWindow.getByRole("dialog", { name: "Open tool" })).toBeVisible();
    await mainWindow.keyboard.press("Escape");
    await expect(mainWindow.getByRole("dialog", { name: "Open tool" })).toHaveCount(0);

    await mainWindow
      .getByRole("button", { name: "Build, run, and refine FetchXML queries" })
      .click();

    await expect(mainWindow.getByRole("tab", { name: "FetchXML Builder" })).toBeVisible();

    // A focused pane separator is one filled line, not an outline on both sides of it.
    const separator = mainWindow.locator('[role="separator"][tabindex="0"]').first();
    await mainWindow.keyboard.press("Tab");
    await separator.focus();
    const focusStyle = await separator.evaluate((element) => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(--color-focus)";
      document.body.append(probe);
      const focusColor = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const style = getComputedStyle(element);
      return {
        focusVisible: element.matches(":focus-visible"),
        outline: style.outlineStyle,
        filled: style.backgroundColor === focusColor,
      };
    });
    expect(focusStyle).toEqual({ focusVisible: true, outline: "none", filled: true });
  } finally {
    try {
      await electronApp?.close();
    } finally {
      await isolatedUserData.remove();
    }
  }

  expect(existsSync(isolatedUserData.path)).toBe(false);
});
