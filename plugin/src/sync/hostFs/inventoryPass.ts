import type { ListedFiles, Stat, Vault } from 'obsidian'
import type { FileInfo, StateEntry } from '@abele/sync-sdk/core'
import { isDeviceLocalPluginState } from '../deviceLocalState'
import { yieldSyncTask } from '../syncTaskBudget'
import { invalidateMetadataInventory } from '../vaultPathLinks'
import { folderOf } from './fileFacts'

export const INVENTORY_READ_ATTEMPTS = 3
export type DirectoryInfo = { path: string; identity: string; mtime: number }
export type InventoryChild = { path: string; kind: 'file' | 'directory'; identity?: string }
let inventoryIds = 0

/** Revisions belong to reads, never to a later consumer of a cached value. */
export class InventoryCache<T> extends Map<string, T> {
  private readonly revisions = new Map<string, number>()
  constructor(
    private readonly revision: (path: string) => number,
    private readonly check: () => void = () => {}
  ) {
    super()
  }
  override get(path: string): T | undefined {
    return this.revisions.get(path) === this.revision(path) ? super.get(path) : undefined
  }
  override has(path: string): boolean {
    return this.get(path) !== undefined
  }
  wasRead(path: string): boolean {
    // Once a directory needed disk discovery, an expired observation must re-read
    // disk rather than fall back to an index which may not contain adapter writes.
    return super.has(path)
  }
  override set(path: string, value: T): this {
    this.revisions.set(path, this.revision(path))
    return super.set(path, value)
  }
  observe(path: string, read: () => T): T {
    const revision = this.revision(path)
    const value = read()
    this.revisions.set(path, revision)
    super.set(path, value)
    return value
  }
  retain(path: string, value: T): void {
    if (super.get(path) === value) this.revisions.set(path, this.revision(path))
  }
  async stable(path: string, read: () => T): Promise<Awaited<T>> {
    for (let attempt = 0; ; attempt++) {
      this.check()
      const value = this.get(path) ?? this.observe(path, read)
      const revision = this.revisions.get(path)
      const result = await value
      this.check()
      if (revision === this.revision(path)) return result
      if ((attempt + 1) % INVENTORY_READ_ATTEMPTS === 0) await yieldSyncTask()
    }
  }
  override delete(path: string): boolean {
    this.revisions.delete(path)
    return super.delete(path)
  }
  override clear(): void {
    this.revisions.clear()
    super.clear()
  }
}
class InventoryProofs extends Set<string> {
  private readonly revisions = new Map<string, number>()
  constructor(private readonly revision: (path: string) => number) {
    super()
  }
  override has(path: string): boolean {
    return this.revisions.get(path) === this.revision(path) && super.has(path)
  }
  override add(path: string): this {
    this.revisions.set(path, this.revision(path))
    return super.add(path)
  }
  [Symbol.for('abele.sync.parent-proof-v1')](path: string): () => void {
    const revision = this.revision(path)
    return () => {
      this.revisions.set(path, revision)
      super.add(path)
    }
  }
}

export interface InventoryPassHost {
  readonly vault: Vault
  configDir(): string
  /** Counts config adapter writes, which no vault event reports. */
  configRevision(): number
  /** Throws once the run that asked for this pass is cancelled. */
  check(): void
  pathKey(path: string): string
  rawStat(path: string): Promise<Stat | null>
  identity(path: string, create: boolean): Promise<string>
  inventoryVisible(path: string): boolean
  withinFileScope(path: string): boolean
}

/**
 * What one engine pass has learnt about folders and their members. Every cached answer is
 * bound to the revision of its own path, so a change retires exactly what it can have altered.
 */
export class InventoryPass {
  fileList?: { stamp: string; files: FileInfo[] }
  ledgerRows?: { revision: unknown; rows: StateEntry[] }
  indexedNames?: InventoryCache<Set<string>>
  parentFolders?: Set<string>
  publishedParents?: Set<string>
  directories?: Promise<DirectoryInfo[]>
  readonly directoryIdentities: InventoryCache<Promise<InventoryChild | null>>
  readonly listings: InventoryCache<Promise<ListedFiles>>
  readonly stats: InventoryCache<Promise<Stat | null>>
  readonly mutations = new Set<string>()
  readonly localChanges = new Map<string, number>()
  readonly directoryChanges = new Map<string, number>()
  localRevision = 0
  pollRevision = 0
  configRevision: number
  readonly children: InventoryCache<Promise<InventoryChild[]>>
  readonly indexedChildren: InventoryCache<Promise<InventoryChild[]>>
  directoryStamp?: string
  directoryRevision = 0
  /** Distinguishes passes; per-path revisions restart at zero in each one. */
  readonly id = ++inventoryIds

  constructor(private readonly host: InventoryPassHost) {
    const check = () => host.check()
    const cache = <T>() => new InventoryCache<T>((path) => this.revision(path), check)
    this.listings = cache()
    this.stats = cache()
    this.configRevision = host.configRevision()
    this.children = cache()
    this.indexedChildren = cache()
    // File arrivals change parent membership, not the identity of existing folders.
    // Directory/ancestor events and polling still invalidate their own proofs.
    this.directoryIdentities = new InventoryCache((path) => this.pathRevision(path), check)
  }
  recordChange(path: string, membership = true): void {
    invalidateMetadataInventory(this.host.vault)
    const revision = ++this.localRevision
    this.localChanges.set(this.host.pathKey(path), revision)
    if (membership)
      this.directoryChanges.set(this.host.pathKey(folderOf(path).replace(/^\/$/, '')), revision)
  }
  syncConfig(): void {
    // Config adapter writes have no vault event. Fold their free counter into the
    // same clock so cached observations and per-path revisions remain comparable.
    const configRevision = this.host.configRevision()
    if (this.configRevision !== configRevision) {
      this.configRevision = configRevision
      this.localChanges.set(this.host.pathKey(this.host.configDir()), ++this.localRevision)
      this.directoryRevision++
    }
  }
  pathRevision(path: string): number {
    let revision = this.pollRevision
    // Ancestor renames/deletions also invalidate observations of their children.
    for (
      let current = this.host.pathKey(path);
      current;
      current = current.slice(0, current.lastIndexOf('/'))
    ) {
      revision = Math.max(revision, this.localChanges.get(current) ?? 0)
      if (!current.includes('/')) break
    }
    return revision
  }
  revision(path: string): number {
    this.syncConfig()
    return Math.max(
      this.pathRevision(path),
      this.directoryChanges.get(this.host.pathKey(path)) ?? 0
    )
  }
  private parentRevision(path: string): number {
    this.syncConfig()
    return this.pathRevision(path)
  }
  /** Folders proven to stand, for creating the parents of many files. */
  parentProofs(): Set<string> {
    return (this.parentFolders ??= new InventoryProofs((path) => this.parentRevision(path)))
  }
  /** A vault event for a file, or for a folder when it has `children`. */
  invalidate(
    file: { path: string; children?: unknown[] },
    previous: string | undefined,
    created: boolean
  ): void {
    for (const path of [file.path, ...(previous ? [previous] : [])]) {
      this.recordChange(path)
      for (const parent of this.parentFolders ?? [])
        if (parent === path || parent.startsWith(path + '/')) this.parentFolders?.delete(parent)
      if (created && this.mutations.has(path)) {
        if (file.children) this.mutations.delete(path)
        continue
      }
      this.indexedNames?.delete(folderOf(path).replace(/^\/$/, ''))
      for (const parent of this.indexedNames?.keys() ?? [])
        if (parent === path || parent.startsWith(path + '/')) this.indexedNames?.delete(parent)
      for (const cache of [this.listings, this.children, this.indexedChildren]) {
        cache.delete(folderOf(path).replace(/^\/$/, ''))
        for (const key of cache.keys())
          if (key === path || (file.children && key.startsWith(path + '/'))) cache.delete(key)
      }
      if (file.children) {
        this.directoryRevision++
        this.directories = undefined
        for (const parent of this.publishedParents ?? [])
          if (parent === path || parent.startsWith(path + '/'))
            this.publishedParents?.delete(parent)
      }
    }
  }
  /** A folder moved or went with everything under it: list again rather than patch. */
  forgetFolders(): void {
    this.directories = undefined
    this.listings.clear()
    this.children.clear()
    this.indexedChildren.clear()
    this.publishedParents?.clear()
  }
  configChanged(paths: readonly string[], directory: boolean): void {
    for (const path of paths) {
      this.recordChange(path)
      for (const parent of this.publishedParents ?? [])
        if (parent === path || parent.startsWith(path + '/')) this.publishedParents?.delete(parent)
    }
    this.configRevision = this.host.configRevision()
    if (directory && paths.some((path) => !isDeviceLocalPluginState(path, this.host.configDir())))
      this.directoryRevision++
  }
  /** Patch what is already cached with one of our own changes, instead of listing again. */
  update(paths: readonly string[], known?: 'file' | 'folder' | null, membershipOnly = false): void {
    for (const path of paths) {
      const parent = folderOf(path) === '/' ? '' : folderOf(path)
      const changed = () => {
        if (membershipOnly)
          this.directoryChanges.set(this.host.pathKey(parent), ++this.localRevision)
        else this.recordChange(path)
      }
      const retain: (() => void)[] = []
      const names = known === 'file' ? this.indexedNames?.get(parent) : undefined
      if (names) {
        names.add(this.host.pathKey(path))
        retain.push(() => this.indexedNames?.retain(parent, names))
      } else this.indexedNames?.delete(parent)
      if (
        !this.children.has(parent) &&
        !this.indexedChildren.has(parent) &&
        !this.listings.has(parent)
      ) {
        changed()
        for (const refresh of retain) refresh()
        continue
      }
      const stat =
        known === undefined
          ? this.host.rawStat(path)
          : Promise.resolve(known === null ? null : { type: known })
      for (const cache of [this.children, this.indexedChildren]) {
        const children = cache.get(parent)
        if (children !== undefined) {
          cache.set(
            parent,
            Promise.all([children, stat]).then(async ([rows, standing]) => [
              ...rows.filter((one) => one.path !== path),
              ...(standing?.type === 'file'
                ? [{ path, kind: 'file' as const }]
                : standing?.type === 'folder'
                  ? [
                      {
                        path,
                        kind: 'directory' as const,
                        identity: await this.host.identity(path, true),
                      },
                    ]
                  : []),
            ])
          )
          const patched = cache.get(parent)
          retain.push(() => cache.retain(parent, patched))
        }
      }
      const prior = this.listings.get(parent)
      if (prior !== undefined) {
        this.listings.set(
          parent,
          Promise.all([prior, stat]).then(([listing, stat]) => ({
            files: [
              ...listing.files.filter((one) => one !== path),
              ...(stat?.type === 'file' ? [path] : []),
            ],
            folders: [
              ...listing.folders.filter((one) => one !== path),
              ...(stat?.type === 'folder' ? [path] : []),
            ],
          }))
        )
        const patched = this.listings.get(parent)
        retain.push(() => this.listings.retain(parent, patched))
      }
      changed()
      for (const refresh of retain) refresh()
    }
  }
  /** Successful guarded creation proves membership, not a durable birth identity. */
  publishParents(parent: string): void {
    this.publishedParents ??= new Set()
    const parts = parent.split('/')
    for (let length = 1; length <= parts.length; length++) {
      const prefix = parts.slice(0, length).join('/')
      if (
        !prefix ||
        !this.host.inventoryVisible(prefix) ||
        !this.host.withinFileScope(prefix) ||
        this.publishedParents.has(prefix)
      )
        continue
      this.publishedParents.add(prefix)
      const containing = folderOf(prefix).replace(/^\/$/, '')
      this.directoryChanges.set(this.host.pathKey(containing), ++this.localRevision)
      this.indexedChildren.delete(containing)
      const listing = this.listings.get(containing)
      if (listing !== undefined)
        this.listings.set(
          containing,
          listing.then((before) => ({
            files: before.files,
            folders: [...new Set([...before.folders, prefix])],
          }))
        )
      const children = this.children.get(containing)
      if (children !== undefined)
        this.children.set(
          containing,
          children.then((before) =>
            before.some((one) => one.path === prefix)
              ? before
              : [...before, { path: prefix, kind: 'directory' as const }]
          )
        )
    }
  }
}
