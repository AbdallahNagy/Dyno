// Content script entry (isolated world). Renders the pill bar in a shadow root.
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { createPageClient } from './client'
import { createPlacementStore } from './placementStore'
import { pillStyles } from './styles'

const HOST_ID = 'dyno-lens-root'

if (window.top === window && !document.getElementById(HOST_ID)) {
  const host = document.createElement('div')
  host.id = HOST_ID
  const shadow = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = pillStyles
  const mount = document.createElement('div')
  shadow.append(style, mount)
  document.documentElement.appendChild(host)
  createRoot(mount).render(<App client={createPageClient(window)} store={createPlacementStore()} />)
}
