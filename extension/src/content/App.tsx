import { useEffect, useSyncExternalStore } from 'react'
import type { PageClient } from './client'
import { Dock } from './Dock'
import { PillBar } from './PillBar'
import type { PlacementStore } from './placementStore'

export function App({ client, store }: { client: PageClient; store: PlacementStore }) {
  const state = useSyncExternalStore(client.subscribe, client.current)
  const fields = useSyncExternalStore(client.subscribeFields, client.fields)

  // Ask the page script for its state, in case it loaded first.
  useEffect(() => client.send({ type: 'hello' }), [client])

  if (!state.form && !state.view) return null
  return (
    <Dock store={store}>
      <PillBar state={state} send={client.send} fields={fields} />
    </Dock>
  )
}
