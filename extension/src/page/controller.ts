import { initialState, isToPage, toContent, type LensState, type PageCommand } from '../bridge/protocol'
import type { PageDom } from './dom'
import { enableGodMode, type GodModeSession } from './godMode'
import { showNames, type NamesSession } from './names'
import { formKey, type FormContext } from './xrm'

export interface ControllerDeps {
  win: Window
  getForm: () => FormContext | null
  dom: PageDom
  /** How often to look for form changes and re-apply badges and outlines. */
  intervalMs?: number
}

export interface Controller {
  handle(command: PageCommand): void
  /** Checks for a new or closed form and refreshes the page decorations. */
  tick(): void
  state(): LensState
  stop(): void
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Runs in the page world. Owns the god mode and names sessions for the open
 * form and reports state to the content script.
 */
export function startController({ win, getForm, dom, intervalMs = 1000 }: ControllerDeps): Controller {
  let state: LensState = initialState
  // undefined until the first tick, so the first tick always reports state.
  let key: string | null | undefined
  let names: NamesSession | null = null
  let godMode: GodModeSession | null = null

  const post = () => win.postMessage(toContent(state), win.location.origin)
  const update = (patch: Partial<LensState>) => {
    state = { ...state, ...patch }
    post()
  }

  const tick = () => {
    const form = getForm()
    const nextKey = form ? formKey(form) : null
    if (nextKey !== key) {
      // A different record or form. Its controls are new objects, so the old
      // sessions have nothing to restore. Clear any leftover decorations.
      key = nextKey
      names = null
      godMode = null
      dom.removeBadges()
      dom.removeMarks()
      state = { ...initialState, form: form ? { entityName: form.data.entity.getEntityName() } : null }
      post()
      return
    }
    names?.refresh()
    godMode?.refresh()
  }

  const withForm = (run: (form: FormContext) => Partial<LensState>) => {
    const form = getForm()
    if (!form) {
      update({ error: 'Open a form first.' })
      return
    }
    try {
      update({ ...run(form), error: null })
    } catch (error) {
      update({ error: message(error) })
    }
  }

  const handle = (command: PageCommand) => {
    switch (command.type) {
      case 'hello':
        post()
        return
      case 'set-names':
        withForm((form) => {
          names?.restore()
          names = command.on ? showNames(form, dom) : null
          return { names: command.on }
        })
        return
      case 'set-god-mode':
        withForm((form) => {
          godMode?.restore()
          godMode = command.on ? enableGodMode(form, dom) : null
          return { godMode: command.on, godModeChanges: godMode?.changes ?? 0 }
        })
        return
    }
  }

  const onMessage = (event: MessageEvent) => {
    if (event.source !== win || !isToPage(event.data)) return
    handle(event.data)
  }

  win.addEventListener('message', onMessage)
  const timer = win.setInterval(tick, intervalMs)
  tick()

  return {
    handle,
    tick,
    state: () => state,
    stop: () => {
      win.clearInterval(timer)
      win.removeEventListener('message', onMessage)
    },
  }
}
