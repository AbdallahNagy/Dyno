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
    expect(isToContent(toContent({ type: 'state', state: { ...initialState, form: { entityName: 'account' }, error: 'x' } }))).toBe(true)
  })

  it('rejects a malformed state', () => {
    expect(isToContent({ ...toContent({ type: 'state', state: initialState }), state: { ...initialState, names: 1 } })).toBe(false)
    expect(isToContent({ ...toContent({ type: 'state', state: initialState }), state: { ...initialState, form: { entityName: 3 } } })).toBe(false)
    expect(isToContent({ ...toContent({ type: 'state', state: initialState }), dir: 'to-page' })).toBe(false)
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
