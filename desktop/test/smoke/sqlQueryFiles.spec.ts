import { _electron as electron, expect, test, type ElectronApplication } from "@playwright/test";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { createIsolatedUserDataDir } from "./isolatedUserData";

const desktopDir = fileURLToPath(new URL("../..", import.meta.url));
const mainWindowUrl = "http://localhost:5123/";

let electronApp: ElectronApplication | undefined;

async function launch(userDataPath: string) {
  electronApp = await electron.launch({
    args: [`--user-data-dir=${userDataPath}`, "--host-resolver-rules=MAP localhost 127.0.0.1", "."],
    cwd: desktopDir,
    env: { ...process.env, NODE_ENV: "development", SENTRY_DSN: "" },
  });
  await expect
    .poll(() => electronApp?.windows().some((window) => window.url() === mainWindowUrl), { timeout: 60_000 })
    .toBe(true);
  const page = electronApp.windows().find((window) => window.url() === mainWindowUrl)!;
  await expect(page.getByRole("group", { name: "Shortcuts" })).toBeVisible({ timeout: 30_000 });
  return { app: electronApp, page };
}

test("saves a SQL query to a file, opens one, and has both back after a restart, without an environment", async () => {
  const isolatedUserData = await createIsolatedUserDataDir();

  try {
    const { app, page } = await launch(isolatedUserData.path);

    // Windows draws the dialogs, so the test answers in their place. Everything behind them is real.
    const saved = join(isolatedUserData.path, "accounts.sql");
    const older = join(isolatedUserData.path, "older.sql");
    await writeFile(older, Buffer.from("\uFEFFSELECT 2\r\nSELECT 3", "utf16le"));
    await app.evaluate(({ dialog }, [savePath, openPath]) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath! });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [openPath!] });
    }, [saved, older]);

    await page.getByRole("button", { name: "Query Dataverse with SQL" }).click();
    const sql = page.getByRole("textbox", { name: "SQL" });
    await expect(sql).toBeFocused();
    await page.keyboard.type("SELECT 1 -- عميل\nSELECT 2");
    await page.keyboard.press("Control+s");
    await expect(page.getByText("Saved accounts.sql.")).toBeVisible();
    expect(await readFile(saved, "utf8")).toBe("\uFEFFSELECT 1 -- عميل\r\nSELECT 2");
    const queries = page.getByRole("tablist", { name: "Queries" });
    await expect(queries.getByRole("tab")).toHaveText(["accounts.sql"]);

    await page.keyboard.press("Control+o");
    await expect(queries.getByRole("tab")).toHaveText(["accounts.sql", "older.sql"]);
    await expect(sql).toContainText("SELECT 3");
    await expect(sql).toBeFocused();

    // Selected text keeps the theme's own highlight, not the editor library's light one.
    await page.keyboard.press("Control+a");
    const highlight = page.locator(".cm-focused .cm-selectionBackground:visible").first();
    await expect(highlight).toBeVisible();
    expect(await highlight.evaluate((element) => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.backgroundColor = "color-mix(in srgb, var(--color-accent) 35%, transparent)";
      const same = getComputedStyle(probe).backgroundColor === getComputedStyle(element).backgroundColor;
      probe.remove();
      return same;
    })).toBe(true);

    // Quit right after the last key: nothing waits for a timer.
    await page.keyboard.press("Control+n");
    await page.keyboard.type("SELECT 'last words'");
    await app.close();
    const { page: later } = await launch(isolatedUserData.path);
    await later.getByRole("button", { name: "Query Dataverse with SQL" }).click();
    const laterSql = later.getByRole("textbox", { name: "SQL" });
    await expect(laterSql).toContainText("SELECT 'last words'");
    const laterQueries = later.getByRole("tablist", { name: "Queries" });
    await expect(laterQueries.getByRole("tab")).toHaveText(["accounts.sql", "older.sql", "Query 1"]);

    // The file is still known, so saving asks for nothing.
    await laterQueries.getByRole("tab", { name: "accounts.sql" }).click();
    await laterSql.click();
    await later.keyboard.press("Control+End");
    await later.keyboard.type(" -- more");
    await later.keyboard.press("Control+s");
    await expect(later.getByText("Saved accounts.sql.")).toBeVisible();
    expect(await readFile(saved, "utf8")).toBe("\uFEFFSELECT 1 -- عميل\r\nSELECT 2 -- more");

    // Something else changes the file. Neither copy may be lost, and nothing half written stays in the folder.
    await writeFile(saved, "SELECT 'theirs'");
    await later.keyboard.type(" -- mine");
    await later.keyboard.press("Control+s");
    await expect(later.getByText(/accounts\.sql was changed since it was opened here\. Use Save as… to keep both versions\./)).toBeVisible();
    expect(await readFile(saved, "utf8")).toBe("SELECT 'theirs'");
    expect((await readdir(isolatedUserData.path)).filter((name) => name.includes(".sql"))).toEqual(["accounts.sql", "older.sql"]);
  } finally {
    try {
      await electronApp?.close();
    } finally {
      await isolatedUserData.remove();
    }
  }
});
