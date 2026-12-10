import { describe, expect, it } from 'vitest'
import { initialState, isToContent, isToPage, toContent, toPage } from './protocol'

describe('isToPage', () => {
  it('accepts the commands it builds', () => {
    expect(isToPage(toPage({ type: 'hello' }))).toBe(true)
    expect(isToPage(toPage({ type: 'set-names', on: true }))).toBe(true)
    expect(isToPage(toPage({ type: 'set-god-mode', on: false }))).toBe(true)
  })

  it('rejects other sources, directions, types and shapes', () => {
    expect(isToPage(null)).toBe(false)
    expect(isToPage('set-names')).toBe(false)
    expect(isToPage({ source: 'other', dir: 'to-page', type: 'hello' })).toBe(false)
    expect(isToPage({ source: 'dyno-lens', dir: 'to-content', type: 'hello' })).toBe(false)
    expect(isToPage({ source: 'dyno-lens', dir: 'to-page', type: 'delete-everything' })).toBe(false)
    expect(isToPage({ source: 'dyno-lens', dir: 'to-page', type: 'set-names', on: 'yes' })).toBe(false)
  })
})

describe('isToContent', () => {
  it('accepts a state message', () => {
    expect(isToContent(toContent(initialState))).toBe(true)
    expect(isToContent(toContent({ ...initialState, form: { entityName: 'account' }, error: 'x' }))).toBe(true)
  })

  it('rejects a malformed state', () => {
    expect(isToContent({ ...toContent(initialState), state: { ...initialState, names: 1 } })).toBe(false)
    expect(isToContent({ ...toContent(initialState), state: { ...initialState, form: { entityName: 3 } } })).toBe(false)
    expect(isToContent({ ...toContent(initialState), dir: 'to-page' })).toBe(false)
  })
})
