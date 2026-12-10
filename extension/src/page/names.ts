import type { PageDom, Target } from './dom'
import type { FormContext } from './xrm'

interface Labeled {
  target: Target
  logicalName: string
  getLabel(): string
  setLabel(label: string): void
}

export interface NamesSession {
  /**
   * `badges`: a name badge under each label (DOM, unsupported).
   * `labels`: the name appended to the label text through setLabel, used when
   * the page DOM didn't match any selector.
   */
  mode: 'badges' | 'labels'
  /** Re-adds badges after the page re-renders, for example on a tab switch. */
  refresh(): void
  restore(): void
}

function collect(form: FormContext): Labeled[] {
  const items: Labeled[] = []
  for (const control of form.ui.controls.get()) {
    const { getLabel, setLabel } = control
    const name = control.getName()
    if (!name || !getLabel || !setLabel) continue
    const logicalName = control.getAttribute?.()?.getName() || name
    items.push({
      target: { kind: 'field', name },
      logicalName,
      getLabel: () => getLabel.call(control),
      setLabel: (label) => setLabel.call(control, label),
    })
  }
  for (const tab of form.ui.tabs.get()) {
    const tabName = tab.getName()
    if (tabName) {
      items.push({
        target: { kind: 'tab', name: tabName },
        logicalName: tabName,
        getLabel: () => tab.getLabel(),
        setLabel: (label) => tab.setLabel(label),
      })
    }
    for (const section of tab.sections.get()) {
      const sectionName = section.getName()
      if (!sectionName) continue
      items.push({
        target: { kind: 'section', name: sectionName },
        logicalName: sectionName,
        getLabel: () => section.getLabel(),
        setLabel: (label) => section.setLabel(label),
      })
    }
  }
  return items
}

export function showNames(form: FormContext, dom: PageDom): NamesSession {
  const items = collect(form)
  const addBadges = () => items.filter((item) => dom.addBadge(item.target, item.logicalName)).length

  if (addBadges() > 0) {
    return {
      mode: 'badges',
      refresh: () => void addBadges(),
      restore: () => dom.removeBadges(),
    }
  }

  // No label matched a selector, so the DOM has changed. Fall back to the supported API.
  const originals: Array<{ item: Labeled; label: string }> = []
  for (const item of items) {
    try {
      const label = item.getLabel()
      item.setLabel(label ? `${label} (${item.logicalName})` : item.logicalName)
      originals.push({ item, label })
    } catch {
      // A control that refuses setLabel keeps its label.
    }
  }
  return {
    mode: 'labels',
    refresh: () => {},
    restore: () => {
      for (const { item, label } of originals) {
        try {
          item.setLabel(label)
        } catch {
          // The control is gone, for example after a form switch.
        }
      }
    },
  }
}
