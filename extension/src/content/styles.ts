import { tokenDeclarations } from '../theme/tokens'

/** Styles for the shadow root. Dynamics 365 styles can't reach in, and these can't leak out. */
export const pillStyles = `
:host {
  all: initial;
  ${tokenDeclarations()}
  --font-sans: "IBM Plex Sans", "Segoe UI", system-ui, sans-serif;
  --font-mono: "IBM Plex Mono", "Cascadia Mono", Consolas, monospace;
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

.divider {
  flex: none;
  width: 1px;
  height: 16px;
  margin: 0 4px;
  background: var(--color-line-strong);
}
.dock[data-edge="left"] .divider,
.dock[data-edge="right"] .divider { width: 16px; height: 1px; margin: 4px 0; }

.count {
  display: inline-block;
  min-width: 16px;
  margin-left: 6px;
  padding: 1px 5px;
  box-sizing: border-box;
  border-radius: 999px;
  background: var(--color-accent);
  color: var(--color-accent-fg);
  font-size: 11px;
  line-height: 14px;
  text-align: center;
}
.toggle[aria-expanded="true"] { background: var(--color-raised); color: var(--color-fg-strong); }

/* Open button and menu. The menu is fixed, like the Fields popover. */
.arrow { margin-left: 4px; color: var(--color-fg-muted); }
.toggle:hover .arrow,
.toggle[aria-expanded="true"] .arrow { color: inherit; }
.menu {
  position: fixed;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  padding: 4px;
  gap: 2px;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: 12px;
  box-shadow: 0 14px 36px color-mix(in srgb, var(--color-canvas) 55%, transparent);
  font: 12px/1.35 var(--font-sans);
  cursor: auto;
  overflow-y: auto;
}
.menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 8px;
  color: var(--color-fg);
  text-decoration: none;
  cursor: pointer;
  outline: none;
}
.menu-item:hover,
.menu-item:focus-visible,
.menu-item:focus { background: var(--color-hover); }
.menu-item:focus-visible { box-shadow: inset 0 0 0 2px var(--color-accent-text); }
.menu-item[aria-disabled="true"] { cursor: default; }
.menu-item[aria-disabled="true"] .menu-title { color: var(--color-fg-muted); }
.menu-text { display: flex; flex: 1; flex-direction: column; gap: 1px; min-width: 0; }
.menu-title { color: var(--color-fg-strong); font-weight: 500; }
.menu-detail { color: var(--color-fg-muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.menu-icon { flex: none; color: var(--color-fg-muted); }
.menu-separator { height: 1px; margin: 2px 6px; background: var(--color-line); }

/* Fields popover. Fixed, so it doesn't change the dock's size. */
.popover {
  position: fixed;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  padding: 10px;
  gap: 8px;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: 14px;
  box-shadow: 0 14px 36px color-mix(in srgb, var(--color-canvas) 55%, transparent);
  color: var(--color-fg);
  font: 12px/1.35 var(--font-sans);
  user-select: text;
  cursor: auto;
  overflow: hidden;
}
.popover-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-left: 4px; }
.popover-title { margin: 0; font-size: 13px; font-weight: 600; color: var(--color-fg-strong); }

.segmented {
  display: flex;
  gap: 2px;
  padding: 2px;
  border-radius: 999px;
  background: var(--color-canvas);
}
.segmented button {
  all: unset;
  padding: 3px 10px;
  border-radius: 999px;
  cursor: pointer;
  color: var(--color-fg-muted);
}
.segmented button:hover { color: var(--color-fg-strong); }
.segmented button[aria-pressed="true"] { background: var(--color-raised); color: var(--color-fg-strong); }
.segmented button:focus-visible { outline: 2px solid var(--color-accent-text); outline-offset: 1px; }

.search {
  all: unset;
  box-sizing: border-box;
  width: 100%;
  padding: 7px 12px;
  border-radius: 999px;
  background: var(--color-canvas);
  border: 1px solid var(--color-line);
  color: var(--color-fg-strong);
}
.search::placeholder { color: var(--color-fg-muted); }
.search:focus-visible { border-color: var(--color-accent-text); }

.summary { margin: 0; padding: 0 4px; color: var(--color-fg-muted); font-size: 11px; }

.fields {
  flex: 1 1 auto;
  min-height: 0;
  margin: 0 -4px;
  padding: 0;
  list-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--color-line-strong) transparent;
}
.field-row { display: flex; align-items: stretch; gap: 2px; }
.field-main {
  all: unset;
  box-sizing: border-box;
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 6px 8px;
  border-radius: 8px;
  cursor: pointer;
}
.field-main:hover { background: var(--color-hover); }
.field-main:focus-visible { outline: 2px solid var(--color-accent-text); outline-offset: -2px; }
.field-main[aria-disabled="true"] { cursor: default; }
.field-line { display: flex; align-items: baseline; gap: 12px; min-width: 0; }
.field-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-fg-strong);
}
.field-value {
  flex: 0 1 auto;
  max-width: 55%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-fg);
}
.field-value.empty { color: var(--color-fg-muted); font-style: italic; }
.field-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 11px/1.3 var(--font-mono);
  color: var(--color-accent-text);
}
.dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 6px;
  border-radius: 50%;
  background: var(--color-accent-text);
  vertical-align: middle;
}
mark { background: color-mix(in srgb, var(--color-accent) 40%, transparent); color: inherit; border-radius: 2px; }

.expand {
  all: unset;
  flex: none;
  display: grid;
  place-items: center;
  width: 26px;
  border-radius: 8px;
  cursor: pointer;
  color: var(--color-fg-muted);
}
.expand:hover { background: var(--color-hover); color: var(--color-fg-strong); }
.expand:focus-visible { outline: 2px solid var(--color-accent-text); outline-offset: -2px; }
.expand svg { transition: transform 120ms ease-out; }
.expand[aria-expanded="true"] svg { transform: rotate(90deg); }
@media (prefers-reduced-motion: reduce) { .expand svg { transition: none; } }

.options {
  margin: 2px 8px 6px 16px;
  padding: 4px 0 4px 10px;
  list-style: none;
  border-left: 1px solid var(--color-line-strong);
}
.option { display: flex; justify-content: space-between; gap: 12px; padding: 2px 6px; border-radius: 6px; }
.option.muted { color: var(--color-fg-muted); }
.option-value { font: 11px/1.4 var(--font-mono); color: var(--color-fg-muted); }
.option[aria-current="true"] { background: color-mix(in srgb, var(--color-accent) 22%, transparent); color: var(--color-fg-strong); }
.option[aria-current="true"] .option-value { color: var(--color-accent-text); }
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
`
