import type { App } from 'obsidian'
import { nanoid } from 'nanoid'

const key = 'abele-node-installation'
const identities = new WeakMap<App, string>()

export function deviceInstallation(app: App | undefined): string {
  if (!app) return fallback
  const known = identities.get(app)
  if (known) return known
  const stored = app.loadLocalStorage?.(key)
  const id = typeof stored === 'string' && stored ? stored : (crypto.randomUUID?.() ?? nanoid())
  if (stored !== id) app.saveLocalStorage?.(key, id)
  identities.set(app, id)
  return id
}

const fallback = nanoid()
