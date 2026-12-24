import { _electron as electron, expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";

import { createIsolatedUserDataDir } from "./isolatedUserData";

const desktopDir = fileURLToPath(new URL("../..", import.meta.url));
const mainWindowUrl = "http://localhost:5123/";

test("finds text in the active tab only, while typing keeps focus in the input", async () => {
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
    // Searching never takes focus from the input, and no typed letter is lost.
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(word);
    expect(await page.evaluate(() => [CSS.highlights.get("dyno-find")?.size, CSS.highlights.get("dyno-find-active")?.size])).toEqual([inPane, 1]);

    await page.keyboard.press("Enter");
    await expect(status).toHaveText(`2 of ${inPane}`);
    await expect(input).toBeFocused();
    await page.keyboard.press("Shift+Enter");
    await expect(status).toHaveText(`1 of ${inPane}`);
    await expect(input).toBeFocused();
    expect(await page.evaluate(() => document.querySelectorAll("[inert]").length)).toBe(0);

    // Clearing with the mouse leaves the caret in the input, ready for the next word.
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(input).toHaveValue("");
    await expect(input).toBeFocused();
    await page.keyboard.type("GitHub", { delay: 30 });
    await expect(input).toHaveValue("GitHub");
    await expect(input).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(page.getByRole("search", { name: "Find in tab" })).toHaveCount(0);
    expect(await page.evaluate(() => CSS.highlights.size)).toBe(0);
  } finally {
    try {
      await electronApp?.close();
    } finally {
      await isolatedUserData.remove();
    }
  }
});
