export interface AdapterMutation {
  kind: string
  phase: 'before' | 'after'
  authoritative?: boolean
  bytes?: ArrayBuffer
}

type Observer = (
  paths: readonly string[],
  directory: boolean,
  mutation?: AdapterMutation
) => void | Promise<void>
export type InstallationEpochPort = {
  (this: void, path: string): number
  observe?: (observer: Observer) => () => void
  key?: (path: string) => string
}
/** Bounded byte epochs of one adapter or vault. Holds counters only, never a host. */
export type Epochs = {
  name(path: string): string
  read: InstallationEpochPort
  changed(
    paths: readonly string[],
    directory?: boolean,
    mutation?: AdapterMutation
  ): void | Promise<void>
}

export function createEpochs(name?: (path: string) => string): Epochs {
  const paths = new Map<string, number>()
  const observers = new Set<Observer>()
  const active = new Map<string, number>()
  let activeCount = 0,
    overflow = false
  let generation = 0,
    floor = 0
  const state: Epochs = {
    name: name ?? ((path) => path),
    read(path) {
      path = state.name(path)
      if (overflow || active.has('')) return NaN
      let result = floor
      for (let key = path; key; key = key.slice(0, Math.max(0, key.lastIndexOf('/')))) {
        if (active.has(key)) return NaN
        result = Math.max(result, paths.get(key) ?? 0)
      }
      return result
    },
    changed(changed, directory = false, mutation) {
      const normalized = changed.map((path) => state.name(path))
      if (mutation?.phase === 'before') {
        activeCount += normalized.length
        for (const path of normalized) {
          if (!active.has(path) && active.size >= 4096) overflow = true
          if (!overflow) active.set(path, (active.get(path) ?? 0) + 1)
        }
      } else if (mutation?.phase === 'after') {
        activeCount = Math.max(0, activeCount - normalized.length)
        for (const path of normalized) {
          const count = (active.get(path) ?? 0) - 1
          if (count > 0) active.set(path, count)
          else active.delete(path)
        }
        if (!activeCount) {
          active.clear()
          overflow = false
        }
      }
      let reset = false
      for (const raw of changed) {
        const path = state.name(raw)
        if (!path) {
          paths.clear()
          floor = ++generation
          continue
        }
        if (!paths.has(path) && paths.size >= 4096) {
          paths.clear()
          floor = ++generation
          reset = true
        }
        paths.set(path, ++generation)
      }
      const pending: Promise<void>[] = []
      for (const observe of observers) {
        const result = observe(reset ? [''] : normalized, directory, mutation)
        if (result) pending.push(result)
      }
      if (pending.length) return Promise.all(pending).then(() => {})
    },
  }
  state.read.key = (path) => state.name(path)
  state.read.observe = (observe) => {
    observers.add(observe)
    return () => {
      observers.delete(observe)
    }
  }
  return state
}
