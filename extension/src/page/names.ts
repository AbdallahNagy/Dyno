import type { PageDom, Target } from './dom'
import { read, type FormContext } from './xrm'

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

/**
 * Every control, tab and section that can show a name. Each `Xrm` call is
 * guarded on its own, so a control that isn't ready (a quick view form still
 * loading throws SUBFORM_METADATA_NOT_LOADED) is skipped instead of failing
 * the whole form.
 */
function collect(form: FormContext): Labeled[] {
  const items: Labeled[] = []
  for (const control of read(() => form.ui.controls.get()) ?? []) {
    const { getLabel, setLabel } = control
    const name = read(() => control.getName())
    if (!name || typeof getLabel !== 'function' || typeof setLabel !== 'function') continue
    const logicalName = read(() => control.getAttribute?.()?.getName()) || name
    items.push({
      target: { kind: 'field', name },
      logicalName,
      getLabel: () => getLabel.call(control),
      setLabel: (label) => setLabel.call(control, label),
    })
  }
  for (const tab of read(() => form.ui.tabs.get()) ?? []) {
    const tabName = read(() => tab.getName())
    if (tabName) {
      items.push({
        target: { kind: 'tab', name: tabName },
        logicalName: tabName,
        getLabel: () => tab.getLabel(),
        setLabel: (label) => tab.setLabel(label),
      })
    }
    for (const section of read(() => tab.sections.get()) ?? []) {
      const sectionName = read(() => section.getName())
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
  const addBadges = (list: Labeled[]) => list.filter((item) => read(() => dom.addBadge(item.target, item.logicalName))).length

  if (addBadges(items) > 0) {
    return {
      mode: 'badges',
      // Collect again: controls that weren't ready before (a quick view form, a lazy tab) may be now.
      refresh: () => void addBadges(collect(form)),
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
