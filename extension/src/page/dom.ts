/**
 * UNSUPPORTED: everything in this file reads or changes the Dynamics 365 page
 * DOM, which Microsoft doesn't document and can change in any release. Keep
 * all DOM work here so it is easy to find and fix. Callers must cope with
 * every function finding nothing.
 *
 * Selectors (model-driven apps, Unified Interface):
 *   field:   [data-id="<control>-FieldSectionItemContainer"], label inside it
 *   tab:     li[data-id="tablist-<tab>"]
 *   section: section[data-id="<section>"], its first heading
 */
import { normalizeViewId, type ViewType } from '../bridge/protocol'
import { tokens } from '../theme/tokens'

const BADGE_ATTR = 'data-dyno-lens-name'
const DOT_ATTR = 'data-dyno-lens-dot'

export type Target = { kind: 'field' | 'tab' | 'section'; name: string }

export interface PageDom {
  /** Adds a logical-name badge to the target's label. Returns false if the label isn't in the page. */
  addBadge(target: Target, logicalName: string): boolean
  removeBadges(): void
  /** Puts a dot before a field's label to show it changed. Returns false if the label isn't in the page. */
  addDot(controlName: string): boolean
  removeDots(): void
  /** Scrolls a field into the middle of the window. Returns false if it isn't in the page. */
  scrollToField(controlName: string): boolean
}

function escapeAttr(value: string): string {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : value.replace(/["\\]/g, '\\$&')
}

function findContainer(doc: Document, target: Target): HTMLElement | null {
  const name = escapeAttr(target.name)
  switch (target.kind) {
    case 'field':
      return doc.querySelector<HTMLElement>(`[data-id="${name}-FieldSectionItemContainer"]`)
    case 'tab':
      return doc.querySelector<HTMLElement>(`li[data-id="tablist-${name}"]`)
    case 'section':
      return doc.querySelector<HTMLElement>(`section[data-id="${name}"]`)
  }
}

function findLabel(container: HTMLElement, kind: Target['kind']): HTMLElement | null {
  switch (kind) {
    case 'field':
      return container.querySelector<HTMLElement>('label')
    case 'tab':
      return container
    case 'section':
      return container.querySelector<HTMLElement>('h2, h3, [role="heading"]')
  }
}

function createBadge(doc: Document, logicalName: string): HTMLElement {
  const badge = doc.createElement('span')
  badge.setAttribute(BADGE_ATTR, logicalName)
  badge.textContent = logicalName
  badge.title = 'Copy logical name'
  Object.assign(badge.style, {
    display: 'block',
    font: '500 10px/1.3 "IBM Plex Mono", "Cascadia Mono", Consolas, monospace',
    color: tokens.accent,
    cursor: 'copy',
    whiteSpace: 'nowrap',
    userSelect: 'all',
  } satisfies Partial<CSSStyleDeclaration>)
  badge.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    void navigator.clipboard?.writeText(logicalName).then(() => {
      badge.textContent = 'Copied'
      setTimeout(() => (badge.textContent = logicalName), 900)
    })
  })
  return badge
}

function createDot(doc: Document): HTMLElement {
  const dot = doc.createElement('span')
  dot.setAttribute(DOT_ATTR, '')
  dot.setAttribute('role', 'img')
  dot.setAttribute('aria-label', 'Changed')
  dot.title = 'Changed (Dyno Lens)'
  Object.assign(dot.style, {
    display: 'inline-block',
    width: '6px',
    height: '6px',
    marginRight: '6px',
    borderRadius: '50%',
    background: tokens['accent-text'],
    verticalAlign: 'middle',
  } satisfies Partial<CSSStyleDeclaration>)
  return dot
}

export interface DetectedView {
  entityName: string
  viewId: string
  viewType: ViewType
}

const VIEW_TYPES_BY_CODE: Record<string, ViewType> = { '1039': 'savedquery', '4230': 'userquery' }

/**
 * The view named by the page URL (`pagetype=entitylist`). The URL updates when
 * the user switches views. Null when this isn't a grid view, or the id isn't a GUID.
 */
export function readViewFromLocation(win: Window = window): DetectedView | null {
  try {
    const params = new URLSearchParams(win.location.search)
    if (params.get('pagetype') !== 'entitylist') return null
    const entityName = params.get('etn')
    const viewId = normalizeViewId(params.get('viewid'))
    const viewType = VIEW_TYPES_BY_CODE[params.get('viewtype') ?? '']
    if (!entityName || !viewId || !viewType) return null
    return { entityName, viewId, viewType }
  } catch {
    return null
  }
}

export function createPageDom(doc: Document = document): PageDom {
  return {
    addBadge(target, logicalName) {
      const container = findContainer(doc, target)
      const label = container && findLabel(container, target.kind)
      if (!label) return false
      if (label.querySelector(`[${BADGE_ATTR}]`)) return true
      label.appendChild(createBadge(doc, logicalName))
      return true
    },
    removeBadges() {
      doc.querySelectorAll(`[${BADGE_ATTR}]`).forEach((badge) => badge.remove())
    },
    addDot(controlName) {
      const container = findContainer(doc, { kind: 'field', name: controlName })
      const label = container && findLabel(container, 'field')
      if (!label) return false
      if (!label.querySelector(`[${DOT_ATTR}]`)) label.prepend(createDot(doc))
      return true
    },
    removeDots() {
      doc.querySelectorAll(`[${DOT_ATTR}]`).forEach((dot) => dot.remove())
    },
    scrollToField(controlName) {
      const container = findContainer(doc, { kind: 'field', name: controlName })
      if (!container) return false
      container.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
      return true
    },
  }
}
