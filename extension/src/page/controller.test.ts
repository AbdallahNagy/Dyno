import { afterEach, describe, expect, it, vi } from 'vitest'
import { isToContent, type FieldInfo, type LensState } from '../bridge/protocol'
import { fakeAttribute, fakeControl, fakeForm, type FakeAttribute } from '../test/fakeXrm'
import { startController, type Controller } from './controller'
import { fakeDom } from '../test/fakeDom'
import type { DetectedView, FormContext } from './xrm'

let controller: Controller | null = null
const ENV = '6f2e1a0b-1c2d-4e5f-8a9b-0c1d2e3f4a5b'
const TABLE = '5de4cdc8-3ff4-421f-ad8f-4419b0f2bfb7'
const VIEW = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const OTHER_VIEW = 'ffffffff-1111-2222-3333-444444444444'

function start(initialForm: FormContext | null, initialView: DetectedView | null = null) {
  let form = initialForm
  let view = initialView
  const posted: LensState[] = []
  const fieldLists: FieldInfo[][] = []
  const win = window
  vi.spyOn(win, 'postMessage').mockImplementation((data: unknown) => {
    if (!isToContent(data)) return
    if (data.type === 'state') posted.push(data.state)
    else fieldLists.push(data.fields)
  })
  const dom = fakeDom()
  controller = startController({ win, getForm: () => form, getView: () => view, dom, intervalMs: 60_000 })
  return {
    controller,
    dom,
    posted,
    fieldLists,
    setForm: (next: FormContext | null) => (form = next),
    setView: (next: DetectedView | null) => (view = next),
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
    expect(posted.at(-1)?.view).toBeNull()
  })

  it('reports the open view when no form is open', () => {
    const { posted } = start(null, { entityName: 'account', viewId: VIEW, viewType: 'savedquery' })
    expect(posted.at(-1)?.form).toBeNull()
    expect(posted.at(-1)?.view).toEqual({
      entityName: 'account',
      org: null,
      tableId: null,
      tableLookup: 'idle',
      viewId: VIEW,
      viewType: 'savedquery',
    })
  })

  it('resets when the user switches view, opens a record, or goes back', () => {
    const { controller, setForm, setView } = start(null, { entityName: 'account', viewId: VIEW, viewType: 'savedquery' })
    expect(controller.state().view?.viewId).toBe(VIEW)

    setView({ entityName: 'account', viewId: OTHER_VIEW, viewType: 'userquery' })
    controller.tick()
    expect(controller.state().view).toMatchObject({ viewId: OTHER_VIEW, viewType: 'userquery' })
    expect(controller.state().form).toBeNull()

    setForm(fakeForm({ entityName: 'account', id: '{A}' }))
    setView(null)
    controller.tick()
    expect(controller.state().form).toMatchObject({ entityName: 'account' })
    expect(controller.state().view).toBeNull()

    setForm(null)
    setView({ entityName: 'account', viewId: VIEW, viewType: 'savedquery' })
    controller.tick()
    expect(controller.state().form).toBeNull()
    expect(controller.state().view).toMatchObject({ viewId: VIEW, viewType: 'savedquery' })
  })

  it('looks up the table id for the open view', async () => {
    const org = { url: 'https://contoso.crm.dynamics.com', environmentId: ENV }
    vi.spyOn(window, 'postMessage').mockImplementation(() => undefined)
    const getTableId = vi.fn(async () => TABLE)
    controller = startController({
      win: window,
      getForm: () => null,
      getView: () => ({ entityName: 'account', viewId: VIEW, viewType: 'savedquery' }),
      getOrg: () => org,
      getTableId,
      dom: fakeDom(),
      intervalMs: 60_000,
    })
    controller.handle({ type: 'find-table-id' })
    await vi.waitFor(() => expect(controller?.state().view).toMatchObject({ tableId: TABLE, tableLookup: 'done' }))
    expect(getTableId).toHaveBeenCalledWith('https://contoso.crm.dynamics.com', 'account')
  })

  it('reports the open form and answers hello', () => {
    const { controller, posted } = start(fakeForm({ entityName: 'contact' }))
    controller.handle({ type: 'hello' })
    expect(posted.at(-1)?.form).toEqual({ entityName: 'contact', org: null, tableId: null, tableLookup: 'idle' })
    expect(posted).toHaveLength(2)
  })

  it('reports the org with the form and looks up the table id only when asked', async () => {
    const org = { url: 'https://contoso.crm.dynamics.com', environmentId: ENV }
    vi.spyOn(window, 'postMessage').mockImplementation(() => undefined)
    const getTableId = vi.fn(async () => TABLE)
    controller = startController({ win: window, getForm: () => fakeForm({}), getOrg: () => org, getTableId, dom: fakeDom(), intervalMs: 60_000 })
    expect(controller.state().form).toEqual({ entityName: 'account', org, tableId: null, tableLookup: 'idle' })
    expect(getTableId).not.toHaveBeenCalled()

    controller.handle({ type: 'find-table-id' })
    expect(controller.state().form?.tableLookup).toBe('loading')
    await vi.waitFor(() => expect(controller?.state().form).toMatchObject({ tableId: TABLE, tableLookup: 'done' }))
    expect(getTableId).toHaveBeenCalledWith('https://contoso.crm.dynamics.com', 'account')

    controller.handle({ type: 'find-table-id' })
    expect(getTableId).toHaveBeenCalledOnce()
  })

  it('remembers a table id for the next record of the same table', async () => {
    const org = { url: 'https://contoso.crm.dynamics.com', environmentId: ENV }
    let form = fakeForm({ id: '{A}' })
    vi.spyOn(window, 'postMessage').mockImplementation(() => undefined)
    const getTableId = vi.fn(async () => TABLE)
    controller = startController({ win: window, getForm: () => form, getOrg: () => org, getTableId, dom: fakeDom(), intervalMs: 60_000 })
    controller.handle({ type: 'find-table-id' })
    await vi.waitFor(() => expect(controller?.state().form?.tableLookup).toBe('done'))

    form = fakeForm({ id: '{B}' })
    controller.tick()
    expect(controller.state().form).toMatchObject({ tableId: TABLE, tableLookup: 'done' })
    expect(getTableId).toHaveBeenCalledOnce()
  })

  it('reports a failed lookup, and skips it without an environment id', async () => {
    const org = { url: 'https://contoso.crm.dynamics.com', environmentId: ENV }
    let currentOrg: typeof org | { url: string; environmentId: null } = org
    vi.spyOn(window, 'postMessage').mockImplementation(() => undefined)
    const getTableId = vi.fn(async () => null)
    controller = startController({ win: window, getForm: () => fakeForm({}), getOrg: () => currentOrg, getTableId, dom: fakeDom(), intervalMs: 60_000 })
    controller.handle({ type: 'find-table-id' })
    await vi.waitFor(() => expect(controller?.state().form?.tableLookup).toBe('failed'))
    controller?.stop()

    currentOrg = { url: 'https://crm.contoso.com', environmentId: null }
    controller = startController({ win: window, getForm: () => fakeForm({}), getOrg: () => currentOrg, getTableId, dom: fakeDom(), intervalMs: 60_000 })
    controller.handle({ type: 'find-table-id' })
    expect(controller.state().form?.tableLookup).toBe('idle')
    expect(getTableId).toHaveBeenCalledOnce()
  })

  it('ignores a table id that arrives after the form changed', async () => {
    let resolve: (id: string) => void = () => undefined
    let form: FormContext | null = fakeForm({})
    vi.spyOn(window, 'postMessage').mockImplementation(() => undefined)
    controller = startController({
      win: window,
      getForm: () => form,
      getOrg: () => ({ url: 'https://contoso.crm.dynamics.com', environmentId: ENV }),
      getTableId: () => new Promise<string>((done) => (resolve = done)),
      dom: fakeDom(),
      intervalMs: 60_000,
    })
    controller.handle({ type: 'find-table-id' })
    form = null
    controller.tick()
    resolve(TABLE)
    await Promise.resolve()
    expect(controller.state().form).toBeNull()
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
    expect(dom.removeBadges).toHaveBeenCalled()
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

  describe('fields', () => {
    function fieldsForm(): { form: FormContext; phone: FakeAttribute; name: FakeAttribute } {
      const phone = fakeAttribute('telephone1', 'none', { value: '555-0150' })
      const name = fakeAttribute('name', 'required', { value: 'Fourth Coffee' })
      const form = fakeForm({
        attributes: [phone, name],
        controls: [fakeControl('telephone1', { label: 'Phone', attribute: phone }), fakeControl('name', { label: 'Account Name', attribute: name })],
      })
      return { form, phone, name }
    }

    it('counts changed fields on every tick, even with the popover closed', () => {
      const { form, phone } = fieldsForm()
      const { controller, fieldLists } = start(form)
      expect(controller.state().dirtyCount).toBe(0)

      phone.setValue('555-0199')
      controller.tick()

      expect(controller.state().dirtyCount).toBe(1)
      expect(fieldLists).toHaveLength(0)
    })

    it('sends the list while the popover is open, and only when it changes', () => {
      const { form } = fieldsForm()
      const { controller, fieldLists } = start(form)

      controller.handle({ type: 'set-fields', open: true, changedOnly: false, expanded: null })
      expect(fieldLists.at(-1)?.map((field) => field.name)).toEqual(['name', 'telephone1'])

      controller.tick()
      expect(fieldLists).toHaveLength(1)

      controller.handle({ type: 'set-fields', open: false, changedOnly: false, expanded: null })
      controller.tick()
      expect(fieldLists).toHaveLength(1)
    })

    it('refreshes the list and the count when a field changes', async () => {
      const { form, phone } = fieldsForm()
      const { controller, fieldLists } = start(form)
      controller.handle({ type: 'set-fields', open: true, changedOnly: false, expanded: null })

      phone.setValue('555-0199')
      phone.setValue('555-0123')
      await Promise.resolve()

      expect(fieldLists).toHaveLength(2)
      expect(fieldLists.at(-1)?.find((field) => field.name === 'telephone1')).toMatchObject({ value: '555-0123', dirty: true })
      expect(controller.state().dirtyCount).toBe(1)
    })

    it('dots changed fields only with the Changed filter, and removes the dots on close', () => {
      const { form, phone } = fieldsForm()
      const { controller, dom } = start(form)
      phone.dirty = true

      controller.handle({ type: 'set-fields', open: true, changedOnly: false, expanded: null })
      expect(dom.addDot).not.toHaveBeenCalled()

      controller.handle({ type: 'set-fields', open: true, changedOnly: true, expanded: null })
      expect(dom.addDot).toHaveBeenCalledWith('telephone1')

      dom.removeDots.mockClear()
      controller.handle({ type: 'set-fields', open: false, changedOnly: false, expanded: null })
      expect(dom.removeDots).toHaveBeenCalled()
      expect(phone.handlers.size).toBe(0)
    })

    it('follows the user to the next record and clears the old dots', () => {
      const first = fieldsForm()
      const { controller, dom, fieldLists, setForm } = start(first.form)
      controller.handle({ type: 'set-fields', open: true, changedOnly: true, expanded: null })

      const next = fieldsForm()
      next.form.data.entity.getId = () => '{B}'
      setForm(next.form)
      dom.removeDots.mockClear()
      controller.tick()

      expect(dom.removeDots).toHaveBeenCalled()
      expect(first.phone.handlers.size).toBe(0)
      expect(next.phone.handlers.size).toBe(1)
      expect(fieldLists).toHaveLength(2)
    })

    it('focuses a field, and reports one that is not on the form', () => {
      const { form } = fieldsForm()
      const { controller, dom } = start(form)

      controller.handle({ type: 'focus-field', name: 'telephone1' })
      expect(dom.scrollToField).toHaveBeenCalledWith('telephone1')
      expect(controller.state().error).toBeNull()

      controller.handle({ type: 'focus-field', name: 'missing' })
      expect(controller.state().error).toBe("missing isn't on this form.")
    })
  })
})
