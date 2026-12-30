import { expect, test } from "vitest";

import { readFileSync } from "node:fs";

import { configureAutoUpdates, normalizeReleaseNotes, shouldCheckForUpdates } from "../dist-electron/autoUpdate.js";

const builderConfig = JSON.parse(readFileSync(new URL("../electron-builder.json", import.meta.url), "utf8"));
const packageConfig = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

test("electron builder publishes update metadata to GitHub releases", () => {
  expect(builderConfig.publish).toEqual([
    {
      provider: "github",
      owner: "AbdallahNagy",
      repo: "Dyno",
      releaseType: "release",
    },
  ]);
});

test("beta builds write latest.yml, so an app that leaves the beta still finds stable updates", () => {
  // Otherwise app-update.yml of a beta says "channel: beta", and stable releases have no beta.yml.
  expect(builderConfig.detectUpdateChannel).toBe(false);
});

test("windows releases use the auto-updatable NSIS installer target", () => {
  expect(builderConfig.win.target).toEqual(["nsis"]);
  expect(builderConfig.win.artifactName).toBe("Dyno-Setup.${ext}");
});

test("the app id stays the same so the installer upgrades existing installs in place", () => {
  expect(builderConfig.appId).toBe("com.abdalla-nagy.power-tools");
});

test("windows installs bundle the sidecar and the MCP connector", () => {
  expect(builderConfig.win.extraResources).toEqual([
    { from: "../api/Dyno/Dyno.Api/bin/Release/net10.0/win-x64/publish", to: "api" },
    {
      from: "../api/Dyno/Dyno.McpConnector/bin/Release/net10.0/win-x64/publish/Dyno.McpConnector.exe",
      to: "mcp-connector/Dyno.McpConnector.exe",
    },
  ]);
});

test("windows update installs use one-click NSIS flow", () => {
  expect(builderConfig.nsis.oneClick).toBe(true);
  expect(builderConfig.nsis.perMachine).toBe(false);
});

test("windows release script publishes installer and update metadata", () => {
  expect(packageConfig.scripts["release:win"]).toMatch(/electron-builder --win --x64 --publish always/);
});

test("update checks only run for packaged production builds", () => {
  expect(shouldCheckForUpdates({ isPackaged: true, isDevelopment: false })).toBe(true);
  expect(shouldCheckForUpdates({ isPackaged: false, isDevelopment: false })).toBe(false);
  expect(shouldCheckForUpdates({ isPackaged: true, isDevelopment: true })).toBe(false);
});

test("packaged production builds check for updates without auto-downloading", () => {
  const events = new Map();
  const statuses = [];
  let checkCount = 0;
  const updater = {
    autoDownload: true,
    on: (eventName, callback) => events.set(eventName, callback),
    checkForUpdates: () => {
      checkCount += 1;
      return Promise.resolve();
    },
    downloadUpdate: () => Promise.resolve(),
    quitAndInstall: () => {},
  };

  configureAutoUpdates({
    isPackaged: true,
    isDevelopment: false,
    betaUpdates: false,
    updater,
    sendStatus: (status) => statuses.push(status),
  });

  expect(updater.autoDownload).toBe(false);
  expect(checkCount).toBe(1);
  expect(statuses.at(-1).state).toBe("checking");
  expect(events.has("update-available")).toBe(true);
  expect(events.has("update-downloaded")).toBe(true);
});

test("manual update actions are no-ops outside packaged production builds", async () => {
  let checkCount = 0;
  let downloadCount = 0;
  let installCount = 0;
  const updater = {
    autoDownload: true,
    on: () => {},
    checkForUpdates: () => {
      checkCount += 1;
      return Promise.resolve();
    },
    downloadUpdate: () => {
      downloadCount += 1;
      return Promise.resolve();
    },
    quitAndInstall: () => {
      installCount += 1;
    },
  };

  const controller = configureAutoUpdates({
    isPackaged: false,
    isDevelopment: false,
    betaUpdates: false,
    updater,
    sendStatus: () => {},
  });

  await controller.checkForUpdates();
  await controller.downloadUpdate();
  controller.quitAndInstall();

  expect(checkCount).toBe(0);
  expect(downloadCount).toBe(0);
  expect(installCount).toBe(0);
});

test("release notes are normalized to one string", () => {
  expect(normalizeReleaseNotes("<p>Fixes</p>")).toBe("<p>Fixes</p>");
  expect(normalizeReleaseNotes("  ")).toBe(undefined);
  expect(normalizeReleaseNotes(null)).toBe(undefined);
  expect(
    normalizeReleaseNotes([
      { version: "0.3.0", note: "<p>New</p>" },
      { version: "0.2.0", note: null },
    ]),
  ).toBe("<h3>0.3.0</h3><p>New</p>");
});

test("release details stay on the status through download and install", () => {
  const events = new Map();
  const statuses = [];
  const updater = {
    autoDownload: true,
    on: (eventName, callback) => events.set(eventName, callback),
    checkForUpdates: () => Promise.resolve(),
    downloadUpdate: () => Promise.resolve(),
    quitAndInstall: () => {},
  };

  configureAutoUpdates({
    isPackaged: true,
    isDevelopment: false,
    betaUpdates: false,
    updater,
    sendStatus: (status) => statuses.push(status),
  });

  events.get("update-available")({
    version: "0.2.0",
    releaseName: "Spring release",
    releaseDate: "2026-10-01T00:00:00.000Z",
    releaseNotes: "<ul><li>Faster</li></ul>",
  });
  events.get("download-progress")({ percent: 40 });
  events.get("update-downloaded")({ version: "0.2.0" });

  expect(statuses.slice(-3)).toEqual([
    {
      state: "available",
      version: "0.2.0",
      releaseName: "Spring release",
      releaseDate: "2026-10-01T00:00:00.000Z",
      releaseNotes: "<ul><li>Faster</li></ul>",
    },
    {
      state: "downloading",
      percent: 40,
      version: "0.2.0",
      releaseName: "Spring release",
      releaseDate: "2026-10-01T00:00:00.000Z",
      releaseNotes: "<ul><li>Faster</li></ul>",
    },
    {
      state: "downloaded",
      version: "0.2.0",
      releaseName: "Spring release",
      releaseDate: "2026-10-01T00:00:00.000Z",
      releaseNotes: "<ul><li>Faster</li></ul>",
    },
  ]);
});

function betaSetup(betaUpdates) {
  const events = new Map();
  const statuses = [];
  const checks = [];
  const updater = {
    autoDownload: true,
    // What electron-updater sets by itself when the installed version is a beta.
    allowPrerelease: true,
    autoInstallOnAppQuit: true,
    on: (eventName, callback) => events.set(eventName, callback),
    checkForUpdates: () =>
      new Promise((resolve, reject) => checks.push({ allowPrerelease: updater.allowPrerelease, resolve, reject })),
    downloadUpdate: () => Promise.resolve(),
    quitAndInstall: () => {},
  };
  const controller = configureAutoUpdates({
    isPackaged: true,
    isDevelopment: false,
    updater,
    betaUpdates,
    sendStatus: (status) => statuses.push(status),
  });
  return { events, statuses, checks, updater, controller };
}

test("the saved beta choice applies from the first check, also in a beta build", () => {
  expect(betaSetup(false).checks[0].allowPrerelease).toBe(false);
  expect(betaSetup(true).checks[0].allowPrerelease).toBe(true);
});

test("switching betas checks again after a running check ends, even a failed one", async () => {
  const { checks, updater, controller } = betaSetup(false);
  const switched = controller.setBetaUpdates(true);
  expect(updater.allowPrerelease).toBe(true);
  await Promise.resolve();
  expect(checks).toHaveLength(1);
  checks[0].reject(new Error("offline"));
  await expect.poll(() => checks.length).toBe(2);
  expect(checks[1].allowPrerelease).toBe(true);
  checks[1].resolve();
  await switched;
});

test("a downloaded beta does not install on quit after betas are switched off", async () => {
  const { events, checks, updater, controller } = betaSetup(true);
  checks[0].resolve();
  events.get("update-available")({ version: "2.3.2-beta.7" });
  await controller.downloadUpdate();
  events.get("update-downloaded")({ version: "2.3.2-beta.7" });
  void controller.setBetaUpdates(false);
  expect(updater.autoInstallOnAppQuit).toBe(false);

  // The next download, such as a stable release, installs on quit again.
  events.get("update-available")({ version: "2.3.2" });
  await controller.downloadUpdate();
  expect(updater.autoInstallOnAppQuit).toBe(true);
});
