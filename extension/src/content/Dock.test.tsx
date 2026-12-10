import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Dock } from './Dock'
import type { Placement } from './placement'
import { createPlacementStore, type PlacementStore } from './placementStore'

function memoryStore(saved: Placement | null = null): PlacementStore & { saved: Placement | null } {
  const store = {
    saved,
    load: vi.fn(async () => store.saved),
    save: vi.fn((placement: Placement) => void (store.saved = placement)),
  }
  return store
}

async function renderDock(store: PlacementStore) {
  const onToggle = vi.fn()
  render(
    <Dock store={store}>
      <div className="pill">
        <button type="button" className="handle" aria-label="Move Dyno Lens" />
        <button type="button" className="toggle" onClick={onToggle}>
          Names
        </button>
      </div>
    </Dock>,
  )
  // Wait for the saved position to load. Until then the dock is hidden.
  await act(async () => {})
  const dock = document.querySelector<HTMLElement>('.dock')!
  return { dock, onToggle }
}

beforeEach(() => {
  Object.defineProperty(document.documentElement, 'clientWidth', { value: 1000, configurable: true })
  Object.defineProperty(document.documentElement, 'clientHeight', { value: 600, configurable: true })
})

afterEach(cleanup)

describe('Dock', () => {
  it('starts on the bottom edge', async () => {
    const { dock } = await renderDock(memoryStore())
    expect(dock.dataset.edge).toBe('bottom')
  })

  it('restores the saved position', async () => {
    const { dock } = await renderDock(memoryStore({ edge: 'left', offset: 0.3 }))
    expect(dock.dataset.edge).toBe('left')
  })

  it('moves to an edge with the arrow keys on the handle and saves it', async () => {
    const store = memoryStore()
    const { dock } = await renderDock(store)

    fireEvent.keyDown(screen.getByRole('button', { name: 'Move Dyno Lens' }), { key: 'ArrowRight' })

    expect(dock.dataset.edge).toBe('right')
    expect(store.save).toHaveBeenCalledWith({ edge: 'right', offset: 0.5 })
  })

  it('snaps to the nearest edge after a drag', async () => {
    const store = memoryStore()
    const { dock } = await renderDock(store)
    const handle = screen.getByRole('button', { name: 'Move Dyno Lens' })

    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 500, clientY: 580 })
    fireEvent.pointerMove(dock, { pointerId: 1, clientX: 20, clientY: 150 })
    expect(dock.dataset.dragging).toBe('true')
    fireEvent.pointerUp(dock, { pointerId: 1, clientX: 20, clientY: 150 })

    expect(dock.dataset.dragging).toBeUndefined()
    expect(dock.dataset.edge).toBe('left')
    expect(store.save).toHaveBeenCalledTimes(1)
  })

  it('does not drag from a toggle, so its click still works', async () => {
    const store = memoryStore()
    const { dock, onToggle } = await renderDock(store)
    const toggle = screen.getByRole('button', { name: 'Names' })

    fireEvent.pointerDown(toggle, { pointerId: 1, button: 0, clientX: 500, clientY: 580 })
    fireEvent.pointerMove(dock, { pointerId: 1, clientX: 100, clientY: 100 })
    fireEvent.pointerUp(dock, { pointerId: 1 })
    fireEvent.click(toggle)

    expect(dock.dataset.dragging).toBeUndefined()
    expect(store.save).not.toHaveBeenCalled()
    expect(onToggle).toHaveBeenCalledTimes(1)
  })
})

describe('createPlacementStore', () => {
  it('ignores a corrupt saved value and storage errors', async () => {
    const storage = { get: vi.fn(async () => ({ 'dynoLens.placement': { edge: 'nowhere' } })), set: vi.fn(async () => {}) }
    expect(await createPlacementStore(storage).load()).toBeNull()

    const failing = { get: vi.fn(async () => Promise.reject(new Error('gone'))), set: vi.fn(async () => Promise.reject(new Error('gone'))) }
    expect(await createPlacementStore(failing).load()).toBeNull()
    expect(() => createPlacementStore(failing).save({ edge: 'top', offset: 0.5 })).not.toThrow()
    expect(await createPlacementStore(null).load()).toBeNull()
  })
})
