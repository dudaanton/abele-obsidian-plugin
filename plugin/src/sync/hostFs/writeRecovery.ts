import type { App, DataAdapter, Stat } from 'obsidian'
import {
  EngineError,
  readReconciliation,
  requestReconciliation,
  retentionSnapshot,
  type FileSystem,
  type StateEntry,
  type StateStore,
} from '@abele/sync-sdk/core'
import type { BoundedVaultIo } from '../boundedVaultIo'
import { privateDownload, withinRoot } from '../connectionPaths'
import { directEntryDurability } from '../directEntryDurability'
import { sha256 } from '../external/hash'
import { assertPhysicalPath } from '../external/projection'
import type { RuntimeFence } from '../external/recovery'
import type { ObsidianFileSystemOptions } from '../ObsidianFileSystem'
import { pathCoordinatorOf } from '../pathCoordinator'
import { finishRetainedWrites } from '../privateRecovery'
import { nativeChunkPort } from '../vaultPathLinks'
import {
  adapterWriteInFlight,
  RecoveryHeld,
  waitForAdapterWrite,
  type NativeFs,
  type VaultWriter,
} from '../vaultWrites'
import type { JournalEntry, WriteJournal } from '../writeJournal'
import type { StagedWrites } from './stagedWrites'

export interface WriteRecoveryHost {
  readonly app: App
  readonly journal: WriteJournal
  readonly writer: VaultWriter
  readonly io: BoundedVaultIo
  readonly staged: StagedWrites
  readonly ledger: ObsidianFileSystemOptions['ledger'] | null
  readonly privateRoot?: string
  readonly privateRemovalRoot?: string
  /** Whose journal rows these are; undefined for the personal connection. */
  readonly recoveryOwner?: string
  disk(): DataAdapter
  native(): NativeFs | null
  runtimeFence(): RuntimeFence | null
  signal(): AbortSignal | undefined
  scopedRoot(): string | undefined
  withinFileScope(path: string): boolean
  rawStat(path: string): Promise<Stat | null>
  beginEngineMutation(paths: readonly string[]): () => void
  listPhase(phase: string): void
  recoverConditionalFiles(): Promise<void>
  retireInstalledAlias(entry: JournalEntry, remove: () => Promise<void>): Promise<void>
  removalFiles(): FileSystem
}

/**
 * Settling the write journal: finishing what a crash interrupted, retiring rows the server's
 * ledger has taken over, and refusing to go on where local bytes would be at risk.
 */
export class WriteRecovery {
  /** Completed publications only; durable journal reads still authorize retirement. */
  private readonly publications = new Map<string, string>()

  constructor(private readonly host: WriteRecoveryHost) {}

  private get native(): NativeFs | null {
    return this.host.native()
  }
  private get runtimeFence(): RuntimeFence | null {
    return this.host.runtimeFence()
  }

  published(entry: JournalEntry): void {
    const owner = this.host.recoveryOwner
    if (entry.temp)
      this.publications.set(
        entry.temp,
        JSON.stringify(owner === undefined ? entry : { ...entry, owner })
      )
  }

  async recover(): Promise<void> {
    for (;;) {
      try {
        await this.recoverOnce()
        return
      } catch (error) {
        if (!(error instanceof RecoveryHeld)) throw error
        // The writer must release its path lease before the edit can finish.
        // Reinspect the journal only after leaving recovery's root lease.
        this.host.listPhase('recovery: live backup settlement')
        await waitForAdapterWrite(error.path, this.host.signal())
      }
    }
  }

  private async recoverOnce(): Promise<void> {
    const signal = this.host.signal()
    signal?.throwIfAborted()
    this.runtimeFence?.assertOwned()
    this.host.listPhase('recovery: retained copies and placement lease')
    await finishRetainedWrites(
      this.host.app,
      this.host.recoveryOwner,
      () => this.runtimeFence?.assertOwned(),
      signal
    )
    signal?.throwIfAborted()
    this.host.listPhase('recovery: journal scope')
    if (
      this.host.scopedRoot() &&
      [
        ...(await this.host.journal.currentEntries()),
        ...(await this.host.journal.currentVaultRecovered()),
      ].some(
        (entry) =>
          !this.host.withinFileScope(entry.target) &&
          !(this.host.privateRoot && withinRoot(entry.target, this.host.privateRoot)) &&
          !(
            'streaming' in entry &&
            entry.streaming &&
            !entry.backup &&
            privateDownload(entry.target)
          )
      )
    )
      throw new EngineError(
        'io',
        'Sync recovery outside this connection is required; local files were kept'
      )
    this.host.listPhase('recovery: conditional files')
    await this.host.recoverConditionalFiles()
    signal?.throwIfAborted()
    this.runtimeFence?.assertOwned()
    this.host.listPhase('recovery: installation acknowledgements')
    await this.retireSupersededPrivateSummaryIntents()
    if (this.host.ledger?.readCommittedEntries) {
      const paths = (await this.host.journal.currentEntries())
        .filter(
          (entry) =>
            entry.replacementSha &&
            !entry.backup &&
            !entry.retiredGeneration &&
            this.host.withinFileScope(entry.target)
        )
        .map((entry) => entry.target)
      if (paths.length)
        await this.acknowledgeWrites(
          await this.host.ledger.readCommittedEntries([...new Set(paths)])
        )
    }
    if (
      !(await this.host.journal.currentEntries()).length &&
      !(this.native?.archiveBackup && (await this.host.journal.currentVaultRecovered()).length)
    )
      return
    this.host.listPhase('recovery: writer placement lease')
    await pathCoordinatorOf(this.host.app.vault).run(
      [''],
      async () => {
        this.host.listPhase('recovery: writer journal')
        // Recovery can touch journal-owned paths not known until its asynchronous inspection.
        const release = this.host.beginEngineMutation([''])
        try {
          this.runtimeFence?.assertOwned()
          const publishedTargets = new Set<string>()
          if (this.native) {
            const entries = await this.host.journal.currentEntries()
            directEntryDurability(this.host.disk()).resume(
              entries.flatMap((entry) =>
                [entry.target, entry.temp, entry.backup].filter(
                  (path): path is string => !!path && !path.startsWith('/')
                )
              )
            )
          }
          await this.host.writer.recover(publishedTargets)
          if (publishedTargets.size && this.host.ledger?.readCommittedEntries)
            await this.acknowledgeWrites(
              await this.host.ledger.readCommittedEntries([...publishedTargets])
            )
          this.runtimeFence?.assertOwned()
        } finally {
          release()
        }
      },
      () => this.runtimeFence?.assertOwned(),
      signal
    )
    // Recovery itself can preserve a displaced inode; finish its private archive
    // before the retained-byte safety check in this same startup.
    this.host.listPhase('recovery: final retained copies')
    await finishRetainedWrites(
      this.host.app,
      this.host.recoveryOwner,
      () => this.runtimeFence?.assertOwned(),
      signal
    )
  }

  /** Private removal metadata has no server ledger row to acknowledge an anonymous install. */
  private async retireSupersededPrivateSummaryIntents(): Promise<void> {
    if (!this.host.privateRemovalRoot) return
    const summary = this.host.privateRemovalRoot + '/retained-removals/summary.json'
    // This local metadata is acknowledged by its validated successor, never a
    // server-ledger entry. A conditional receipt still needs the same missing-stage
    // and valid-summary proof here; ordinary conditional publications stay fenced.
    for (const entry of await this.host.journal.currentEntries()) {
      if (
        entry.target !== summary ||
        !entry.temp ||
        !withinRoot(entry.temp, this.host.privateRemovalRoot + '/writes') ||
        !entry.temp.endsWith('.tmp') ||
        !entry.replacementSha ||
        entry.backup ||
        entry.streaming ||
        entry.retiredGeneration
      )
        continue
      if (this.host.staged.stageOperations.has(entry.temp) || adapterWriteInFlight(entry.temp))
        continue
      if (
        (await this.host.rawStat(entry.temp)) !== null ||
        (await this.host.rawStat(summary)) === null
      )
        continue
      // The stage is gone. Validate the current authoritative summary before dropping only
      // the obsolete intent; neither the summary nor any retained victim is touched.
      try {
        await retentionSnapshot(this.host.removalFiles())
      } catch (cause) {
        throw Object.assign(
          new EngineError('io', 'cannot validate retained removal summary', cause),
          {
            recoveryRecord: {
              kind: 'installation',
              id: entry.temp.slice(entry.temp.lastIndexOf('/') + 1),
              path: entry.target,
            },
          }
        )
      }
      this.runtimeFence?.assertOwned()
      await this.host.journal.persist(async () => {
        if (await this.host.journal.isCurrent(entry)) this.host.journal.drop(entry)
      })
      console.debug('[abele-sync] retired superseded private removal summary intent')
    }
  }

  /** Called with committed rows, or a committed startup inventory, never overlay entries. */
  async acknowledgeWrites(entries: readonly StateEntry[]): Promise<void> {
    const byPath = new Map(entries.map((entry) => [entry.path, entry.sha]))
    const installed: JournalEntry[] = []
    for (const entry of await this.host.journal.currentForTargets([...byPath.keys()])) {
      if (entry.prePublicationStage) {
        await this.host.writer.retirePrePublication(entry.target)
        continue
      }
      if (
        entry.backup ||
        // SDK receipts retire through discardInstallation, after their own
        // settlement boundary. Ledger ACKs retire only anonymous publications.
        entry.conditionalReceipt ||
        entry.retiredGeneration ||
        !entry.replacementSha ||
        byPath.get(entry.target) !== entry.replacementSha
      )
        continue
      if (
        entry.temp &&
        (this.host.staged.stageOperations.has(entry.temp) || adapterWriteInFlight(entry.temp))
      )
        continue
      if (entry.disposableSource && entry.temp) {
        // An interrupted fresh batch can leave an uninstalled server-only cache.
        // The matching committed row now owns that version; never touch the public name.
        const temp = entry.temp
        const remove = async () => {
          if (await this.host.rawStat(temp)) await this.host.disk().remove(temp)
          if (this.native) await this.native.syncPath(temp, true)
        }
        if (
          this.native?.sameObject &&
          (await this.host.rawStat(temp)) &&
          (await this.native.sameObject(temp, entry.target))
        )
          await this.host.retireInstalledAlias(entry, remove)
        else await remove()
        installed.push(entry)
        continue
      }
      const published = entry.temp && this.publications.get(entry.temp) === JSON.stringify(entry)
      if (!entry.installed && !published && (!entry.temp || (await this.host.rawStat(entry.temp))))
        continue
      installed.push(entry)
    }
    if (!installed.length) return
    await this.host.journal.persist(async () => {
      for (const entry of installed)
        if (await this.host.journal.isCurrent(entry)) this.host.journal.drop(entry)
    })
    for (const entry of installed) if (entry.temp) this.publications.delete(entry.temp)
  }

  async discardPrivateDownloads(): Promise<void> {
    if (!this.host.privateRoot) return
    for (const entry of await this.host.journal.currentEntries())
      if (
        !entry.retiredGeneration &&
        entry.streaming &&
        !entry.backup &&
        entry.temp &&
        !this.host.staged.stageOperations.has(entry.temp) &&
        withinRoot(entry.target, this.host.privateRoot + '/placement-inbox') &&
        withinRoot(entry.temp, this.host.privateRoot)
      ) {
        if ((await this.host.rawStat(entry.temp)) === null) {
          // Creation and discard each have a durable-intent/missing-file crash window.
          await this.host.journal.persist(() => this.host.journal.drop(entry))
          this.host.staged.stages.delete(entry.temp)
        } else await (await this.host.staged.reopen(entry.temp)).discard()
      }
  }

  async retireGeneration(
    generation: string,
    archive: (value: unknown) => Promise<void>
  ): Promise<void> {
    this.runtimeFence?.assertOwned()
    this.host.io.retireReceipts()
    await this.host.journal.retireGeneration(generation, archive)
    this.publications.clear()
  }

  /** A retained streaming source is not a pending destructive installation. */
  async fence(state: StateStore, head: number): Promise<void> {
    const entries = (await this.host.journal.currentEntries()).filter(
      (entry) => !entry.retiredGeneration && (!entry.streaming || entry.backup)
    )
    if (!entries.length) return
    const reconciliation = await readReconciliation(state)
    if (
      head <= (await state.getCursor()) &&
      (!reconciliation || reconciliation.phase === 'complete')
    )
      return
    await requestReconciliation(
      state,
      'server advanced with pending local writes; possible restored profile'
    )
    const key =
      'reconciliation-host-writes:' +
      (await sha256(new TextEncoder().encode(JSON.stringify(entries))))
    await this.retireGeneration('local-reconciliation', async (value) => {
      if (!(await state.getMeta(key))) await state.setMeta(key, JSON.stringify(value))
    })
  }

  async needsHandshake(): Promise<boolean> {
    return (
      (await this.host.journal.currentEntries()).some(
        (entry) => !entry.retiredGeneration && (!entry.streaming || entry.backup)
      ) || (await this.host.journal.currentVaultRecovered()).length > 0
    )
  }

  /** Called only after explicit Follow verified the destination file set. */
  async followRecoveredRoot(from: string, to: string): Promise<void> {
    this.runtimeFence?.assertReady()
    assertPhysicalPath(from)
    assertPhysicalPath(to)
    const privateRoot = this.host.privateRoot
    if (!privateRoot || from !== this.host.scopedRoot())
      throw new EngineError('io', 'The recovery placement changed; sync remains stopped')
    // Unfinished installs cannot be relabelled or replayed into a different placement.
    if (
      (await this.host.journal.currentEntries()).some(
        (entry) => !withinRoot(entry.target, privateRoot)
      )
    )
      throw new EngineError('io', 'Unfinished file recovery prevents following the folder')
    const fullArchive = nativeChunkPort(this.host.disk())
      .fullPath?.(privateRoot + '/recovery')
      ?.replace(/\\/g, '/')
    const backupSuffix = (backup: string): string | undefined => {
      if (withinRoot(backup, privateRoot)) return backup.slice(privateRoot.length)
      const native = backup.replace(/\\/g, '/')
      return fullArchive && native.startsWith(fullArchive + '/')
        ? '/recovery' + native.slice(fullArchive.length)
        : undefined
    }
    if (
      (await this.host.journal.currentRecovered()).some(
        (entry) =>
          (!withinRoot(entry.target, from) &&
            !withinRoot(entry.target, to) &&
            !withinRoot(entry.target, privateRoot)) ||
          backupSuffix(entry.backup) === undefined
      )
    )
      throw new EngineError('io', 'Unproven recovery copy prevents following the folder')
    for (const entry of await this.host.journal.currentRecovered()) {
      // Private evidence is outside the wire namespace; validate its relative suffix.
      assertPhysicalPath(
        withinRoot(entry.target, privateRoot)
          ? 'Recovery' + entry.target.slice(privateRoot.length)
          : entry.target
      )
      // Native archives retain absolute paths. Authorize only the exact owned archive root,
      // then validate its suffix without granting access to any native path.
      assertPhysicalPath('Recovery' + backupSuffix(entry.backup))
    }
    await this.host.journal.persist(() => this.host.journal.relocateRecoveredTargets(from, to))
  }
}
