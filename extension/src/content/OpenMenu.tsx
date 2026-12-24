import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import type { FormInfo, PageCommand, ViewInfo } from '../bridge/protocol'
import { useDockFrame } from './Dock'
import { openInFrame, watchLaunch } from './launch'
import { DOWNLOAD_URL, dynoUrl, dynoViewUrl, makerPortalUrl, makerPortalViewsUrl } from './links'
import { popoverPosition, type Point, type Size } from './placement'

const MENU_WIDTH = 248

type Launch = 'idle' | 'opening' | 'failed'

export interface OpenMenuProps {
  id: string
  form: FormInfo | null
  view: ViewInfo | null
  send: (command: PageCommand) => void
  /** The Open button. The menu opens next to it and gives it focus back on Esc. */
  button: RefObject<HTMLButtonElement | null>
  /** Which item gets focus first: the first, or the last when the menu was opened with the up arrow. */
  initialFocus: 'first' | 'last'
  /** Closes the menu. `restoreFocus` puts focus back on the Open button. */
  onClose: (restoreFocus: boolean) => void
}

function ExternalIcon() {
  return (
    <svg className="menu-icon" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path d="M6 3h7v7M13 3L5.5 10.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function readRect(element: HTMLElement | null): Point & Size {
  const rect = element?.getBoundingClientRect()
  return { left: rect?.left ?? 0, top: rect?.top ?? 0, width: rect?.width ?? 0, height: rect?.height ?? 0 }
}

/**
 * The Open menu: the table in the maker portal, or in Dyno. On a view it also
 * offers FetchXML Builder and FetchXML Tester. Opens next to the Open button,
 * toward the middle of the window.
 */
export function OpenMenu({ id, form, view, send, button, initialFocus, onClose }: OpenMenuProps) {
  const dock = useDockFrame()
  const ref = useRef<HTMLDivElement>(null)
  const stopWatching = useRef<(() => void) | null>(null)
  const [height, setHeight] = useState(0)
  const [anchor, setAnchor] = useState<Point & Size>(() => readRect(button.current))
  const [launch, setLaunch] = useState<Launch>('idle')
  const [openingHref, setOpeningHref] = useState<string | null>(null)

  const table = form ?? view
  const maker = view ? makerPortalViewsUrl(view) : form ? makerPortalUrl(form) : null
  const builder = view ? dynoViewUrl(view, 'fetchxml-builder') : null
  const tester = view ? dynoViewUrl(view, 'fetchxml-tester') : null
  const dyno = table ? dynoUrl(table) : null
  const tableName = table?.entityName ?? ''

  const items = () => Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])

  // Measure before paint, so the menu sits against the button. The dock moves the button.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const next = ref.current?.offsetHeight ?? 0
    setHeight((current) => (current === next ? current : next))
    const rect = readRect(button.current)
    setAnchor((current) =>
      current.left === rect.left && current.top === rect.top && current.width === rect.width && current.height === rect.height ? current : rect,
    )
  })

  useEffect(() => {
    const all = ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]')
    ;(initialFocus === 'last' ? all?.[all.length - 1] : all?.[0])?.focus()
  }, [initialFocus])

  // A press anywhere else closes the menu. Events from the shadow root reach
  // the window retargeted, so look at the composed path.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const path = event.composedPath()
      if ((ref.current && path.includes(ref.current)) || (button.current && path.includes(button.current))) return
      onClose(false)
    }
    // Like any menu, it closes when the window loses focus. That also covers
    // Dyno coming to the front after the browser's "Open Dyno?" prompt.
    const onBlur = () => onClose(false)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [button, onClose])

  useEffect(() => () => stopWatching.current?.(), [])

  // The maker portal link needs the table's metadata id. Look it up the first time the menu opens.
  const needsTableId = !!table?.org?.environmentId && table.tableLookup === 'idle'
  useEffect(() => {
    if (needsTableId) send({ type: 'find-table-id' })
  }, [needsTableId, send])

  useEffect(() => {
    if (launch === 'failed') ref.current?.querySelector<HTMLElement>('[data-item="download"]')?.focus()
  }, [launch])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = items()
    const index = all.indexOf(event.target as HTMLElement)
    switch (event.key) {
      case 'ArrowDown':
        all[(index + 1) % all.length]?.focus()
        break
      case 'ArrowUp':
        all[(index - 1 + all.length) % all.length]?.focus()
        break
      case 'Home':
        all[0]?.focus()
        break
      case 'End':
        all.at(-1)?.focus()
        break
      case 'Escape':
        event.stopPropagation()
        onClose(true)
        break
      case 'Tab':
        // Let focus move on, and close behind it.
        onClose(false)
        return
      case ' ':
        ;(event.target as HTMLElement).click()
        break
      default:
        return
    }
    event.preventDefault()
  }

  const onDisabledClick = (event: MouseEvent) => event.preventDefault()

  // The pointer moves focus, so only one item is highlighted: the one under it.
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const item = (event.target as HTMLElement).closest<HTMLElement>('[role="menuitem"]')
    item?.focus()
  }

  const onDynoClick = (href: string | null) => (event: MouseEvent) => {
    event.preventDefault()
    if (!href || !ref.current) return
    stopWatching.current?.()
    setLaunch('opening')
    setOpeningHref(href)
    // In the shadow root, outside the part React renders.
    const root = ref.current.getRootNode()
    openInFrame(root instanceof ShadowRoot ? root : document.body, href)
    stopWatching.current = watchLaunch(window, (opened) => {
      stopWatching.current = null
      if (opened) onClose(false)
      else setLaunch('failed')
    })
  }

  const box = popoverPosition(dock.edge, anchor, height, dock.viewport, MENU_WIDTH)

  const makerDetail = maker
    ? view
      ? `${tableName} views in Power Apps`
      : `${tableName} in Power Apps`
    : !table?.org
      ? 'Not available for this org'
      : !table.org.environmentId
        ? 'Not available on-premises'
        : table.tableLookup === 'failed'
          ? 'Couldn\u2019t find this table'
          : 'Finding the table\u2026'

  const dynoDetail = (href: string | null, idle: string) =>
    !href ? 'This org has no URL to open' : launch === 'opening' && openingHref === href ? 'Opening Dyno…' : idle

  const dynoItem = (title: string, href: string | null, idle: string) => (
    <a
      role="menuitem"
      className="menu-item"
      tabIndex={-1}
      href={href ?? undefined}
      aria-disabled={href ? undefined : true}
      onClick={href ? onDynoClick(href) : onDisabledClick}
    >
      <span className="menu-text">
        <span className="menu-title">{title}</span>
        <span className="menu-detail">{dynoDetail(href, idle)}</span>
      </span>
    </a>
  )

  return (
    <>
      <div
        ref={ref}
        id={id}
        className="menu"
        role="menu"
        aria-label="Open"
        data-edge={dock.edge}
        style={{ left: box.left, top: box.top, width: box.width, maxHeight: box.maxHeight }}
        onKeyDown={onKeyDown}
        onPointerMove={onPointerMove}
      >
        <a
          role="menuitem"
          className="menu-item"
          tabIndex={-1}
          href={maker ?? undefined}
          target="_blank"
          rel="noopener noreferrer"
          aria-disabled={maker ? undefined : true}
          onClick={maker ? () => onClose(false) : onDisabledClick}
        >
          <span className="menu-text">
            <span className="menu-title">Maker portal</span>
            <span className="menu-detail">{makerDetail}</span>
          </span>
          {maker && <ExternalIcon />}
        </a>
        {view && dynoItem('FetchXML Builder', builder, `FetchXML Builder on ${tableName}`)}
        {view && dynoItem('FetchXML Tester', tester, `FetchXML Tester on ${tableName}`)}
        {view
          ? dynoItem('Attribute Explorer', dyno, `Attribute Explorer on ${tableName}`)
          : dynoItem('Dyno', dyno, `Attribute Explorer on ${tableName}`)}
        {launch === 'failed' && (
          <>
            <div className="menu-separator" role="separator" />
            <a
              role="menuitem"
              className="menu-item"
              data-item="download"
              tabIndex={-1}
              href={DOWNLOAD_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => onClose(false)}
            >
              <span className="menu-text">
                <span className="menu-title">Get Dyno</span>
                <span className="menu-detail">Didn&rsquo;t open? Install Dyno, then try again.</span>
              </span>
              <ExternalIcon />
            </a>
          </>
        )}
      </div>
      <p className="sr-only" role="status">
        {launch === 'failed' ? 'Dyno did not open. Get Dyno is in the menu.' : ''}
      </p>
    </>
  )
}
