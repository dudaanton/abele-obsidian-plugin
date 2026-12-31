import { caseKey } from '@abele/sync-sdk/protocol'
import type { TokenConnectionRegistry } from './tokenConnectionRegistry'
import { LOCAL_ONLY, LOCAL_ONLY_PENDING } from './deletionFences'

import { localPlacementOf } from './localFolderPlacement'

export const LOCAL_ONLY_COPIES = 'abele-sync-local-only-copies-v1'
const slots = [LOCAL_ONLY, LOCAL_ONLY_PENDING]
interface Copy {
  id: string
  path: string
  ledgerId: string
}
/** Device identities follow the same vault rename events as pinned files. */
export class LocalOnlyCopies {
  private paths: string[] = []
  private unsaved?: Copy[]
  private pendingChanges: { id: string; slot: string; paths: string[] }[] = []
  constructor(private registry: TokenConnectionRegistry) {
    this.refresh()
  }
  physical(record: ReturnType<TokenConnectionRegistry['records']>[number], path: string) {
    if (record.scopePlacement) {
      const { server } = record.scopePlacement
      if (path === server || path.startsWith(server + '/'))
        return localPlacementOf(record)!.toLocal(path)
    }
    const root = record.scope?.kind === 'folder' ? record.scope.path : undefined
    if (
      root &&
      root !== '/' &&
      record.localRoot &&
      (path === root || path.startsWith(root + '/'))
    ) {
      const suffix = path.slice(root.length).replace(/^\//, '')
      return record.localRoot === '/'
        ? suffix || '/'
        : record.localRoot + (suffix ? '/' + suffix : '')
    }
    return path
  }
  private copies(): Copy[] {
    return (
      this.unsaved ??
      ((this.registry.localStorage.loadLocalStorage(LOCAL_ONLY_COPIES) ?? []) as Copy[])
    )
  }
  refresh(): void {
    this.paths = [...this.copies().map((one) => one.path)]
    for (const record of this.registry.records())
      for (const slot of slots)
        for (const path of (record.state[slot] ?? []) as string[])
          this.paths.push(this.physical(record, path))
  }
  get any(): boolean {
    return this.paths.length > 0
  }
  snapshot(): (path: string) => boolean {
    const paths = this.paths
    return (path) => this.matches(paths, path)
  }
  has(path: string): boolean {
    return this.matches(this.paths, path)
  }
  private matches(paths: string[], path: string): boolean {
    const key = caseKey(path)
    return paths.some(
      (root) => root === '/' || key === caseKey(root) || key.startsWith(caseKey(root) + '/')
    )
  }
  deleted(path: string, exists: (path: string) => boolean): void {
    const matches = (candidate: string) =>
      (caseKey(candidate) === caseKey(path) ||
        caseKey(candidate).startsWith(caseKey(path) + '/')) &&
      !exists(candidate)
    if (!this.paths.some(matches)) return
    for (const record of this.registry.records())
      for (const slot of slots) {
        const paths = (record.state[slot] ?? []) as string[]
        const remaining = paths.filter((one) => !matches(this.physical(record, one)))
        if (remaining.length !== paths.length) {
          this.pendingChanges = this.pendingChanges.filter(
            (one) => one.id !== record.id || one.slot !== slot
          )
          this.pendingChanges.push({ id: record.id, slot, paths: remaining })
        }
      }
    this.persistRename(this.copies().filter((one) => !matches(one.path)))
  }
  async forgetMissing(path: string, exists: (path: string) => Promise<boolean>): Promise<void> {
    if (await exists(path))
      throw new Error('The kept copy exists; it cannot be forgotten as missing')
    const checked = new Map<string, boolean>()
    for (const candidate of new Set(this.paths)) checked.set(candidate, await exists(candidate))
    this.deleted(path, (candidate) => checked.get(candidate) !== false)
  }
  async assertPublishSafe(
    exists: (path: string) => Promise<boolean>,
    report?: (paths: string[]) => void
  ): Promise<void> {
    if (this.unsaved || this.pendingChanges.length) this.persistRename(this.copies())
    this.refresh()
    // A lost rename destination can be anywhere in the vault, including another connection.
    // Do not guess from a basename or allow any engine to publish before it is resolved.
    const missing: string[] = []
    for (const path of new Set(this.paths)) if (!(await exists(path))) missing.push(path)
    report?.(missing)
    if (missing.length)
      throw new Error(
        'Cannot sync: a saved kept-copy path is missing; its location must be resolved before syncing: ' +
          missing[0]
      )
  }
  renamed(from: string, to: string): void {
    const matches = (path: string) =>
      caseKey(path) === caseKey(from) || caseKey(path).startsWith(caseKey(from) + '/')
    const original = this.copies()
    const copies = original.map((one) =>
      matches(one.path) ? { ...one, path: to + one.path.slice(from.length) } : one
    )
    const changes: { id: string; slot: string; paths: string[] }[] = []
    for (const record of this.registry.records())
      for (const slot of slots) {
        const paths = (record.state[slot] ?? []) as string[]
        const remaining: string[] = []
        for (const path of paths) {
          const physical = this.physical(record, path)
          if (matches(physical)) {
            const moved = to + physical.slice(from.length)
            if (!copies.some((one) => caseKey(one.path) === caseKey(moved)))
              copies.push({ id: crypto.randomUUID(), path: moved, ledgerId: record.ledgerId })
          } else remaining.push(path)
        }
        if (remaining.length !== paths.length)
          changes.push({ id: record.id, slot, paths: remaining })
      }
    if (!changes.length && JSON.stringify(copies) === JSON.stringify(original)) return
    for (const change of changes) {
      this.pendingChanges = this.pendingChanges.filter(
        (one) => one.id !== change.id || one.slot !== change.slot
      )
      this.pendingChanges.push(change)
    }
    this.persistRename(copies)
  }
  private persistRename(copies: Copy[]): void {
    this.save(copies)
    for (const change of this.pendingChanges) {
      const storage = this.registry.storage(change.id)
      storage.saveLocalStorage(change.slot, change.paths)
      if (JSON.stringify(storage.loadLocalStorage(change.slot)) !== JSON.stringify(change.paths))
        throw new Error('Could not retain kept-copy paths')
    }
    this.pendingChanges = []
    this.refresh()
  }
  private save(copies: Copy[]): void {
    // A failed write must retain both old and new fences. Rename events arrive after the disk
    // move; release writes remove old entries only after storage confirms the replacement.
    const previous = this.copies()
    this.unsaved = [
      ...copies,
      ...previous.filter((one) => !copies.some((next) => next.id === one.id)),
    ]
    this.refresh()
    this.registry.localStorage.saveLocalStorage(LOCAL_ONLY_COPIES, copies)
    if (
      JSON.stringify(this.registry.localStorage.loadLocalStorage(LOCAL_ONLY_COPIES)) !==
      JSON.stringify(copies)
    )
      throw new Error('Could not retain kept-copy identities')
    this.unsaved = undefined
  }
  async releaseSelected(
    id: string,
    paths: string[],
    retire: (selected: (path: string) => boolean) => Promise<void> = async () => {}
  ): Promise<void> {
    // A failed rename must become durable before any exclusion can be released.
    if (this.unsaved || this.pendingChanges.length) this.persistRename(this.copies())
    const issuer = this.registry.records().find((one) => one.id === id)
    if (!issuer) throw new Error('Connection unavailable')
    const roots = paths.map((path) => this.physical(issuer, path))
    const selected = (path: string) =>
      roots.some(
        (root) =>
          root === '/' ||
          caseKey(path) === caseKey(root) ||
          caseKey(path).startsWith(caseKey(root) + '/')
      )
    const held = (path: string) => selected(path) && this.has(path)
    if (!this.paths.some(selected)) return
    await retire(held)
    // Keep an umbrella exclusion until every connection slot has been cleared. A crash or a
    // failed slot write must never expose a copy merely because an earlier slot was saved.
    const original = this.copies()
    const guarded = [...original]
    for (const path of new Set(this.paths.filter(selected)))
      if (!guarded.some((one) => caseKey(one.path) === caseKey(path)))
        guarded.push({ id: crypto.randomUUID(), path, ledgerId: issuer.ledgerId })
    this.save(guarded)
    for (const record of this.registry.records())
      for (const slot of slots) {
        const paths = ((record.state[slot] ?? []) as string[]).filter(
          (path) => !selected(this.physical(record, path))
        )
        this.registry.storage(record.id).saveLocalStorage(slot, paths)
      }
    this.save(original.filter((one) => !selected(one.path)))
    this.refresh()
  }
}
