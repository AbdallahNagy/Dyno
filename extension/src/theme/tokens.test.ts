import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tokens } from './tokens'

// The first @theme block in the desktop theme holds the dark (default) values.
function desktopDarkTokens(): Record<string, string> {
  const css = readFileSync(join(__dirname, '../../../desktop/src/ui/styles/theme.css'), 'utf8')
  const start = css.indexOf('@theme')
  const block = css.slice(start, css.indexOf('\n}', start))
  const values: Record<string, string> = {}
  for (const match of block.matchAll(/--color-([a-z-]+):\s*([^;]+);/g)) {
    values[match[1]] = match[2].trim()
  }
  return values
}

describe('tokens', () => {
  it('match the desktop dark theme', () => {
    const desktop = desktopDarkTokens()
    for (const [name, value] of Object.entries(tokens)) {
      expect(desktop[name], `--color-${name}`).toBe(value)
    }
  })
})
