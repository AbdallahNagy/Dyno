import { isPlacement, type Placement } from './placement'

export interface PlacementStore {
  load(): Promise<Placement | null>
  save(placement: Placement): void
}

const KEY = 'dynoLens.placement'

interface StorageArea {
  get(key: string): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
}

function extensionStorage(): StorageArea | null {
  const chromeApi = (globalThis as { chrome?: { storage?: { local?: StorageArea } } }).chrome
  return chromeApi?.storage?.local ?? null
}

/**
 * Remembers where the user put the pill bar. Uses the extension's own storage,
 * so the position is the same in every Dynamics 365 org. Never throws: if the
 * storage is unavailable the pill bar starts at the default position.
 */
export function createPlacementStore(storage: StorageArea | null = extensionStorage()): PlacementStore {
  return {
    async load() {
      if (!storage) return null
      try {
        const value = (await storage.get(KEY))[KEY]
        return isPlacement(value) ? value : null
      } catch {
        return null
      }
    },
    save(placement) {
      storage?.set({ [KEY]: placement }).catch(() => {})
    },
  }
}
