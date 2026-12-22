import type { App } from 'obsidian'
import { FILE_MANAGER_METHODS, pathOf, VAULT_METHODS } from './LocalWrites'

export interface WriteScope {
  forChat(app: App, chain: readonly string[]): App
  writers(path: string): string[]
}

/** Attribute the event during the actual write, including concurrent writes by other chats. */
export function scopedVaultWrites(): WriteScope {
  const active = new Map<string, Map<string, number>>()
  const referrers = new Map<string, Set<{ chain: readonly string[]; expires: number }>>()
  const liveLinks = (path: string) => {
    const marks = referrers.get(path)
    if (!marks) return []
    const now = Date.now()
    for (const mark of marks) if (mark.expires <= now) marks.delete(mark)
    if (!marks.size) referrers.delete(path)
    return [...marks].flatMap(({ chain }) => chain)
  }
  const markReferrers = (app: App, source: string, chain: readonly string[]) => {
    for (const path of referrers.keys()) liveLinks(path)
    const mark = { chain, expires: Number.POSITIVE_INFINITY }
    for (const [path, links] of Object.entries(app.metadataCache?.resolvedLinks ?? {})) {
      if (
        !Object.hasOwn(links, source) &&
        !Object.keys(links).some((link) => link.startsWith(source + '/'))
      )
        continue
      const marks = referrers.get(path) ?? new Set<typeof mark>()
      marks.add(mark)
      referrers.set(path, marks)
    }
    return mark
  }
  const wrap = <T extends object>(
    app: App,
    target: T,
    methods: Record<string, number[]>,
    chain: readonly string[]
  ): T =>
    new Proxy(target, {
      get(object, key) {
        const method = Reflect.get(object, key)
        if (typeof method !== 'function') return method
        const positions =
          typeof key === 'string' && Object.hasOwn(methods, key) ? methods[key] : undefined
        if (!positions) return method.bind(object)
        return async (...args: unknown[]) => {
          const paths = new Set(positions.map((position) => pathOf(args[position])))
          for (const path of paths) {
            if (!path) continue
            const writers = active.get(path) ?? new Map<string, number>()
            for (const chat of chain) writers.set(chat, (writers.get(chat) ?? 0) + 1)
            active.set(path, writers)
          }
          const from = key === 'renameFile' || key === 'rename' ? pathOf(args[0]) : null
          const linkMark = from ? markReferrers(app, from, chain) : undefined
          if (linkMark) linkMark.expires = Date.now() + 1000
          let moved = false
          try {
            const result: unknown = await Reflect.apply(method, object, args)
            moved = true
            return result
          } finally {
            if (linkMark) linkMark.expires = Date.now() + (moved ? 500 : 0)
            for (const path of paths) {
              if (!path) continue
              const writers = active.get(path)
              if (!writers) continue
              for (const chat of chain) {
                const left = (writers.get(chat) ?? 1) - 1
                if (left) writers.set(chat, left)
                else writers.delete(chat)
              }
              if (!writers.size) active.delete(path)
            }
          }
        }
      },
    })
  return {
    writers: (path) => [...new Set([...(active.get(path)?.keys() ?? []), ...liveLinks(path)])],
    forChat(app, chain) {
      const vault = wrap(app, app.vault, VAULT_METHODS, chain)
      const fileManager = app.fileManager && wrap(app, app.fileManager, FILE_MANAGER_METHODS, chain)
      return new Proxy(app, {
        get(object, key) {
          if (key === 'vault') return vault
          if (key === 'fileManager') return fileManager
          const value = Reflect.get(object, key)
          return typeof value === 'function' ? value.bind(object) : value
        },
      })
    },
  }
}
