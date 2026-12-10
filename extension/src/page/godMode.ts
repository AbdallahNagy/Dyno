import type { PageDom, Target } from './dom'
import type { FormContext } from './xrm'

export interface GodModeSession {
  /** How many things were changed. */
  changes: number
  /** Re-applies the outlines after the page re-renders. */
  refresh(): void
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
export function enableGodMode(form: FormContext, dom: PageDom): GodModeSession {
  const undo: Array<() => void> = []
  const marks = new Map<string, Target>()

  const apply = (change: Change, target?: Target) => {
    try {
      const revert = change()
      if (!revert) return
      undo.push(revert)
      if (target) marks.set(`${target.kind}:${target.name}`, target)
    } catch {
      // One control that throws must not stop the rest.
    }
  }

  for (const tab of form.ui.tabs.get()) {
    apply(() => {
      if (tab.getVisible()) return null
      tab.setVisible(true)
      return () => tab.setVisible(false)
    }, { kind: 'tab', name: tab.getName() })

    for (const section of tab.sections.get()) {
      apply(() => {
        if (section.getVisible()) return null
        section.setVisible(true)
        return () => section.setVisible(false)
      }, { kind: 'section', name: section.getName() })
    }
  }

  for (const control of form.ui.controls.get()) {
    const target: Target = { kind: 'field', name: control.getName() }
    const { getVisible, setVisible, getDisabled, setDisabled } = control
    if (getVisible && setVisible) {
      apply(() => {
        if (getVisible.call(control)) return null
        setVisible.call(control, true)
        return () => setVisible.call(control, false)
      }, target)
    }
    if (getDisabled && setDisabled) {
      apply(() => {
        if (!getDisabled.call(control)) return null
        setDisabled.call(control, false)
        return () => setDisabled.call(control, true)
      }, target)
    }
  }

  for (const attribute of form.data.entity.attributes.get()) {
    const { getRequiredLevel, setRequiredLevel } = attribute
    if (!getRequiredLevel || !setRequiredLevel) continue
    apply(() => {
      const level = getRequiredLevel.call(attribute)
      if (level === 'none') return null
      setRequiredLevel.call(attribute, 'none')
      return () => setRequiredLevel.call(attribute, level)
    })
  }

  const applyMarks = () => marks.forEach((target) => dom.mark(target))
  applyMarks()

  return {
    changes: undo.length,
    refresh: applyMarks,
    restore: () => {
      dom.removeMarks()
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
