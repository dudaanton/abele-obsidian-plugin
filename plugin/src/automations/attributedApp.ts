import type { App } from 'obsidian'
import { ChangeTracker } from '@/ai/rewind/ChangeTracker'
import { FILE_MANAGER_METHODS, pathOf, VAULT_METHODS } from './LocalWrites'

/**
 * The app as something working for a script sees it: every file it writes is named to `onWrite`
 * just before the write.
 *
 * A script's own calls know which note they are about to write. An agent it hands a task to, a
 * template it applies and an archive it unpacks find out later, so the vault they are given
 * says it for them. Nothing is refused or changed here.
 */
export function attributedApp(app: App, onWrite: (path: string) => void): App {
  const wrap = <T extends object>(target: T, methods: Record<string, number[]>): T =>
    new Proxy(target, {
      get(object, key) {
        const method: unknown = Reflect.get(object, key)
        if (typeof method !== 'function') return method
        const positions =
          typeof key === 'string' && Object.hasOwn(methods, key) ? methods[key] : undefined
        if (!positions) return method.bind(object) as unknown
        return (...args: unknown[]): unknown => {
          for (const position of positions) {
            const path = pathOf(args[position])
            if (path) onWrite(path)
          }
          return Reflect.apply(method, object, args)
        }
      },
    })
  const vault = wrap(app.vault, VAULT_METHODS)
  const fileManager = app.fileManager && wrap(app.fileManager, FILE_MANAGER_METHODS)
  const attributed = new Proxy(app, {
    get(object, key) {
      if (key === 'vault') return vault
      if (key === 'fileManager') return fileManager
      const value: unknown = Reflect.get(object, key)
      return typeof value === 'function' ? (value.bind(object) as unknown) : value
    },
  })
  // The same files as before, so what is recorded for a rewind stays recorded.
  ChangeTracker.aliasApp(app, attributed)
  return attributed
}
