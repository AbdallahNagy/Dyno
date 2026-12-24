import type { ChildProcess } from "child_process";
import { browserArguments, type InstalledBrowser } from "./browserProfiles.js";
import type { BrowserChoice } from "./connectionTypes.js";

export interface BrowserLauncherDeps {
  listBrowsers: () => Promise<InstalledBrowser[]>;
  spawn: (executable: string, args: string[]) => ChildProcess;
  openExternal: (url: string) => Promise<void>;
}

/** Only web pages may be opened; anything else could start a local program. */
export function parseWebUrl(url: unknown): string {
  if (typeof url !== "string") throw new Error("Only HTTP and HTTPS URLs can be opened.");
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Only HTTP and HTTPS URLs can be opened.");
  }
  return parsed.toString();
}

export function createBrowserLauncher({
  listBrowsers,
  spawn,
  openExternal,
}: BrowserLauncherDeps) {
  // The browser list is read only when needed: when a form lists the browsers,
  // or when a page opens in a chosen browser. Reading it means opening
  // browsers' "Local State" files and starting reg.exe, which antivirus
  // behavior detection treats as suspicious when an app does it unasked at
  // startup (issue #221). The list is kept until refresh() marks it out of date.
  let reading: Promise<InstalledBrowser[]> | null = null;
  // The last list that finished reading. Opening a page uses it when it has
  // the chosen browser, so a click does not wait on a new scan.
  let lastKnown: InstalledBrowser[] | null = null;
  let scans = 0;

  function scan() {
    const id = ++scans;
    const current = listBrowsers().catch(() => []);
    reading = current;
    void current.then((list) => {
      if (id === scans) lastKnown = list;
    });
    return current;
  }

  function browsers() {
    return reading ?? scan();
  }

  /** The chosen browser, or null when it or its profile is not installed. */
  function match(list: InstalledBrowser[], choice: BrowserChoice) {
    const browser = list.find((candidate) => candidate.id === choice.id);
    if (!browser) return null;
    const profileMissing =
      choice.profile !== undefined &&
      browser.profiles.length > 0 &&
      !browser.profiles.some((profile) => profile.id === choice.profile);
    return profileMissing ? null : browser;
  }

  /** Uses the last list, and waits for a newer one only when the last one lacks the choice. */
  async function findBrowser(choice: BrowserChoice) {
    return (lastKnown && match(lastKnown, choice)) ?? match(await browsers(), choice);
  }

  return {
    /** Installed browsers, without executable paths, for the renderer. */
    async list() {
      return (await browsers()).map(({ id, name, profiles }) => ({ id, name, profiles }));
    },

    /**
     * Opens `url` in the chosen browser and profile. Falls back to the system
     * default browser when the choice is empty or no longer installed.
     */
    async openUrl(url: unknown, choice: BrowserChoice | null): Promise<{ fallback: boolean }> {
      const target = parseWebUrl(url);
      if (!choice) {
        await openExternal(target);
        return { fallback: false };
      }

      const browser = await findBrowser(choice);
      if (!browser) {
        await openExternal(target);
        return { fallback: true };
      }

      try {
        const child = spawn(browser.executable, browserArguments(choice, target));
        child.once("error", () => {
          void openExternal(target);
        });
        child.unref();
        return { fallback: false };
      } catch {
        await openExternal(target);
        return { fallback: true };
      }
    },

    /**
     * Marks the browser list out of date, so a newly installed browser or
     * profile shows up. The list is read again the next time it is needed.
     */
    refresh() {
      reading = null;
    },
  };
}

export type BrowserLauncher = ReturnType<typeof createBrowserLauncher>;
