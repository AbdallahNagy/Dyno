import { initialState, isToPage, toContent, type FieldInfo, type LensState, type PageCommand } from '../bridge/protocol'
import type { PageDom } from './dom'
import { collectFields, dirtyCount, focusField, watchFields, type FieldsSession } from './fields'
import { enableGodMode, type GodModeSession } from './godMode'
import { showNames, type NamesSession } from './names'
import { formKey, read, type DetectedView, type FormContext } from './xrm'
import type { OrgInfo, TableInfo } from '../bridge/protocol'

export interface ControllerDeps {
  win: Window
  getForm: () => FormContext | null
  /** The grid view on the page, when no form is open. */
  getView?: () => DetectedView | null
  /** The org the page belongs to, for the Open menu's links. */
  getOrg?: () => OrgInfo | null
  /** The table's metadata id, for the maker portal link. Null when it can't be found. */
  getTableId?: (orgUrl: string, entityName: string) => Promise<string | null>
  dom: PageDom
  /** How often to look for form changes and re-apply badges and outlines. */
  intervalMs?: number
}

export interface Controller {
  handle(command: PageCommand): void
  /** Checks for a new or closed form, refreshes the page decorations and, while the popover is open, the field list. */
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
function viewKey(view: DetectedView): string {
  return `view|${view.entityName}|${view.viewId}`
}

function tableState(entityName: string, org: OrgInfo | null, tableIds: Map<string, string>): TableInfo {
  const known = org ? tableIds.get(`${org.url}|${entityName}`) : undefined
  return { entityName, org, tableId: known ?? null, tableLookup: known ? 'done' : 'idle' }
}

export function startController({
  win,
  getForm,
  getView = () => null,
  getOrg = () => null,
  getTableId = async () => null,
  dom,
  intervalMs = 1000,
}: ControllerDeps): Controller {
  let state: LensState = initialState
  // undefined until the first tick, so the first tick always reports state.
  let key: string | null | undefined
  let names: NamesSession | null = null
  let godMode: GodModeSession | null = null
  // What the Fields popover asked for. Kept across records, so the popover
  // follows the user to the next record. Null while it is closed.
  let fieldsRequest: { changedOnly: boolean; expanded: string | null } | null = null
  let fieldsSession: FieldsSession | null = null
  let lastFields = ''
  let refreshQueued = false
  // Table metadata ids found this session, by org URL and table. Kept in memory only.
  const tableIds = new Map<string, string>()

  const currentTable = (): TableInfo | null => state.form ?? state.view

  const patchTable = (patch: Partial<TableInfo>) => {
    if (state.form) update({ form: { ...state.form, ...patch } })
    else if (state.view) update({ view: { ...state.view, ...patch } })
  }

  const findTableId = () => {
    const current = currentTable()
    if (!current?.org?.environmentId || current.tableLookup !== 'idle') return
    const { url } = current.org
    const forKey = key
    patchTable({ tableLookup: 'loading' })
    void getTableId(url, current.entityName).then(
      (tableId) => {
        if (tableId) tableIds.set(`${url}|${current.entityName}`, tableId)
        // Ignore an answer for a form or view that is no longer open.
        if (key !== forKey || !currentTable()) return
        patchTable({ tableId, tableLookup: tableId ? 'done' : 'failed' })
      },
      () => {
        if (key === forKey && currentTable()) patchTable({ tableLookup: 'failed' })
      },
    )
  }

  const post = () => win.postMessage(toContent({ type: 'state', state }), win.location.origin)
  const update = (patch: Partial<LensState>) => {
    state = { ...state, ...patch }
    post()
  }

  /** Sends the field list if it changed since the last one, or always when forced. */
  const postFields = (form: FormContext | null, force = false) => {
    if (!fieldsRequest) return
    let fields: FieldInfo[] = []
    try {
      fields = form ? collectFields(form, fieldsRequest.expanded) : []
    } catch {
      // Keep the last list. The next tick tries again.
      return
    }
    const json = JSON.stringify(fields)
    if (!force && json === lastFields) return
    lastFields = json
    win.postMessage(toContent({ type: 'fields', fields }), win.location.origin)
  }

  const updateDirtyCount = (form: FormContext | null) => {
    const count = form ? dirtyCount(form) : 0
    if (count !== state.dirtyCount) update({ dirtyCount: count })
  }

  const startFields = (form: FormContext | null) => {
    fieldsSession?.stop()
    fieldsSession = null
    if (!fieldsRequest || !form) return
    // A field changed on the form. Batch the burst of OnChange events a save or a script fires.
    fieldsSession = watchFields(form, dom, fieldsRequest.changedOnly, () => {
      if (refreshQueued) return
      refreshQueued = true
      queueMicrotask(() => {
        refreshQueued = false
        refreshFields()
      })
    })
  }

  const refreshFields = () => {
    const form = getForm()
    if (!form || formKey(form) !== key) return
    fieldsSession?.refresh()
    updateDirtyCount(form)
    postFields(form)
  }

  const tick = () => {
    const form = getForm()
    const view = form ? null : getView()
    const nextKey = form ? formKey(form) : view ? viewKey(view) : null
    if (nextKey !== key) {
      // A different record, form or view. Its controls are new objects, so the old
      // sessions have nothing to restore. Clear any leftover decorations.
      key = nextKey
      names = null
      godMode = null
      fieldsSession?.stop()
      fieldsSession = null
      dom.removeBadges()
      dom.removeDots()
      const entityName = (form && read(() => form.data.entity.getEntityName())) || view?.entityName || null
      const org = entityName ? getOrg() : null
      state = {
        ...initialState,
        form: form && entityName ? tableState(entityName, org, tableIds) : null,
        view: view && entityName ? { ...tableState(entityName, org, tableIds), viewId: view.viewId, viewType: view.viewType } : null,
        dirtyCount: form ? dirtyCount(form) : 0,
      }
      post()
      startFields(form)
      postFields(form, true)
      return
    }
    // A refresh that throws must not stop the tick, or the bar stops following the form.
    read(() => names?.refresh())
    if (!form) return
    if (fieldsSession) refreshFields()
    else updateDirtyCount(form)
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
          godMode = command.on ? enableGodMode(form) : null
          return { godMode: command.on, godModeChanges: godMode?.changes ?? 0 }
        })
        return
      case 'set-fields': {
        fieldsRequest = command.open ? { changedOnly: command.changedOnly, expanded: command.expanded } : null
        const form = getForm()
        startFields(form)
        lastFields = ''
        postFields(form, true)
        return
      }
      case 'focus-field':
        withForm((form) => {
          if (!focusField(form, dom, command.name)) throw new Error(`${command.name} isn't on this form.`)
          return {}
        })
        return
      case 'find-table-id':
        findTableId()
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
      fieldsSession?.stop()
      fieldsSession = null
      win.clearInterval(timer)
      win.removeEventListener('message', onMessage)
    },
  }
}
