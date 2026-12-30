import { describe, expect, it } from 'vitest'
import { initialState, isToContent, isToPage, toContent, toPage } from './protocol'

describe('isToPage', () => {
  it('accepts the commands it builds', () => {
    expect(isToPage(toPage({ type: 'hello' }))).toBe(true)
    expect(isToPage(toPage({ type: 'set-names', on: true }))).toBe(true)
    expect(isToPage(toPage({ type: 'set-god-mode', on: false }))).toBe(true)
    expect(isToPage(toPage({ type: 'set-fields', open: true, changedOnly: false, expanded: null }))).toBe(true)
    expect(isToPage(toPage({ type: 'set-fields', open: true, changedOnly: true, expanded: 'statuscode' }))).toBe(true)
    expect(isToPage(toPage({ type: 'focus-field', name: 'telephone1' }))).toBe(true)
  })

  it('rejects other sources, directions, types and shapes', () => {
    expect(isToPage(null)).toBe(false)
    expect(isToPage('set-names')).toBe(false)
    expect(isToPage({ source: 'other', dir: 'to-page', type: 'hello' })).toBe(false)
    expect(isToPage({ source: 'dyno-lens', dir: 'to-content', type: 'hello' })).toBe(false)
    expect(isToPage({ source: 'dyno-lens', dir: 'to-page', type: 'delete-everything' })).toBe(false)
    expect(isToPage({ source: 'dyno-lens', dir: 'to-page', type: 'set-names', on: 'yes' })).toBe(false)
    expect(isToPage({ source: 'dyno-lens', dir: 'to-page', type: 'set-fields', open: true })).toBe(false)
    expect(isToPage({ source: 'dyno-lens', dir: 'to-page', type: 'set-fields', open: true, changedOnly: false, expanded: 4 })).toBe(false)
    expect(isToPage({ source: 'dyno-lens', dir: 'to-page', type: 'focus-field', name: '' })).toBe(false)
  })
})

describe('isToContent', () => {
  it('accepts a state message', () => {
    expect(isToContent(toContent({ type: 'state', state: initialState }))).toBe(true)
    expect(isToContent(toContent({ type: 'state', state: { ...initialState, form: { entityName: 'account', org: null, tableId: null, tableLookup: 'idle' }, error: 'x' } }))).toBe(true)
  })

  it('rejects a malformed state', () => {
    expect(isToContent({ ...toContent({ type: 'state', state: initialState }), state: { ...initialState, names: 1 } })).toBe(false)
    expect(isToContent({ ...toContent({ type: 'state', state: initialState }), state: { ...initialState, form: { entityName: 3 } } })).toBe(false)
    expect(isToContent({ ...toContent({ type: 'state', state: initialState }), dir: 'to-page' })).toBe(false)
  })
})

describe('org info', () => {
  const withOrg = (org: unknown) => toContent({ type: 'state', state: { ...initialState, form: { entityName: 'account', org, tableId: null, tableLookup: 'idle' } as never } })
  const env = '6f2e1a0b-1c2d-4e5f-8a9b-0c1d2e3f4a5b'

  it('accepts an https org with or without an environment id', () => {
    expect(isToContent(withOrg({ url: 'https://contoso.crm.dynamics.com', environmentId: env }))).toBe(true)
    expect(isToContent(withOrg({ url: 'https://contoso.crm.dynamics.com', environmentId: `Default-${env}` }))).toBe(true)
    expect(isToContent(withOrg({ url: 'https://crm.contoso.com/sales', environmentId: null }))).toBe(true)
  })

  it.each([
    ['an http URL', { url: 'http://contoso.crm.dynamics.com', environmentId: null }],
    ['a script URL', { url: 'javascript:alert(1)', environmentId: null }],
    ['a URL with a query', { url: 'https://contoso.crm.dynamics.com/?a=1', environmentId: null }],
    ['credentials', { url: 'https://a:b@contoso.crm.dynamics.com', environmentId: null }],
    ['a bad environment id', { url: 'https://contoso.crm.dynamics.com', environmentId: '../solutions' }],
    ['a missing environment id', { url: 'https://contoso.crm.dynamics.com' }],
  ])('rejects %s', (_name, org) => {
    expect(isToContent(withOrg(org))).toBe(false)
  })
})

describe('table id', () => {
  const withTable = (tableId: unknown) =>
    toContent({ type: 'state', state: { ...initialState, form: { entityName: 'account', org: null, tableId, tableLookup: 'done' } as never } })

  it('accepts a GUID or null, and nothing else', () => {
    expect(isToContent(withTable('5de4cdc8-3ff4-421f-ad8f-4419b0f2bfb7'))).toBe(true)
    expect(isToContent(withTable(null))).toBe(true)
    expect(isToContent(withTable('../solutions'))).toBe(false)
    expect(isToContent(withTable(undefined))).toBe(false)
  })

  it('accepts only the known lookup states', () => {
    const withLookup = (tableLookup: unknown) =>
      toContent({ type: 'state', state: { ...initialState, form: { entityName: 'account', org: null, tableId: null, tableLookup } as never } })
    for (const lookup of ['idle', 'loading', 'done', 'failed']) expect(isToContent(withLookup(lookup))).toBe(true)
    expect(isToContent(withLookup('maybe'))).toBe(false)
    expect(isToContent(withLookup(undefined))).toBe(false)
  })

  it('accepts the find-table-id command', () => {
    expect(isToPage(toPage({ type: 'find-table-id' }))).toBe(true)
  })
})

describe('view info', () => {
  const viewId = '5de4cdc8-3ff4-421f-ad8f-4419b0f2bfb7'
  const view = {
    entityName: 'account',
    org: null,
    tableId: null,
    tableLookup: 'idle' as const,
    viewId,
    viewType: 'savedquery' as const,
  }
  const withView = (next: unknown) => toContent({ type: 'state', state: { ...initialState, view: next as never } })

  it('accepts a system or personal view', () => {
    expect(isToContent(withView(view))).toBe(true)
    expect(isToContent(withView({ ...view, viewType: 'userquery' }))).toBe(true)
    expect(isToContent(toContent({ type: 'state', state: initialState }))).toBe(true)
  })

  it.each([
    ['a missing view id', { ...view, viewId: undefined }],
    ['an uppercase view id', { ...view, viewId: viewId.toUpperCase() }],
    ['a braced view id', { ...view, viewId: `{${viewId}}` }],
    ['a bad view type', { ...view, viewType: '1039' }],
    ['a missing table name', { ...view, entityName: 3 }],
  ])('rejects %s', (_name, next) => {
    expect(isToContent(withView(next))).toBe(false)
  })

  it('rejects a state without a view field', () => {
    const withoutView = { ...initialState } as { view?: unknown }
    delete withoutView.view
    expect(isToContent({ source: 'dyno-lens', dir: 'to-content', type: 'state', state: withoutView })).toBe(false)
  })
})

describe('isToContent fields', () => {
  const field = { name: 'statuscode', label: 'Status Reason', type: 'optionset', value: 'Active', dirty: false, onForm: true }

  it('accepts a field list', () => {
    expect(isToContent(toContent({ type: 'fields', fields: [] }))).toBe(true)
    expect(isToContent(toContent({ type: 'fields', fields: [field, { ...field, options: [{ value: 1, label: 'Active' }], selected: [1] }] }))).toBe(true)
  })

  it('rejects malformed fields', () => {
    const wrap = (fields: unknown) => ({ source: 'dyno-lens', dir: 'to-content', type: 'fields', fields })
    expect(isToContent(wrap(null))).toBe(false)
    expect(isToContent(wrap([{ ...field, dirty: 'yes' }]))).toBe(false)
    expect(isToContent(wrap([{ ...field, options: [{ value: '1', label: 'Active' }] }]))).toBe(false)
    expect(isToContent(wrap([{ ...field, selected: ['1'] }]))).toBe(false)
    expect(isToContent({ ...wrap([]), type: 'other' })).toBe(false)
  })
})
