import { read, type FormContext } from './xrm'

export interface GodModeSession {
  /** How many things were changed. */
  changes: number
  /** Undoes every change, newest first. */
  restore(): void
}

/** Makes one change if it is needed and returns how to undo it, or null when nothing changed. */
type Change = () => (() => void) | null

/**
 * Shows hidden tabs, sections and controls, enables disabled controls and sets
 * every required level to none. Records an undo step for each change, so
 * restore() puts back exactly what it changed and nothing else.
 */
export function enableGodMode(form: FormContext): GodModeSession {
  const undo: Array<() => void> = []

  const apply = (change: Change) => {
    try {
      const revert = change()
      if (!revert) return
      undo.push(revert)
    } catch {
      // One control that throws must not stop the rest.
    }
  }

  for (const tab of read(() => form.ui.tabs.get()) ?? []) {
    apply(() => {
      if (tab.getVisible()) return null
      tab.setVisible(true)
      return () => tab.setVisible(false)
    })

    for (const section of read(() => tab.sections.get()) ?? []) {
      apply(() => {
        if (section.getVisible()) return null
        section.setVisible(true)
        return () => section.setVisible(false)
      })
    }
  }

  for (const control of read(() => form.ui.controls.get()) ?? []) {
    const { getVisible, setVisible, getDisabled, setDisabled } = control
    if (typeof getVisible === 'function' && typeof setVisible === 'function') {
      apply(() => {
        if (getVisible.call(control)) return null
        setVisible.call(control, true)
        return () => setVisible.call(control, false)
      })
    }
    if (typeof getDisabled === 'function' && typeof setDisabled === 'function') {
      apply(() => {
        if (!getDisabled.call(control)) return null
        setDisabled.call(control, false)
        return () => setDisabled.call(control, true)
      })
    }
  }

  for (const attribute of read(() => form.data.entity.attributes.get()) ?? []) {
    const { getRequiredLevel, setRequiredLevel } = attribute
    if (typeof getRequiredLevel !== 'function' || typeof setRequiredLevel !== 'function') continue
    apply(() => {
      const level = getRequiredLevel.call(attribute)
      if (level === 'none') return null
      setRequiredLevel.call(attribute, 'none')
      return () => setRequiredLevel.call(attribute, level)
    })
  }

  return {
    changes: undo.length,
    restore: () => {
      for (const step of undo.reverse()) {
        try {
          step()
        } catch {
          // The control is gone, for example after a form switch.
        }
      }
      undo.length = 0
    },
  }
}
