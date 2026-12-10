/**
 * Messages between the page-world script (which can reach `Xrm`) and the
 * content script (which renders the pill bar). Both share the page's window,
 * so they talk through window.postMessage. Every message carries SOURCE and a
 * direction, and receivers validate the shape before acting on it.
 */
export const SOURCE = 'dyno-lens'

export interface FormInfo {
  entityName: string
}

export interface LensState {
  /** The open form, or null when the page has no form. */
  form: FormInfo | null
  names: boolean
  godMode: boolean
  /** How many things god mode changed (controls, tabs, sections, required levels). */
  godModeChanges: number
  /** The last error from a toggle, if it failed. */
  error: string | null
}

export const initialState: LensState = {
  form: null,
  names: false,
  godMode: false,
  godModeChanges: 0,
  error: null,
}

export type PageCommand =
  | { type: 'hello' }
  | { type: 'set-names'; on: boolean }
  | { type: 'set-god-mode'; on: boolean }

export type ToPage = { source: typeof SOURCE; dir: 'to-page' } & PageCommand
export type ToContent = { source: typeof SOURCE; dir: 'to-content'; type: 'state'; state: LensState }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function isToPage(value: unknown): value is ToPage {
  if (!isRecord(value) || value.source !== SOURCE || value.dir !== 'to-page') return false
  switch (value.type) {
    case 'hello':
      return true
    case 'set-names':
    case 'set-god-mode':
      return typeof value.on === 'boolean'
    default:
      return false
  }
}

function isFormInfo(value: unknown): value is FormInfo {
  return isRecord(value) && typeof value.entityName === 'string'
}

export function isLensState(value: unknown): value is LensState {
  return (
    isRecord(value) &&
    (value.form === null || isFormInfo(value.form)) &&
    typeof value.names === 'boolean' &&
    typeof value.godMode === 'boolean' &&
    typeof value.godModeChanges === 'number' &&
    (value.error === null || typeof value.error === 'string')
  )
}

export function isToContent(value: unknown): value is ToContent {
  return (
    isRecord(value) &&
    value.source === SOURCE &&
    value.dir === 'to-content' &&
    value.type === 'state' &&
    isLensState(value.state)
  )
}

export function toPage(command: PageCommand): ToPage {
  return { source: SOURCE, dir: 'to-page', ...command }
}

export function toContent(state: LensState): ToContent {
  return { source: SOURCE, dir: 'to-content', type: 'state', state }
}
