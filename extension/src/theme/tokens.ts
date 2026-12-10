/**
 * Dyno color tokens used by the extension.
 *
 * These mirror the dark theme in desktop/src/ui/styles/theme.css so the pill bar
 * looks like Dyno desktop. tokens.test.ts fails if they drift apart.
 * Keys are the desktop token names without the `--color-` prefix.
 */
export const tokens = {
  canvas: '#14171c',
  surface: '#1b1f26',
  raised: '#232832',
  hover: '#2a303a',
  line: '#2e3540',
  'line-strong': '#3d4654',
  'fg-strong': '#f3f5f8',
  fg: '#d3d8df',
  'fg-muted': '#8b94a3',
  accent: '#0078d4',
  'accent-hover': '#026ec1',
  'accent-fg': '#ffffff',
  'accent-text': '#4daafc',
  'brand-ring': '#f3f4ec',
  danger: '#f0846f',
} as const

export type TokenName = keyof typeof tokens

/** CSS custom properties for a shadow root host, e.g. `--color-accent: #0078d4;`. */
export function tokenDeclarations(): string {
  return Object.entries(tokens)
    .map(([name, value]) => `--color-${name}: ${value};`)
    .join('\n')
}
