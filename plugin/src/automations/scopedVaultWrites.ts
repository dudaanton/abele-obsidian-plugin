import type { App } from 'obsidian'
import { FILE_MANAGER_METHODS, pathOf, VAULT_METHODS } from './LocalWrites'

export interface WriteScope {
  forChat(app: App, chat: string): App
  writers(path: string): string[]
}

/** Attribute the event during the actual write, including concurrent writes by other chats. */
export function scopedVaultWrites(): WriteScope {
  const active = new Map<string, Map<string, number>>()
  const wrap = <T extends object>(target: T, methods: Record<string, number[]>, chat: string): T =>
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
            writers.set(chat, (writers.get(chat) ?? 0) + 1)
            active.set(path, writers)
          }
          try {
            return await Reflect.apply(method, object, args)
          } finally {
            for (const path of paths) {
              if (!path) continue
              const writers = active.get(path)
              if (!writers) continue
              const left = (writers.get(chat) ?? 1) - 1
              if (left) writers.set(chat, left)
              else writers.delete(chat)
              if (!writers.size) active.delete(path)
            }
          }
        }
      },
    })
  return {
    writers: (path) => [...(active.get(path)?.keys() ?? [])],
    forChat(app, chat) {
      const vault = wrap(app.vault, VAULT_METHODS, chat)
      const fileManager = app.fileManager && wrap(app.fileManager, FILE_MANAGER_METHODS, chat)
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
