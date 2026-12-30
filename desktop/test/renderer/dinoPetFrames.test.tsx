import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createFakeDesktopBridge, describedConnection } from "../support/desktopBridge";

let focused = true;
let frames = 0;
let listeners: Parameters<typeof window.addEventListener>[] = [];

/** Lets the dino live for a while and counts how often it was drawn, per second. */
async function framesPerSecond(seconds: number) {
  frames = 0;
  await vi.advanceTimersByTimeAsync(seconds * 1000);
  return frames / seconds;
}
function leaveDyno() {
  focused = false;
  window.dispatchEvent(new Event("blur"));
}

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined })); // no reduced motion
  const { startDino } = await import("../../src/dino-run/pet/pet");
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame", "performance"],
  });
  focused = true;
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  vi.spyOn(Math, "random").mockReturnValue(0.2); // always in the mood for a walk
  const context = new Proxy({} as Record<PropertyKey, unknown>, { get: (target, key) => target[key] ?? (() => undefined), set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  document.body.innerHTML = '<nav aria-label="Tools"><div><button aria-haspopup="menu">Dev</button></div></nav>';
  const nav = document.querySelector("nav") as HTMLElement;
  nav.getBoundingClientRect = () => new DOMRect(0, 32, 220, 700);
  (nav.firstElementChild as HTMLElement).getBoundingClientRect = () => new DOMRect(0, 600, 220, 40);

  const request = window.requestAnimationFrame;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    frames++;
    return request(callback);
  });
  // The dino lives as long as its page, so each test clears its listeners for the next one.
  const listen = window.addEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation((...args: Parameters<typeof window.addEventListener>) => {
    listeners.push(args);
    listen(...args);
  });
  startDino(
    createFakeDesktopBridge({
      listConnections: async () => [describedConnection("dev", "Contoso", "Dev", "https://contoso-dev.crm4.dynamics.com")],
      getActiveConnectionId: async () => "dev",
    }),
  );
  await vi.advanceTimersByTimeAsync(1500);
});

afterEach(() => {
  for (const [type, listener, options] of listeners) window.removeEventListener(type, listener, options);
  listeners = [];
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
  localStorage.clear();
});

it("draws about 30 frames a second while it walks around", async () => {
  const rate = await framesPerSecond(3);
  expect(rate).toBeGreaterThan(20);
  expect(rate).toBeLessThan(40);
});

it("naps while another app is in use, and gets up again afterwards", async () => {
  leaveDyno();
  expect(await framesPerSecond(60)).toBeLessThan(12);

  focused = true;
  await vi.advanceTimersByTimeAsync(500);
  expect(await framesPerSecond(3)).toBeGreaterThan(20);
});

it("stays up when the focus moves into a frame inside Dyno", async () => {
  window.dispatchEvent(new Event("blur"));
  expect(await framesPerSecond(3)).toBeGreaterThan(20);
});

it("follows the pointer at the full rate while it is held", async () => {
  const pet = document.querySelector(".dino-pet") as HTMLElement;
  pet.setPointerCapture = () => undefined;
  pet.dispatchEvent(new MouseEvent("pointerdown", { clientX: 60, clientY: 590, button: 0 }));
  pet.dispatchEvent(new MouseEvent("pointermove", { clientX: 200, clientY: 300 }));
  expect(await framesPerSecond(2)).toBeGreaterThan(50);
});
