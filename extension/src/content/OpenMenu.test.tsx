import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { initialState, type LensState } from '../bridge/protocol'
import { LAUNCH_TIMEOUT_MS } from './launch'
import { PillBar } from './PillBar'

const env = '6f2e1a0b-1c2d-4e5f-8a9b-0c1d2e3f4a5b'
const tableId = '5de4cdc8-3ff4-421f-ad8f-4419b0f2bfb7'
const onForm: LensState = {
  ...initialState,
  form: { entityName: 'account', org: { url: 'https://contoso.crm.dynamics.com', environmentId: env }, tableId, tableLookup: 'done' },
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const openButton = () => screen.getByRole('button', { name: 'Open' })
const menu = () => screen.getByRole('menu', { name: 'Open' })
const item = (name: RegExp) => within(menu()).getByRole('menuitem', { name })

function openMenu(state: LensState = onForm, send = vi.fn()) {
  render(<PillBar state={state} send={send} />)
  fireEvent.click(openButton())
  return menu()
}

describe('Open menu', () => {
  it('follows the Fields button after a divider and is closed at first', () => {
    render(<PillBar state={onForm} send={vi.fn()} />)
    const toolbar = screen.getByRole('toolbar', { name: 'Dyno Lens' })
    const children = Array.from(toolbar.children)
    expect(children.at(-1)).toBe(openButton())
    expect(children.at(-2)?.className).toBe('divider')
    expect(openButton().getAttribute('aria-haspopup')).toBe('menu')
    expect(openButton().getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('lists the maker portal and Dyno links for the table', () => {
    openMenu()
    expect(openButton().getAttribute('aria-expanded')).toBe('true')
    expect(openButton().getAttribute('aria-controls')).toBe(menu().id)

    const maker = item(/Maker portal/)
    expect(maker.getAttribute('href')).toBe(`https://make.powerapps.com/environments/${env}/solutions/fd140aaf-4df4-11dd-bd17-0019b9312238/entities/${tableId}`)
    expect(maker.getAttribute('target')).toBe('_blank')
    expect(maker.getAttribute('rel')).toBe('noopener noreferrer')
    expect(item(/Dyno/).getAttribute('href')).toBe('dyno://open?org=https%3A%2F%2Fcontoso.crm.dynamics.com&table=account')
    expect(item(/Dyno/).textContent).toContain('Attribute Explorer on account')
  })

  it('moves focus to the item under the pointer, so only that item is highlighted', () => {
    openMenu()
    const [maker, dyno] = within(menu()).getAllByRole('menuitem')
    expect(document.activeElement).toBe(maker)
    fireEvent.pointerMove(dyno.querySelector('.menu-title')!)
    expect(document.activeElement).toBe(dyno)
  })

  it('focuses the first item and moves with the arrow keys, Home and End', () => {
    openMenu()
    const [maker, dyno] = within(menu()).getAllByRole('menuitem')
    expect(document.activeElement).toBe(maker)

    fireEvent.keyDown(maker, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(dyno)
    fireEvent.keyDown(dyno, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(maker)
    fireEvent.keyDown(maker, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(dyno)
    fireEvent.keyDown(dyno, { key: 'Home' })
    expect(document.activeElement).toBe(maker)
    fireEvent.keyDown(maker, { key: 'End' })
    expect(document.activeElement).toBe(dyno)
  })

  it('opens from the keyboard on the button, at the last item with the up arrow', () => {
    render(<PillBar state={onForm} send={vi.fn()} />)
    fireEvent.keyDown(openButton(), { key: 'ArrowUp' })
    expect(document.activeElement).toBe(item(/Dyno/))
  })

  it('closes on Esc and gives focus back to the button', () => {
    openMenu()
    fireEvent.keyDown(item(/Maker portal/), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(openButton())
  })

  it('closes on Tab, on a press outside, and on a second click of the button', () => {
    openMenu()
    fireEvent.keyDown(item(/Maker portal/), { key: 'Tab' })
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.click(openButton())
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.click(openButton())
    fireEvent.click(openButton())
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('looks up the table id when it first opens, and says so', () => {
    const send = vi.fn()
    const looking: LensState = { ...onForm, form: { ...onForm.form!, tableId: null, tableLookup: 'idle' } }
    openMenu(looking, send)
    expect(send).toHaveBeenCalledWith({ type: 'find-table-id' })
    expect(item(/Maker portal/).getAttribute('aria-disabled')).toBe('true')
    expect(item(/Maker portal/).textContent).toContain('Finding the table')
  })

  it('does not look up the table id again once it has one, and explains a failed lookup', () => {
    const send = vi.fn()
    openMenu(onForm, send)
    expect(send).not.toHaveBeenCalledWith({ type: 'find-table-id' })
    cleanup()

    openMenu({ ...onForm, form: { ...onForm.form!, tableId: null, tableLookup: 'failed' } }, send)
    expect(send).not.toHaveBeenCalledWith({ type: 'find-table-id' })
    expect(item(/Maker portal/).textContent).toContain('Couldn’t find this table')
  })

  it('closes when the window loses focus', () => {
    openMenu()
    act(() => void window.dispatchEvent(new Event('blur')))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('closes the Fields popover, and the Fields button closes the menu', () => {
    render(<PillBar state={onForm} send={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Fields' }))
    expect(screen.getByRole('dialog')).toBeTruthy()

    fireEvent.click(openButton())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(menu()).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Fields' }))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('disables the maker portal without an environment id, and both without an org', () => {
    openMenu({ ...onForm, form: { entityName: 'account', org: { url: 'https://crm.contoso.com', environmentId: null }, tableId: null, tableLookup: 'idle' } })
    expect(item(/Maker portal/).getAttribute('aria-disabled')).toBe('true')
    expect(item(/Maker portal/).hasAttribute('href')).toBe(false)
    expect(item(/Maker portal/).textContent).toContain('Not available on-premises')
    expect(item(/Dyno/).hasAttribute('aria-disabled')).toBe(false)
    cleanup()

    openMenu({ ...onForm, form: { entityName: 'account', org: null, tableId: null, tableLookup: 'idle' } })
    expect(item(/Maker portal/).getAttribute('aria-disabled')).toBe('true')
    expect(item(/Dyno/).getAttribute('aria-disabled')).toBe('true')
    expect(item(/Dyno/).hasAttribute('href')).toBe(false)
  })

  it('opens Dyno from a hidden frame, not by navigating the page', () => {
    vi.useFakeTimers()
    openMenu()
    const notCancelled = fireEvent.click(item(/Dyno/))
    expect(notCancelled).toBe(false)
    const frame = document.querySelector('iframe')
    expect(frame?.getAttribute('src')).toBe('dyno://open?org=https%3A%2F%2Fcontoso.crm.dynamics.com&table=account')
    expect(frame?.hidden).toBe(true)
    frame?.remove()
  })

  it('closes when Dyno takes focus', () => {
    vi.useFakeTimers()
    openMenu()
    fireEvent.click(item(/Dyno/))
    expect(item(/Dyno/).textContent).toContain('Opening Dyno…')

    act(() => void window.dispatchEvent(new Event('blur')))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('offers the download page when nothing opened the link', () => {
    vi.useFakeTimers()
    openMenu()
    fireEvent.click(item(/Dyno/))
    act(() => void vi.advanceTimersByTime(LAUNCH_TIMEOUT_MS))

    const download = item(/Get Dyno/)
    expect(download.getAttribute('href')).toBe('https://dyno.abdallahnagy.com/download')
    expect(download.getAttribute('target')).toBe('_blank')
    expect(document.activeElement).toBe(download)
    expect(screen.getByRole('status').textContent).toBe('Dyno did not open. Get Dyno is in the menu.')
    expect(item(/Dyno$|Attribute Explorer/).textContent).toContain('Attribute Explorer on account')
  })

  it('activates the focused item with Space', () => {
    openMenu()
    const maker = item(/Maker portal/)
    const onClick = vi.fn((event: MouseEvent) => event.preventDefault())
    maker.addEventListener('click', onClick)
    fireEvent.keyDown(maker, { key: ' ' })
    expect(onClick).toHaveBeenCalledOnce()
  })
})

describe('Open menu on a view', () => {
  const viewId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
  const onView: LensState = {
    ...initialState,
    view: {
      entityName: 'account',
      org: { url: 'https://contoso.crm.dynamics.com', environmentId: env },
      tableId,
      tableLookup: 'done',
      viewId,
      viewType: 'savedquery',
    },
  }

  it('lists Maker portal, then FetchXML Builder, FetchXML Tester and Attribute Explorer', () => {
    openMenu(onView)
    const titles = within(menu())
      .getAllByRole('menuitem')
      .map((entry) => entry.querySelector('.menu-title')?.textContent)
    expect(titles).toEqual(['Maker portal', 'FetchXML Builder', 'FetchXML Tester', 'Attribute Explorer'])
    expect(item(/FetchXML Builder/).getAttribute('href')).toBe(
      `dyno://open?org=https%3A%2F%2Fcontoso.crm.dynamics.com&table=account&tool=fetchxml-builder&view=${viewId}&viewType=savedquery`,
    )
    expect(item(/FetchXML Tester/).getAttribute('href')).toBe(
      `dyno://open?org=https%3A%2F%2Fcontoso.crm.dynamics.com&table=account&tool=fetchxml-tester&view=${viewId}&viewType=savedquery`,
    )
    expect(item(/Maker portal/).getAttribute('href')).toBe(
      `https://make.powerapps.com/environments/${env}/solutions/fd140aaf-4df4-11dd-bd17-0019b9312238/entities/${tableId}/views`,
    )
    expect(item(/Attribute Explorer/).getAttribute('href')).toBe('dyno://open?org=https%3A%2F%2Fcontoso.crm.dynamics.com&table=account')
  })

  it('shares one launch state across the Dyno items and offers Get Dyno when nothing opened', () => {
    vi.useFakeTimers()
    openMenu(onView)
    fireEvent.click(item(/FetchXML Builder/))
    expect(item(/FetchXML Builder/).textContent).toContain('Opening Dyno…')
    act(() => void vi.advanceTimersByTime(LAUNCH_TIMEOUT_MS))
    expect(item(/Get Dyno/).getAttribute('href')).toBe('https://dyno.abdallahnagy.com/download')
    expect(item(/FetchXML Tester/).getAttribute('href')).toContain('tool=fetchxml-tester')
  })

  it('disables the maker portal on-premises', () => {
    openMenu({
      ...onView,
      view: { ...onView.view!, org: { url: 'https://crm.contoso.com', environmentId: null }, tableId: null, tableLookup: 'idle' },
    })
    expect(item(/Maker portal/).getAttribute('aria-disabled')).toBe('true')
    expect(item(/Maker portal/).textContent).toContain('Not available on-premises')
  })
})
