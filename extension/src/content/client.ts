import { initialState, isToContent, toPage, type LensState, type PageCommand } from '../bridge/protocol'

export interface PageClient {
  send(command: PageCommand): void
  /** Calls the listener with every state the page script reports. Returns an unsubscribe function. */
  subscribe(listener: (state: LensState) => void): () => void
  current(): LensState
}

/** The content script's side of the bridge to the page-world script. */
export function createPageClient(win: Window = window): PageClient {
  let state = initialState
  const listeners = new Set<(state: LensState) => void>()

  win.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== win || !isToContent(event.data)) return
    state = event.data.state
    listeners.forEach((listener) => listener(state))
  })

  return {
    send: (command) => win.postMessage(toPage(command), win.location.origin),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    current: () => state,
  }
}
