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
  /** How many fields on the form have unsaved changes (`getIsDirty`). */
  dirtyCount: number
  /** The last error from a toggle, if it failed. */
  error: string | null
}

/** One option of a choice or yes/no column. */
export interface FieldOption {
  value: number
  label: string
}

/**
 * One field for the Fields popover. `value` is already formatted for display
 * and cut to MAX_VALUE_LENGTH. `options` and `selected` are sent only for the
 * expanded field, to keep the messages small.
 */
export interface FieldInfo {
  /** Logical name of the column. */
  name: string
  /** Display name, from the field's label on the form. */
  label: string
  /** `Xrm` attribute type, for example `string`, `optionset` or `lookup`. */
  type: string
  value: string
  dirty: boolean
  /** False when the column has no control on the form to scroll to. */
  onForm: boolean
  options?: FieldOption[]
  selected?: number[]
}

export const MAX_VALUE_LENGTH = 200

/** Attribute types whose options the popover can list. */
export const CHOICE_TYPES: readonly string[] = ['optionset', 'multiselectoptionset', 'boolean']

export const initialState: LensState = {
  form: null,
  names: false,
  godMode: false,
  godModeChanges: 0,
  dirtyCount: 0,
  error: null,
}

export type PageCommand =
  | { type: 'hello' }
  | { type: 'set-names'; on: boolean }
  | { type: 'set-god-mode'; on: boolean }
  /**
   * Opens or closes the field list. While it is open the page script sends
   * `fields` messages. `changedOnly` also puts a dot on each changed field on
   * the form. `expanded` is the field whose options to include.
   */
  | { type: 'set-fields'; open: boolean; changedOnly: boolean; expanded: string | null }
  /** Scrolls the form to a field and focuses it. */
  | { type: 'focus-field'; name: string }

export type ToPage = { source: typeof SOURCE; dir: 'to-page' } & PageCommand
export type ContentMessage = { type: 'state'; state: LensState } | { type: 'fields'; fields: FieldInfo[] }
export type ToContent = { source: typeof SOURCE; dir: 'to-content' } & ContentMessage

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
    case 'set-fields':
      return (
        typeof value.open === 'boolean' &&
        typeof value.changedOnly === 'boolean' &&
        (value.expanded === null || typeof value.expanded === 'string')
      )
    case 'focus-field':
      return typeof value.name === 'string' && value.name.length > 0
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
    typeof value.dirtyCount === 'number' &&
    (value.error === null || typeof value.error === 'string')
  )
}

function isFieldOption(value: unknown): value is FieldOption {
  return isRecord(value) && typeof value.value === 'number' && typeof value.label === 'string'
}

export function isFieldInfo(value: unknown): value is FieldInfo {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.label === 'string' &&
    typeof value.type === 'string' &&
    typeof value.value === 'string' &&
    typeof value.dirty === 'boolean' &&
    typeof value.onForm === 'boolean' &&
    (value.options === undefined || (Array.isArray(value.options) && value.options.every(isFieldOption))) &&
    (value.selected === undefined || (Array.isArray(value.selected) && value.selected.every((v) => typeof v === 'number')))
  )
}

export function isToContent(value: unknown): value is ToContent {
  if (!isRecord(value) || value.source !== SOURCE || value.dir !== 'to-content') return false
  switch (value.type) {
    case 'state':
      return isLensState(value.state)
    case 'fields':
      return Array.isArray(value.fields) && value.fields.every(isFieldInfo)
    default:
      return false
  }
}

export function toPage(command: PageCommand): ToPage {
  return { source: SOURCE, dir: 'to-page', ...command }
}

export function toContent(message: ContentMessage): ToContent {
  return { source: SOURCE, dir: 'to-content', ...message }
}
