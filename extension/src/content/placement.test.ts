import { describe, expect, it } from 'vitest'
import { clampPosition, isPlacement, placementPosition, popoverPosition, snapPlacement } from './placement'

const viewport = { width: 1000, height: 600 }
const pill = { width: 200, height: 40 }
const vertical = { width: 90, height: 120 }

describe('placementPosition', () => {
  it('centers the pill on the bottom edge by default', () => {
    expect(placementPosition({ edge: 'bottom', offset: 0.5 }, pill, viewport)).toEqual({ left: 400, top: 544 })
  })

  it('puts the pill against each edge', () => {
    expect(placementPosition({ edge: 'top', offset: 0.25 }, pill, viewport)).toEqual({ left: 150, top: 16 })
    expect(placementPosition({ edge: 'left', offset: 0.5 }, vertical, viewport)).toEqual({ left: 16, top: 240 })
    expect(placementPosition({ edge: 'right', offset: 0.5 }, vertical, viewport)).toEqual({ left: 894, top: 240 })
  })

  it('keeps the pill inside the window near a corner', () => {
    expect(placementPosition({ edge: 'bottom', offset: 0 }, pill, viewport).left).toBe(8)
    expect(placementPosition({ edge: 'bottom', offset: 1 }, pill, viewport).left).toBe(792)
    expect(placementPosition({ edge: 'right', offset: 1 }, vertical, viewport).top).toBe(472)
  })
})

describe('snapPlacement', () => {
  it('snaps to the nearest edge and keeps the position along it', () => {
    expect(snapPlacement({ x: 800, y: 580 }, viewport)).toEqual({ edge: 'bottom', offset: 0.8 })
    expect(snapPlacement({ x: 500, y: 20 }, viewport)).toEqual({ edge: 'top', offset: 0.5 })
    expect(snapPlacement({ x: 30, y: 300 }, viewport)).toEqual({ edge: 'left', offset: 0.5 })
    expect(snapPlacement({ x: 980, y: 150 }, viewport)).toEqual({ edge: 'right', offset: 0.25 })
  })

  it('keeps the offset between 0 and 1 when dropped outside the window', () => {
    expect(snapPlacement({ x: -50, y: 700 }, viewport).offset).toBeGreaterThanOrEqual(0)
    expect(snapPlacement({ x: 1200, y: 700 }, viewport).offset).toBeLessThanOrEqual(1)
  })
})

describe('clampPosition', () => {
  it('keeps a dragged pill inside the window', () => {
    expect(clampPosition({ left: -20, top: 900 }, pill, viewport)).toEqual({ left: 0, top: 560 })
  })
})

describe('isPlacement', () => {
  it('accepts only a known edge and an offset from 0 to 1', () => {
    expect(isPlacement({ edge: 'left', offset: 0.3 })).toBe(true)
    expect(isPlacement({ edge: 'middle', offset: 0.3 })).toBe(false)
    expect(isPlacement({ edge: 'left', offset: 2 })).toBe(false)
    expect(isPlacement({ edge: 'left', offset: Number.NaN })).toBe(false)
    expect(isPlacement(null)).toBe(false)
  })
})

describe('popoverPosition', () => {
  it('opens above a bar on the bottom edge, centered on it', () => {
    const box = popoverPosition('bottom', { left: 400, top: 544, width: 200, height: 40 }, 300, viewport)
    expect(box).toEqual({ left: 320, top: 236, width: 360, maxHeight: 480 })
  })

  it('opens below a bar on the top edge', () => {
    const box = popoverPosition('top', { left: 400, top: 16, width: 200, height: 40 }, 300, viewport)
    expect(box).toMatchObject({ top: 64, maxHeight: 480 })
  })

  it('stays inside the window when the bar is in a corner', () => {
    expect(popoverPosition('bottom', { left: 8, top: 544, width: 200, height: 40 }, 300, viewport).left).toBe(8)
    expect(popoverPosition('top', { left: 792, top: 16, width: 200, height: 40 }, 300, viewport).left).toBe(632)
  })

  it('opens to the right of a bar on the left edge and to the left on the right edge', () => {
    const left = popoverPosition('left', { left: 16, top: 240, width: 90, height: 120 }, 300, viewport)
    expect(left).toEqual({ left: 114, top: 150, width: 360, maxHeight: 480 })
    const right = popoverPosition('right', { left: 894, top: 240, width: 90, height: 120 }, 300, viewport)
    expect(right).toEqual({ left: 526, top: 150, width: 360, maxHeight: 480 })
  })

  it('limits its height to the room above the bar', () => {
    const box = popoverPosition('bottom', { left: 400, top: 200, width: 200, height: 40 }, 600, viewport)
    expect(box).toMatchObject({ top: 8, maxHeight: 184 })
  })
})
