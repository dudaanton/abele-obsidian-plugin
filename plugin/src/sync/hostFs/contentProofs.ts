import type { App, DataAdapter, Stat } from 'obsidian'
import {
  EngineError,
  SyncCancelled,
  type ContentIdentity,
  type FileInfo,
  type SourceStamp,
} from '@abele/sync-sdk/core'
import type { BoundedVaultIo } from '../boundedVaultIo'
import type { RuntimeFence } from '../external/recovery'
import type { ScanFingerprint, ScanFingerprintSnapshot } from '../hostScanCache'
import { durableHostOf } from '../hostSyncStorage'
import { vaultInstallationEpoch } from '../installationEpoch'
import type { InstallItem } from '../nativeInstallBatch'
import { SyncTaskBudget } from '../syncTaskBudget'
import { nativeChunkPort } from '../vaultPathLinks'
import { storageOf, type NativeFs } from '../vaultWrites'
import type { JournalEntry, WriteJournal } from '../writeJournal'
import { stamp } from './fileFacts'
import type { HostIndex } from './hostIndex'
import type { WatchClock } from './watchClock'

export interface ContentProofsHost {
  readonly app: App
  readonly index: HostIndex
  readonly watched: WatchClock
  readonly io: BoundedVaultIo
  readonly journal: WriteJournal
  /** Written files the host index has not caught up with. */
  readonly awaitingIndex: ReadonlySet<string>
  /** The bytes the engine last saw at each path; a later replacement is checked against them. */
  readonly observedBases: { set(key: string, base: { sha: string }): void }
  disk(): DataAdapter
  native(): NativeFs | null
  runtimeFence(): RuntimeFence | null
  fileIdentity(): ((path: string) => Promise<string | null>) | undefined
  pathKey(path: string): string
  cacheableScanPath(path: string): boolean
  rawStat(path: string): Promise<Stat | null>
  spellingOnDisk(path: string): Promise<string | null>
  /** Reads the bytes, whatever is known of them. */
  fingerprintFresh(path: string, signal?: AbortSignal): Promise<ContentIdentity & SourceStamp>
  /** The public port's fingerprint, so a proof taken here is counted like any other. */
  fingerprint(
    path: string,
    signal: AbortSignal | undefined,
    fresh: boolean,
    waitForInstallation: boolean,
    acceptance?: boolean
  ): Promise<ContentIdentity & SourceStamp>
}

/**
 * What the bytes of a file are known to be, without reading them again: receipts of files just
 * installed, and hashes kept from earlier scans. Every proof is bound to the identity, dates
 * and content clock of the file it was taken from, and is dropped when any of them moved.
 */
export class ContentProofs {
  private readonly promotedInstallations = new WeakSet<object>()
  private readonly scanHashBudget = new SyncTaskBudget()
  readonly scanHashes = { hashed: 0, reused: 0 }
  private readonly scanReadySnapshots = new WeakMap<object, Promise<ScanFingerprintSnapshot>>()

  constructor(private readonly host: ContentProofsHost) {}

  private get native(): NativeFs | null {
    return this.host.native()
  }
  private get runtimeFence(): RuntimeFence | null {
    return this.host.runtimeFence()
  }
  private get fileIdentity(): ReturnType<ContentProofsHost['fileIdentity']> {
    return this.host.fileIdentity()
  }

  /** Holds the watcher's look at `path` until its receipt is recorded. */
  async installationBarrier<T>(path: string, work: () => Promise<T>): Promise<T> {
    const local = storageOf(this.host.app)
    const host = local ? durableHostOf(local) : undefined
    if (!host) return work()
    let release!: () => void
    const ready = new Promise<void>((resolve) => {
      release = resolve
    })
    const clear = host.deferScanInstallation(this.host.pathKey(path), ready)
    try {
      return await work()
    } finally {
      clear()
      release()
    }
  }

  /** Hashes a batch verified before publishing, by what each installed file is right after its
   * ledger commit. The watcher's own-write check fingerprints every installed file; without
   * this it read each one back. Receipts live until examined, not until an arbitrary file
   * count; a watcher may collect a whole pull before its debounce expires. Mutations retire
   * affected receipts before and after the write; identity and timestamps are checked too. */
  async rememberInstalled(
    items: readonly InstallItem[],
    publishedClocks?: ReadonlyMap<string, string>,
    retire?: () => void
  ): Promise<void> {
    const local = storageOf(this.host.app)
    const host = local ? durableHostOf(local) : undefined
    if (!host || !this.fileIdentity) {
      if (retire) await this.host.journal.persist(retire)
      return
    }
    const receipts: {
      path: string
      value: ScanFingerprint
      revision: number
    }[] = []
    for (const item of items) {
      if (!this.host.cacheableScanPath(item.path)) continue
      const key = this.host.pathKey(item.path)
      const revision = host.scanFingerprintRevision(key)
      const watched = this.host.watched.pathRevision(key)
      let contentRevision = await this.native?.fileContentRevision?.(item.path)
      if (
        publishedClocks &&
        (!contentRevision || publishedClocks.get(item.path) !== contentRevision)
      ) {
        contentRevision = await this.reproveInstalled(item)
        if (!contentRevision) continue
      }
      const identity = await this.fileIdentity(item.path)
      const stat = await this.host.rawStat(item.path)
      if (
        !identity ||
        stat?.type !== 'file' ||
        stat.size !== item.size ||
        stamp(stat.mtime) !== item.mtime ||
        (contentRevision
          ? contentRevision !== (await this.native?.fileContentRevision?.(item.path))
          : watched !== this.host.watched.pathRevision(key))
      )
        continue
      const value = {
        identity,
        size: stat.size,
        mtime: stat.mtime,
        ctime: stat.ctime,
        sha: item.sha,
        installation: true as const,
        ...(contentRevision ? { contentRevision } : {}),
      }
      host.rememberScanInstallation(key, value, revision)
      receipts.push({ path: key, value, revision })
    }
    // Join successful cohort receipts with the existing journal retirement transaction.
    await host.writeScanFingerprints(receipts, retire)
    for (const row of receipts)
      if (
        host.scanFingerprintRevision(row.path) === row.revision &&
        host.scanInstallation(row.path) === row.value
      )
        this.promotedInstallations.add(row.value)
  }

  async reproveInstalled(item: InstallItem): Promise<string | undefined> {
    const clock = await this.native?.fileContentRevision?.(item.path)
    if (!clock) return undefined
    const actual = await this.host.io.fingerprint(item.path, undefined, false, true)
    return actual.sha === item.sha &&
      actual.size === item.size &&
      stamp(actual.mtime) === item.mtime &&
      clock === (await this.native?.fileContentRevision?.(item.path))
      ? clock
      : undefined
  }

  /** Removing our private hard link changes the inode clock, not its public bytes. */
  async retireInstalledAlias(entry: JournalEntry, remove: () => Promise<void>): Promise<void> {
    const local = storageOf(this.host.app),
      host = local ? durableHostOf(local) : undefined
    const key = this.host.pathKey(entry.target)
    const revision = host?.scanFingerprintRevision(key),
      watched = this.host.watched.pathRevision(key)
    const saved = host?.scanInstallation(key) ?? (await host?.readScanFingerprint(key))
    const before = saved?.installation === true ? await this.host.rawStat(entry.target) : null
    const verified =
      saved?.installation === true &&
      saved.sha === entry.replacementSha &&
      saved.contentRevision &&
      before?.type === 'file' &&
      before.size === saved.size &&
      before.mtime === saved.mtime &&
      before.ctime === saved.ctime &&
      (await this.fileIdentity?.(entry.target)) === saved.identity &&
      (await this.native?.fileContentRevision?.(entry.target)) === saved.contentRevision
    await remove()
    if (
      !saved?.contentRevision ||
      !verified ||
      host?.scanFingerprintRevision(key) !== revision ||
      this.host.watched.pathRevision(key) !== watched ||
      (await this.fileIdentity?.(entry.target)) !== saved.identity
    )
      return
    const afterClock = await this.native?.fileContentRevision?.(entry.target)
    if (!afterClock) return
    if (afterClock !== saved.contentRevision) {
      // Removing a hard link advances the inode clock. Reprove the public bytes
      // under the new clock; an external edit during removal must not inherit the
      // downloaded hash, even when it restores the original size and mtime.
      const proved = await this.reproveInstalled({
        path: entry.target,
        size: saved.size,
        mtime: stamp(saved.mtime),
        sha: saved.sha,
      })
      if (proved !== afterClock) return
    }
    await this.rememberInstalled(
      [{ path: entry.target, size: saved.size, mtime: stamp(saved.mtime), sha: saved.sha }],
      new Map([[entry.target, afterClock]])
    )
  }

  async verifiedInstallation(
    path: string,
    expected: { sha: string; size: number }
  ): Promise<boolean> {
    this.runtimeFence?.assertReady()
    const local = storageOf(this.host.app)
    const host = local ? durableHostOf(local) : undefined
    if (!this.native?.fileContentRevision) {
      if (await this.host.io.verifiedInstallation(path, expected)) return true
      // An exact indexed name needs no alias search after a receipt miss. This
      // declines attestation; the caller must still prove the bytes afresh.
      if (this.host.index.ready() && this.host.app.vault.getFileByPath(path)?.path === path)
        return false
      const before = await this.host.rawStat(path)
      if (before?.type !== 'file') return false
      const actual = await this.host.spellingOnDisk(path)
      if (!actual || actual === path) return false
      if (!(await this.host.io.verifiedInstallation(actual, expected))) return false
      const after = await this.host.rawStat(path)
      return (
        after?.type === 'file' &&
        after.size === before.size &&
        after.mtime === before.mtime &&
        after.ctime === before.ctime &&
        (await this.host.io.verifiedInstallation(actual, expected))
      )
    }
    if (!host || !this.fileIdentity) return false
    const key = this.host.pathKey(path)
    const revision = host.scanFingerprintRevision(key)
    const live = host.scanInstallation(key)
    const receipt = live ?? (await host.readScanFingerprint(key))
    if (
      !receipt?.installation ||
      !receipt.contentRevision ||
      receipt.sha !== expected.sha ||
      receipt.size !== expected.size
    )
      return false
    const identity = await this.fileIdentity(path)
    if (
      !identity ||
      identity !== receipt.identity ||
      (await this.native.fileContentRevision(path)) !== receipt.contentRevision
    )
      return false
    const current = await this.host.rawStat(path)
    return (
      current?.type === 'file' &&
      current.size === expected.size &&
      current.mtime === receipt.mtime &&
      current.ctime === receipt.ctime &&
      (await this.fileIdentity(path)) === identity &&
      (await this.native.fileContentRevision(path)) === receipt.contentRevision &&
      host.scanInstallation(key) === live &&
      host.scanFingerprintRevision(key) === revision
    )
  }

  async fingerprintAfterAcceptance(
    path: string,
    signal?: AbortSignal
  ): Promise<(FileInfo & { sha: string }) | null> {
    signal?.throwIfAborted()
    this.runtimeFence?.assertReady()
    const local = storageOf(this.host.app)
    const host = local ? durableHostOf(local) : undefined
    if (!host || !this.native?.fileContentRevision) return null
    const key = this.host.pathKey(path)
    const revision = host.scanFingerprintRevision(key)
    const clock = vaultInstallationEpoch(this.host.app.vault)
    const epoch = clock(path)
    const content = await this.native.fileContentRevision(path)
    const before = await this.host.rawStat(path)
    signal?.throwIfAborted()
    this.runtimeFence?.assertReady()
    if (!content || before?.type !== 'file') return null
    // Count one host proof, bypass index hints, and reuse only a bound native hash.
    // Acceptance can run inside the installation cohort it is proving.
    const proof = await this.host.fingerprint(path, signal, true, false, true)
    const after = await this.host.rawStat(path)
    const current = await this.native.fileContentRevision(path)
    signal?.throwIfAborted()
    this.runtimeFence?.assertReady()
    if (
      after?.type !== 'file' ||
      after.size !== before.size ||
      after.mtime !== before.mtime ||
      after.ctime !== before.ctime ||
      proof.size !== after.size ||
      proof.mtime !== stamp(after.mtime) ||
      content !== current ||
      clock(path) !== epoch ||
      host.scanFingerprintRevision(key) !== revision
    )
      throw new EngineError('conflict', 'File changed during acceptance proof')
    return { path, sha: proof.sha, size: after.size, mtime: stamp(after.mtime), ctime: after.ctime }
  }

  async scanHashReady(info: FileInfo, pass: object): Promise<boolean | undefined> {
    const local = storageOf(this.host.app)
    const host = local ? durableHostOf(local) : undefined
    if (!host || !this.host.index.ready() || !this.host.cacheableScanPath(info.path))
      return undefined
    const indexed = this.host.app.vault.getFileByPath(info.path)
    if (!indexed || indexed.path !== info.path) return undefined
    if (this.host.awaitingIndex.has(info.path)) return false
    const key = this.host.pathKey(info.path)
    const revision = host.scanFingerprintRevision(key)
    let snapshot = this.scanReadySnapshots.get(pass)
    if (snapshot === undefined) {
      snapshot = host.readScanFingerprints()
      this.scanReadySnapshots.set(pass, snapshot)
    }
    const saved = host.scanFingerprintFromSnapshot(key, await snapshot)
    return !!(
      indexed &&
      indexed.path === info.path &&
      saved &&
      saved.size === info.size &&
      saved.mtime === indexed.stat.mtime &&
      saved.ctime === indexed.stat.ctime &&
      saved.size === indexed.stat.size &&
      stamp(saved.mtime) === info.mtime &&
      /^[a-f0-9]{64}$/.test(saved.sha) &&
      this.host.index.ready() &&
      host.scanFingerprintRevision(key) === revision
    )
  }

  async fingerprint(
    path: string,
    signal?: AbortSignal,
    fresh = false,
    waitForInstallation = true,
    acceptance = false
  ) {
    signal?.throwIfAborted()
    const pause = this.scanHashBudget.metadataRow(signal)
    if (pause !== undefined) await pause
    this.runtimeFence?.assertReady()
    const local = storageOf(this.host.app)
    const host = local ? durableHostOf(local) : undefined
    if (!host || !this.host.cacheableScanPath(path)) return this.host.fingerprintFresh(path, signal)
    const key = this.host.pathKey(path)
    // A file can be indexed before its cohort commits and records its verified hash.
    // The watcher's own-write examination waits for that barrier instead of reading
    // freshly installed bytes while their receipt is still being made durable.
    const installing = fresh && waitForInstallation ? host.pendingScanInstallation(key) : undefined
    if (installing !== undefined) {
      if (!signal) await installing
      else {
        let abort!: () => void
        try {
          await Promise.race([
            installing,
            new Promise<never>((_resolve, reject) => {
              abort = () => reject(new SyncCancelled())
              signal.addEventListener('abort', abort, { once: true })
              if (signal.aborted) abort()
            }),
          ])
        } finally {
          signal.removeEventListener('abort', abort)
        }
      }
      signal?.throwIfAborted()
    }
    const revision = host.scanFingerprintRevision(key)
    let saved = await host.readScanFingerprint(key)
    if (!host.scanInstallation(key) && saved?.installation === true && saved.contentRevision) {
      host.rememberScanInstallation(key, saved, revision)
      this.promotedInstallations.add(saved)
    }
    const installed = host.scanInstallation(key)
    // A fresh watcher check bypasses durable scan hints, but not bytes just verified by
    // installation. Bind that receipt to the current identity below before using it.
    const fromInstall = installed !== undefined
    if (fromInstall) saved = installed
    const legacyKey = !saved && key !== path ? path : undefined
    if (legacyKey) saved = await host.readScanFingerprint(legacyKey)
    signal?.throwIfAborted()
    this.runtimeFence?.assertReady()
    const indexed = this.host.app.vault.getFileByPath(path)
    const indexedStat = indexed?.stat
    if (
      !fresh &&
      !acceptance &&
      !fromInstall &&
      !legacyKey &&
      indexedStat &&
      indexed.path === path &&
      this.host.index.ready() &&
      !this.host.awaitingIndex.has(path) &&
      saved?.size === indexedStat.size &&
      saved.mtime === indexedStat.mtime &&
      (typeof indexedStat.ctime !== 'number' || saved.ctime === indexedStat.ctime) &&
      typeof saved.sha === 'string' &&
      /^[a-f0-9]{64}$/.test(saved.sha) &&
      host.scanFingerprintRevision(key) === revision
    ) {
      const after = this.host.app.vault.getFileByPath(path)
      if (
        after === indexed &&
        after.stat.size === indexedStat.size &&
        after.stat.mtime === indexedStat.mtime &&
        (typeof after.stat.ctime !== 'number' || after.stat.ctime === indexedStat.ctime) &&
        this.host.index.ready() &&
        host.scanFingerprintRevision(key) === revision
      ) {
        this.host.observedBases.set(key, { sha: saved.sha })
        this.scanHashes.reused++
        return {
          sha: saved.sha,
          size: saved.size,
          mtime: stamp(saved.mtime),
          generation: `${saved.size}:${saved.mtime}:${saved.ctime}`,
        }
      }
    }
    if (!this.fileIdentity) {
      // Portable hosts have no object identity. The settled index is sufficient for
      // scan hints, just as on native hosts; destructive checks still read fresh bytes.
      const before = indexedStat && { ...indexedStat }
      const trusted = this.host.index.ready() && !this.host.awaitingIndex.has(path)
      const result = await this.host.fingerprintFresh(path, signal)
      const after = this.host.app.vault.getFileByPath(path)
      signal?.throwIfAborted()
      if (
        trusted &&
        before &&
        indexed?.path === path &&
        after === indexed &&
        after.stat.size === before.size &&
        after.stat.mtime === before.mtime &&
        after.stat.ctime === before.ctime &&
        result.size === before.size &&
        result.mtime === stamp(before.mtime) &&
        this.host.index.ready() &&
        !this.host.awaitingIndex.has(path) &&
        host.scanFingerprintRevision(key) === revision
      )
        await host.writeScanFingerprint(
          key,
          {
            identity: 'host-index',
            size: before.size,
            mtime: before.mtime,
            ctime: before.ctime,
            sha: result.sha,
          },
          revision
        )
      signal?.throwIfAborted()
      this.runtimeFence?.assertReady()
      return result
    }
    const beforeIdentity = await this.fileIdentity(path)
    const before = await this.host.rawStat(path)
    if (!beforeIdentity || before?.type !== 'file') return this.host.fingerprintFresh(path, signal)
    if (
      (!fresh || fromInstall || (acceptance && !!saved?.contentRevision)) &&
      saved?.identity === beforeIdentity &&
      saved.size === before.size &&
      saved.mtime === before.mtime &&
      saved.ctime === before.ctime &&
      (!saved.contentRevision ||
        saved.contentRevision === (await this.native?.fileContentRevision?.(path))) &&
      typeof saved.sha === 'string' &&
      /^[a-f0-9]{64}$/.test(saved.sha)
    ) {
      const after = await this.host.rawStat(path)
      if (
        after?.type === 'file' &&
        after.size === before.size &&
        after.mtime === before.mtime &&
        after.ctime === before.ctime &&
        (await this.fileIdentity(path)) === beforeIdentity &&
        (!saved.contentRevision ||
          saved.contentRevision === (await this.native?.fileContentRevision?.(path))) &&
        host.scanFingerprintRevision(key) === revision &&
        (!fromInstall || host.scanInstallation(key) === installed)
      ) {
        signal?.throwIfAborted()
        this.runtimeFence?.assertReady()
        if (fromInstall && !this.promotedInstallations.has(installed)) {
          await host.writeScanFingerprint(key, saved, revision)
          this.promotedInstallations.add(installed)
        }
        if (legacyKey) {
          await host.writeScanFingerprint(key, saved, revision)
          await host.withScanMutation([legacyKey], async () => {})
          signal?.throwIfAborted()
          this.runtimeFence?.assertReady()
        }
        this.host.observedBases.set(this.host.pathKey(path), { sha: saved.sha })
        this.scanHashes.reused++
        return {
          sha: saved.sha,
          size: before.size,
          mtime: stamp(before.mtime),
          generation: `${before.size}:${before.mtime}:${before.ctime}`,
        }
      }
    }
    host.forgetScanInstallation(key)
    const contentRevision = await this.native?.fileContentRevision?.(path)
    const result = await this.host.fingerprintFresh(path, signal)
    const after = await this.host.rawStat(path)
    const afterIdentity = await this.fileIdentity(path)
    signal?.throwIfAborted()
    this.runtimeFence?.assertReady()
    if (
      after?.type === 'file' &&
      result.size === before.size &&
      after.size === before.size &&
      after.mtime === before.mtime &&
      after.ctime === before.ctime &&
      afterIdentity === beforeIdentity &&
      (!contentRevision || contentRevision === (await this.native?.fileContentRevision?.(path))) &&
      host.scanFingerprintRevision(key) === revision
    )
      await host.writeScanFingerprint(
        key,
        {
          identity: beforeIdentity,
          size: before.size,
          mtime: before.mtime,
          ctime: before.ctime,
          sha: result.sha,
          ...(contentRevision ? { contentRevision } : {}),
        },
        revision
      )
    signal?.throwIfAborted()
    this.runtimeFence?.assertReady()
    return result
  }

  async cachedScanHash(path: string) {
    this.runtimeFence?.assertReady()
    const cache = this.host.app.metadataCache as typeof this.host.app.metadataCache & {
      initialized?: boolean
      isCacheClean?: () => boolean
      getFileInfo?: (
        path: string
      ) => { hash?: unknown; size?: unknown; mtime?: unknown } | undefined
    }
    try {
      if (this.host.index.ready() === false) return null
      const row = cache.getFileInfo?.(path)
      if (!row || typeof row.hash !== 'string' || !/^[a-f0-9]{64}$/.test(row.hash)) return null
      const { hash, size, mtime } = row
      const actual = await this.host.rawStat(path)
      if (!actual || actual.type !== 'file' || actual.size !== size || actual.mtime !== mtime) {
        this.host.index.fallback = true
        return null
      }
      if (this.host.index.ready() === false) return null
      const after = cache.getFileInfo?.(path)
      if (after?.hash !== hash || after.size !== size || after.mtime !== mtime) return null
      return { sha: hash, size: actual.size, mtime: stamp(actual.mtime) }
    } catch {
      // Optional host cache evidence is never required for a content scan.
      return null
    }
  }

  async fingerprintPull(path: string) {
    // Equal-file adoption can reuse a still-bound verified installation receipt.
    // The fresh path still rejects ordinary scan hints and checks live identity.
    // Adoption can run inside the installation cohort itself, so it cannot wait
    // on that cohort's watcher barrier. Without a bound receipt it reads afresh.
    const read = async (target: string) => {
      const local = storageOf(this.host.app)
      const host = local ? durableHostOf(local) : undefined
      // Portable installations have their own bounded-reader receipts. Preserve
      // that port's refusal to perform a whole multi-chunk fallback read.
      if (
        nativeChunkPort(this.host.disk()).open &&
        this.fileIdentity &&
        this.host.cacheableScanPath(target) &&
        host &&
        (host.scanInstallation(this.host.pathKey(target)) ||
          (await host.readScanFingerprint(this.host.pathKey(target)))?.installation === true)
      )
        return this.host.fingerprint(target, undefined, true, false)
      return this.host.io.fingerprint(target, undefined, true)
    }
    let identity
    try {
      identity = await read(path)
    } catch (error) {
      if (!(error instanceof EngineError) || error.code !== 'conflict') throw error
      // A case-folding host may expose the same inode under the wire's new spelling.
      // Use the actual directory entry's live receipt, never a same-stat guess.
      const actual = await this.host.spellingOnDisk(path)
      if (!actual || actual === path) throw error
      identity = await read(actual)
    }
    this.host.observedBases.set(this.host.pathKey(path), { sha: identity.sha })
    // Native stats retain fractional milliseconds for source-generation checks.
    // The core identity must use the same wire date as stat/list and staged bases.
    return { ...identity, mtime: stamp(identity.mtime) }
  }
}
