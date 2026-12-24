import { TFolder, type Vault } from 'obsidian'
import { EngineError, type FileSystem } from '@abele/sync-sdk/core'
import { indexedPathBucket } from '../indexedPathCandidates'
import { assertPhysicalPath } from '../external/projection'
import type { VaultDirectories } from '../vaultDirectories'
import type { NativeFs } from '../vaultWrites'
import type { ObsidianFileSystemOptions } from '../ObsidianFileSystem'
import type { HostIndex } from './hostIndex'
import { folderOf } from './fileFacts'

export interface PathCandidatesHost {
  readonly vault: Vault
  readonly waitsForIndex: boolean
  readonly discovery?: ObsidianFileSystemOptions['discovery']
  readonly index: HostIndex
  readonly directories: VaultDirectories
  native(): NativeFs | null
  /** The current inventory pass, for parents published before the host indexed them. */
  inventory(): { publishedParents?: Set<string> } | null
  waitSignal(): AbortSignal | undefined
  scopedRoot(): string | undefined
  withinFileScope(path: string): boolean
  inventoryVisible(path: string): boolean
  /** Our own directory creation of `path` still in the air. */
  parentCreationWait(path: string): Promise<void> | undefined
}

/**
 * Path lookups answered from the host's index, with the identity of each folder found. An
 * identity is kept per index node, and re-read once its folder or one above it has changed.
 */
export class PathCandidates {
  private candidateDirectories = new WeakMap<
    object,
    {
      path: string
      revision: number
      identity: Promise<string>
    }
  >()
  private readonly changedCandidateDirectories = new Map<string, number>()
  private candidateDirectoryClock = 0

  constructor(private readonly host: PathCandidatesHost) {}

  /** A new inventory pass starts from no identity at all. */
  reset(): void {
    this.forget()
    this.changedCandidateDirectories.clear()
  }
  forget(): void {
    this.candidateDirectories = new WeakMap()
  }
  changed(path: string, previous?: string): void {
    const revision = ++this.candidateDirectoryClock
    this.changedCandidateDirectories.set(path, revision)
    if (previous) this.changedCandidateDirectories.set(previous, revision)
  }
  private revision(path: string): number {
    let revision = 0
    for (let parent = path; parent; parent = folderOf(parent).replace(/\/$/, ''))
      revision = Math.max(revision, this.changedCandidateDirectories.get(parent) ?? 0)
    return revision
  }
  trusted(): FileSystem['trustedPathCandidates'] {
    const native = this.host.native()
    if (
      !this.host.waitsForIndex ||
      !native?.pathCandidateStat ||
      this.host.discovery?.roots.length === 0 ||
      (this.host.discovery !== undefined && !this.host.scopedRoot())
    )
      return undefined
    // Before a scoped root has an index row, its virtual traversal ancestors may
    // not exist yet. Keep bootstrap on the existing contained physical fallback.
    const scope = this.host.scopedRoot()
    if (scope && !(this.host.vault.getAbstractFileByPath(scope) instanceof TFolder))
      return undefined
    return {
      lookup: async (directory, name) => {
        if (
          // A pass already waited for startup indexing. Content metadata can become
          // busy during a pull without making the vault's current children stale.
          (!this.host.index.settled && !this.host.inventory() && !this.host.index.ready()) ||
          name.startsWith('.') ||
          directory.split('/').some((part) => part.startsWith('.')) ||
          (directory !== '' &&
            !this.host.withinFileScope(directory) &&
            !this.host.scopedRoot()?.startsWith(directory + '/'))
        )
          return undefined
        if (directory) assertPhysicalPath(directory)
        assertPhysicalPath(name)
        if (name.includes('/')) return undefined
        const child = directory ? directory + '/' + name : name
        const pending = this.host.parentCreationWait(child)
        if (pending !== undefined) {
          await pending
          // A host index miss predates our acknowledged parent. Re-enumerate it.
          return undefined
        }
        const rows = indexedPathBucket(this.host.vault, directory, name, this.host.waitSignal())
        if (rows === undefined) return undefined
        // An installed parent may precede its host index row. Its existing physical
        // spelling fallback remains authoritative until that row arrives.
        if (
          rows.length === 0 &&
          (this.host.inventory()?.publishedParents?.has(child) ||
            (this.host.withinFileScope(child) &&
              this.host.directories.knownIdentity(child) !== undefined))
        )
          return undefined
        const result = []
        for (const row of rows) {
          const ancestor =
            row.kind === 'directory' && this.host.scopedRoot()?.startsWith(row.path + '/')
          if (
            (!this.host.withinFileScope(row.path) && !ancestor) ||
            !this.host.inventoryVisible(row.path)
          )
            continue
          if (ancestor) result.push({ path: row.path, kind: row.kind })
          else if (row.kind === 'file') result.push({ path: row.path, kind: row.kind })
          else {
            let saved = this.candidateDirectories.get(row.node)
            const revision = this.revision(row.path)
            if (!saved || saved.path !== row.path || saved.revision !== revision) {
              saved = {
                path: row.path,
                revision,
                identity: Promise.resolve(
                  (!revision ? this.host.directories.knownIdentity(row.path) : undefined) ??
                    this.host.directories.identity(row.path, true)
                ),
              }
              this.candidateDirectories.set(row.node, saved)
              const pending = saved
              void saved.identity.catch(() => {
                if (this.candidateDirectories.get(row.node) === pending)
                  this.candidateDirectories.delete(row.node)
              })
            }
            result.push({ path: row.path, kind: row.kind, identity: await saved.identity })
          }
        }
        return result
      },
      lstat: async (path) => {
        assertPhysicalPath(path)
        if (!this.host.withinFileScope(path))
          throw new EngineError('protocol', 'Candidate path is outside the connection')
        // A lookup may have captured absence before the creator registered its
        // work. Let that work publish its inventory revision before the live check.
        const pending = this.host.parentCreationWait(path)
        if (pending !== undefined) await pending
        const stat = await native.pathCandidateStat(path)
        if (!stat) return null
        return stat.kind === 'directory' && typeof stat.birth === 'number'
          ? { kind: stat.kind, identity: this.host.directories.knownIdentity(path, stat.birth) }
          : { kind: stat.kind }
      },
    }
  }
}
