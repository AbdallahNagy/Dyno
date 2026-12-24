import type { FormContext, RequiredLevel, XrmAttribute, XrmControl, XrmHandler, XrmOption, XrmSection, XrmTab } from '../page/xrm'

const collection = <T>(items: T[]) => ({ get: () => items })

export interface FakeControl extends XrmControl {
  label: string
  visible: boolean
  disabled: boolean
  focused: number
}

export interface FakeAttributeOptions {
  type?: string
  value?: unknown
  format?: string
  options?: XrmOption[]
  /** Overrides getText. By default it returns the selected option labels, like Dynamics 365. */
  text?: string | string[] | null
}

export interface FakeAttribute extends XrmAttribute {
  level: RequiredLevel
  value: unknown
  dirty: boolean
  handlers: Set<XrmHandler>
  /** Sets the value the way a user edit does: marks it dirty and runs the OnChange handlers. */
  setValue(value: unknown): void
}

export function fakeAttribute(name: string, level: RequiredLevel = 'none', options: FakeAttributeOptions = {}): FakeAttribute {
  const type = options.type ?? 'string'
  const optionLabels = (): string[] => {
    const values = Array.isArray(attribute.value) ? attribute.value : [attribute.value]
    return values.flatMap((value) => options.options?.find((option) => option.value === value)?.text ?? [])
  }
  const attribute: FakeAttribute = {
    level,
    value: options.value ?? null,
    dirty: false,
    handlers: new Set(),
    getName: () => name,
    getRequiredLevel: () => attribute.level,
    setRequiredLevel: (next: RequiredLevel) => void (attribute.level = next),
    getAttributeType: () => type,
    getFormat: () => options.format ?? null,
    getValue: () => attribute.value,
    getText: () => {
      if (options.text !== undefined) return options.text
      if (type === 'multiselectoptionset') return optionLabels()
      return optionLabels()[0] ?? null
    },
    getIsDirty: () => attribute.dirty,
    addOnChange: (handler) => void attribute.handlers.add(handler),
    removeOnChange: (handler) => void attribute.handlers.delete(handler),
    setValue: (value) => {
      attribute.value = value
      attribute.dirty = true
      attribute.handlers.forEach((handler) => handler())
    },
  }
  if (options.options) attribute.getOptions = () => options.options!
  return attribute
}

export function fakeControl(
  name: string,
  options: { label?: string; attribute?: XrmAttribute; visible?: boolean; disabled?: boolean; section?: XrmSection } = {},
): FakeControl {
  const control: FakeControl = {
    label: options.label ?? name,
    visible: options.visible ?? true,
    disabled: options.disabled ?? false,
    focused: 0,
    setFocus: () => void control.focused++,
    getParent: () => options.section ?? null,
    getName: () => name,
    getAttribute: () => options.attribute ?? null,
    getLabel: () => control.label,
    setLabel: (label) => void (control.label = label),
    getVisible: () => control.visible,
    setVisible: (visible) => void (control.visible = visible),
    getDisabled: () => control.disabled,
    setDisabled: (disabled) => void (control.disabled = disabled),
  }
  return control
}

/**
 * A control that throws from every method, like a quick view form in Dynamics
 * 365 before its metadata loads (SUBFORM_METADATA_NOT_LOADED).
 */
export function throwingControl(error = 'SUBFORM_METADATA_NOT_LOADED'): XrmControl {
  const fail = () => {
    throw new Error(error)
  }
  return {
    getName: fail,
    getAttribute: fail,
    getLabel: fail,
    setLabel: fail,
    getVisible: fail,
    setVisible: fail,
    getDisabled: fail,
    setDisabled: fail,
  }
}

export type FakeSection = XrmSection & { label: string; visible: boolean }
export type FakeTab = XrmTab & { label: string; visible: boolean; focused: number }

export function fakeSection(name: string, label = name, visible = true): FakeSection {
  const section: FakeSection = {
    label,
    visible,
    getName: () => name,
    getLabel: () => section.label,
    setLabel: (next) => void (section.label = next),
    getVisible: () => section.visible,
    setVisible: (next) => void (section.visible = next),
  }
  return section
}

export function fakeTab(name: string, sections: FakeSection[], label = name, visible = true): FakeTab {
  const tab = Object.assign(fakeSection(name, label, visible), {
    sections: collection(sections),
    focused: 0,
    setFocus: () => void tab.focused++,
  }) as FakeTab
  for (const section of sections) section.getParent = () => tab
  return tab
}

export function fakeForm(parts: {
  entityName?: string
  id?: string
  controls?: XrmControl[]
  tabs?: XrmTab[]
  attributes?: XrmAttribute[]
}): FormContext {
  return {
    data: {
      entity: {
        getEntityName: () => parts.entityName ?? 'account',
        getId: () => parts.id ?? '{00000000-0000-0000-0000-000000000001}',
        attributes: collection(parts.attributes ?? []),
      },
    },
    ui: {
      controls: collection(parts.controls ?? []),
      tabs: collection(parts.tabs ?? []),
    },
  }
}

/** A window whose `Xrm.Utility.getPageContext()` reports this page, like a Dynamics 365 page. */
export function fakePageContextWindow(
  input: { pageType?: unknown; entityName?: unknown; viewId?: unknown; viewType?: unknown } | null = null,
  options: { throws?: boolean } = {},
): Window {
  const getPageContext = () => {
    if (options.throws) throw new Error('Page context is not ready.')
    return input ? { input } : null
  }
  return { Xrm: { Utility: { getPageContext } } } as unknown as Window
}

/** A window whose `Xrm.Utility.getGlobalContext()` reports this org, like a Dynamics 365 page. */
export function fakeOrgWindow(org: { clientUrl?: unknown; environmentId?: unknown; throws?: boolean } = {}): Window {
  const getGlobalContext = () => {
    if (org.throws) throw new Error('Global context is not ready.')
    return {
      getClientUrl: () => org.clientUrl ?? 'https://contoso.crm.dynamics.com',
      organizationSettings: { bapEnvironmentId: org.environmentId },
    }
  }
  return { Xrm: { Utility: { getGlobalContext } } } as unknown as Window
}
