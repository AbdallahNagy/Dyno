/** How long to wait for the browser to hand a dyno:// link to Dyno. */
export const LAUNCH_TIMEOUT_MS = 2000

/**
 * Watches whether opening a dyno:// link left the page. When a protocol has a
 * handler, the browser asks "Open Dyno?" or starts the app, and the page loses
 * focus. When nothing handles it, the browser does nothing at all. There's no
 * API to ask, and no network call can tell, so focus is the signal.
 *
 * Calls `onResult(true)` on the first blur or hide, or `onResult(false)` after
 * the timeout. Returns a function that stops watching without a result.
 */
export function watchLaunch(win: Window, onResult: (opened: boolean) => void, timeoutMs = LAUNCH_TIMEOUT_MS): () => void {
  let done = false
  const finish = (opened: boolean) => {
    if (done) return
    stop()
    onResult(opened)
  }
  const onBlur = () => finish(true)
  const onVisibility = () => {
    if (win.document.visibilityState === 'hidden') finish(true)
  }
  const timer = win.setTimeout(() => finish(false), timeoutMs)
  win.addEventListener('blur', onBlur)
  win.document.addEventListener('visibilitychange', onVisibility)

  function stop() {
    done = true
    win.clearTimeout(timer)
    win.removeEventListener('blur', onBlur)
    win.document.removeEventListener('visibilitychange', onVisibility)
  }
  return stop
}

/** How long the hidden frame stays. Removing it at once could cancel the browser's "Open Dyno?" prompt. */
export const FRAME_LIFETIME_MS = 60_000

/**
 * Opens a dyno:// link from a hidden frame. Navigating the page itself would
 * make Dynamics 365 ask "Leave site?" on a form with unsaved changes, even
 * though the page stays. The frame removes itself after FRAME_LIFETIME_MS.
 */
export function openInFrame(parent: Node, url: string, lifetimeMs = FRAME_LIFETIME_MS): HTMLIFrameElement {
  const doc = parent.ownerDocument ?? document
  const frame = doc.createElement('iframe')
  frame.hidden = true
  frame.tabIndex = -1
  frame.setAttribute('aria-hidden', 'true')
  frame.src = url
  parent.appendChild(frame)
  ;(doc.defaultView ?? window).setTimeout(() => frame.remove(), lifetimeMs)
  return frame
}
