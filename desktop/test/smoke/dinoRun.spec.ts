import { _electron as electron, expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

import { createIsolatedUserDataDir } from "./isolatedUserData";

const desktopDir = fileURLToPath(new URL("../..", import.meta.url));
const mainWindowUrl = "http://localhost:5123/";

async function centerOf(page: Page, name: RegExp) {
  const box = await page.getByRole("button", { name }).boundingBox();
  if (!box) throw new Error(`${name} is not on screen`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("the dino opens Dino Run in its own window, and leaves when thrown out", async () => {
  const isolatedUserData = await createIsolatedUserDataDir();
  let electronApp: Awaited<ReturnType<typeof electron.launch>> | undefined;

  try {
    electronApp = await electron.launch({
      args: [`--user-data-dir=${isolatedUserData.path}`, "--host-resolver-rules=MAP localhost 127.0.0.1", "."],
      cwd: desktopDir,
      env: { ...process.env, NODE_ENV: "development", SENTRY_DSN: "" },
    });
    await expect.poll(() => electronApp?.windows().some((window) => window.url() === mainWindowUrl), { timeout: 60_000 }).toBe(true);
    const main = electronApp.windows().find((window) => window.url() === mainWindowUrl) as Page;
    const dino = /^Dyno dino/;
    const egg = "Bring the dino back";
    await expect(main.getByRole("button", { name: dino })).toBeVisible({ timeout: 30_000 });
    const tabs = await main.getByRole("tab").count();

    // Click: a window of its own, without the app's bridge.
    const opened = electronApp.waitForEvent("window");
    const start = await centerOf(main, dino);
    await main.mouse.click(start.x, start.y);
    const game = await opened;
    await expect(game.getByRole("heading", { name: "Dino Run" })).toBeVisible();
    expect(await game.evaluate(() => "electron" in window)).toBe(false);
    const level = game.getByRole("group", { name: "Levels" }).getByRole("button", { pressed: true });
    await expect(level).toContainText("Smooth");
    await game.keyboard.press("ArrowLeft");
    await expect(level).toContainText("Overnight");
    await game.keyboard.press("ArrowRight");
    await expect(level).toContainText("Smooth");
    await game.getByRole("button", { name: "Mute sound" }).click();
    await expect(game.getByRole("button", { name: "Turn sound on" })).toBeVisible();
    await game.keyboard.press("Space");
    await expect(game.getByRole("heading", { name: "Dino Run" })).toBeHidden();
    await expect(main.getByRole("button", { name: dino })).toBeHidden();

    // Paused, it stops drawing; Space carries on.
    await game.keyboard.press("KeyP");
    await expect(game.getByRole("heading", { name: /^Paused/ })).toBeVisible();
    const framesIn = (ms: number) =>
      game.evaluate(async (ms) => {
        const original = window.requestAnimationFrame;
        let frames = 0;
        window.requestAnimationFrame = (callback) => {
          frames++;
          return original.call(window, callback);
        };
        await new Promise((resolve) => setTimeout(resolve, ms));
        window.requestAnimationFrame = original;
        return frames;
      }, ms);
    await expect.poll(() => framesIn(400)).toBe(0);
    await game.keyboard.press("Space");
    await expect(game.getByRole("heading", { name: /^Paused/ })).toBeHidden();
    expect(await framesIn(400)).toBeGreaterThan(5);
    expect(await main.getByRole("tab").count()).toBe(tabs);

    // Close: it comes home.
    await game.close();
    await expect(main.getByRole("button", { name: dino })).toBeVisible();
    await expect.poll(async () => Math.abs((await centerOf(main, dino)).y - start.y), { timeout: 15_000 }).toBeLessThan(3);

    // Throw it through the left edge: an egg stays, also after a reload.
    const grab = await centerOf(main, dino);
    await main.mouse.move(grab.x, grab.y);
    await main.mouse.down();
    await main.mouse.move(400, 300, { steps: 5 });
    await main.mouse.move(20, 200, { steps: 3 });
    await main.mouse.up();
    await expect(main.getByRole("button", { name: egg, exact: true })).toBeVisible();
    await main.reload();
    await expect(main.getByRole("button", { name: egg, exact: true })).toBeVisible({ timeout: 30_000 });
    await main.getByRole("button", { name: egg, exact: true }).click();
    await expect(main.getByRole("button", { name: dino })).toBeVisible();
  } finally {
    try {
      await electronApp?.close();
    } finally {
      await isolatedUserData.remove();
    }
  }
});
