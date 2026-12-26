import type { DataAdapter, Stat, Vault } from 'obsidian'
import { EngineError, type AtomicStage, type ContentIdentity } from '@abele/sync-sdk/core'
import type { BoundedVaultIo } from '../boundedVaultIo'
import type { ConditionalFileOperation, ConditionalFiles } from '../conditionalFiles'
import { withinRoot } from '../connectionPaths'
import { directEntryDurability } from '../directEntryDurability'
import type { ExternalFileCoordination } from '../external/coordination'
import type { RuntimeFence } from '../external/recovery'
import { stagingDirectory } from '../stagingDirectory'
import { makeParents } from '../vaultFolders'
import {
  releaseSourceStage,
  reserveSourceStage,
  type NativeFs,
  type VaultWriter,
} from '../vaultWrites'
import type { JournalEntry, WriteJournal } from '../writeJournal'
import { notFound } from './fileFacts'

/** Shared by every file port over one vault: their stages live in the same private folders. */
const stageOperations = new WeakMap<object, Set<string>>()

export interface StagedWritesHost {
  readonly vault: Vault
  readonly privateRoot?: string
  readonly externalCoordination: ExternalFileCoordination
  readonly journal: WriteJournal
  readonly writer: VaultWriter
  readonly io: BoundedVaultIo
  readonly conditional: Pick<ConditionalFiles, 'retainUncertain'>
  /** Forgetting a base makes the next look at that path a fresh one. */
  readonly observedBases: { delete(key: string): boolean }
  configDir(): string
  disk(): DataAdapter
  native(): NativeFs | null
  runtimeFence(): RuntimeFence | null
  pathKey(path: string): string
  rawStat(path: string): Promise<Stat | null>
  fingerprint(
    path: string,
    signal: AbortSignal | undefined,
    fresh: boolean,
    waitForInstallation: boolean
  ): Promise<ContentIdentity & { mtime: number }>
  beginEngineMutation(paths: readonly string[]): () => void
  beforeEngineMutation(paths: string[]): Promise<void> | undefined
  conditionalFile(operation: ConditionalFileOperation): Promise<boolean>
}

/**
 * Private stages: new bytes gathered under a journalled hidden name, sealed by hash, and only
 * then handed to a conditional install. Whatever interrupts a stage, its journal entry says
 * who owns the bytes and whether they may already have reached the public name.
 */
export class StagedWrites {
  readonly stages = new Map<string, JournalEntry>()
  /** Stages with an operation in the air; recovery and cleanup leave them alone. */
  readonly stageOperations: Set<string>

  constructor(private readonly host: StagedWritesHost) {
    this.stageOperations = stageOperations.get(host.vault) ?? new Set<string>()
    stageOperations.set(host.vault, this.stageOperations)
  }

  private get native(): NativeFs | null {
    return this.host.native()
  }
  private get runtimeFence(): RuntimeFence | null {
    return this.host.runtimeFence()
  }

  async begin(
    path: string,
    mtime: number,
    expectedBase: (ContentIdentity & { mtime?: number; identity?: string }) | null,
    beforeCreate?: (stageId: string) => Promise<void>,
    purpose?: 'push-cache'
  ): Promise<AtomicStage> {
    this.runtimeFence?.assertReady()
    this.host.externalCoordination.assertEnginePaths([path])
    if (expectedBase && expectedBase.mtime === undefined) {
      // Some callers supply content authority only. Observe metadata only after
      // proving that the current bytes still equal that authority.
      const current = await this.host.fingerprint(path, undefined, true, false)
      if (current.sha !== expectedBase.sha || current.size !== expectedBase.size)
        throw new EngineError('conflict', 'stage target changed before allocation')
      expectedBase = { ...expectedBase, mtime: current.mtime }
    }
    await makeParents(this.host.disk(), path)
    const temp = await this.host.writer.freeName(path, 'tmp')
    // The durable core intent owns this opaque locator before any artifact exists.
    await beforeCreate?.(temp)
    const entry: JournalEntry = {
      target: path,
      temp,
      ...(path.startsWith((this.host.privateRoot ?? '.abele-sync') + '/placement-inbox/')
        ? { disposableSource: true }
        : {}),
      streaming: {
        ...(purpose === 'push-cache' ? { purpose } : {}),
        mtime,
        base: expectedBase ? { ...expectedBase } : null,
      },
    }
    if (entry.disposableSource) reserveSourceStage(temp)
    this.stageOperations.add(temp)
    let ready = false
    try {
      await this.host.journal.persist(() => this.host.journal.add(entry))
      this.stages.set(temp, entry)
      await this.host.io.create(temp, mtime)
      if (this.native) await this.native.syncPath(temp, true)
      const stage = await this.reopen(temp)
      ready = true
      return stage
    } finally {
      this.stageOperations.delete(temp)
      if (!ready) releaseSourceStage(temp)
    }
  }

  /** The SDK consumes this at its serial recovery boundary, before allocating push work. */
  async *list(): AsyncIterable<{ id: string; purpose: 'push-cache' | 'unknown' }> {
    // Startup journal validation inventories private stages before recovery permits effects.
    this.runtimeFence?.assertOwned()
    const folder = stagingDirectory(this.host.configDir(), this.host.privateRoot)
    let entries: JournalEntry[] = []
    try {
      entries = await this.host.journal.currentEntries()
    } catch (error) {
      console.debug('[abele-sync] stage journal unreadable; retaining private artifacts', error)
    }
    const candidates = new Map<string, 'push-cache' | 'unknown'>()
    for (const entry of entries) {
      if (!entry.temp || !entry.streaming || !withinRoot(entry.temp, folder)) continue
      candidates.set(
        entry.temp,
        !candidates.has(entry.temp) &&
          entry.streaming.purpose === 'push-cache' &&
          !entry.backup &&
          !entry.retiredGeneration &&
          !entry.conditionalReceipt &&
          !entry.installed &&
          !entry.streaming.retainBase &&
          !entry.streaming.retainedBackup
          ? 'push-cache'
          : 'unknown'
      )
    }
    // Include interrupted allocations and files whose metadata was lost. No vault walk,
    // content reads, or per-stage stats: only one private directory listing.
    if ((await this.host.rawStat(folder)) !== null) {
      try {
        const listed = await this.host.disk().list(folder)
        for (const id of [...listed.files, ...listed.folders])
          if (!candidates.has(id)) candidates.set(id, 'unknown')
      } catch (error) {
        if (!notFound(error)) throw error
      }
    }
    for (const [id, purpose] of candidates) {
      this.runtimeFence?.assertOwned()
      if (purpose === 'unknown')
        console.debug('[abele-sync] private stage retained for recovery', id)
      yield { id, purpose }
    }
  }

  /** Cleanup also works after removal reached disk but journal retirement did not. */
  async discard(id: string): Promise<void> {
    this.runtimeFence?.assertReady()
    const entry = await this.host.journal.currentEntry(id)
    if (this.stageOperations.has(id) || entry?.backup || entry?.retiredGeneration)
      throw new EngineError('io', 'stage is busy or awaiting recovery')
    this.stageOperations.add(id)
    try {
      const standing = await this.host.rawStat(id)
      if (standing !== null) {
        if (
          !entry?.streaming ||
          standing.type !== 'file' ||
          !(await this.host.journal.isCurrent(entry))
        )
          throw new EngineError('io', 'cannot discard an unowned stage')
        await this.host.disk().remove(id)
      }
      if (this.native) await this.native.syncPath(id, true)
      if (entry) await this.host.journal.persist(() => this.host.journal.drop(entry))
      this.stages.delete(id)
      releaseSourceStage(id)
    } finally {
      this.stageOperations.delete(id)
    }
  }

  async reopen(
    id: string
  ): Promise<AtomicStage & { readonly target: string; installed(): Promise<boolean> }> {
    let entry = await this.host.journal.currentEntry(id)
    const stat = await this.host.rawStat(id)
    if (!stat) throw Object.assign(new Error('streaming stage is missing'), { code: 'ENOENT' })
    if (!entry?.streaming || entry.backup || entry.retiredGeneration)
      throw new EngineError('io', 'streaming stage is unavailable or awaiting recovery')
    if (stat.type !== 'file') throw new EngineError('io', 'streaming stage is not a file')
    if (!this.stages.has(id) && this.native) {
      directEntryDurability(this.host.disk()).resume([id])
      this.stages.set(id, entry)
    }
    let offset = stat.size,
      busy = false,
      finished = false
    const exclusive = async <T>(work: () => Promise<T>): Promise<T> => {
      if (busy || finished || this.stageOperations.has(id))
        throw new EngineError('io', 'stage is busy or closed')
      busy = true
      this.stageOperations.add(id)
      try {
        this.runtimeFence?.assertReady()
        const current = await this.host.journal.currentEntry(id)
        if (
          !current ||
          current.backup ||
          current.retiredGeneration ||
          JSON.stringify(current) !== JSON.stringify(entry)
        )
          throw new EngineError('io', 'stage publication is awaiting recovery')
        return await work()
      } finally {
        busy = false
        this.stageOperations.delete(id)
      }
    }
    return {
      id,
      target: entry.target,
      installed: async () => {
        const native = this.native
        if (!(await this.host.journal.isCurrent(entry))) return false
        if (!entry.streaming.sealed || !native?.sameObject) return false
        try {
          const installed =
            (await native.sameObject(id, entry.target)) &&
            (await this.host.io.fingerprint(entry.target, undefined, true)).sha ===
              entry.streaming.sealed.sha &&
            (await native.sameObject(id, entry.target))
          if (installed) await native.syncPath(entry.target)
          return installed
        } catch (error) {
          if ((error as { code?: string }).code === 'ENOENT') return false
          throw error
        }
      },
      get offset() {
        return offset
      },
      append: (at, bytes, signal) =>
        exclusive(async () => {
          if (entry.streaming.sealed || at !== offset)
            throw new EngineError('io', 'invalid staging append')
          try {
            await this.host.io.append(id, offset, bytes, entry.streaming.mtime, signal)
          } finally {
            const standing = await this.host.rawStat(id)
            if (standing?.type === 'file') offset = standing.size
          }
        }),
      seal: (expected) =>
        exclusive(async () => {
          const identity = await this.host.io.fingerprint(id, undefined, true)
          if (identity.size !== expected.size || identity.sha !== expected.sha)
            throw new EngineError('protocol', 'streaming stage integrity mismatch')
          const sealed = {
            ...entry,
            replacementSha: expected.sha,
            streaming: { ...entry.streaming, sealed: { size: expected.size, sha: expected.sha } },
          }
          await this.host.journal.persist(() => this.host.journal.replace(entry, sealed))
          entry = sealed
          this.stages.set(id, sealed)
        }),
      commit: (signal) =>
        exclusive(async () => {
          signal?.throwIfAborted()
          const release = this.host.beginEngineMutation([entry.target])
          try {
            await this.host.beforeEngineMutation([entry.target])
            signal?.throwIfAborted()
            if (entry.streaming.retainBase || entry.streaming.retainedBackup) {
              let backup = entry.streaming.retainedBackup
              if (!backup && (await this.host.rawStat(entry.target))) {
                backup = await this.host.writer.freeName(entry.target, 'old')
                const next = { ...entry, streaming: { ...entry.streaming, retainedBackup: backup } }
                await this.host.journal.persist(() => this.host.journal.replace(entry, next))
                entry = next
                this.stages.set(id, entry)
              }
              if (backup) {
                if (
                  !(await this.host.rawStat(backup)) &&
                  !(await this.host.conditional.retainUncertain(entry.target, backup))
                )
                  throw new EngineError('conflict', 'Recovery target could not be retained')
                await this.host.journal.persist(() =>
                  this.host.journal.preserve({ ...entry, backup })
                )
              }
              const streaming = { ...entry.streaming, retainBase: false }
              delete streaming.retainedBackup
              const next = { ...entry, streaming }
              await this.host.journal.persist(() => this.host.journal.replace(entry, next))
              entry = next
              this.stages.set(id, entry)
            }
            const base = entry.streaming.base
            if (base && base.mtime === undefined)
              throw new EngineError('conflict', 'stage base has no modification time')
            if (
              !(await this.host.conditionalFile({
                path: entry.target,
                expected: base ? { ...base, mtime: base.mtime } : null,
                effect: { kind: 'install', stageId: id },
              }))
            )
              throw new EngineError('conflict', 'stage target changed before publication')
            this.stages.delete(id)
            await this.host.io.adoptReceipt(id, entry.target)
            this.host.observedBases.delete(this.host.pathKey(entry.target))
            finished = true
            releaseSourceStage(id)
          } finally {
            release()
          }
        }),
      discard: () =>
        finished
          ? this.discard(id)
          : exclusive(async () => {
              if ((await this.host.rawStat(id)) !== null) await this.host.disk().remove(id)
              if (this.native) await this.native.syncPath(id, true)
              await this.host.journal.persist(() => this.host.journal.drop(entry))
              this.stages.delete(id)
              finished = true
            }).finally(() => releaseSourceStage(id)),
    }
  }

  /** Only the core's matching immutable pull intent may restart an unreadable private stage. */
  async reopenPull(id: string) {
    const stage = await this.reopen(id)
    if (await this.host.io.canResumeStage(id)) return stage
    const entry = await this.host.journal.currentEntry(id)
    if (!entry?.streaming || entry.backup || this.stageOperations.has(id))
      throw new EngineError('io', 'pull stage cannot restart during publication')
    const restarted: JournalEntry = {
      ...entry,
      replacementSha: undefined,
      streaming: { ...entry.streaming, sealed: undefined },
    }
    // Retire the old seal before truncating only this journal-owned private download.
    // No persisted digest authenticates bytes left by a previous process.
    await this.host.journal.persist(() => this.host.journal.replace(entry, restarted))
    this.stages.set(id, restarted)
    await this.host.io.create(id, entry.streaming.mtime)
    console.debug('[abele-sync] restarting private pull stage without local range reads')
    return this.reopen(id)
  }

  /** A portable install consumes the temporary file when it publishes. */
  async hasUnpublishedPullStage(target: string, id: string, expected: ContentIdentity) {
    if (this.native || this.stageOperations.has(id)) return false
    const entry = await this.host.journal.currentEntry(id)
    if (
      entry?.target !== target ||
      entry.backup ||
      entry.installed ||
      entry.retiredGeneration ||
      entry.streaming?.retainBase ||
      entry.streaming?.retainedBackup ||
      entry.streaming?.sealed?.sha !== expected.sha ||
      entry.streaming.sealed.size !== expected.size
    )
      return false
    const stat = await this.host.rawStat(id)
    return stat?.type === 'file' && stat.size === expected.size
  }

  /** A matching pull intent outlived publication. Never infer the installed bytes' identity. */
  async recoverPublishedPull(
    id: string | null,
    target: string,
    mtime: number,
    from: string | null = null,
    beforeCreate?: (id: string) => Promise<void>,
    expectedBase?: { sha: string; size: number; mtime: number; identity?: string } | null,
    receiptId?: string
  ) {
    const previous = id ? await this.host.journal.currentEntry(id) : undefined
    // A still-private checked stage has not been published. Native stages retain
    // an alias: only matching object identity proves that alias reached the target.
    // Keep the original base for known-unpublished work, including allocation cuts.
    if (expectedBase !== undefined) {
      let uncertain = !!previous
      if (id && (await this.host.disk().exists(id))) {
        if (!previous?.streaming || previous.backup)
          throw new EngineError('io', 'pull stage is unavailable or awaiting backup recovery')
        uncertain = false
        if (this.native?.sameObject) {
          try {
            uncertain = await this.native.sameObject(id, target)
          } catch (error) {
            if ((error as { code?: string }).code !== 'ENOENT') throw error
          }
        }
        if (!uncertain) {
          // The private stage proves non-publication, not continued ownership of
          // the target. Preserve a save made since the interrupted download.
          // A still-present distinct source remains the core's recreation decision.
          const current = await this.host.rawStat(target)
          let retain = false
          if (
            current &&
            (from === null ||
              this.host.pathKey(from) === this.host.pathKey(target) ||
              (await this.host.rawStat(from)) === null)
          ) {
            retain =
              expectedBase === null ||
              current.size !== expectedBase.size ||
              current.mtime !== expectedBase.mtime
            if (!retain && expectedBase !== null) {
              try {
                retain =
                  (await this.host.io.fingerprint(target, undefined, true, true)).sha !==
                  expectedBase.sha
              } catch (error) {
                if (!(error instanceof EngineError) || error.code !== 'conflict' || error.cause)
                  throw error
                // Inability to verify authorizes preservation, never equality or removal.
                retain = true
              }
            }
          }
          // A detached source or a move with both names absent authorizes
          // installation only if the destination is still absent at publication.
          const absentBase =
            !current &&
            expectedBase === null &&
            (from === null || (await this.host.rawStat(from)) === null)
          if (retain || absentBase) {
            const retained: JournalEntry = {
              ...previous,
              streaming: { ...previous.streaming, base: null, retainBase: retain },
            }
            await this.host.journal.persist(() => this.host.journal.replace(previous, retained))
            this.stages.set(id, retained)
            console.debug(
              '[abele-sync]',
              retain
                ? 'preserving a target saved during interrupted download'
                : 'recovering private stage into absent target'
            )
          }
          return this.reopenPull(id)
        }
      } else if (!id && receiptId) {
        const receipt = (await this.host.journal.currentForTargets([target])).find(
          (entry) => entry.conditionalReceipt === receiptId
        )
        uncertain = !!receipt
        if (receipt?.temp && (await this.host.disk().exists(receipt.temp))) {
          uncertain = false
          if (this.native?.sameObject) {
            try {
              uncertain = await this.native.sameObject(receipt.temp, target)
            } catch (error) {
              if ((error as { code?: string }).code !== 'ENOENT') throw error
            }
          }
        }
      }
      if (!uncertain) return this.begin(target, mtime, expectedBase, beforeCreate)
    }
    if (id && (await this.host.disk().exists(id))) {
      if (!previous?.streaming || previous.backup)
        throw new EngineError('io', 'pull stage is unavailable or awaiting backup recovery')
      // An intent authorizes the incoming version, not bytes saved locally since the crash.
      // Retain either the destination or the source about to move there, on both host shapes.
      const installed =
        (await this.host.rawStat(target)) ?? (from ? await this.host.rawStat(from) : null)
      const retained: JournalEntry = {
        ...previous,
        streaming: { ...previous.streaming, base: null, retainBase: installed !== null },
      }
      await this.host.journal.persist(() => this.host.journal.replace(previous, retained))
      this.stages.set(id, retained)
      return this.reopenPull(id)
    }
    if (previous?.backup)
      throw new EngineError('io', 'pull publication is awaiting backup recovery')
    const stage = await this.begin(target, mtime, null, beforeCreate)
    const entry = await this.host.journal.currentEntry(stage.id)
    if (!entry?.streaming) throw new EngineError('io', 'Recovery download stage lost its journal')
    if ((await this.host.rawStat(target)) ?? (from ? await this.host.rawStat(from) : null)) {
      const retained: JournalEntry = {
        ...entry,
        streaming: { ...entry.streaming, retainBase: true },
      }
      await this.host.journal.persist(() => this.host.journal.replace(entry, retained))
      this.stages.set(stage.id, retained)
    }
    if (previous) await this.host.journal.persist(() => this.host.journal.drop(previous))
    console.debug('[abele-sync] redownloading published pull while retaining uncertain local bytes')
    return this.reopen(stage.id)
  }
}
