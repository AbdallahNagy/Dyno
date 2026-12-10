import { afterEach, describe, expect, it, vi } from 'vitest'
import { isToContent, type LensState } from '../bridge/protocol'
import { fakeAttribute, fakeControl, fakeForm } from '../test/fakeXrm'
import { startController, type Controller } from './controller'
import type { PageDom } from './dom'
import type { FormContext } from './xrm'

const fakeDom = (): PageDom => ({
  addBadge: vi.fn(() => false),
  removeBadges: vi.fn(),
  mark: vi.fn(() => true),
  removeMarks: vi.fn(),
})

let controller: Controller | null = null

function start(initialForm: FormContext | null) {
  let form = initialForm
  const posted: LensState[] = []
  const win = window
  vi.spyOn(win, 'postMessage').mockImplementation((data: unknown) => {
    if (isToContent(data)) posted.push(data.state)
  })
  const dom = fakeDom()
  controller = startController({ win, getForm: () => form, dom, intervalMs: 60_000 })
  return {
    controller,
    dom,
    posted,
    setForm: (next: FormContext | null) => (form = next),
  }
}

afterEach(() => {
  controller?.stop()
  controller = null
  vi.restoreAllMocks()
})

describe('startController', () => {
  it('reports no form on a page without one', () => {
    const { posted } = start(null)
    expect(posted.at(-1)?.form).toBeNull()
  })

  it('reports the open form and answers hello', () => {
    const { controller, posted } = start(fakeForm({ entityName: 'contact' }))
    controller.handle({ type: 'hello' })
    expect(posted.at(-1)?.form).toEqual({ entityName: 'contact' })
    expect(posted).toHaveLength(2)
  })

  it('turns god mode on and off', () => {
    const control = fakeControl('accountnumber', { disabled: true })
    const { controller } = start(fakeForm({ controls: [control] }))

    controller.handle({ type: 'set-god-mode', on: true })
    expect(controller.state()).toMatchObject({ godMode: true, godModeChanges: 1, error: null })
    expect(control.disabled).toBe(false)

    controller.handle({ type: 'set-god-mode', on: false })
    expect(controller.state()).toMatchObject({ godMode: false, godModeChanges: 0 })
    expect(control.disabled).toBe(true)
  })

  it('turns names on and off', () => {
    const control = fakeControl('telephone1', { label: 'Phone', attribute: fakeAttribute('telephone1') })
    const { controller } = start(fakeForm({ controls: [control] }))

    controller.handle({ type: 'set-names', on: true })
    expect(controller.state().names).toBe(true)
    expect(control.label).toBe('Phone (telephone1)')

    controller.handle({ type: 'set-names', on: false })
    expect(controller.state().names).toBe(false)
    expect(control.label).toBe('Phone')
  })

  it('reports an error when there is no form', () => {
    const { controller } = start(null)
    controller.handle({ type: 'set-names', on: true })
    expect(controller.state()).toMatchObject({ names: false, error: 'Open a form first.' })
  })

  it('resets when the user opens another record', () => {
    const { controller, dom, setForm } = start(fakeForm({ id: '{A}' }))
    controller.handle({ type: 'set-god-mode', on: true })

    setForm(fakeForm({ id: '{B}' }))
    controller.tick()

    expect(controller.state()).toMatchObject({ form: { entityName: 'account' }, godMode: false, names: false })
    expect(dom.removeMarks).toHaveBeenCalled()
  })

  it('ignores messages from other windows and malformed messages', () => {
    const control = fakeControl('accountnumber', { disabled: true })
    start(fakeForm({ controls: [control] }))

    window.dispatchEvent(new MessageEvent('message', { data: { source: 'dyno-lens', dir: 'to-page', type: 'set-god-mode', on: true } }))
    window.dispatchEvent(new MessageEvent('message', { source: window, data: { type: 'set-god-mode', on: true } }))
    expect(control.disabled).toBe(true)

    window.dispatchEvent(new MessageEvent('message', { source: window, data: { source: 'dyno-lens', dir: 'to-page', type: 'set-god-mode', on: true } }))
    expect(control.disabled).toBe(false)
  })
})
