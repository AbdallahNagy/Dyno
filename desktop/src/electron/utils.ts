export function isDev(): boolean {
  return process.env.NODE_ENV === 'development';
}

/**
 * The Vite dev server the dev window loads. DYNO_DEV_PORT moves it off 5123 so a second worktree's dev Dyno can run
 * beside the first (scripts/live/dyno-dev.mjs); vite.config.ts reads the same variable.
 */
export function devServerUrl(env: NodeJS.ProcessEnv = process.env): string {
  const port = Number(env.DYNO_DEV_PORT);
  return `http://localhost:${Number.isInteger(port) && port > 0 && port < 65536 ? port : 5123}`;
}
