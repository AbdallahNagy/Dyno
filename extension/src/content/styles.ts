import { tokenDeclarations } from '../theme/tokens'

/** Styles for the shadow root. Dynamics 365 styles can't reach in, and these can't leak out. */
export const pillStyles = `
:host {
  all: initial;
  ${tokenDeclarations()}
  --font-sans: "IBM Plex Sans", "Segoe UI", system-ui, sans-serif;
}
.dock {
  position: fixed;
  z-index: 2147483000;
  display: flex;
  align-items: center;
  gap: 6px;
  font: 12px/1.2 var(--font-sans);
  touch-action: none;
  user-select: none;
}
.dock[data-animate] { transition: left 160ms ease-out, top 160ms ease-out; }
/* The error sits on the side away from the edge. */
.dock[data-edge="bottom"] { flex-direction: column; }
.dock[data-edge="top"] { flex-direction: column-reverse; }
.dock[data-edge="left"] { flex-direction: row-reverse; }
.dock[data-edge="right"] { flex-direction: row; }
.dock[data-dragging] { cursor: grabbing; }
.dock[data-dragging] .pill { box-shadow: 0 14px 32px color-mix(in srgb, var(--color-canvas) 55%, transparent); }
@media (prefers-reduced-motion: reduce) { .dock[data-animate] { transition: none; } }

.pill {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 4px;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: 999px;
  box-shadow: 0 8px 24px color-mix(in srgb, var(--color-canvas) 45%, transparent);
  color: var(--color-fg);
  white-space: nowrap;
  cursor: grab;
}
.dock[data-edge="left"] .pill,
.dock[data-edge="right"] .pill { flex-direction: column; border-radius: 18px; }

.handle {
  all: unset;
  box-sizing: border-box;
  display: grid;
  place-items: center;
  width: 28px;
  height: 26px;
  border-radius: 999px;
  cursor: grab;
}
.dock[data-dragging] .handle { cursor: grabbing; }
.handle:hover { background: var(--color-hover); }
.handle:focus-visible { outline: 2px solid var(--color-accent-text); outline-offset: 1px; }

.toggle {
  all: unset;
  box-sizing: border-box;
  padding: 6px 12px;
  border-radius: 999px;
  cursor: pointer;
  color: var(--color-fg);
  text-align: center;
}
.dock[data-edge="left"] .toggle,
.dock[data-edge="right"] .toggle { width: 100%; }
.toggle:hover { background: var(--color-hover); color: var(--color-fg-strong); }
.toggle:focus-visible { outline: 2px solid var(--color-accent-text); outline-offset: 1px; }
.toggle[aria-pressed="true"] { background: var(--color-accent); color: var(--color-accent-fg); }
.toggle[aria-pressed="true"]:hover { background: var(--color-accent-hover); }

.error {
  max-width: 320px;
  padding: 6px 12px;
  border-radius: 8px;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  color: var(--color-danger);
  white-space: normal;
}
`
