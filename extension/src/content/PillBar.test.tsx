import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { initialState, type LensState } from '../bridge/protocol'
import { PillBar } from './PillBar'

const onForm: LensState = { ...initialState, form: { entityName: 'account', org: null, tableId: null, tableLookup: 'idle' } }

afterEach(cleanup)

describe('PillBar', () => {
  it('renders nothing when no form is open', () => {
    const { container } = render(<PillBar state={initialState} send={vi.fn()} />)
    expect(container.innerHTML).toBe('')
  })

  it('shows only the logo and Open on a view', () => {
    const onView: LensState = {
      ...initialState,
      view: {
        entityName: 'account',
        org: null,
        tableId: null,
        tableLookup: 'idle',
        viewId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        viewType: 'savedquery',
      },
    }
    render(<PillBar state={onView} send={vi.fn()} />)
    expect(screen.getByRole('toolbar', { name: 'Dyno Lens' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Names' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'God mode' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Fields' })).toBeNull()
  })

  it('shows both toggles off on a form', () => {
    render(<PillBar state={onForm} send={vi.fn()} />)
    expect(screen.getByRole('toolbar', { name: 'Dyno Lens' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Names' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: 'God mode' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('sends the opposite of the current toggle state', () => {
    const send = vi.fn()
    render(<PillBar state={{ ...onForm, godMode: true, godModeChanges: 3 }} send={send} />)

    fireEvent.click(screen.getByRole('button', { name: 'Names' }))
    fireEvent.click(screen.getByRole('button', { name: 'God mode' }))

    expect(send).toHaveBeenNthCalledWith(1, { type: 'set-names', on: true })
    expect(send).toHaveBeenNthCalledWith(2, { type: 'set-god-mode', on: false })
    expect(screen.getByRole('button', { name: 'God mode' }).title).toBe('God mode changed 3 things. Click to undo.')
  })

  it('shows an error from the page', () => {
    render(<PillBar state={{ ...onForm, error: 'Open a form first.' }} send={vi.fn()} />)
    expect(screen.getByRole('status').textContent).toBe('Open a form first.')
  })
})
