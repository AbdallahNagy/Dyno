import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { initialState, type FieldInfo, type LensState } from '../bridge/protocol'
import { PillBar } from './PillBar'

const onForm: LensState = { ...initialState, form: { entityName: 'account', org: null, tableId: null, tableLookup: 'idle' } }

const fields: FieldInfo[] = [
  { name: 'name', label: 'Account Name', type: 'string', value: 'Fourth Coffee', dirty: false, onForm: true },
  { name: 'telephone1', label: 'Phone', type: 'string', value: '555-0199', dirty: true, onForm: true },
  { name: 'statuscode', label: 'Status Reason', type: 'optionset', value: 'On hold', dirty: false, onForm: true },
  { name: 'new_erpsynckey', label: 'new_erpsynckey', type: 'string', value: '', dirty: false, onForm: false },
]

const statusOptions: FieldInfo = {
  ...fields[2],
  options: [
    { value: 1, label: 'Active' },
    { value: 2, label: 'On hold' },
  ],
  selected: [2],
}

afterEach(cleanup)

function openPopover(list: FieldInfo[] = fields, dirtyCount = 1) {
  const send = vi.fn()
  const state = { ...onForm, dirtyCount }
  const view = render(<PillBar state={state} send={send} fields={[]} />)
  fireEvent.click(screen.getByRole('button', { name: /^Fields/ }))
  // The page script answers with the list.
  view.rerender(<PillBar state={state} send={send} fields={list} />)
  const dialog = screen.getByRole('dialog', { name: 'Fields' })
  const rows = () => within(within(dialog).getByRole('list', { name: 'Fields' })).queryAllByRole('listitem')
  return { send, dialog, rows, rerender: (next: FieldInfo[]) => view.rerender(<PillBar state={state} send={send} fields={next} />) }
}

describe('Fields button', () => {
  it('shows the number of changed fields', () => {
    render(<PillBar state={{ ...onForm, dirtyCount: 2 }} send={vi.fn()} />)
    const button = screen.getByRole('button', { name: 'Fields, 2 changed' })
    expect(button.textContent).toBe('Fields2')
    expect(button.getAttribute('aria-expanded')).toBe('false')
  })

  it('opens the popover, focuses the search box and asks for the field list', () => {
    const { send, dialog } = openPopover()
    expect(screen.getByRole('button', { name: /^Fields/ }).getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(within(dialog).getByRole('searchbox', { name: 'Search fields' }))
    expect(send).toHaveBeenCalledWith({ type: 'set-fields', open: true, changedOnly: false, expanded: null })
  })

  it('closes on a second click and stops the updates', () => {
    const { send } = openPopover()
    fireEvent.click(screen.getByRole('button', { name: /^Fields/ }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(send).toHaveBeenLastCalledWith({ type: 'set-fields', open: false, changedOnly: false, expanded: null })
  })
})

describe('FieldsPopover', () => {
  it('lists each field with its label, logical name and value', () => {
    const { rows } = openPopover()
    expect(rows()).toHaveLength(4)
    expect(rows()[0].textContent).toBe('Account NameFourth Coffeename')
    expect(rows()[3].textContent).toContain('Empty')
    expect(screen.getByText('4 fields')).toBeTruthy()
  })

  it('says it is loading until the page sends a list', () => {
    render(<PillBar state={onForm} send={vi.fn()} fields={fields} />)
    fireEvent.click(screen.getByRole('button', { name: /^Fields/ }))
    expect(screen.getByText('Loading fields…')).toBeTruthy()
  })

  it('searches display names and logical names, and highlights the match', () => {
    const { dialog, rows } = openPopover()
    const search = within(dialog).getByRole('searchbox')

    fireEvent.change(search, { target: { value: 'phone' } })
    expect(rows()).toHaveLength(1)
    expect(rows()[0].querySelector('mark')?.textContent).toBe('Phone')

    fireEvent.change(search, { target: { value: 'STATUSC' } })
    expect(rows()).toHaveLength(1)
    expect(rows()[0].querySelector('.field-name mark')?.textContent).toBe('statusc')
    expect(screen.getByText('1 of 4 fields')).toBeTruthy()

    fireEvent.change(search, { target: { value: 'nothing' } })
    expect(rows()).toHaveLength(0)
    expect(screen.getByText('No fields match.')).toBeTruthy()
  })

  it('shows only changed fields with the Changed filter and tells the page to mark them', () => {
    const { send, dialog, rows } = openPopover()
    const changed = within(dialog).getByRole('button', { name: 'Changed (1)' })

    fireEvent.click(changed)

    expect(changed.getAttribute('aria-pressed')).toBe('true')
    expect(rows().map((row) => row.querySelector('.field-name')?.textContent)).toEqual(['telephone1'])
    expect(rows()[0].querySelector('.dot')).toBeTruthy()
    expect(within(rows()[0]).getByRole('button', { name: /, changed$/ })).toBeTruthy()
    expect(send).toHaveBeenLastCalledWith({ type: 'set-fields', open: true, changedOnly: true, expanded: null })

    fireEvent.click(within(dialog).getByRole('button', { name: 'All' }))
    expect(rows()).toHaveLength(4)
  })

  it('expands a choice to list its options and marks the current one', () => {
    const { send, dialog, rerender } = openPopover()
    const expand = within(dialog).getByRole('button', { name: 'Options for Status Reason' })
    expect(within(dialog).getAllByRole('button', { name: /^Options for/ })).toHaveLength(1)

    fireEvent.click(expand)
    expect(send).toHaveBeenLastCalledWith({ type: 'set-fields', open: true, changedOnly: false, expanded: 'statuscode' })
    expect(screen.getByText('Loading options…')).toBeTruthy()

    rerender([fields[0], fields[1], statusOptions, fields[3]])
    const options = within(screen.getByRole('list', { name: 'Options for Status Reason' })).getAllByRole('listitem')
    expect(options.map((option) => option.textContent)).toEqual(['Active1', 'On hold2'])
    expect(options[1].getAttribute('aria-current')).toBe('true')
    expect(expand.getAttribute('aria-expanded')).toBe('true')

    fireEvent.click(expand)
    expect(screen.queryByRole('list', { name: 'Options for Status Reason' })).toBeNull()
  })

  it('goes to a field on click, but not to one without a control', () => {
    const { send, rows } = openPopover()
    fireEvent.click(rows()[1].querySelector('.field-main')!)
    expect(send).toHaveBeenLastCalledWith({ type: 'focus-field', name: 'telephone1' })

    send.mockClear()
    const missing = rows()[3].querySelector<HTMLElement>('.field-main')!
    expect(missing.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(missing)
    expect(send).not.toHaveBeenCalled()
  })

  it('moves between the search box and the rows with the arrow keys', () => {
    const { dialog, rows } = openPopover()
    const search = within(dialog).getByRole('searchbox')
    const buttons = () => rows().map((row) => row.querySelector<HTMLElement>('.field-main')!)

    fireEvent.keyDown(search, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(buttons()[0])
    fireEvent.keyDown(buttons()[0], { key: 'ArrowDown' })
    expect(document.activeElement).toBe(buttons()[1])
    fireEvent.keyDown(buttons()[1], { key: 'End' })
    expect(document.activeElement).toBe(buttons()[3])
    fireEvent.keyDown(buttons()[3], { key: 'Home' })
    fireEvent.keyDown(buttons()[0], { key: 'ArrowUp' })
    expect(document.activeElement).toBe(search)
  })

  it('expands a choice with the right arrow and collapses it with the left', () => {
    const { send, rows } = openPopover()
    const status = rows()[2].querySelector<HTMLElement>('.field-main')!
    fireEvent.keyDown(status, { key: 'ArrowRight' })
    expect(send).toHaveBeenLastCalledWith({ type: 'set-fields', open: true, changedOnly: false, expanded: 'statuscode' })
    fireEvent.keyDown(status, { key: 'ArrowLeft' })
    expect(send).toHaveBeenLastCalledWith({ type: 'set-fields', open: true, changedOnly: false, expanded: null })
  })

  it('closes on Escape and returns focus to the Fields button', () => {
    const { send, dialog } = openPopover()
    fireEvent.keyDown(within(dialog).getByRole('searchbox'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Fields/ }))
    expect(send).toHaveBeenLastCalledWith({ type: 'set-fields', open: false, changedOnly: false, expanded: null })
  })
})
