/** Paths inside access entries, and the open scopes that have to follow a rename. */
import type { ScopeEntry } from './agents/types'

/** `path` after `from` became `to`; unchanged when the rename does not reach it. */
export function renamedPath(path: string, from: string, to: string): string {
  if (path === from) return to
  return from && path.startsWith(from + '/') ? to + path.slice(from.length) : path
}

/** The entries after a rename: the same array when none named it. A pattern is about names, and stays. */
export function renamedScope<T extends ScopeEntry>(entries: T[], from: string, to: string): T[] {
  let changed = false
  const next: T[] = []
  for (const entry of entries) {
    const path = entry.type === 'pattern' ? entry.path : renamedPath(entry.path, from, to)
    if (path !== entry.path) changed = true
    if (!next.some((other) => other.type === entry.type && other.path === path))
      next.push(path === entry.path ? entry : { ...entry, path })
  }
  return changed ? next : entries
}

interface OpenScope {
  followScopeRename(from: string, to: string): void
}

const openScopes = new Set<OpenScope>()

/** Until the function returned is called, `scope` hears of every rename. */
export function trackOpenScope(scope: OpenScope): () => void {
  openScopes.add(scope)
  return () => openScopes.delete(scope)
}

export function followRenameInOpenScopes(from: string, to: string): void {
  for (const scope of [...openScopes]) scope.followScopeRename(from, to)
}
