import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import {
  clampPosition,
  defaultPlacement,
  placementPosition,
  snapPlacement,
  type Edge,
  type Placement,
  type Point,
  type Size,
} from './placement'
import type { PlacementStore } from './placementStore'

/** How far the pointer must move before a press becomes a drag, so clicks still work. */
const DRAG_THRESHOLD = 4

const ARROW_EDGES: Record<string, Edge> = {
  ArrowUp: 'top',
  ArrowDown: 'bottom',
  ArrowLeft: 'left',
  ArrowRight: 'right',
}

function readViewport(): Size {
  return { width: document.documentElement.clientWidth || window.innerWidth, height: document.documentElement.clientHeight || window.innerHeight }
}

/** Where the dock is, so a popover can open next to it. */
export interface DockFrame {
  edge: Edge
  rect: Point & Size
  viewport: Size
}

const DockContext = createContext<DockFrame>({
  edge: defaultPlacement.edge,
  rect: { left: 0, top: 0, width: 0, height: 0 },
  viewport: { width: 0, height: 0 },
})

export function useDockFrame(): DockFrame {
  return useContext(DockContext)
}

interface DragStart {
  pointerId: number
  x: number
  y: number
  origin: Point
  moved: boolean
}

/**
 * Positions its children on an edge of the window. Drag it by the handle or
 * the pill's padding and it snaps to the nearest edge on release. The arrow
 * keys on the handle move it to an edge.
 */
export function Dock({ store, children }: { store: PlacementStore; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<DragStart | null>(null)
  const [placement, setPlacement] = useState<Placement>(defaultPlacement)
  const [dragPosition, setDragPosition] = useState<Point | null>(null)
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  const [viewport, setViewport] = useState<Size>(readViewport)
  // Hidden until the saved position loads, so it doesn't jump from the default spot.
  const [ready, setReady] = useState(false)
  // Animate only moves the user makes, not loading or resizing.
  const [animate, setAnimate] = useState(false)

  useEffect(() => {
    let live = true
    void store.load().then((saved) => {
      if (!live) return
      if (saved) setPlacement(saved)
      setReady(true)
    })
    return () => {
      live = false
    }
  }, [store])

  useEffect(() => {
    const onResize = () => setViewport(readViewport())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Measure the dock after every render, before paint. It changes size when it
  // turns vertical or shows an error. Setting the same size again is a no-op,
  // so this settles after one extra render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const width = el.offsetWidth
    const height = el.offsetHeight
    setSize((current) => (current.width === width && current.height === height ? current : { width, height }))
  })

  const position = dragPosition ?? placementPosition(placement, size, viewport)
  const frame = useMemo<DockFrame>(
    () => ({ edge: placement.edge, rect: { ...position, ...size }, viewport }),
    [placement.edge, position.left, position.top, size, viewport], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const place = (next: Placement) => {
    setAnimate(true)
    setPlacement(next)
    store.save(next)
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.target as Element
    // Buttons keep their clicks, and popovers their text selection. Only the
    // handle and the pill's padding start a drag.
    if (event.button !== 0) return
    if (!target.closest('.handle') && (target.closest('button') || !target.closest('.pill'))) return
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, origin: position, moved: false }
    // Capture now, so a fast move that leaves the pill still reaches the dock.
    ref.current?.setPointerCapture?.(event.pointerId)
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current
    if (!start || start.pointerId !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (!start.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return
      start.moved = true
    }
    setDragPosition(clampPosition({ left: start.origin.left + dx, top: start.origin.top + dy }, size, viewport))
  }

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current
    if (!start || start.pointerId !== event.pointerId) return
    drag.current = null
    if (ref.current?.hasPointerCapture?.(event.pointerId)) ref.current.releasePointerCapture(event.pointerId)
    if (!start.moved || !dragPosition) return
    setDragPosition(null)
    place(snapPlacement({ x: dragPosition.left + size.width / 2, y: dragPosition.top + size.height / 2 }, viewport))
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = ARROW_EDGES[event.key]
    if (!next || !(event.target as Element).closest('.handle')) return
    event.preventDefault()
    place({ edge: next, offset: next === placement.edge ? placement.offset : 0.5 })
  }

  return (
    <div
      ref={ref}
      className="dock"
      data-edge={placement.edge}
      data-dragging={dragPosition ? 'true' : undefined}
      data-animate={animate && !dragPosition ? 'true' : undefined}
      style={{ left: position.left, top: position.top, visibility: ready ? undefined : 'hidden' }}
      onTransitionEnd={() => setAnimate(false)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
    >
      <DockContext.Provider value={frame}>{children}</DockContext.Provider>
    </div>
  )
}
