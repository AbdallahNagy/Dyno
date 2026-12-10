import { describe, expect, it, vi } from 'vitest'
import { fakeAttribute, fakeControl, fakeForm, fakeSection, fakeTab } from '../test/fakeXrm'
import type { PageDom } from './dom'
import { enableGodMode } from './godMode'

const fakeDom = (): PageDom => ({
  addBadge: vi.fn(() => false),
  removeBadges: vi.fn(),
  mark: vi.fn(() => true),
  removeMarks: vi.fn(),
})

function buildForm() {
  const name = fakeAttribute('name', 'required')
  const website = fakeAttribute('websiteurl', 'recommended')
  const phone = fakeAttribute('telephone1')
  const controls = {
    name: fakeControl('name', { attribute: name }),
    hidden: fakeControl('new_erpsynckey', { visible: false }),
    locked: fakeControl('accountnumber', { disabled: true }),
    both: fakeControl('new_secret', { visible: false, disabled: true }),
    normal: fakeControl('telephone1', { attribute: phone }),
  }
  const hiddenSection = fakeSection('INTEGRATION_SECTION', 'Integration', false)
  const shownSection = fakeSection('ACCOUNT_INFORMATION')
  const tabs = {
    summary: fakeTab('SUMMARY_TAB', [shownSection, hiddenSection]),
    hidden: fakeTab('INTEGRATION_TAB', [], 'Integration', false),
  }
  const form = fakeForm({
    controls: Object.values(controls),
    tabs: Object.values(tabs),
    attributes: [name, website, phone],
  })
  return { form, controls, tabs, hiddenSection, shownSection, attributes: { name, website, phone } }
}

describe('enableGodMode', () => {
  it('shows hidden things, unlocks controls and makes every column optional', () => {
    const f = buildForm()
    const session = enableGodMode(f.form, fakeDom())

    expect(f.tabs.hidden.visible).toBe(true)
    expect(f.hiddenSection.visible).toBe(true)
    expect(f.controls.hidden.visible).toBe(true)
    expect(f.controls.locked.disabled).toBe(false)
    expect(f.controls.both).toMatchObject({ visible: true, disabled: false })
    expect(f.attributes.name.level).toBe('none')
    expect(f.attributes.website.level).toBe('none')
    // 1 tab, 1 section, 2 controls shown, 2 controls enabled, 2 required levels
    expect(session.changes).toBe(8)
  })

  it('restores exactly what it changed', () => {
    const f = buildForm()
    const session = enableGodMode(f.form, fakeDom())
    // The user locks a control that god mode left alone. Restore must not touch it.
    f.controls.normal.disabled = true

    session.restore()

    expect(f.tabs.hidden.visible).toBe(false)
    expect(f.tabs.summary.visible).toBe(true)
    expect(f.hiddenSection.visible).toBe(false)
    expect(f.shownSection.visible).toBe(true)
    expect(f.controls.hidden.visible).toBe(false)
    expect(f.controls.locked.disabled).toBe(true)
    expect(f.controls.both).toMatchObject({ visible: false, disabled: true })
    expect(f.attributes.name.level).toBe('required')
    expect(f.attributes.website.level).toBe('recommended')
    expect(f.attributes.phone.level).toBe('none')
    expect(f.controls.normal.disabled).toBe(true)
  })

  it('outlines only what it changed and clears the outlines on restore', () => {
    const f = buildForm()
    const dom = fakeDom()
    const session = enableGodMode(f.form, dom)

    const marked = vi.mocked(dom.mark).mock.calls.map(([target]) => `${target.kind}:${target.name}`)
    expect(marked.sort()).toEqual(
      [
        'field:accountnumber',
        'field:new_erpsynckey',
        'field:new_secret',
        'section:INTEGRATION_SECTION',
        'tab:INTEGRATION_TAB',
      ].sort(),
    )

    session.restore()
    expect(dom.removeMarks).toHaveBeenCalled()
  })

  it('keeps going when one control throws', () => {
    const f = buildForm()
    f.controls.hidden.setVisible = () => {
      throw new Error('not allowed')
    }
    const session = enableGodMode(f.form, fakeDom())

    expect(f.controls.locked.disabled).toBe(false)
    expect(session.changes).toBe(7)
  })
})
