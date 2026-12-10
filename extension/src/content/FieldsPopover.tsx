import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { CHOICE_TYPES, type FieldInfo, type PageCommand } from '../bridge/protocol'
import { useDockFrame } from './Dock'
import { popoverPosition } from './placement'

export interface FieldsPopoverProps {
  id: string
  fields: FieldInfo[]
  /** Whether the page script has sent a field list since the popover opened. */
  loaded: boolean
  send: (command: PageCommand) => void
  /** Closes the popover. `restoreFocus` is true when the user closed it from inside. */
  onClose: (restoreFocus: boolean) => void
}

/** Wraps the first match of `query` in a mark. */
function highlight(text: string, query: string): ReactNode {
  if (!query) return text
  const start = text.toLowerCase().indexOf(query)
  if (start < 0) return text
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, start + query.length)}</mark>
      {text.slice(start + query.length)}
    </>
  )
}

function matches(field: FieldInfo, query: string): boolean {
  return !query || field.label.toLowerCase().includes(query) || field.name.toLowerCase().includes(query)
}

function summary(shown: number, total: number, changedOnly: boolean, query: string): string {
  if (shown === 0) {
    if (query) return 'No fields match.'
    return changedOnly ? 'No fields have changed.' : 'This form has no fields.'
  }
  const noun = changedOnly ? (shown === 1 ? 'changed field' : 'changed fields') : shown === 1 ? 'field' : 'fields'
  return shown === total || changedOnly ? `${shown} ${noun}` : `${shown} of ${total} fields`
}

function Chevron() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/**
 * Lists the form's fields with their values. Opens next to the pill bar on
 * the side facing the middle of the window. While it is open the page script
 * keeps the list fresh, and, with the Changed filter on, dots the changed
 * fields on the form.
 */
export function FieldsPopover({ id, fields, loaded, send, onClose }: FieldsPopoverProps) {
  const dock = useDockFrame()
  const ref = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [height, setHeight] = useState(0)
  const [query, setQuery] = useState('')
  const [changedOnly, setChangedOnly] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const uid = useId()
  const titleId = `${uid}-title`
  const summaryId = `${uid}-summary`

  useEffect(() => search.current?.focus(), [])

  useEffect(() => {
    send({ type: 'set-fields', open: true, changedOnly, expanded })
  }, [send, changedOnly, expanded])

  // Closing stops the updates and removes the dots from the form.
  useEffect(() => () => send({ type: 'set-fields', open: false, changedOnly: false, expanded: null }), [send])

  // Measure after every render, before paint, so the popover sits against the bar.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const next = ref.current?.offsetHeight ?? 0
    setHeight((current) => (current === next ? current : next))
  })

  const box = popoverPosition(dock.edge, dock.rect, height, dock.viewport)
  const needle = query.trim().toLowerCase()
  const dirty = fields.filter((field) => field.dirty).length
  const shown = fields.filter((field) => (!changedOnly || field.dirty) && matches(field, needle))

  const rows = () => Array.from(list.current?.querySelectorAll<HTMLElement>('.field-main') ?? [])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose(true)
    }
  }

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'ArrowDown') return
    event.preventDefault()
    rows()[0]?.focus()
  }

  const onListKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const target = event.target as HTMLElement
    if (!target.classList.contains('field-main')) return
    const all = rows()
    const index = all.indexOf(target)
    const name = target.dataset.name ?? null
    switch (event.key) {
      case 'ArrowDown':
        all[Math.min(index + 1, all.length - 1)]?.focus()
        break
      case 'ArrowUp':
        if (index <= 0) search.current?.focus()
        else all[index - 1]?.focus()
        break
      case 'Home':
        all[0]?.focus()
        break
      case 'End':
        all.at(-1)?.focus()
        break
      case 'ArrowRight':
        if (name && target.dataset.choice) setExpanded(name)
        break
      case 'ArrowLeft':
        if (name && expanded === name) setExpanded(null)
        break
      default:
        return
    }
    event.preventDefault()
  }

  return (
    <div
      ref={ref}
      id={id}
      className="popover"
      role="dialog"
      aria-labelledby={titleId}
      aria-describedby={summaryId}
      data-edge={dock.edge}
      style={{ left: box.left, top: box.top, width: box.width, maxHeight: box.maxHeight }}
      onKeyDown={onKeyDown}
    >
      <div className="popover-head">
        <h2 id={titleId} className="popover-title">
          Fields
        </h2>
        <div className="segmented" role="group" aria-label="Show">
          <button type="button" aria-pressed={!changedOnly} onClick={() => setChangedOnly(false)}>
            All
          </button>
          <button
            type="button"
            aria-pressed={changedOnly}
            title="Show only fields with unsaved changes, and mark them on the form"
            onClick={() => setChangedOnly(true)}
          >
            Changed{dirty > 0 ? ` (${dirty})` : ''}
          </button>
        </div>
      </div>
      <input
        ref={search}
        className="search"
        type="search"
        placeholder="Search by name or logical name"
        aria-label="Search fields"
        aria-controls={`${uid}-list`}
        spellCheck={false}
        autoComplete="off"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={onSearchKeyDown}
      />
      <p id={summaryId} className="summary" aria-live="polite">
        {loaded ? summary(shown.length, fields.length, changedOnly, needle) : 'Loading fields…'}
      </p>
      <ul ref={list} id={`${uid}-list`} className="fields" aria-label="Fields" onKeyDown={onListKeyDown}>
        {shown.map((field) => {
          const isChoice = CHOICE_TYPES.includes(field.type)
          const isOpen = isChoice && expanded === field.name
          const optionsId = `${uid}-options-${field.name}`
          return (
            <li key={field.name} className="field" data-dirty={field.dirty || undefined}>
              <div className="field-row">
                <button
                  type="button"
                  className="field-main"
                  data-name={field.name}
                  data-choice={isChoice || undefined}
                  aria-disabled={!field.onForm || undefined}
                  title={field.onForm ? 'Go to this field' : 'This column has no control on the form'}
                  onClick={() => field.onForm && send({ type: 'focus-field', name: field.name })}
                >
                  <span className="field-line">
                    <span className="field-label">
                      {field.dirty && <span className="dot" aria-hidden="true" />}
                      {highlight(field.label, needle)}
                    </span>
                    <span className={field.value ? 'field-value' : 'field-value empty'}>{field.value || 'Empty'}</span>
                  </span>
                  <span className="field-name">{highlight(field.name, needle)}</span>
                  {field.dirty && <span className="sr-only">, changed</span>}
                </button>
                {isChoice && (
                  <button
                    type="button"
                    className="expand"
                    aria-expanded={isOpen}
                    aria-controls={isOpen ? optionsId : undefined}
                    aria-label={`Options for ${field.label}`}
                    title={isOpen ? 'Hide options' : 'Show options'}
                    onClick={() => setExpanded(isOpen ? null : field.name)}
                  >
                    <Chevron />
                  </button>
                )}
              </div>
              {isOpen && (
                <ul id={optionsId} className="options" aria-label={`Options for ${field.label}`}>
                  {!field.options && <li className="option muted">Loading options…</li>}
                  {field.options?.length === 0 && <li className="option muted">No options.</li>}
                  {field.options?.map((option) => {
                    const current = field.selected?.includes(option.value)
                    return (
                      <li key={option.value} className="option" aria-current={current || undefined}>
                        <span>{option.label}</span>
                        <span className="option-value">{option.value}</span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
