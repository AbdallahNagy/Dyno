import { isEnvironmentId, isOrgUrl, isViewType, normalizeViewId, type OrgInfo, type ViewType } from '../bridge/protocol'

/**
 * The small part of the Dynamics 365 client API (`Xrm`) the extension uses.
 * Methods that not every control type has are optional.
 */
export type RequiredLevel = 'none' | 'required' | 'recommended'

export interface XrmCollection<T> {
  get(): T[]
}

export interface XrmOption {
  text: string
  value: number
}

export interface XrmLookupValue {
  id?: string
  name?: string | null
  entityType?: string
}

export type XrmHandler = (context?: unknown) => void

export interface XrmAttribute {
  getName(): string
  getRequiredLevel?(): RequiredLevel
  setRequiredLevel?(level: RequiredLevel): void
  getAttributeType?(): string
  /** `date` or `datetime` for date columns, among others. */
  getFormat?(): string | null
  getValue?(): unknown
  /** The selected label (choice, yes/no) or labels (multi-select choice). */
  getText?(): string | string[] | null
  getOptions?(): XrmOption[]
  getIsDirty?(): boolean
  addOnChange?(handler: XrmHandler): void
  removeOnChange?(handler: XrmHandler): void
  controls?: XrmCollection<XrmControl>
}

export interface XrmControl {
  getName(): string
  getControlType?(): string
  getAttribute?(): XrmAttribute | null | undefined
  getLabel?(): string
  setLabel?(label: string): void
  getVisible?(): boolean
  setVisible?(visible: boolean): void
  getDisabled?(): boolean
  setDisabled?(disabled: boolean): void
  setFocus?(): void
  /** The section that holds the control. */
  getParent?(): XrmSection | null
}

export interface XrmSection {
  getName(): string
  getLabel(): string
  setLabel(label: string): void
  getVisible(): boolean
  setVisible(visible: boolean): void
  /** A section's tab. */
  getParent?(): XrmTab | null
}

export interface XrmTab extends XrmSection {
  sections: XrmCollection<XrmSection>
  /** Switches the form to this tab. */
  setFocus?(): void
}

export interface FormContext {
  data: {
    entity: {
      getEntityName(): string
      getId(): string
      attributes: XrmCollection<XrmAttribute>
    }
  }
  ui: {
    controls: XrmCollection<XrmControl>
    tabs: XrmCollection<XrmTab>
    formSelector?: { getCurrentItem(): { getId(): string } | null }
  }
}

interface XrmGlobalContext {
  getClientUrl?(): string
  /** Not in the documented typings, but set on every online org. Holds the Power Platform environment id. */
  organizationSettings?: { bapEnvironmentId?: unknown } | null
}

interface XrmPageContext {
  input?: {
    pageType?: unknown
    entityName?: unknown
    viewId?: unknown
    viewType?: unknown
  } | null
}

interface XrmGlobal {
  Page?: Partial<FormContext> | null
  Utility?: {
    getGlobalContext?(): XrmGlobalContext | null
    getPageContext?(): XrmPageContext | null
  } | null
}

export interface DetectedView {
  entityName: string
  viewId: string
  viewType: ViewType
}

/**
 * Calls an `Xrm` method and returns undefined if it is missing or throws.
 * Dynamics 365 throws from controls that aren't ready, for example a quick
 * view form whose metadata hasn't loaded (SUBFORM_METADATA_NOT_LOADED), so
 * every per-control call must go through this.
 */
export function read<T>(run: () => T): T | undefined {
  try {
    return run()
  } catch {
    return undefined
  }
}

/**
 * The form open in the page, or null. `Xrm.Page` is deprecated but it is the
 * only way to reach the form context from outside a form event handler.
 */
export function getFormContext(win: Window = window): FormContext | null {
  try {
    const page = (win as Window & { Xrm?: XrmGlobal }).Xrm?.Page
    if (!page?.data?.entity || !page.ui?.controls || !page.ui.tabs) return null
    return page as FormContext
  } catch {
    return null
  }
}

/**
 * The org from `Xrm.Utility.getGlobalContext()`: its URL, and the environment id
 * the maker portal needs. Null when the page has no global context or an unusable URL.
 */
export function getOrgInfo(win: Window = window): OrgInfo | null {
  try {
    const context = (win as Window & { Xrm?: XrmGlobal }).Xrm?.Utility?.getGlobalContext?.()
    const raw = context?.getClientUrl?.()
    if (typeof raw !== 'string') return null
    const url = raw.replace(/\/+$/, '')
    if (!isOrgUrl(url)) return null
    const environmentId = context?.organizationSettings?.bapEnvironmentId
    return { url, environmentId: isEnvironmentId(environmentId) ? environmentId : null }
  } catch {
    return null
  }
}

function viewTypeFromContext(value: unknown): ViewType | null {
  if (isViewType(value)) return value
  if (value === 1039 || value === '1039') return 'savedquery'
  if (value === 4230 || value === '4230') return 'userquery'
  return null
}

/**
 * The view from `Xrm.Utility.getPageContext().input`. Null when the page isn't
 * a grid view, the API is missing, or the id isn't a GUID.
 */
export function getViewFromPageContext(win: Window = window): DetectedView | null {
  try {
    const input = (win as Window & { Xrm?: XrmGlobal }).Xrm?.Utility?.getPageContext?.()?.input
    if (!input || input.pageType !== 'entitylist') return null
    if (typeof input.entityName !== 'string' || !input.entityName) return null
    const viewId = normalizeViewId(input.viewId)
    const viewType = viewTypeFromContext(input.viewType)
    if (!viewId || !viewType) return null
    return { entityName: input.entityName, viewId, viewType }
  } catch {
    return null
  }
}

/** Identifies one form on one record, so the page script notices navigation. */
export function formKey(form: FormContext): string {
  // Some forms (quick create) have no form selector.
  const formId = read(() => form.ui.formSelector?.getCurrentItem()?.getId()) ?? ''
  return `${read(() => form.data.entity.getEntityName()) ?? ''}|${read(() => form.data.entity.getId()) ?? ''}|${formId}`
}
