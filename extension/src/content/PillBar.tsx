import { useId, useRef, useState } from 'react'
import type { FieldInfo, LensState, PageCommand } from '../bridge/protocol'
import { FieldsPopover } from './FieldsPopover'
import { Logo } from './Logo'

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
  const popoverId = useId()
  const open = openedWith !== null

  if (!state.form) return null

  const closeFields = (restoreFocus: boolean) => {
    setOpenedWith(null)
    if (restoreFocus) fieldsButton.current?.focus()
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
          onClick={() => (open ? closeFields(false) : setOpenedWith(fields))}
        >
          Fields
          {state.dirtyCount > 0 && <span className="count">{state.dirtyCount}</span>}
        </button>
      </div>
      {open && <FieldsPopover id={popoverId} fields={fields} loaded={fields !== openedWith} send={send} onClose={closeFields} />}
    </>
  )
}
