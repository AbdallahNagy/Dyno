import { CHOICE_TYPES, MAX_VALUE_LENGTH, type FieldInfo, type FieldOption } from '../bridge/protocol'
import type { PageDom } from './dom'
import type { FormContext, XrmAttribute, XrmControl, XrmHandler, XrmLookupValue } from './xrm'

/** Calls an optional `Xrm` method and returns undefined if it is missing or throws. */
function read<T>(run: () => T): T | undefined {
  try {
    return run()
  } catch {
    return undefined
  }
}

/** The form's controls for each column, keyed by logical name. */
function controlsByAttribute(form: FormContext): Map<string, XrmControl[]> {
  const map = new Map<string, XrmControl[]>()
  for (const control of read(() => form.ui.controls.get()) ?? []) {
    const name = read(() => control.getAttribute?.()?.getName())
    if (!name) continue
    const list = map.get(name) ?? []
    list.push(control)
    map.set(name, list)
  }
  return map
}

function controlsOf(attribute: XrmAttribute, byAttribute: Map<string, XrmControl[]>): XrmControl[] {
  const own = read(() => attribute.controls?.get())
  if (own?.length) return own
  return byAttribute.get(attribute.getName()) ?? []
}

/** Prefers a visible control, because a hidden one can't take focus. */
function mainControl(controls: XrmControl[]): XrmControl | undefined {
  return controls.find((control) => read(() => control.getVisible?.()) !== false) ?? controls[0]
}

const pad = (n: number) => String(n).padStart(2, '0')

function formatDate(date: Date, dateOnly: boolean): string {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  return dateOnly ? day : `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function truncate(text: string): string {
  return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH - 1)}…` : text
}

function fallbackOptions(type: string): FieldOption[] {
  return type === 'boolean' ? [{ value: 0, label: 'No' }, { value: 1, label: 'Yes' }] : []
}

function optionsOf(attribute: XrmAttribute, type: string): FieldOption[] {
  const options = read(() => attribute.getOptions?.())
  if (!Array.isArray(options) || options.length === 0) return fallbackOptions(type)
  return options
    .filter((option) => typeof option?.value === 'number')
    .map((option) => ({ value: option.value, label: String(option.text ?? '') }))
}

function selectedOf(value: unknown): number[] {
  if (typeof value === 'number') return [value]
  if (typeof value === 'boolean') return [value ? 1 : 0]
  if (Array.isArray(value)) return value.filter((v): v is number => typeof v === 'number')
  return []
}

/** The field's current value, formatted the way the form shows it. */
export function formatValue(attribute: XrmAttribute, type: string): string {
  const value = read(() => attribute.getValue?.())
  if (value === null || value === undefined || value === '') return ''

  switch (type) {
    case 'lookup': {
      if (!Array.isArray(value)) return ''
      return truncate((value as XrmLookupValue[]).map((item) => item?.name || item?.id || '').filter(Boolean).join('; '))
    }
    case 'optionset':
    case 'multiselectoptionset':
    case 'boolean': {
      const text = read(() => attribute.getText?.())
      if (Array.isArray(text)) return truncate(text.join('; '))
      if (typeof text === 'string' && text) return truncate(text)
      const selected = selectedOf(value)
      const options = optionsOf(attribute, type)
      return truncate(selected.map((v) => options.find((option) => option.value === v)?.label ?? String(v)).join('; '))
    }
    case 'datetime': {
      if (!(value instanceof Date) || Number.isNaN(value.getTime())) return truncate(String(value))
      const format = read(() => attribute.getFormat?.())
      return formatDate(value, format === 'date' || format === 'dateonly')
    }
    default:
      return truncate(typeof value === 'object' ? JSON.stringify(value) : String(value))
  }
}

function isDirty(attribute: XrmAttribute): boolean {
  return read(() => attribute.getIsDirty?.()) === true
}

function attributesOf(form: FormContext): XrmAttribute[] {
  return read(() => form.data.entity.attributes.get()) ?? []
}

/** How many columns have unsaved changes. */
export function dirtyCount(form: FormContext): number {
  return attributesOf(form).filter(isDirty).length
}

/**
 * Every column on the form, sorted by display name. Only `expanded` gets its
 * options, so the message stays small.
 */
export function collectFields(form: FormContext, expanded: string | null = null): FieldInfo[] {
  const byAttribute = controlsByAttribute(form)
  const fields: FieldInfo[] = []
  for (const attribute of attributesOf(form)) {
    const name = read(() => attribute.getName())
    if (!name) continue
    const type = read(() => attribute.getAttributeType?.()) ?? 'unknown'
    const control = mainControl(controlsOf(attribute, byAttribute))
    const field: FieldInfo = {
      name,
      label: (control && read(() => control.getLabel?.())) || name,
      type,
      value: formatValue(attribute, type),
      dirty: isDirty(attribute),
      onForm: Boolean(control),
    }
    if (name === expanded && CHOICE_TYPES.includes(type)) {
      field.options = optionsOf(attribute, type)
      field.selected = selectedOf(read(() => attribute.getValue?.()))
    }
    fields.push(field)
  }
  return fields.sort((a, b) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name))
}

/**
 * Switches the form to the field's tab, focuses its control and scrolls it
 * into view. Returns false when the column has no control on the form.
 */
export function focusField(form: FormContext, dom: PageDom, name: string): boolean {
  const attribute = attributesOf(form).find((item) => read(() => item.getName()) === name)
  const control = attribute && mainControl(controlsOf(attribute, controlsByAttribute(form)))
  if (!control) return false
  const tab = read(() => control.getParent?.()?.getParent?.())
  read(() => tab?.setFocus?.())
  read(() => control.setFocus?.())
  dom.scrollToField(control.getName())
  return true
}

export interface FieldsSession {
  /** Re-applies the dots after the page re-renders or a field changes. */
  refresh(): void
  /** Removes the change handlers and the dots. */
  stop(): void
}

/**
 * Watches the form's columns while the Fields popover is open. Calls
 * `onChange` when a value changes, and, when `changedOnly` is on, keeps a dot
 * on each changed field's label.
 */
export function watchFields(form: FormContext, dom: PageDom, changedOnly: boolean, onChange: () => void): FieldsSession {
  const handler: XrmHandler = () => onChange()
  const watched: XrmAttribute[] = []
  for (const attribute of attributesOf(form)) {
    if (!attribute.addOnChange || !attribute.removeOnChange) continue
    try {
      attribute.addOnChange(handler)
      watched.push(attribute)
    } catch {
      // The tick still refreshes this column.
    }
  }

  const applyDots = () => {
    dom.removeDots()
    if (!changedOnly) return
    const byAttribute = controlsByAttribute(form)
    for (const attribute of attributesOf(form)) {
      if (!isDirty(attribute)) continue
      for (const control of controlsOf(attribute, byAttribute)) {
        const controlName = read(() => control.getName())
        if (controlName) dom.addDot(controlName)
      }
    }
  }
  applyDots()

  return {
    refresh: applyDots,
    stop: () => {
      for (const attribute of watched) read(() => attribute.removeOnChange?.(handler))
      watched.length = 0
      dom.removeDots()
    },
  }
}
