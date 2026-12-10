/**
 * Messages between the page-world script (which can reach `Xrm`) and the
 * content script (which renders the pill bar). Both share the page's window,
 * so they talk through window.postMessage. Every message carries SOURCE and a
 * direction, and receivers validate the shape before acting on it.
 */
export const SOURCE = 'dyno-lens'

/** The org the page belongs to, from `Xrm.Utility.getGlobalContext()`. */
export interface OrgInfo {
  /** `getClientUrl()`, for example `https://contoso.crm.dynamics.com`. Always https. */
  url: string
  /** The Power Platform environment id, or null when the page doesn't expose one (on-premises). */
  environmentId: string | null
}

export interface FormInfo {
  entityName: string
  /** Null when the global context isn't available. */
  org: OrgInfo | null
  /** The table's metadata id, for the maker portal link. Looked up when the Open menu first opens. */
  tableId: string | null
  /** Where that lookup is. */
  tableLookup: TableLookup
}

export type TableLookup = 'idle' | 'loading' | 'done' | 'failed'
const TABLE_LOOKUPS: readonly string[] = ['idle', 'loading', 'done', 'failed']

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
  /** Looks up the open table's metadata id for the maker portal link, once per form. */
  | { type: 'find-table-id' }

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
    case 'find-table-id':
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

const GUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const ENVIRONMENT_ID = new RegExp(`^(Default-)?${GUID}$`, 'i')
const METADATA_ID = new RegExp(`^${GUID}$`, 'i')

/** A metadata id: a bare GUID. */
export function isMetadataId(value: unknown): value is string {
  return typeof value === 'string' && METADATA_ID.test(value)
}

/** An https URL without credentials, query or fragment. */
export function isOrgUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
  } catch {
    return false
  }
}

/** A Power Platform environment id: a GUID, or `Default-<tenant GUID>` for a tenant's default environment. */
export function isEnvironmentId(value: unknown): value is string {
  return typeof value === 'string' && ENVIRONMENT_ID.test(value)
}

function isOrgInfo(value: unknown): value is OrgInfo {
  return isRecord(value) && isOrgUrl(value.url) && (value.environmentId === null || isEnvironmentId(value.environmentId))
}

function isFormInfo(value: unknown): value is FormInfo {
  return (
    isRecord(value) &&
    typeof value.entityName === 'string' &&
    (value.org === null || isOrgInfo(value.org)) &&
    (value.tableId === null || isMetadataId(value.tableId)) &&
    typeof value.tableLookup === 'string' &&
    TABLE_LOOKUPS.includes(value.tableLookup)
  )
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
