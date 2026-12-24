import { looseName } from "./connections.js";

/** The team's sandbox. Nobody's data lives there, so development builds let agents do anything in it. */
export const DEV_SANDBOX_CONNECTION = "PL400 · dev";

/**
 * Which connections a development build lets agents change, and delete from, without a dialog, so live checks run
 * unattended. DYNO_MCP_AUTO_ALLOW replaces the default with a comma-separated list of connection names; an empty
 * value makes every connection ask. There is no "all" value on purpose: saved connections include production and
 * client environments, and a call without a connection goes to whichever one is active.
 *
 * Packaged builds always ask, whatever the environment says.
 */
export function createDevAutoAllow({
  isPackaged,
  env = process.env,
}: {
  isPackaged: boolean;
  env?: NodeJS.ProcessEnv;
}): (connection: string) => boolean {
  if (isPackaged) return () => false;
  const names = new Set(
    (env.DYNO_MCP_AUTO_ALLOW ?? DEV_SANDBOX_CONNECTION).split(",").map(looseName).filter(Boolean),
  );
  return (connection) => names.has(looseName(connection));
}
