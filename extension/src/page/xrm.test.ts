import { describe, expect, it } from 'vitest'
import { fakeForm } from '../test/fakeXrm'
import { formKey, getFormContext } from './xrm'

const windowWith = (xrm: unknown) => ({ Xrm: xrm }) as unknown as Window

describe('getFormContext', () => {
  it('returns null when the page has no Xrm or no form', () => {
    expect(getFormContext(windowWith(undefined))).toBeNull()
    expect(getFormContext(windowWith({}))).toBeNull()
    expect(getFormContext(windowWith({ Page: { data: null, ui: {} } }))).toBeNull()
  })

  it('returns Xrm.Page when a form is open', () => {
    const form = fakeForm({})
    expect(getFormContext(windowWith({ Page: form }))).toBe(form)
  })

  it('returns null when Xrm.Page throws', () => {
    const xrm = {
      get Page() {
        throw new Error('no page')
      },
    }
    expect(getFormContext(windowWith(xrm))).toBeNull()
  })
})

describe('formKey', () => {
  it('changes with the record and the form', () => {
    const a = fakeForm({ id: '{A}' })
    const b = fakeForm({ id: '{B}' })
    expect(formKey(a)).not.toBe(formKey(b))

    const withSelector = fakeForm({ id: '{A}' })
    withSelector.ui.formSelector = { getCurrentItem: () => ({ getId: () => 'form-2' }) }
    expect(formKey(withSelector)).not.toBe(formKey(a))
  })
})
