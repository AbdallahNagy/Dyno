import { describe, expect, it } from 'vitest'
import { fakeForm, fakeOrgWindow, fakePageContextWindow } from '../test/fakeXrm'
import { formKey, getFormContext, getOrgInfo, getViewFromPageContext } from './xrm'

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

describe('getOrgInfo', () => {
  const env = '6f2e1a0b-1c2d-4e5f-8a9b-0c1d2e3f4a5b'

  it('reads the org URL and environment id from the global context', () => {
    expect(getOrgInfo(fakeOrgWindow({ clientUrl: 'https://contoso.crm4.dynamics.com/', environmentId: env }))).toEqual({
      url: 'https://contoso.crm4.dynamics.com',
      environmentId: env,
    })
  })

  it('leaves out an environment id it does not recognize', () => {
    expect(getOrgInfo(fakeOrgWindow({ environmentId: undefined }))?.environmentId).toBeNull()
    expect(getOrgInfo(fakeOrgWindow({ environmentId: 'x/../y' }))?.environmentId).toBeNull()
  })

  it('returns null without a usable global context', () => {
    expect(getOrgInfo(windowWith(undefined))).toBeNull()
    expect(getOrgInfo(windowWith({ Utility: {} }))).toBeNull()
    expect(getOrgInfo(fakeOrgWindow({ throws: true }))).toBeNull()
    expect(getOrgInfo(fakeOrgWindow({ clientUrl: 'http://contoso.crm.dynamics.com' }))).toBeNull()
    expect(getOrgInfo(fakeOrgWindow({ clientUrl: 42 }))).toBeNull()
  })
})

describe('getViewFromPageContext', () => {
  const viewId = 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE'

  it('reads a system or personal view and normalizes the id', () => {
    expect(
      getViewFromPageContext(
        fakePageContextWindow({ pageType: 'entitylist', entityName: 'account', viewId: `{${viewId}}`, viewType: 'savedquery' }),
      ),
    ).toEqual({ entityName: 'account', viewId: viewId.toLowerCase(), viewType: 'savedquery' })
    expect(
      getViewFromPageContext(
        fakePageContextWindow({ pageType: 'entitylist', entityName: 'contact', viewId, viewType: 4230 }),
      ),
    ).toEqual({ entityName: 'contact', viewId: viewId.toLowerCase(), viewType: 'userquery' })
  })

  it('returns null when the page is not a view or the id is not a GUID', () => {
    expect(getViewFromPageContext(windowWith(undefined))).toBeNull()
    expect(getViewFromPageContext(fakePageContextWindow(null))).toBeNull()
    expect(getViewFromPageContext(fakePageContextWindow({ pageType: 'entityrecord', entityName: 'account' }))).toBeNull()
    expect(
      getViewFromPageContext(fakePageContextWindow({ pageType: 'entitylist', entityName: 'account', viewId: 'not-a-guid', viewType: 'savedquery' })),
    ).toBeNull()
    expect(getViewFromPageContext(fakePageContextWindow({}, { throws: true }))).toBeNull()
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
