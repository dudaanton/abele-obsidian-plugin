import type { DataAdapter, ListedFiles, Stat, TFile, Vault } from 'obsidian'
import { EngineError, type FileInfo, type StateEntry } from '@abele/sync-sdk/core'
import { ScanInterrupted } from '../conditionalFiles'
import { isDeviceLocalPluginState } from '../deviceLocalState'
import { isHidden } from '../scope'
import { crossesSymlink } from '../symlinkChain'
import { SyncTaskBudget } from '../syncTaskBudget'
import { isAdapterTemp } from '../vaultWrites'
import { folderOf, normalizationPossible, stamp } from './fileFacts'
import type { HostIndex } from './hostIndex'

/**
 * How deep the config walk goes. `.obsidian/plugins/<id>/…` is four; a plugin developer's
 * symlink into `node_modules`, or one pointing at an ancestor, has no bottom at all, and
 * `adapter.list` follows a link without saying it did.
 */
export const CONFIG_WALK_DEPTH = 32

export interface VaultWalksHost {
  readonly vault: Vault
  readonly index: HostIndex
  /** Startup listings wait for the host index instead of walking the disk around it. */
  readonly waitsForIndex: boolean
  readonly hasStartupInventory: boolean
  readonly hasLedger: boolean
  readonly privateRoot?: string
  readonly privateRemovalRoot?: string
  readonly conditionalRoot: string
  configDir(): string
  disk(): DataAdapter
  waitSignal(): AbortSignal | undefined
  scopedRoot(): string | undefined
  pathKey(path: string): string
  inventoryVisible(path: string): boolean
  withinFileScope(path: string): boolean
  isSymlink(path: string): Promise<boolean>
  rawStat(path: string): Promise<Stat | null>
  /** One folder's raw listing, shared by the current inventory pass. */
  inventoryListing(parent: string): Promise<ListedFiles>
  indexedFiles(scope?: string): Promise<TFile[]>
  ledgerEntries(): AsyncIterable<StateEntry>
  diskVaultFiles(scope?: string, folders?: Set<string>): AsyncIterable<{ path: string; stat: Stat }>
}

/** Walks of the real folders, for what the host's file index cannot say. Read-only. */
export class VaultWalks {
  constructor(private readonly host: VaultWalksHost) {}

  /** Expand only components that can have a distinct canonical spelling. */
  async paths(scope?: string): Promise<{ files: Set<string>; folders: Set<string> }> {
    if (this.host.index.ready() === false) {
      if (this.host.waitsForIndex)
        throw new ScanInterrupted('Host index changed during inventory; wait for indexing')
      const files = new Set<string>()
      const folders = new Set<string>()
      for await (const file of this.host.diskVaultFiles(scope, folders)) files.add(file.path)
      return { files, folders }
    }
    const budget = new SyncTaskBudget()
    const files = new Set((await this.host.indexedFiles(scope)).map((file) => file.path))
    const folders = new Set<string>()
    const within = (path: string) => !scope || path === scope || path.startsWith(scope + '/')
    // A folder token reads only its own subtree and the folders leading down to it.
    const relevant = (path: string) => within(path)
    const visible = (path: string) => this.host.inventoryVisible(path)
    const root =
      scope === undefined ? this.host.vault.getRoot() : this.host.vault.getAbstractFileByPath(scope)
    const index = async (node: { path: string; children?: unknown[] }) => {
      const pause = budget.account(4096)
      if (pause !== undefined) await pause
      if (node.path && !visible(node.path)) return
      if (!node.children) return
      if (node.path) folders.add(node.path)
      for (const child of node.children) await index(child as typeof node)
    }
    // The vault root has path '/', not ''. It is a traversal anchor, never a sync item.
    if (scope === undefined) {
      for (const child of (root as { children?: unknown[] } | null)?.children ?? [])
        await index(child as { path: string; children?: unknown[] })
    } else if (root) await index(root)
    for (const path of files) {
      const pause = budget.account(4096)
      if (pause !== undefined) await pause
      for (let cut = path.indexOf('/'); cut !== -1; cut = path.indexOf('/', cut + 1))
        if (within(path.slice(0, cut))) folders.add(path.slice(0, cut))
    }
    // Once startup has waited for a settled host index, ordinary indexed paths do
    // not need a physical spelling probe. A scoped root absent from that index is
    // still discovered directly below.
    if (this.host.waitsForIndex && (!scope || root)) return { files, folders }
    const indexedFiles = new Set(files)
    const indexedFolders = new Set(folders)
    // Built once per listing: a walk must not rescan every vault path for every folder it
    // visits, which made large vaults with many accented names stall the app.
    const parentOf = (path: string) => folderOf(path).replace(/^\/$/, '')
    const byParent = new Map<string, Set<string>>()
    const addFile = (path: string) => {
      files.add(path)
      const parent = parentOf(path)
      let group = byParent.get(parent)
      if (!group) byParent.set(parent, (group = new Set()))
      group.add(path)
    }
    const dropFile = (path: string) => {
      files.delete(path)
      byParent.get(parentOf(path))?.delete(path)
    }
    for (const path of files) {
      const pause = budget.account(4096)
      if (pause !== undefined) await pause
      addFile(path)
    }
    const under = async (paths: Iterable<string>, self: boolean) => {
      const result = new Map<string, string[]>()
      const put = (key: string, path: string) => {
        const list = result.get(key)
        if (list) list.push(path)
        else result.set(key, [path])
      }
      for (const path of paths) {
        const pause = budget.account(4096)
        if (pause !== undefined) await pause
        const key = this.host.pathKey(path)
        for (let cut = key.indexOf('/'); cut !== -1; cut = key.indexOf('/', cut + 1))
          put(key.slice(0, cut), path)
        if (self) put(key, path)
      }
      return result
    }
    const filesUnder = await under(indexedFiles, false)
    const foldersAt = await under(indexedFolders, true)
    const parents = new Set<string>()
    for (const path of [...files, ...folders]) {
      const pause = budget.account(4096)
      if (pause !== undefined) await pause
      const segments = path.split('/')
      const risk = segments.findIndex(normalizationPossible)
      if (risk !== -1) {
        const parent = segments.slice(0, risk).join('/')
        parents.add(scope && !within(parent) ? scope : parent)
      }
    }
    const visited = new Set<string>()
    const links = new Map<string, Promise<boolean | null>>()
    const linked = (path: string) => crossesSymlink(path, (one) => this.host.isSymlink(one), links)
    const walk = async (parent: string, recursive: boolean, depth = 0): Promise<void> => {
      if (depth > CONFIG_WALK_DEPTH) {
        if (!parent.startsWith(this.host.configDir() + '/'))
          throw new EngineError('io', 'Directory tree is too deep')
        console.debug(`[abele-sync] not following ${parent} any further`)
        return
      }
      if (visited.has(parent)) return
      visited.add(parent)
      // Raw discovery never reaches past a symlink; a linked parent keeps its indexed view.
      if (await linked(parent)) return
      let listing: ListedFiles
      try {
        listing = await this.host.inventoryListing(parent)
      } catch (cause) {
        throw new EngineError('io', 'Cannot enumerate physical vault names', cause)
      }
      const priorFiles = [...(byParent.get(parent) ?? [])]
      const candidatesByWire = new Map<string, string[]>()
      for (const path of priorFiles) {
        const key = path.normalize('NFC')
        const candidates = candidatesByWire.get(key) ?? []
        candidates.push(path)
        candidatesByWire.set(key, candidates)
      }
      const listedFiles = new Set(listing.files)
      for (const path of priorFiles) dropFile(path)
      for (const listedPath of listing.files) {
        const candidates = candidatesByWire.get(listedPath.normalize('NFC')) ?? []
        const preferred =
          candidates.length === 1 &&
          !listedFiles.has(candidates[0]) &&
          (await this.host.rawStat(candidates[0]))
            ? candidates[0]
            : listedPath
        const path = preferred
        if (
          visible(path) &&
          !isAdapterTemp(path) &&
          within(path) &&
          (indexedFiles.has(path) || !(await this.host.isSymlink(path)))
        )
          addFile(path)
      }
      const expanded = listing.folders.filter(
        (child) => relevant(child) && (recursive || normalizationPossible(child))
      )
      for (const child of expanded) {
        const key = this.host.pathKey(child)
        for (const path of filesUnder.get(key) ?? []) if (indexedFiles.delete(path)) dropFile(path)
        for (const path of foldersAt.get(key) ?? [])
          if (indexedFolders.delete(path)) folders.delete(path)
      }
      for (const child of listing.folders) {
        if (
          !visible(child) ||
          isDeviceLocalPluginState(child, this.host.configDir()) ||
          !relevant(child)
        )
          continue
        if (await this.host.isSymlink(child)) continue
        if (recursive || normalizationPossible(child)) {
          if (within(child)) folders.add(child)
          await walk(child, recursive || within(child), depth + 1)
        } else if (within(child)) folders.add(child)
      }
    }
    for (const parent of parents) await walk(parent, false)
    // A folder connection's own folder can be on disk before Obsidian indexes it, as right
    // after a pull made it. Read it from the disk then, or it would look empty.
    if (scope !== undefined && !root && (await this.host.rawStat(scope))?.type === 'folder') {
      folders.add(scope)
      await walk(scope, true)
    }
    if (
      !scope &&
      !this.host.hasStartupInventory &&
      !visited.has(this.host.configDir()) &&
      (await this.host.rawStat(this.host.configDir()))
    ) {
      folders.add(this.host.configDir())
      await walk(this.host.configDir(), true)
    }
    return { files, folders }
  }

  /** The vault from the disk alone, while the index is not to be believed. */
  async *files(scope?: string, folders?: Set<string>): AsyncIterable<{ path: string; stat: Stat }> {
    const budget = new SyncTaskBudget()
    const spellings = new Map<string, Set<string>>()
    const remember = (path: string) => {
      if (!normalizationPossible(path)) return
      const key = path.normalize('NFC')
      const known = spellings.get(key) ?? new Set<string>()
      known.add(path)
      spellings.set(key, known)
    }
    for (const file of await this.host.indexedFiles(scope)) {
      await budget.metadataRow()
      remember(file.path)
    }
    if (this.host.hasLedger)
      for await (const entry of this.host.ledgerEntries()) {
        await budget.metadataRow()
        if (this.host.withinFileScope(entry.path)) remember(entry.path)
      }
    const pending = [scope ?? '']
    const visited = new Set<string>()
    while (pending.length) {
      const parent = pending.pop()
      if (visited.has(parent)) continue
      visited.add(parent)
      if (parent && (await this.host.isSymlink(parent))) continue
      if (parent) folders?.add(parent)
      const listing = await this.host.inventoryListing(parent)
      const listed = new Set(listing.files)
      const inspectFile = async (rawPath: string) => {
        await budget.metadataRow()
        const candidates = spellings.get(rawPath.normalize('NFC'))
        const preferred = candidates?.size === 1 ? [...candidates][0] : undefined
        const preferredStat =
          preferred && !listed.has(preferred) ? await this.host.rawStat(preferred) : null
        const path = preferredStat && preferred ? preferred : rawPath
        if (isHidden(path, '') || !this.host.withinFileScope(path)) return null
        if (await this.host.isSymlink(path)) return null
        const stat = preferredStat ?? (await this.host.rawStat(path))
        return stat?.type === 'file' ? { path, stat } : null
      }
      for (let start = 0; start < listing.files.length; start += 16) {
        const found = await Promise.all(listing.files.slice(start, start + 16).map(inspectFile))
        for (const file of found) if (file) yield file
      }
      for (const path of listing.folders) {
        await budget.metadataRow()
        if (!isHidden(path, '')) pending.push(path)
      }
    }
  }

  /** Recovery needs physical absence evidence, including files excluded from sync. */
  async *recoveryFiles(): AsyncIterable<FileInfo> {
    const budget = new SyncTaskBudget()
    const summary =
      (this.host.privateRemovalRoot ?? '.abele-sync') + '/retained-removals/summary.json'
    const receipt = '(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})'
    const housekeeping = new RegExp(
      `^(?:(?:active|completed|retiring|review|recovered|retained)/${receipt}\\.json|objects/${receipt}/(?:allocation|complete|data-restored|dying|intent\\.json|late-effect\\.json|ready|restored|restore-plans/${receipt}\\.json))$`
    )
    const root = this.host.scopedRoot()
    const pending: string[] = []
    for (const path of root
      ? [root, ...(this.host.privateRoot ? [this.host.privateRoot] : [])]
      : ['']) {
      if (path && (await crossesSymlink(path, (part) => this.host.isSymlink(part)))) continue
      if (!path || (await this.host.disk().stat(path)) !== null) pending.push(path)
    }
    const seen = new Set<string>()
    while (pending.length) {
      const parent = pending.pop()
      await budget.metadataRow(this.host.waitSignal())
      if (parent && (await crossesSymlink(parent, (path) => this.host.isSymlink(path)))) continue
      const listed = await this.host.disk().list(parent)
      for (const [kind, paths] of [
        ['file', listed.files],
        ['folder', listed.folders],
      ] as const) {
        for (const path of paths) {
          await budget.metadataRow(this.host.waitSignal())
          // A malformed or partial adapter result cannot establish a complete inventory.
          const parts = path.split('/')
          if (
            parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\')) ||
            parts.slice(0, -1).join('/') !== parent ||
            seen.has(path)
          )
            throw new EngineError('io', 'Invalid recovery inventory entry')
          seen.add(path)
          if (await crossesSymlink(path, (part) => this.host.isSymlink(part))) continue
          // The core reads this summary independently before and after its absence proof.
          if (kind === 'file' && path === summary) continue
          if (kind === 'file' && path.startsWith(this.host.conditionalRoot + '/')) {
            const relative = path.slice(this.host.conditionalRoot.length + 1)
            // Recovery compares user payloads, not our receipt bookkeeping. Keep
            // data/victim files and unrecognized private names in the complete inventory.
            if (housekeeping.test(relative)) continue
          }
          const stat = await this.host.disk().stat(path)
          if (!stat || stat.type !== kind)
            throw new EngineError('io', 'Recovery inventory changed while reading')
          if (kind === 'folder') pending.push(path)
          else yield { path, size: stat.size, mtime: stamp(stat.mtime), ctime: stat.ctime }
        }
      }
    }
  }
}
