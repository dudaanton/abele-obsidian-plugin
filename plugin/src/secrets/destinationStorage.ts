import { GlobalStore } from '@/stores/GlobalStore'
import { DestinationPolicy, type Destination } from './DestinationPolicy'

const STORAGE_KEY = 'abele-key-destinations-v1'
const REFUSED_KEY = 'abele-key-refused-v1'

export function destinationPolicy(): DestinationPolicy {
  const app = GlobalStore.getInstance().app
  return new DestinationPolicy({
    load: () => app.loadLocalStorage(STORAGE_KEY),
    save: (value) => app.saveLocalStorage(STORAGE_KEY, value),
  })
}

type Pair = Pick<Destination, 'keyId' | 'origin'>

/** Addresses a person took a key away from on this device. They stay closed to services too. */
export function refusedDestinations() {
  const app = GlobalStore.getInstance().app
  const load = (): Pair[] => {
    const raw: unknown = app.loadLocalStorage(REFUSED_KEY)
    return Array.isArray(raw)
      ? raw.filter(
          (one): one is Pair => typeof one?.keyId === 'string' && typeof one?.origin === 'string'
        )
      : []
  }
  const same = (a: Pair, b: Pair) => a.keyId === b.keyId && a.origin === b.origin
  return {
    // Before refusals were written down, taking away a key's last address left it an empty list.
    has: (pair: Pair) => load().some((one) => same(one, pair)) || closed(pair.keyId),
    add: ({ keyId, origin }: Pair) => {
      const kept = load().filter((one) => !same(one, { keyId, origin }))
      app.saveLocalStorage(REFUSED_KEY, [...kept, { keyId, origin }])
    },
    remove: (pairs: Pair[]) => {
      const before = load()
      const kept = before.filter((one) => !pairs.some((pair) => same(one, pair)))
      if (kept.length !== before.length) app.saveLocalStorage(REFUSED_KEY, kept)
    },
  }
  function closed(keyId: string): boolean {
    const accepted: unknown = app.loadLocalStorage(STORAGE_KEY)
    if (!accepted || typeof accepted !== 'object' || !Object.hasOwn(accepted, keyId)) return false
    const origins = (accepted as Record<string, unknown>)[keyId]
    return Array.isArray(origins) && origins.length === 0
  }
}

/** A fresh slot for a formerly literal header keeps its existing recipient on this device. */
export function acceptMigratedDestinations(destinations: Destination[]): void {
  // A new installation still initializes all its service recipients together at startup.
  if (GlobalStore.getInstance().app.loadLocalStorage(STORAGE_KEY) == null) return
  destinationPolicy().accept(destinations)
}
