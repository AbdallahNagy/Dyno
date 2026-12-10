import type { LensState, PageCommand } from '../bridge/protocol'
import { Logo } from './Logo'

export interface PillBarProps {
  state: LensState
  send: (command: PageCommand) => void
}

function godModeTitle(state: LensState): string {
  if (!state.godMode) return 'Show hidden fields, unlock read-only fields and make every field optional'
  return state.godModeChanges === 1 ? 'God mode changed 1 thing. Click to undo.' : `God mode changed ${state.godModeChanges} things. Click to undo.`
}

export function PillBar({ state, send }: PillBarProps) {
  if (!state.form) return null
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
      </div>
    </>
  )
}
