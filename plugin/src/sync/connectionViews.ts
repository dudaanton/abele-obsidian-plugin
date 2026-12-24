import type { App, DataAdapter } from 'obsidian'
import { inheritHostStorage } from './hostSyncStorage'
import {
  withinRoot,
  CONNECTION_HOST,
  CONNECTION_ROOT,
  CONNECTION_PRIVATE,
  CONNECTION_JOURNAL_OWNER,
} from './connectionPaths'

/** Lifecycle checks and filesystem recovery select the same connection's durable intents. */
export function connectionJournalApp(app: App, owner: string): App {
  return inheritHostStorage(
    new Proxy(app, {
      get(target, key) {
        if (key === CONNECTION_JOURNAL_OWNER) return owner
        const value = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      },
    }),
    app
  )
}

/** Inspections keep storage on the original host and receive only the scoped file port. */
export function connectionInspectionApp(
  app: App,
  adapter: DataAdapter,
  rootInput: string | (() => string),
  privateRoot?: string
): App {
  const currentRoot = () => (typeof rootInput === 'function' ? rootInput() : rootInput)
  const vault = new Proxy(app.vault, {
    get(target, key) {
      if (key === CONNECTION_HOST) return target
      if (key === 'adapter') return adapter
      const value = Reflect.get(target, key)
      if (key === 'getFiles')
        return () => target.getFiles().filter((file) => withinRoot(file.path, currentRoot()))
      if (key === 'getFileByPath' || key === 'getAbstractFileByPath')
        return (path: string) => (withinRoot(path, currentRoot()) ? value.call(target, path) : null)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  return inheritHostStorage(
    new Proxy(app, {
      get(target, key) {
        if (key === CONNECTION_ROOT) return currentRoot()
        if (key === CONNECTION_PRIVATE) return privateRoot
        if (key === 'vault') return vault
        const value = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      },
    }),
    app
  )
}
