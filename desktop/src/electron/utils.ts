export function isDev(): boolean {
  return process.env.NODE_ENV === 'development';
}

/**
 * The Vite dev server port. DYNO_DEV_PORT moves it off 5123 so a second worktree's dev Dyno can run beside the first
 * (scripts/live/dyno-dev.mjs). vite.config.ts and devServerUrl both use this, so they always agree.
 */
export function devServerPort(env: NodeJS.ProcessEnv = process.env): number {
  const port = Number(env.DYNO_DEV_PORT);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : 5123;
}

/** The Vite dev server the dev window loads. */
export function devServerUrl(env: NodeJS.ProcessEnv = process.env): string {
  return `http://localhost:${devServerPort(env)}`;
}
