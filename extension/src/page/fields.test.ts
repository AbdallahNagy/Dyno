import { describe, expect, it, vi } from 'vitest'
import { fakeDom } from '../test/fakeDom'
import { fakeAttribute, fakeControl, fakeForm, fakeSection, fakeTab } from '../test/fakeXrm'
import { collectFields, dirtyCount, focusField, formatValue, watchFields } from './fields'

const statusOptions = [
  { text: 'Active', value: 1 },
  { text: 'On hold', value: 2 },
]

function buildForm() {
  const attributes = {
    name: fakeAttribute('name', 'required', { value: 'Fourth Coffee' }),
    status: fakeAttribute('statuscode', 'none', { type: 'optionset', value: 2, options: statusOptions }),
    parent: fakeAttribute('parentaccountid', 'none', {
      type: 'lookup',
      value: [{ id: '{1}', name: 'Contoso', entityType: 'account' }],
    }),
    created: fakeAttribute('createdon', 'none', { type: 'datetime', format: 'datetime', value: new Date(2026, 0, 5, 9, 7) }),
    founded: fakeAttribute('new_founded', 'none', { type: 'datetime', format: 'date', value: new Date(2001, 10, 30) }),
    vip: fakeAttribute('new_vip', 'none', { type: 'boolean', value: true }),
    hidden: fakeAttribute('new_erpsynckey'),
  }
  const section = fakeSection('DETAILS')
  const tab = fakeTab('DETAILS_TAB', [section])
  const controls = {
    name: fakeControl('name', { label: 'Account Name', attribute: attributes.name, section }),
    status: fakeControl('statuscode', { label: 'Status Reason', attribute: attributes.status }),
    parent: fakeControl('parentaccountid', { label: 'Parent Account', attribute: attributes.parent }),
    hiddenCopy: fakeControl('header_name', { label: 'Header name', attribute: attributes.name, visible: false }),
  }
  const form = fakeForm({ attributes: Object.values(attributes), controls: Object.values(controls), tabs: [tab] })
  return { form, attributes, controls, tab }
}

describe('formatValue', () => {
  it('formats each type the way the form shows it', () => {
    const { attributes } = buildForm()
    expect(formatValue(attributes.name, 'string')).toBe('Fourth Coffee')
    expect(formatValue(attributes.status, 'optionset')).toBe('On hold')
    expect(formatValue(attributes.parent, 'lookup')).toBe('Contoso')
    expect(formatValue(attributes.created, 'datetime')).toBe('2026-01-05 09:07')
    expect(formatValue(attributes.founded, 'datetime')).toBe('2001-11-30')
    expect(formatValue(attributes.vip, 'boolean')).toBe('Yes')
    expect(formatValue(attributes.hidden, 'string')).toBe('')
  })

  it('joins multi-select labels and falls back to option labels without getText', () => {
    const colors = [
      { text: 'Red', value: 1 },
      { text: 'Blue', value: 2 },
    ]
    const multi = fakeAttribute('new_colors', 'none', { type: 'multiselectoptionset', value: [1, 2], options: colors })
    expect(formatValue(multi, 'multiselectoptionset')).toBe('Red; Blue')

    const noText = fakeAttribute('new_color', 'none', { type: 'optionset', value: 2, options: colors })
    delete noText.getText
    expect(formatValue(noText, 'optionset')).toBe('Blue')
  })

  it('cuts long values and survives a getValue that throws', () => {
    expect(formatValue(fakeAttribute('description', 'none', { value: 'x'.repeat(500) }), 'memo')).toHaveLength(200)
    const broken = fakeAttribute('broken')
    broken.getValue = () => {
      throw new Error('gone')
    }
    expect(formatValue(broken, 'string')).toBe('')
  })
})

describe('collectFields', () => {
  it('lists every column with its label, value and whether it is on the form, sorted by label', () => {
    const { form, attributes } = buildForm()
    attributes.status.dirty = true
    const fields = collectFields(form)

    expect(fields.map((field) => field.label)).toEqual([
      'Account Name',
      'createdon',
      'new_erpsynckey',
      'new_founded',
      'new_vip',
      'Parent Account',
      'Status Reason',
    ])
    expect(fields.find((field) => field.name === 'statuscode')).toEqual({
      name: 'statuscode',
      label: 'Status Reason',
      type: 'optionset',
      value: 'On hold',
      dirty: true,
      onForm: true,
    })
    expect(fields.find((field) => field.name === 'new_vip')?.onForm).toBe(false)
  })

  it('adds options only for the expanded choice', () => {
    const { form } = buildForm()
    const fields = collectFields(form, 'statuscode')
    expect(fields.find((field) => field.name === 'statuscode')).toMatchObject({
      options: [
        { value: 1, label: 'Active' },
        { value: 2, label: 'On hold' },
      ],
      selected: [2],
    })
    expect(fields.filter((field) => field.options)).toHaveLength(1)
  })

  it('gives yes/no columns their two options when getOptions is missing', () => {
    const { form } = buildForm()
    const vip = collectFields(form, 'new_vip').find((field) => field.name === 'new_vip')
    expect(vip).toMatchObject({ options: [{ value: 0, label: 'No' }, { value: 1, label: 'Yes' }], selected: [1] })
  })

  it('counts the dirty columns', () => {
    const { form, attributes } = buildForm()
    expect(dirtyCount(form)).toBe(0)
    attributes.name.setValue('Fabrikam')
    attributes.vip.setValue(false)
    expect(dirtyCount(form)).toBe(2)
  })
})

describe('focusField', () => {
  it('switches to the tab, focuses the visible control and scrolls to it', () => {
    const { form, controls, tab } = buildForm()
    const dom = fakeDom()
    expect(focusField(form, dom, 'name')).toBe(true)
    expect(tab.focused).toBe(1)
    expect(controls.name.focused).toBe(1)
    expect(controls.hiddenCopy.focused).toBe(0)
    expect(dom.scrollToField).toHaveBeenCalledWith('name')
  })

  it('returns false for a column with no control', () => {
    const { form } = buildForm()
    expect(focusField(form, fakeDom(), 'new_vip')).toBe(false)
    expect(focusField(form, fakeDom(), 'missing')).toBe(false)
  })
})

describe('watchFields', () => {
  it('calls back on a change and removes its handlers when stopped', () => {
    const { form, attributes } = buildForm()
    const onChange = vi.fn()
    const session = watchFields(form, fakeDom(), false, onChange)

    attributes.name.setValue('Fabrikam')
    expect(onChange).toHaveBeenCalledTimes(1)

    session.stop()
    attributes.name.setValue('Litware')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(attributes.name.handlers.size).toBe(0)
  })

  it('dots every control of a changed column only when changedOnly is on', () => {
    const { form, attributes } = buildForm()
    attributes.name.dirty = true

    const all = fakeDom()
    watchFields(form, all, false, vi.fn())
    expect(all.addDot).not.toHaveBeenCalled()

    const changed = fakeDom()
    const session = watchFields(form, changed, true, vi.fn())
    expect(changed.addDot.mock.calls.map(([name]) => name).sort()).toEqual(['header_name', 'name'])

    session.stop()
    expect(changed.removeDots).toHaveBeenCalled()
  })

  it('moves the dots when the changed columns change', () => {
    const { form, attributes } = buildForm()
    const dom = fakeDom()
    const session = watchFields(form, dom, true, vi.fn())
    expect(dom.addDot).not.toHaveBeenCalled()

    attributes.status.dirty = true
    session.refresh()
    expect(dom.removeDots).toHaveBeenCalledTimes(2)
    expect(dom.addDot).toHaveBeenCalledWith('statuscode')
  })
})
