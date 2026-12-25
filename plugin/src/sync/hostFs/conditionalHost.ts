import { isPrivateRemovalMetadata } from '../privateRemovalFileSystem'
import type { App, DataAdapter, Stat } from 'obsidian'
import { EngineError, MAX_CHUNK_BYTES } from '@abele/sync-sdk/core'
import { BoundedVaultIo } from '../boundedVaultIo'
import type { ConditionalFileHost } from '../conditionalFiles'
import { connectionHost, connectionPrivateRoot, withinRoot } from '../connectionPaths'
import { directEntryDurability } from '../directEntryDurability'
import type { ExternalFileCoordination } from '../external/coordination'
import { assertPhysicalPath } from '../external/projection'
import type { RuntimeFence } from '../external/recovery'
import { durableHostOf } from '../hostSyncStorage'
import { vaultInstallationEpoch } from '../installationEpoch'
import type { LocalStorage } from '../ledgerId'
import { MOBILE_WHOLE_READ_MAX } from '../mobileWholeRead'
import { MemoryRetention, type RetentionIndex } from '../retentionIndex'
import { stagingDirectory } from '../stagingDirectory'
import { makeParents } from '../vaultFolders'
import { nativeChunkPort, retainedFileStat, type checkedVaultPort } from '../vaultPathLinks'
import type { NativeFs } from '../vaultWrites'
import type { WriteJournal } from '../writeJournal'

const conditionalOperations = new WeakMap<object, Set<string>>()
const retentionCaches = new WeakMap<object, Map<string, RetentionIndex>>()

export interface ConditionalHostPorts {
  readonly app: App
  readonly storage: LocalStorage | null
  readonly journalOwner?: string
  readonly privateRoot?: string
  readonly privateRemovalRoot?: string
  readonly scopedAdapter: DataAdapter
  readonly externalCoordination: ExternalFileCoordination
  readonly journal: WriteJournal
  readonly io: BoundedVaultIo
  /** Leased publication for hosts without native files; absent on desktop. */
  readonly checked?: ReturnType<typeof checkedVaultPort>
  /** Old backups outside the private root, each admitted only for its own recovery move. */
  readonly legacyRecoveryPaths: ReadonlySet<string>
  configDir(): string
  disk(): DataAdapter
  native(): NativeFs | null
  nativeFor(disk: DataAdapter): NativeFs | null
  mutationAdapter(check: () => void): DataAdapter
  runtimeFence(): RuntimeFence | null
  withinFileScope(path: string): boolean
  rawStat(path: string): Promise<Stat | null>
  changed(paths: string[], known?: 'file' | null): void
}

async function readConditionalRecord(disk: DataAdapter, io: BoundedVaultIo, path: string) {
  const native = nativeChunkPort(disk)
  if (!native.open || !native.fullPath) return io.readAll(path)
  const source = await io.openRead(path)
  try {
    if (source.size > MAX_CHUNK_BYTES)
      throw new EngineError('io', 'Conditional metadata exceeds one transfer chunk')
    const bytes = await source.read(0, source.size)
    await source.assertUnchanged()
    return bytes
  } finally {
    await source.close()
  }
}

/** The effects a conditional write is made of, over this connection's guarded ports. */
export function createConditionalHost(host: ConditionalHostPorts): ConditionalFileHost {
  // Scoped inspection views share physical journals with the underlying vault.
  // Recovery through another view must not retire an in-flight writer's victim.
  let operationHost: object = host.app.vault
  while (connectionHost(operationHost) !== operationHost)
    operationHost = connectionHost(operationHost)
  const active = conditionalOperations.get(operationHost) ?? new Set<string>()
  conditionalOperations.set(operationHost, active)
  const conditionalRoot =
    host.journalOwner || host.privateRoot
      ? (host.privateRoot ?? connectionPrivateRoot(host.journalOwner)) + '/conditional'
      : host.configDir() + '/plugins/abele/sync-conditional'
  const durable = host.storage ? durableHostOf(host.storage) : undefined
  const caches = retentionCaches.get(host.app.vault) ?? new Map<string, RetentionIndex>()
  retentionCaches.set(host.app.vault, caches)
  const retention =
    durable?.retentionIndex(conditionalRoot) ?? caches.get(conditionalRoot) ?? new MemoryRetention()
  caches.set(conditionalRoot, retention)
  // The journal's recovery port is usable while owned but not yet active.
  // Ordinary public operations and their leased port still require assertReady.
  const conditionalIo = new BoundedVaultIo(
    host.disk(),
    () => host.runtimeFence()?.assertOwned(),
    (work) => (host.runtimeFence() ? host.runtimeFence().effect(work) : work()),
    host.scopedAdapter,
    host.configDir(),
    host.privateRoot,
    false,
    vaultInstallationEpoch(host.app.vault),
    host.app.vault
  )
  // Recovery must not initialize a capability through the not-yet-ready public port.
  const conditionalHost: ConditionalFileHost = {
    retention,
    replaceableMetadata: (path) => isPrivateRemovalMetadata(path, host.privateRemovalRoot),
    ...(!host.native()
      ? {
          checked: {
            maxBytes: MOBILE_WHOLE_READ_MAX,
            wait: (path: string) => host.checked.wait(path),
            acquire: (paths: string[]) => host.checked.acquire(paths),
            publicationCheck: (path: string, capturedAt?: string) =>
              host.checked.publicationCheck(path, capturedAt),
          },
        }
      : {}),
    root: conditionalRoot,
    active,
    check: () => host.runtimeFence()?.assertOwned(),
    validate: (path, recovery = false) => {
      const privatePath =
        (host.privateRoot && withinRoot(path, host.privateRoot)) ||
        (host.privateRemovalRoot &&
          withinRoot(path, host.privateRemovalRoot + '/retained-removals')) ||
        withinRoot(path, stagingDirectory(host.configDir(), host.privateRoot)) ||
        withinRoot(path, conditionalRoot) ||
        host.legacyRecoveryPaths.has(path)
      if (privatePath) {
        const parts = path.split('/')
        if (path.includes('\\') || parts.some((part) => !part || part === '.' || part === '..'))
          throw new EngineError('protocol', 'Invalid private work path')
        // Protocol names exclude leading dots; owned work names are not protocol
        // names. Retain all other validation and physical length restrictions.
        assertPhysicalPath(
          parts.map((part) => (part.startsWith('.') ? 'private' + part : part)).join('/')
        )
      } else assertPhysicalPath(path)
      if (
        !recovery &&
        !privatePath &&
        !host.withinFileScope(path) &&
        !(host.privateRoot && withinRoot(path, host.privateRoot))
      )
        throw new EngineError('conflict', 'conditional operation is outside this connection')
      host.externalCoordination.assertEnginePaths([path])
    },
    stat: (path) => host.rawStat(path),
    resumeNamespace: (paths) => {
      if (host.native())
        directEntryDurability(host.disk()).resume(
          paths.filter((path) => typeof path === 'string' && path.length > 0)
        )
    },
    retirementStat: (path) => retainedFileStat(host.disk(), path),
    fingerprint: async (path, signal) => conditionalIo.fingerprint(path, signal, true),
    readsInChunks: () => conditionalIo.canReplayStage(),
    create: async (path, bytes, mtime) => {
      // ConditionalFiles flushes the complete record before acknowledging its intent.
      await conditionalIo.create(path, mtime, 'deferred')
      for (let at = 0; at < bytes.length; at += MAX_CHUNK_BYTES)
        await conditionalIo.append(
          path,
          at,
          bytes.slice(at, at + MAX_CHUNK_BYTES),
          mtime,
          undefined,
          'deferred'
        )
    },
    read: (path) => readConditionalRecord(host.disk(), conditionalIo, path),
    mkdir: (path) => makeParents(host.disk(), path + '/placeholder'),
    list: (path) => host.disk().list(path),
    capture: (from, to) =>
      host.native() ? host.native().rename(from, to) : host.disk().rename(from, to),
    restoreDirectory: (from, to) => {
      if (!host.native()) return host.disk().rename(from, to)
      if (!host.native().restoreDirectoryExclusive)
        throw new EngineError('io', 'exclusive directory restoration is unavailable')
      return host.native().restoreDirectoryExclusive(from, to)
    },
    install: async (from, to) => {
      await conditionalIo.adoptReceipt(from, to, async () => {
        if (!host.native()) await host.disk().rename(from, to)
        else {
          if (!host.native().installExclusive)
            throw new EngineError('io', 'exclusive native installation is unavailable')
          await host.native().installExclusive(from, to)
        }
      })
    },
    flush: async (path, parentsOnly) => {
      if (!host.native()) return // Mobile adapter acknowledgement is the host durability boundary.
      if (!host.native().syncPath) throw new EngineError('io', 'native durability is unavailable')
      await host.native().syncPath(path, parentsOnly)
    },
    ...(host.native()?.syncFile
      ? { flushContents: (path: string) => host.native().syncFile(path) }
      : {}),
    ...(host.native()?.sameObject ? { sameObject: (a, b) => host.native().sameObject(a, b) } : {}),
    ...(host.native()?.fileIdentity
      ? { fileIdentity: (path: string) => host.native().fileIdentity(path) }
      : {}),
    stage: async (id) => {
      const entry = await host.journal.currentEntry(id)
      if (!entry?.streaming?.sealed || entry.backup || entry.retiredGeneration)
        throw new EngineError('io', 'sealed stage is unavailable')
      return { path: id, target: entry.target, sealed: entry.streaming.sealed }
    },
    changed: (paths, known) => host.changed(paths, known),
    remove: (path) => host.disk().remove(path),
    rmdir: async (path: string) => {
      if (host.native()) return host.native().rmdirEmpty(path)
      // Only an owned, settled metadata folder reaches this callback. Public
      // directories use the identity-bearing, empty-only directory port.
      const entries = await host.disk().list(path)
      if (entries.files.length || entries.folders.length)
        throw new EngineError('conflict', 'conditional metadata folder is not empty')
      await host.disk().rmdir(path, true)
    },
  }
  conditionalHost.withMutationCheck = (check) => leasedConditionalHost(host, conditionalHost, check)
  return conditionalHost
}

/** The same effects under a lease: `check` runs before every one of them. */
function leasedConditionalHost(
  host: ConditionalHostPorts,
  base: ConditionalFileHost,
  check: () => void
): ConditionalFileHost {
  const disk = host.mutationAdapter(check)
  const native = host.nativeFor(disk)
  const io = new BoundedVaultIo(
    disk,
    () => {
      check()
      host.runtimeFence()?.assertReady()
    },
    (work) => {
      check()
      return host.runtimeFence() ? host.runtimeFence().effect(work) : work()
    },
    host.scopedAdapter,
    host.configDir(),
    host.privateRoot,
    false,
    vaultInstallationEpoch(host.app.vault),
    host.app.vault
  )
  io.reuseCapabilitiesFrom(host.io)
  return {
    ...base,
    withMutationCheck: undefined,
    stat: (path) => disk.stat(path),
    fingerprint: (path, signal) => io.fingerprint(path, signal, true),
    readsInChunks: () => io.canReplayStage(),
    read: (path) => readConditionalRecord(disk, io, path),
    create: async (path, bytes, mtime) => {
      // The protocol flush is the durability barrier for this complete record.
      await io.create(path, mtime, 'deferred')
      for (let at = 0; at < bytes.length; at += MAX_CHUNK_BYTES)
        await io.append(
          path,
          at,
          bytes.slice(at, at + MAX_CHUNK_BYTES),
          mtime,
          undefined,
          'deferred'
        )
    },
    mkdir: (path) => makeParents(disk, path + '/placeholder'),
    list: (path) => disk.list(path),
    capture: (from, to) => (native ? native.rename(from, to) : disk.rename(from, to)),
    restoreDirectory: (from, to) => {
      if (!native) return disk.rename(from, to)
      if (!native.restoreDirectoryExclusive)
        throw new EngineError('io', 'exclusive directory restoration is unavailable')
      return native.restoreDirectoryExclusive(from, to)
    },
    install: async (from, to) => {
      await io.adoptReceipt(from, to, async () => {
        if (!native) await disk.rename(from, to)
        else {
          if (!native.installExclusive)
            throw new EngineError('io', 'exclusive native installation is unavailable')
          await native.installExclusive(from, to)
        }
      })
    },
    flush: async (path, parentsOnly) => {
      if (!native) return
      if (!native.syncPath) throw new EngineError('io', 'native durability is unavailable')
      await native.syncPath(path, parentsOnly)
    },
    ...(native?.syncFile ? { flushContents: (path: string) => native.syncFile(path) } : {}),
    ...(native?.sameObject ? { sameObject: (a, b) => native.sameObject(a, b) } : {}),
    ...(native?.fileIdentity ? { fileIdentity: (path: string) => native.fileIdentity(path) } : {}),
    remove: (path) => disk.remove(path),
    rmdir: async (path) => {
      if (native) return native.rmdirEmpty(path)
      const entries = await disk.list(path)
      if (entries.files.length || entries.folders.length)
        throw new EngineError('conflict', 'conditional metadata folder is not empty')
      await disk.rmdir(path, true)
    },
  }
}
