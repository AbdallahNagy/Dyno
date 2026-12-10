import { isEnvironmentId, isMetadataId, isOrgUrl, type OrgInfo } from '../bridge/protocol'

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

interface XrmGlobal {
  Page?: Partial<FormContext> | null
  Utility?: {
    getGlobalContext?(): XrmGlobalContext | null
    /** Resolves with the table's metadata. The client caches it, so this rarely reaches the server. */
    getEntityMetadata?(entityName: string, attributes?: string[]): PromiseLike<{ MetadataId?: unknown } | null>
  } | null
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

/** The table's metadata id from `Xrm.Utility.getEntityMetadata`, or null when it isn't available. */
export async function getTableMetadataId(win: Window, entityName: string): Promise<string | null> {
  try {
    const getEntityMetadata = (win as Window & { Xrm?: XrmGlobal }).Xrm?.Utility?.getEntityMetadata
    if (!getEntityMetadata) return null
    // No attributes: only the table's own metadata.
    const metadata = await getEntityMetadata(entityName, [])
    const id = typeof metadata?.MetadataId === 'string' ? metadata.MetadataId.replace(/^\{|\}$/g, '') : null
    return isMetadataId(id) ? id.toLowerCase() : null
  } catch {
    return null
  }
}

/** Identifies one form on one record, so the page script notices navigation. */
export function formKey(form: FormContext): string {
  let formId = ''
  try {
    formId = form.ui.formSelector?.getCurrentItem()?.getId() ?? ''
  } catch {
    // Some forms (quick create) have no form selector.
  }
  return `${form.data.entity.getEntityName()}|${form.data.entity.getId()}|${formId}`
}
