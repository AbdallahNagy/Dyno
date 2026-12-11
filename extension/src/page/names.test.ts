import { beforeEach, describe, expect, it } from 'vitest'
import { fakeAttribute, fakeControl, fakeForm, fakeSection, fakeTab, throwingControl } from '../test/fakeXrm'
import { createPageDom } from './dom'
import { showNames } from './names'

function buildForm() {
  const phone = fakeControl('telephone1', { label: 'Phone', attribute: fakeAttribute('telephone1') })
  const header = fakeControl('header_ownerid', { label: 'Owner', attribute: fakeAttribute('ownerid') })
  const section = fakeSection('ACCOUNT_INFORMATION', 'Account information')
  const tab = fakeTab('SUMMARY_TAB', [section], 'Summary')
  return { phone, header, section, tab, form: fakeForm({ controls: [phone, header], tabs: [tab] }) }
}

const PAGE = `
  <ul><li data-id="tablist-SUMMARY_TAB">Summary</li></ul>
  <section data-id="ACCOUNT_INFORMATION"><h2>Account information</h2>
    <div data-id="telephone1-FieldSectionItemContainer"><label>Phone</label></div>
    <div data-id="header_ownerid-FieldSectionItemContainer"><label>Owner</label></div>
  </section>`

const badgeIn = (dataId: string) => document.querySelectorAll(`[data-id="${dataId}"] [data-dyno-lens-name]`)

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('showNames with the page DOM', () => {
  beforeEach(() => {
    document.body.innerHTML = PAGE
  })

  it('adds a badge with the logical name under each label it finds', () => {
    const { form, phone } = buildForm()
    const session = showNames(form, createPageDom(document))

    expect(session.mode).toBe('badges')
    expect(badgeIn('tablist-SUMMARY_TAB')[0]?.textContent).toBe('SUMMARY_TAB')
    expect(badgeIn('ACCOUNT_INFORMATION')[0]?.textContent).toBe('ACCOUNT_INFORMATION')
    expect(badgeIn('telephone1-FieldSectionItemContainer')[0]?.textContent).toBe('telephone1')
    expect(phone.label).toBe('Phone')
  })

  it('shows the attribute name, not the control name', () => {
    const { form } = buildForm()
    showNames(form, createPageDom(document))
    expect(badgeIn('header_ownerid-FieldSectionItemContainer')[0]?.textContent).toBe('ownerid')
  })

  it('re-adds badges after a re-render without duplicating them', () => {
    const { form } = buildForm()
    const session = showNames(form, createPageDom(document))
    document.querySelector('[data-id="telephone1-FieldSectionItemContainer"]')!.innerHTML = '<label>Phone</label>'

    session.refresh()
    session.refresh()

    expect(badgeIn('telephone1-FieldSectionItemContainer')).toHaveLength(1)
  })

  it('removes every badge on restore', () => {
    const { form } = buildForm()
    showNames(form, createPageDom(document)).restore()
    expect(document.querySelectorAll('[data-dyno-lens-name]')).toHaveLength(0)
  })
})

describe('showNames when no label matches', () => {
  it('appends the name to the label text and restores it', () => {
    const { form, phone, header, section, tab } = buildForm()
    const session = showNames(form, createPageDom(document))

    expect(session.mode).toBe('labels')
    expect(phone.label).toBe('Phone (telephone1)')
    expect(header.label).toBe('Owner (ownerid)')
    expect(section.label).toBe('Account information (ACCOUNT_INFORMATION)')
    expect(tab.label).toBe('Summary (SUMMARY_TAB)')

    session.restore()

    expect([phone.label, header.label, section.label, tab.label]).toEqual(['Phone', 'Owner', 'Account information', 'Summary'])
  })
})

describe('showNames with a control that is not ready', () => {
  beforeEach(() => {
    document.body.innerHTML = PAGE
  })

  it('skips a control that throws and badges the rest', () => {
    const { phone, header, tab } = buildForm()
    const form = fakeForm({ controls: [throwingControl(), phone, header], tabs: [tab] })

    const session = showNames(form, createPageDom(document))

    expect(session.mode).toBe('badges')
    expect(badgeIn('telephone1-FieldSectionItemContainer')[0]?.textContent).toBe('telephone1')
    expect(() => session.refresh()).not.toThrow()
  })

  it('falls back to the control name when getAttribute throws', () => {
    const phone = fakeControl('telephone1', { label: 'Phone' })
    phone.getAttribute = () => {
      throw new TypeError("Cannot read properties of undefined (reading 'getAttribute')")
    }
    showNames(fakeForm({ controls: [phone] }), createPageDom(document))
    expect(badgeIn('telephone1-FieldSectionItemContainer')[0]?.textContent).toBe('telephone1')
  })

  it('badges a control on refresh once it becomes ready', () => {
    const { phone, header, tab } = buildForm()
    let ready = false
    const controls = [header]
    const form = fakeForm({ controls, tabs: [tab] })
    form.ui.controls.get = () => (ready ? [phone, header] : [throwingControl(), header])

    const session = showNames(form, createPageDom(document))
    expect(badgeIn('telephone1-FieldSectionItemContainer')).toHaveLength(0)

    ready = true
    session.refresh()
    expect(badgeIn('telephone1-FieldSectionItemContainer')[0]?.textContent).toBe('telephone1')
  })
})

describe('showNames fallback with a control that is not ready', () => {
  it('still labels the controls that work', () => {
    const { phone, tab } = buildForm()
    const session = showNames(fakeForm({ controls: [throwingControl(), phone], tabs: [tab] }), createPageDom(document))
    expect(session.mode).toBe('labels')
    expect(phone.label).toBe('Phone (telephone1)')
    session.restore()
    expect(phone.label).toBe('Phone')
  })
})
