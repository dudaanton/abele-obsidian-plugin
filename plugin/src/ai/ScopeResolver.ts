import { ref, computed } from 'vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { TFile, TFolder, type App, type EventRef } from 'obsidian'
import { isWikilink } from '@/helpers/pathsHelpers'
import { isChatLog } from './chatText'
import { renamedScope } from './scopeEntries'
import { tokenOffloadsOf } from '@/sync/tokenOffloadCoordinator'
import { pathCoordinatorOf } from '@/sync/pathCoordinator'

function isPrivatePath(path: string): boolean {
  return isChatLog(path) || path.toLowerCase().endsWith('.abcomment')
}

export interface ScopeEntry {
  type: 'file' | 'folder' | 'pattern' | 'group'
  path: string
}

/**
 * Manages the virtual filesystem scope for the AI agent.
 * All file operations are restricted to resolved scope paths.
 */
export class ScopeResolver {
  private static instance: ScopeResolver | null = null

  public readonly entries = ref<ScopeEntry[]>([])
  public readonly fullVaultAccess = ref(false)

  /** Cached resolved paths — invalidated on scope change */
  private resolvedCache: Set<string> | null = null
  private _cache: Set<string> | null = null
  /**
   * Group membership of the whole vault, kept until the vault or its metadata changes. The
   * access screen asks for it on every render of a group row and every letter typed into its
   * field; one pass on a large vault is a frozen window, so it is not paid again for nothing.
   */
  private _groupIndex: Map<string, string[]> | null = null
  /** UI readers restart after metadata changes; permission resolution remains synchronous. */
  public readonly groupVersion = ref(0)
  private groupCounts = new Map<string, number>()
  private externalInventory = ''
  private watchedApp: App | null = null
  private vaultEvents: EventRef[] = []
  private metadataEvents: EventRef[] = []

  private watchVault(): void {
    const { app } = GlobalStore.getInstance()
    if (this.watchedApp === app) return
    this.stopWatching()
    this.watchedApp = app
    this.invalidate()
    const invalidate = () => this.invalidate()
    this.vaultEvents = [
      app.vault.on('create', invalidate),
      app.vault.on('delete', invalidate),
      app.vault.on('rename', invalidate),
    ]
    this.metadataEvents = [
      app.metadataCache.on('changed', invalidate),
      app.metadataCache.on('resolved', invalidate),
    ]
  }

  private stopWatching(): void {
    for (const event of this.vaultEvents) this.watchedApp?.vault.offref(event)
    for (const event of this.metadataEvents) this.watchedApp?.metadataCache.offref(event)
    this.vaultEvents = []
    this.metadataEvents = []
    this.watchedApp = null
  }

  /** Runtime-only delegation ceiling; it is not a permission loaded from a chat file. */
  private ceiling: ScopeResolver | null = null

  private readonly createdFiles = new Set<TFile>()
  private inheritCreatedFiles = false

  setCeiling(scope: ScopeResolver, inheritCreatedFiles = false): void {
    this.inheritCreatedFiles = inheritCreatedFiles
    this.ceiling = scope
    this.invalidate()
  }

  /** Entries name files by path, and go with a file that is renamed. */
  followScopeRename(from: string, to: string): void {
    const next = renamedScope(this.entries.value, from, to)
    if (next !== this.entries.value) this.entries.value = next
    this.followCeilingRename(from, to)
    this.invalidate()
  }

  /** The ceiling is a copy taken when the run started, so nothing else keeps it in step. */
  followCeilingRename(from: string, to: string): void {
    this.ceiling?.followScopeRename(from, to)
    this.resolvedCache = this._cache = null
  }

  snapshot(keepCreated = true): ScopeResolver {
    const copy = new ScopeResolver()
    copy.entries.value = this.entries.value.map((entry) => ({ ...entry }))
    copy.fullVaultAccess.value = this.fullVaultAccess.value
    copy.ceiling = this.ceiling?.snapshot(keepCreated) ?? null
    if (keepCreated) for (const file of this.createdFiles) copy.createdFiles.add(file)
    copy.inheritCreatedFiles = this.inheritCreatedFiles
    return copy
  }

  /** Default for direct tool calls. Chats pass their own scope in the call context. */
  static getInstance(): ScopeResolver {
    if (!ScopeResolver.instance) {
      ScopeResolver.instance = new ScopeResolver()
    }
    return ScopeResolver.instance
  }

  /** Summary for display: "2 files, 1 folder" */
  public readonly summary = computed(() => {
    if (this.fullVaultAccess.value) return 'Full vault'
    const e = this.entries.value
    if (e.length === 0) return 'No files'
    const files = e.filter((x) => x.type === 'file').length
    const folders = e.filter((x) => x.type === 'folder').length
    const patterns = e.filter((x) => x.type === 'pattern').length
    const groups = e.filter((x) => x.type === 'group').length
    const parts: string[] = []
    if (files) parts.push(`${files} file${files > 1 ? 's' : ''}`)
    if (folders) parts.push(`${folders} folder${folders > 1 ? 's' : ''}`)
    if (patterns) parts.push(`${patterns} pattern${patterns > 1 ? 's' : ''}`)
    if (groups) parts.push(`${groups} group${groups > 1 ? 's' : ''}`)
    return parts.join(', ')
  })

  /** Short preview: first 2 names */
  public readonly preview = computed(() => {
    if (this.fullVaultAccess.value) return 'Full vault access'
    const e = this.entries.value
    if (e.length === 0) return ''
    const names = e.slice(0, 2).map((x) => x.path.split('/').pop() || x.path)
    const rest = e.length - 2
    return rest > 0 ? `${names.join(', ')} +${rest}` : names.join(', ')
  })

  // ── Mutations ──

  /** Call only with the file returned by a successful exclusive create. */
  grantCreatedFile(file: TFile): void {
    if (isPrivatePath(file.path)) return
    this.createdFiles.add(file)
    if (this.ceiling) this.invalidate()
    else this.addFile(file.path)
  }

  private *liveCreatedFiles(): Generator<TFile> {
    const { vault } = GlobalStore.getInstance().app
    for (const file of this.createdFiles) {
      if (vault.getAbstractFileByPath(file.path) !== file) this.createdFiles.delete(file)
      else if (!isPrivatePath(file.path)) yield file
    }
    if (this.inheritCreatedFiles && this.ceiling) yield* this.ceiling.liveCreatedFiles()
  }

  /** Trust only an in-process caller snapshot, never a path claimed by a tool or the node. */
  inheritLiveCreations(source: ScopeResolver): void {
    for (const file of source.liveCreatedFiles()) this.createdFiles.add(file)
    this.invalidate()
  }

  private hasCreatedIdentity(file: TFile): boolean {
    return (
      this.createdFiles.has(file) ||
      (this.inheritCreatedFiles && (this.ceiling?.hasCreatedIdentity(file) ?? false))
    )
  }

  private hasCreatedFile(path: string): boolean {
    if ((!this.createdFiles.size && !this.inheritCreatedFiles) || isPrivatePath(path)) return false
    const file = GlobalStore.getInstance().app.vault.getAbstractFileByPath(path)
    return file instanceof TFile && this.hasCreatedIdentity(file)
  }

  private forgetCreatedFile(file: TFile): void {
    this.createdFiles.delete(file)
    this.ceiling?.forgetCreatedFile(file)
    this.invalidate()
  }

  forgetCreatedFiles(): void {
    this.createdFiles.clear()
    this.inheritCreatedFiles = false
    this.ceiling = this.ceiling?.snapshot(false) ?? null
    this.invalidate()
  }

  addFile(path: string): void {
    if (!this.entries.value.some((e) => e.type === 'file' && e.path === path)) {
      this.entries.value = [...this.entries.value, { type: 'file', path }]
    }
    // A newly created file may already have an explicit entry. Refresh the inventory in
    // every enclosing snapshot, but never add grants to that snapshot's fixed entries.
    this.invalidate()
  }

  addFolder(path: string): void {
    const normalized = path.replace(/\/+$/, '')
    if (!this.entries.value.some((e) => e.type === 'folder' && e.path === normalized)) {
      this.entries.value = [...this.entries.value, { type: 'folder', path: normalized }]
      this.resolvedCache = this._cache = null
    }
  }

  addPattern(pattern: string): void {
    if (!this.entries.value.some((e) => e.type === 'pattern' && e.path === pattern)) {
      this.entries.value = [...this.entries.value, { type: 'pattern', path: pattern }]
      this.resolvedCache = this._cache = null
    }
  }

  addGroup(path: string): void {
    if (!this.entries.value.some((e) => e.type === 'group' && e.path === path)) {
      this.entries.value = [...this.entries.value, { type: 'group', path }]
      this.resolvedCache = this._cache = null
    }
  }

  replaceEntries(entries: ScopeEntry[]): void {
    const removed = this.entries.value.filter(
      (entry) => !entries.some((next) => next.type === entry.type && next.path === entry.path)
    )
    if (!entries.length || removed.some((entry) => entry.type !== 'file')) this.forgetCreatedFiles()
    else for (const entry of removed) this.revokeEntryGrant(entry)
    this.entries.value = entries
    this.invalidate()
  }

  private revokeEntryGrant(entry: ScopeEntry): void {
    if (entry.type !== 'file') return
    const file = GlobalStore.getInstance().app.vault.getAbstractFileByPath(entry.path)
    if (!(file instanceof TFile)) return
    this.ceiling = this.ceiling?.snapshot() ?? null
    this.forgetCreatedFile(file)
  }

  remove(entry: ScopeEntry): void {
    this.revokeEntryGrant(entry)
    this.entries.value = this.entries.value.filter(
      (e) => !(e.type === entry.type && e.path === entry.path)
    )
    this.invalidate()
  }

  clear(): void {
    this.forgetCreatedFiles()
    this.entries.value = []
    this.fullVaultAccess.value = false
    this.resolvedCache = this._cache = null
  }

  setFullVaultAccess(value: boolean): void {
    this.fullVaultAccess.value = value
    this.resolvedCache = this._cache = null
  }

  // ── Resolution ──

  /** Resolve all scope entries to a set of file paths */
  resolve(): Set<string> {
    const base = this.resolveEntries()
    if (this.resolvedCache) return this.resolvedCache
    const created = [...this.liveCreatedFiles()]
    return (this.resolvedCache = created.length
      ? new Set([...base, ...created.map((file) => file.path)])
      : base)
  }

  private resolveEntries(): Set<string> {
    this.watchVault()
    const { app } = GlobalStore.getInstance()
    const offloads = tokenOffloadsOf(app.vault, pathCoordinatorOf(app.vault))
    const absent = offloads.files()
    const inventory = JSON.stringify(absent.map((file) => file.path).sort())
    if (inventory !== this.externalInventory) {
      this.resolvedCache = this._cache = null
      this.externalInventory = inventory
    }
    if (this._cache) return this._cache

    const result = new Set<string>()

    if (this.fullVaultAccess.value) {
      for (const file of app.vault.getFiles()) {
        if (
          file.extension !== 'abcomment' &&
          offloads.originalPath(file.path) === file.path &&
          (!this.ceiling || this.ceiling.isInScope(file.path))
        )
          result.add(file.path)
      }
      for (const file of absent)
        if (!this.ceiling || this.ceiling.isInScope(file.path)) result.add(file.path)
      this._cache = result
      return result
    }

    // Built at most once until the vault changes and shared by every group entry — see buildGroupIndex.
    let groupIndex: Map<string, string[]> | null = null

    for (const entry of this.entries.value) {
      switch (entry.type) {
        case 'file': {
          result.add(entry.path)
          break
        }
        case 'folder': {
          this.resolveFolder(entry.path, result)
          break
        }
        case 'pattern': {
          const regex = this.patternToRegex(entry.path)
          for (const file of app.vault.getFiles()) {
            if (regex.test(file.path)) result.add(file.path)
          }
          break
        }
        case 'group': {
          groupIndex ??= this.groupIndex()
          this.resolveGroup(entry.path, result, groupIndex)
          break
        }
      }
    }

    for (const file of absent)
      if (
        this.entries.value.some((entry) =>
          entry.type === 'file'
            ? entry.path === file.path
            : entry.type === 'folder'
              ? !entry.path || file.path.startsWith(entry.path + '/')
              : entry.type === 'pattern'
                ? this.patternToRegex(entry.path).test(file.path)
                : false
        )
      )
        result.add(file.path)

    // Chat logs are never reachable through a scope, whatever entry would take them in. A log
    // holds everything its own agent was shown — the notes it read, what its tools returned —
    // and a scope over the chat folder is not a scope over those notes. A chat reaches another
    // agent only by being attached, as the words exchanged in it (`chatForAgent`).
    for (const path of result) {
      if (
        isChatLog(path) ||
        offloads.originalPath(path) !== path ||
        path.toLowerCase().endsWith('.abcomment') ||
        (this.ceiling && !this.ceiling.isInScope(path))
      )
        result.delete(path)
    }

    this._cache = result
    return result
  }

  /** Check if a file path is within scope */
  isInScope(path: string): boolean {
    if (this.hasCreatedFile(path)) return true
    if (this.ceiling && !this.ceiling.isInScope(path)) return false
    if (this.fullVaultAccess.value) return true
    return this.resolveEntries().has(path)
  }

  /** Path-based entries still cover a file after a deletion or rename. */
  canObserveFileChange(path: string): boolean {
    if (isChatLog(path) || path.toLowerCase().endsWith('.abcomment')) return false
    if (this.hasCreatedFile(path)) return true
    if (this.ceiling && !this.ceiling.canObserveFileChange(path)) return false
    return (
      this.fullVaultAccess.value ||
      this.entries.value.some((entry) => {
        if (entry.type === 'file') return entry.path === path
        if (entry.type === 'folder') return !entry.path || path.startsWith(entry.path + '/')
        if (entry.type === 'pattern') return this.patternToRegex(entry.path).test(path)
        return false
      }) ||
      this.resolve().has(path)
    )
  }

  /** Check if a folder is within scope (any file inside it is in scope) */
  isFolderInScope(folderPath: string): boolean {
    const normalized = folderPath.replace(/\/+$/, '')
    for (const file of this.liveCreatedFiles()) {
      if (file.path.startsWith(normalized + '/')) return true
    }
    if (this.ceiling && !this.ceiling.isFolderInScope(folderPath)) return false
    if (this.fullVaultAccess.value) return true
    // Direct folder entry
    if (this.entries.value.some((e) => e.type === 'folder' && e.path === normalized)) return true
    // Parent folder entry
    if (this.entries.value.some((e) => e.type === 'folder' && normalized.startsWith(e.path + '/')))
      return true
    // Any resolved file under this folder
    for (const p of this.resolve()) {
      if (p.startsWith(normalized + '/')) return true
    }
    return false
  }

  /** Get all accessible file paths as array (for agent's list_workspace tool) */
  getAccessiblePaths(): string[] {
    return [...this.resolve()].sort()
  }

  /** Filter paths to only those in scope */
  filterInScope(paths: string[]): string[] {
    if (this.fullVaultAccess.value) {
      const ceiling = this.ceiling
      if (!ceiling) return paths
      return paths.filter((path) => this.isInScope(path))
    }
    const resolved = this.resolve()
    return paths.filter((p) => resolved.has(p))
  }

  /** Invalidate cache (call after vault changes) */
  invalidate(): void {
    this.resolvedCache = this._cache = null
    this._groupIndex = null
    this.groupCounts.clear()
    this.groupVersion.value++
    this.ceiling?.invalidate()
  }

  // ── Internals ──

  private resolveFolder(folderPath: string, result: Set<string>): void {
    const { app } = GlobalStore.getInstance()
    const folder = app.vault.getAbstractFileByPath(folderPath)
    if (!(folder instanceof TFolder)) return

    for (const child of folder.children) {
      if (child instanceof TFile) {
        result.add(child.path)
      } else if (child instanceof TFolder) {
        this.resolveFolder(child.path, result)
      }
    }
  }

  /**
   * Builds a reverse index of group membership: group note path -> paths of the notes that
   * name it in their `groups` frontmatter.
   *
   * One pass over the vault answers the membership question for every group at once, which
   * is what keeps group resolution linear in vault size. Walking the vault per group node
   * instead — as this used to — costs (nodes in the group tree) x (notes with a `groups`
   * property); on a 37k-file vault that was around 22 million link resolutions and blocked
   * the main thread for well over a minute.
   *
   * Obsidian's `resolvedLinks` is deliberately not used as the source here: it records that
   * one note links to another, not which property produced the link, so a note merely
   * mentioning a group note in its body would be indexed as a member of it.
   */
  private groupIndex(): Map<string, string[]> {
    this.watchVault()
    return (this._groupIndex ??= this.buildGroupIndex())
  }

  private buildGroupIndex(): Map<string, string[]> {
    const steps = this.buildGroupIndexSteps()
    let step = steps.next()
    while (!step.done) step = steps.next()
    return step.value
  }

  private *buildGroupIndexSteps(): Generator<void, Map<string, string[]>> {
    const { app } = GlobalStore.getInstance()
    const index = new Map<string, string[]>()
    for (const file of app.vault.getFiles()) {
      yield
      const groups = app.metadataCache.getFileCache(file)?.frontmatter?.groups
      if (!Array.isArray(groups)) continue

      for (const group of groups) {
        yield
        if (!isWikilink(group)) continue

        // Keep the link's actual path, without an alias or subpath. The generic note-path
        // helper appends .md, which changes extensionless links and heading fragments.
        const linkpath = group
          .match(/\[\[([^\]]+)\]\]/)![1]
          .split(/[|#]/)[0]
          .trim()
        if (!linkpath) continue

        // Membership follows the link as Obsidian resolves it from the member note.
        // A namesake elsewhere neither grants membership here nor invalidates a link
        // that actually points here; unresolved links grant no membership at all.
        const dest = app.metadataCache.getFirstLinkpathDest(linkpath, file.path)
        if (!dest) continue

        const members = index.get(dest.path)
        if (members) members.push(file.path)
        else index.set(dest.path, [file.path])
      }
    }

    return index
  }

  /**
   * Resolve all notes belonging to a group (notes that reference the group note
   * via `groups` property, recursively down the tree).
   */
  private resolveGroup(groupPath: string, result: Set<string>, index: Map<string, string[]>): void {
    for (const _step of this.resolveGroupSteps(groupPath, result, index)) {
      /* drain */
    }
  }

  private *resolveGroupSteps(
    groupPath: string,
    result: Set<string>,
    index: Map<string, string[]>
  ): Generator<void> {
    const { app } = GlobalStore.getInstance()
    const visited = new Set<string>()
    const pending = [groupPath]

    // Iterative rather than recursive: a group tree can be thousands of nodes deep-ish and
    // wide, and this runs synchronously on the agent's tool-call path.
    while (pending.length > 0) {
      yield
      const current = pending.pop()
      if (visited.has(current)) continue
      visited.add(current)

      const file = app.vault.getAbstractFileByPath(current)
      if (file instanceof TFile) {
        result.add(file.path)
      }

      // Every member is itself a potential group for further notes.
      for (const member of index.get(current) ?? []) {
        yield
        if (!visited.has(member)) pending.push(member)
      }
    }
  }

  /** Resolve a group entry and return just its paths (for preview) */
  /** Every group note with how many notes name it in their `groups`, for the access picker. */
  groupSizes(): Map<string, number> {
    return new Map([...this.groupIndex()].map(([path, members]) => [path, members.length]))
  }

  async groupSizesAsync(signal: AbortSignal): Promise<Map<string, number>> {
    this.watchVault()
    const version = this.groupVersion.value
    const steps = function* (self: ScopeResolver): Generator<void, Map<string, number>> {
      const index = self._groupIndex ?? (yield* self.buildGroupIndexSteps())
      self._groupIndex = index
      const sizes = new Map<string, number>()
      for (const [path, members] of index) {
        yield
        sizes.set(path, members.length)
      }
      return sizes
    }
    return this.drainForDisplay(steps(this), signal, version)
  }

  resolveGroupPaths(groupPath: string): string[] {
    const result = new Set<string>()
    this.resolveGroup(groupPath, result, this.groupIndex())
    return [...result].sort()
  }

  /** Counts are presentation only. Yield to input between bounded batches, including a cold index. */
  async groupCountsAsync(paths: string[], signal: AbortSignal): Promise<Map<string, number>> {
    this.watchVault()
    const version = this.groupVersion.value
    const steps = function* (self: ScopeResolver): Generator<void, Map<string, number>> {
      const index = self._groupIndex ?? (yield* self.buildGroupIndexSteps())
      self._groupIndex = index
      const counts = new Map<string, number>()
      for (const path of paths) {
        let count = self.groupCounts.get(path)
        if (count === undefined) {
          const result = new Set<string>()
          yield* self.resolveGroupSteps(path, result, index)
          count = result.size
          self.groupCounts.set(path, count)
        }
        counts.set(path, count)
      }
      return counts
    }
    return this.drainForDisplay(steps(this), signal, version)
  }

  async resolveGroupPathsAsync(path: string, signal: AbortSignal): Promise<string[]> {
    this.watchVault()
    const version = this.groupVersion.value
    const steps = function* (self: ScopeResolver): Generator<void, string[]> {
      const index = self._groupIndex ?? (yield* self.buildGroupIndexSteps())
      self._groupIndex = index
      const result = new Set<string>()
      yield* self.resolveGroupSteps(path, result, index)
      return [...result].sort()
    }
    return this.drainForDisplay(steps(this), signal, version)
  }

  private async drainForDisplay<T>(
    steps: Generator<void, T>,
    signal: AbortSignal,
    version: number
  ): Promise<T> {
    for (;;) {
      // A task boundary, not a microtask: the window can paint and process input.
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
      if (signal.aborted || version !== this.groupVersion.value) {
        throw new DOMException('Group lookup cancelled', 'AbortError')
      }
      const until = performance.now() + 4
      for (let work = 0; work < 5000 && performance.now() < until; work++) {
        const step = steps.next()
        if (step.done) return step.value
      }
    }
  }

  destroy(): void {
    this.stopWatching()
    this.createdFiles.clear()
    this.invalidate()
    this.clear()
    if (ScopeResolver.instance === this) ScopeResolver.instance = null
  }

  private patternToRegex(pattern: string): RegExp {
    const escaped = pattern
      .replace(/[.+^${}()|[\]\\?]/g, '\\$&')
      .replace(/\*\*/g, '{{GLOBSTAR}}')
      .replace(/\*/g, '[^/]*')
      .replace(/{{GLOBSTAR}}/g, '.*')
      .replace(/\\\?/g, '[^/]')
    return new RegExp(`^${escaped}$`, 'i')
  }
}
