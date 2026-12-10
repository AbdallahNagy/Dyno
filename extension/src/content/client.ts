import { initialState, isToContent, toPage, type FieldInfo, type LensState, type PageCommand } from '../bridge/protocol'

export interface PageClient {
  send(command: PageCommand): void
  /** Calls the listener with every state the page script reports. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void
  current(): LensState
  /** Calls the listener with every field list. The page script sends them only while the Fields popover is open. */
  subscribeFields(listener: () => void): () => void
  fields(): FieldInfo[]
}

const noFields: FieldInfo[] = []

/** The content script's side of the bridge to the page-world script. */
export function createPageClient(win: Window = window): PageClient {
  let state = initialState
  let fields = noFields
  const listeners = new Set<() => void>()
  const fieldListeners = new Set<() => void>()

  win.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== win || !isToContent(event.data)) return
    if (event.data.type === 'state') {
      state = event.data.state
      listeners.forEach((listener) => listener())
    } else {
      fields = event.data.fields
      fieldListeners.forEach((listener) => listener())
    }
  })

  const subscribeTo = (set: Set<() => void>) => (listener: () => void) => {
    set.add(listener)
    return () => void set.delete(listener)
  }

  return {
    send: (command) => win.postMessage(toPage(command), win.location.origin),
    subscribe: subscribeTo(listeners),
    current: () => state,
    subscribeFields: subscribeTo(fieldListeners),
    fields: () => fields,
  }
}
