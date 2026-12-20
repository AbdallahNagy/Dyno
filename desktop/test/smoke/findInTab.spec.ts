import { _electron as electron, expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";

import { createIsolatedUserDataDir } from "./isolatedUserData";

const desktopDir = fileURLToPath(new URL("../..", import.meta.url));
const mainWindowUrl = "http://localhost:5123/";

test("finds text in the active tab only, with the real Chromium find", async () => {
  const isolatedUserData = await createIsolatedUserDataDir();
  let electronApp: Awaited<ReturnType<typeof electron.launch>> | undefined;

  try {
    electronApp = await electron.launch({
      args: [`--user-data-dir=${isolatedUserData.path}`, "--host-resolver-rules=MAP localhost 127.0.0.1", "."],
      cwd: desktopDir,
      env: { ...process.env, NODE_ENV: "development", SENTRY_DSN: "" },
    });
    await expect
      .poll(() => electronApp?.windows().some((window) => window.url() === mainWindowUrl), { timeout: 60_000 })
      .toBe(true);
    const page = electronApp.windows().find((window) => window.url() === mainWindowUrl)!;
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 });

    // The sidebar lists FetchXML tools too, and the find bar's input holds the word. Neither may count.
    const word = "FetchXML";
    const inPane = await page.evaluate((text) => {
      const pane = document.querySelector<HTMLElement>('[data-tab-pane="welcome"]');
      return (pane?.innerText.toLowerCase().split(text.toLowerCase()).length ?? 1) - 1;
    }, word);
    expect(inPane).toBeGreaterThan(1);

    await page.keyboard.press("Control+f");
    const input = page.getByRole("textbox", { name: "Find in tab" });
    await expect(input).toBeFocused();
    await input.pressSequentially(word, { delay: 30 });
    const status = page.getByRole("search", { name: "Find in tab" }).getByRole("status");
    await expect(status).toHaveText(`1 of ${inPane}`, { timeout: 10_000 });
    // Chromium's find moves focus to the page; the bar takes it back, and no typed letter is lost.
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(word);

    await page.keyboard.press("Enter");
    await expect(status).toHaveText(`2 of ${inPane}`);
    await expect(input).toBeFocused();
    await page.keyboard.press("Shift+Enter");
    await expect(status).toHaveText(`1 of ${inPane}`);
    expect(await page.evaluate(() => document.querySelectorAll("[inert]").length)).toBe(0);

    await page.keyboard.press("Escape");
    await expect(page.getByRole("search", { name: "Find in tab" })).toHaveCount(0);
  } finally {
    try {
      await electronApp?.close();
    } finally {
      await isolatedUserData.remove();
    }
  }
});
