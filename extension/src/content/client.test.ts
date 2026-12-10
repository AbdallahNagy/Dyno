import { describe, expect, it, vi } from 'vitest'
import { initialState, toContent } from '../bridge/protocol'
import { createPageClient } from './client'

const deliver = (data: unknown, source: Window | null = window) => window.dispatchEvent(new MessageEvent('message', { data, source }))

describe('createPageClient', () => {
  it('keeps state and field lists apart and notifies their own listeners', () => {
    const client = createPageClient(window)
    const onState = vi.fn()
    const onFields = vi.fn()
    client.subscribe(onState)
    client.subscribeFields(onFields)

    const state = { ...initialState, dirtyCount: 3 }
    deliver(toContent({ type: 'state', state }))
    const fields = [{ name: 'name', label: 'Name', type: 'string', value: 'x', dirty: false, onForm: true }]
    deliver(toContent({ type: 'fields', fields }))

    expect(client.current()).toEqual(state)
    expect(client.fields()).toEqual(fields)
    expect(onState).toHaveBeenCalledTimes(1)
    expect(onFields).toHaveBeenCalledTimes(1)
  })

  it('ignores malformed field lists and other windows', () => {
    const client = createPageClient(window)
    deliver({ source: 'dyno-lens', dir: 'to-content', type: 'fields', fields: [{ name: 1 }] })
    deliver(toContent({ type: 'fields', fields: [] }), null)
    expect(client.fields()).toEqual([])
  })
})
