import { useCallback, useId, useRef, useState, type KeyboardEvent } from 'react'
import type { FieldInfo, LensState, PageCommand } from '../bridge/protocol'
import { FieldsPopover } from './FieldsPopover'
import { Logo } from './Logo'
import { OpenMenu } from './OpenMenu'

export interface PillBarProps {
  state: LensState
  send: (command: PageCommand) => void
  /** The latest field list from the page script. */
  fields?: FieldInfo[]
}

const noFields: FieldInfo[] = []

function godModeTitle(state: LensState): string {
  if (!state.godMode) return 'Show hidden fields, unlock read-only fields and make every field optional'
  return state.godModeChanges === 1 ? 'God mode changed 1 thing. Click to undo.' : `God mode changed ${state.godModeChanges} things. Click to undo.`
}

function fieldsTitle(dirty: number): string {
  if (dirty === 0) return 'Search the fields on this form'
  return dirty === 1 ? '1 field has unsaved changes' : `${dirty} fields have unsaved changes`
}

export function PillBar({ state, send, fields = noFields }: PillBarProps) {
  // The list on screen when the popover opened. Until a newer one arrives it may be stale.
  const [openedWith, setOpenedWith] = useState<FieldInfo[] | null>(null)
  const fieldsButton = useRef<HTMLButtonElement>(null)
  // Null while the Open menu is closed, else the item to focus first.
  const [menu, setMenu] = useState<'first' | 'last' | null>(null)
  const openButton = useRef<HTMLButtonElement>(null)
  const popoverId = useId()
  const menuId = useId()
  const open = openedWith !== null

  const closeMenu = useCallback((restoreFocus: boolean) => {
    setMenu(null)
    if (restoreFocus) openButton.current?.focus()
  }, [])

  const table = state.form ?? state.view
  if (!table) return null
  const onForm = !!state.form

  const closeFields = (restoreFocus: boolean) => {
    setOpenedWith(null)
    if (restoreFocus) fieldsButton.current?.focus()
  }

  // One popup at a time.
  const showFields = () => {
    setMenu(null)
    setOpenedWith(fields)
  }
  const showMenu = (focus: 'first' | 'last') => {
    setOpenedWith(null)
    setMenu(focus)
  }

  const onOpenKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    showMenu(event.key === 'ArrowUp' ? 'last' : 'first')
  }

  return (
    <>
      {state.error && (
        <div className="error" role="status">
          {state.error}
        </div>
      )}
      <div className="pill" role="toolbar" aria-label="Dyno Lens">
        <button type="button" className="handle" title="Drag to move. Arrow keys move it to an edge." aria-label="Move Dyno Lens">
          <Logo />
        </button>
        {onForm && (
          <>
            <button
              type="button"
              className="toggle"
              aria-pressed={state.names}
              title={state.names ? 'Hide logical names' : 'Show logical names. Click a name to copy it.'}
              onClick={() => send({ type: 'set-names', on: !state.names })}
            >
              Names
            </button>
            <button
              type="button"
              className="toggle"
              aria-pressed={state.godMode}
              title={godModeTitle(state)}
              onClick={() => send({ type: 'set-god-mode', on: !state.godMode })}
            >
              God mode
            </button>
            <span className="divider" aria-hidden="true" />
            <button
              ref={fieldsButton}
              type="button"
              className="toggle"
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-controls={open ? popoverId : undefined}
              aria-label={state.dirtyCount > 0 ? `Fields, ${state.dirtyCount} changed` : 'Fields'}
              title={fieldsTitle(state.dirtyCount)}
              onClick={() => (open ? closeFields(false) : showFields())}
            >
              Fields
              {state.dirtyCount > 0 && <span className="count">{state.dirtyCount}</span>}
            </button>
          </>
        )}
        <span className="divider" aria-hidden="true" />
        <button
          ref={openButton}
          type="button"
          className="toggle"
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          aria-controls={menu !== null ? menuId : undefined}
          title={`Open ${table.entityName} in the maker portal or in Dyno`}
          onClick={() => (menu !== null ? closeMenu(false) : showMenu('first'))}
          onKeyDown={onOpenKeyDown}
        >
          Open<span className="arrow" aria-hidden="true">↗</span>
        </button>
      </div>
      {menu !== null && (
        <OpenMenu id={menuId} form={state.form} view={state.view} send={send} button={openButton} initialFocus={menu} onClose={closeMenu} />
      )}
      {onForm && open && <FieldsPopover id={popoverId} fields={fields} loaded={fields !== openedWith} send={send} onClose={closeFields} />}
    </>
  )
}
