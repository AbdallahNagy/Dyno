import type { FormContext, RequiredLevel, XrmAttribute, XrmControl, XrmSection, XrmTab } from '../page/xrm'

const collection = <T>(items: T[]) => ({ get: () => items })

export interface FakeControl extends XrmControl {
  label: string
  visible: boolean
  disabled: boolean
}

export function fakeAttribute(name: string, level: RequiredLevel = 'none'): XrmAttribute & { level: RequiredLevel } {
  const attribute = {
    level,
    getName: () => name,
    getRequiredLevel: () => attribute.level,
    setRequiredLevel: (next: RequiredLevel) => void (attribute.level = next),
  }
  return attribute
}

export function fakeControl(
  name: string,
  options: { label?: string; attribute?: XrmAttribute; visible?: boolean; disabled?: boolean } = {},
): FakeControl {
  const control: FakeControl = {
    label: options.label ?? name,
    visible: options.visible ?? true,
    disabled: options.disabled ?? false,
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

export type FakeSection = XrmSection & { label: string; visible: boolean }
export type FakeTab = XrmTab & { label: string; visible: boolean }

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
  return Object.assign(fakeSection(name, label, visible), { sections: collection(sections) }) as FakeTab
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
