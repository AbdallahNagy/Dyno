/**
 * Where the pill bar sits. It always snaps to one edge of the window, and
 * `offset` is the position of its center along that edge, from 0 (left or top)
 * to 1 (right or bottom). Storing a fraction keeps it in place when the
 * window is resized.
 */
export type Edge = 'top' | 'bottom' | 'left' | 'right'

export interface Placement {
  edge: Edge
  offset: number
}

export interface Size {
  width: number
  height: number
}

export interface Point {
  left: number
  top: number
}

export const defaultPlacement: Placement = { edge: 'bottom', offset: 0.5 }

/** Gap between the pill bar and the edge it is snapped to. */
export const EDGE_GAP = 16
/** Smallest gap to the window corners. */
const CORNER_GAP = 8

const EDGES: readonly Edge[] = ['top', 'bottom', 'left', 'right']

export function isVertical(edge: Edge): boolean {
  return edge === 'left' || edge === 'right'
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max))
const clamp01 = (value: number) => clamp(value, 0, 1)

export function isPlacement(value: unknown): value is Placement {
  if (typeof value !== 'object' || value === null) return false
  const { edge, offset } = value as Record<string, unknown>
  return EDGES.includes(edge as Edge) && typeof offset === 'number' && Number.isFinite(offset) && offset >= 0 && offset <= 1
}

/** The top-left corner of the pill bar for a placement, kept fully inside the window. */
export function placementPosition(placement: Placement, size: Size, viewport: Size): Point {
  const along = isVertical(placement.edge) ? viewport.height : viewport.width
  const length = isVertical(placement.edge) ? size.height : size.width
  const start = clamp(placement.offset * along - length / 2, CORNER_GAP, along - length - CORNER_GAP)

  switch (placement.edge) {
    case 'top':
      return { left: start, top: EDGE_GAP }
    case 'bottom':
      return { left: start, top: viewport.height - size.height - EDGE_GAP }
    case 'left':
      return { left: EDGE_GAP, top: start }
    case 'right':
      return { left: viewport.width - size.width - EDGE_GAP, top: start }
  }
}

/** Keeps a dragged pill bar inside the window. */
export function clampPosition(point: Point, size: Size, viewport: Size): Point {
  return {
    left: clamp(point.left, 0, viewport.width - size.width),
    top: clamp(point.top, 0, viewport.height - size.height),
  }
}

/** Snaps a dropped pill bar, given its center, to the nearest edge. */
export function snapPlacement(center: { x: number; y: number }, viewport: Size): Placement {
  const distances: Record<Edge, number> = {
    top: center.y,
    bottom: viewport.height - center.y,
    left: center.x,
    right: viewport.width - center.x,
  }
  const edge = EDGES.reduce((best, next) => (distances[next] < distances[best] ? next : best))
  const offset = isVertical(edge) ? center.y / viewport.height : center.x / viewport.width
  return { edge, offset: clamp01(offset) }
}

/** Gap between the pill bar and a popover it opens. */
export const POPOVER_GAP = 8
const POPOVER_WIDTH = 360
const POPOVER_HEIGHT = 480

export interface PopoverBox extends Point {
  width: number
  maxHeight: number
}

/**
 * Where a popover goes for a pill bar at `anchor` on `edge`. It opens toward
 * the inside of the window: above the bar on the bottom edge, below it on the
 * top edge, and beside it on the left and right. `height` is the popover's
 * measured height, used to keep it next to the bar and inside the window.
 * `preferredWidth` is the width when the window has room for it.
 */
export function popoverPosition(
  edge: Edge,
  anchor: Point & Size,
  height: number,
  viewport: Size,
  preferredWidth = POPOVER_WIDTH,
): PopoverBox {
  if (!isVertical(edge)) {
    const width = Math.max(0, Math.min(preferredWidth, viewport.width - 2 * CORNER_GAP))
    const left = clamp(anchor.left + anchor.width / 2 - width / 2, CORNER_GAP, viewport.width - width - CORNER_GAP)
    if (edge === 'bottom') {
      const maxHeight = clamp(anchor.top - POPOVER_GAP - CORNER_GAP, 0, POPOVER_HEIGHT)
      return { left, top: anchor.top - POPOVER_GAP - Math.min(height, maxHeight), width, maxHeight }
    }
    const top = anchor.top + anchor.height + POPOVER_GAP
    return { left, top, width, maxHeight: clamp(viewport.height - top - CORNER_GAP, 0, POPOVER_HEIGHT) }
  }

  const room = edge === 'left' ? viewport.width - (anchor.left + anchor.width + POPOVER_GAP) - CORNER_GAP : anchor.left - POPOVER_GAP - CORNER_GAP
  const width = clamp(room, 0, preferredWidth)
  const left = edge === 'left' ? anchor.left + anchor.width + POPOVER_GAP : anchor.left - POPOVER_GAP - width
  const maxHeight = clamp(viewport.height - 2 * CORNER_GAP, 0, POPOVER_HEIGHT)
  const shown = Math.min(height, maxHeight)
  const top = clamp(anchor.top + anchor.height / 2 - shown / 2, CORNER_GAP, viewport.height - shown - CORNER_GAP)
  return { left, top, width, maxHeight }
}
