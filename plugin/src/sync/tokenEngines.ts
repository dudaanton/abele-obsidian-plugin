import { LocalOnlyCopies } from './localOnlyCopies'
import { engineRemovalFileSystem } from './privateRemovalFileSystem'
import { deviceScopeMatcher, readDeviceScope } from './deviceScope'
import { SCOPE_BOOTSTRAP } from './deviceScopedConnections'
import { scopeInventory } from './deviceScopeInventory'
import { excludedFolderPrefix } from './excludedFolder'
import { observeBackgroundActivity, safetyNotice } from './backgroundActivity'
import { STARTUP_STOP, startupSafetyReason, waitForStartupIndex } from './startupSafety'
import { stagingDirectory } from './stagingDirectory'
import { privateRecoveryDirectory } from './privateRecovery'
import { quarantineLocalOnlyJournal, retireLocalOnlyLedger } from './localOnlyJournal'
import { connectionAdapter, connectionInspectionApp, connectionJournalApp } from './connectionScope'
import { connectionPrivateRoot, withinRoot } from './connectionPaths'
import { vaultDisk, releaseVaultPathGuard } from './vaultPathLinks'
import { NativeReadTimeout } from './nativeReadDeadline'
import { nativeSyncFailure, type StartupProbeInit } from './mobileTransport'
import { DesktopSyncRedirectRefusal } from './desktopTransport'
import { directEntryDurability } from './directEntryDurability'
import { Platform, type App, type EventRef } from 'obsidian'
import { caseKey, ErrorCodeSchema } from '@abele/sync-sdk/protocol'
import { retainedCopyCovered } from './retainedCopyCoverage'
import {
  V2EngineClient,
  EngineError,
  GENERATION_KEY,
  reconcileGeneration,
  fenceRestoredJournal,
  recoverPendingPullWrites,
  type EngineStatus,
  type SyncReport,
} from '@abele/sync-sdk/core'
import { RESTORE_HEADER, fenceHostGeneration, assertResponseGeneration } from './restoreFence'
import { ConnectionEngines, type ConnectionRuntime } from './connectionEngines'
import type { TokenEngineRuntime } from './tokenEngineRuntime'
import type { TokenConnectionRecord } from './tokenConnectionRegistry'
import { TokenUi, connectionError, connectStage, failureDetails } from './tokenUi'
import { waitingCode, waitingReason } from './notSynced'
import {
  factoryOf,
  transportOf,
  socketOf,
  fallbackMsOf,
  pollMsOf,
  type SyncServiceDeps,
} from './environment'
import { pendingTeardown, recordTeardown } from './teardownBarrier'
import { ExternalRecoveryRequired, RuntimeFence } from './external/recovery'
import { ObsidianFileSystem } from './ObsidianFileSystem'
import { coordinatedFileSystem, pathCoordinatorOf } from './pathCoordinator'
import { editCopiesOf } from './editCopies'
import { transferBudgetOf } from './transferBudget'
import { registerConnectionEditCopies } from './editCopyStore'
import { openTokenLedger } from './tokenLedger'
import { reviewSourceOf } from './reviewState'
import {
  requireExternalLifecycleSafety,
  settleStoppedInstallationsForDeletion,
  requireExternalEnrollmentSafety,
  recoverExternalState,
  activeExternalDocuments,
} from './external/pluginSafety'
import { tokenOffloadsOf } from './tokenOffloadCoordinator'
import { tokenOffloadConnection } from './tokenOffloadConnection'
import { absentOriginals, deletedOriginals } from './external/absentOriginals'
import { withoutTakenOver, type LeftBehind } from './external/takeOver'
import { OnlyOnServer, offloadedFiles } from './external/onlyOnServer'
import { SERVER_DELETE, type ServerDeletion } from './serverDeletion'
import { FENCES_RELEASED } from './deletionFences'
import { tokenExternalBinding } from './tokenExternalBinding'
import { TokenSettingsPort } from './tokenSettingsPort'
import { TokenAttachmentHost } from './tokenAttachmentHost'
import type { IndexedDbStateStore } from './IndexedDbStateStore'
import { readIgnore, ignoreFor, scopeKey, withinSyncPath } from './scope'
import { OwnSettingsWatch } from './ownSettings'
import { ExternalFileActions } from './external/fileActions'
import { externalActionsOf } from './external/actionHost'
import { devicePins } from './external/devicePins'
import { watchScopeRoot } from './scopeRoot'
import { LocalFolderPlacement } from './localFolderPlacement'
import { inspectFolder } from './verifyFolderSet'
import { localGroupCandidates } from './localGroupCandidates'
import { removeDetachedCopies } from './removeDetachedCopies'
import { RetainedShareCopies } from './retainedShareCopies'
import { fingerprintFile, peerEffectQueue } from '@abele/sync-sdk/core'
import { sha256 } from './external/hash'
import type { InspectionEntry } from './external/inspectionIdentity'
import { inspectionCache } from './external/inspectionCache'
import { SyncTaskBudget } from './syncTaskBudget'
import { peerPublications } from './peerPublications'

/** Where a connection's server folder lives in this vault, for its live engine and its ledger. */
function localPlacementOf(
  record: TokenConnectionRecord,
  localRoot = record.localRoot ?? record.scope?.path
): LocalFolderPlacement | undefined {
  if (record.scopePlacement)
    return new LocalFolderPlacement(record.scopePlacement.server, record.scopePlacement.local)
  if (record.scope?.kind !== 'folder' || record.scope.path === '/') return undefined
  return new LocalFolderPlacement(record.scope.path, localRoot)
}

const vaultPeerTurns = new WeakMap<object, Map<string, ReturnType<typeof peerEffectQueue>>>()

function peerTurnFor(vault: object, record: TokenConnectionRecord) {
  let turns = vaultPeerTurns.get(vault)
  if (!turns) {
    turns = new Map()
    vaultPeerTurns.set(vault, turns)
  }
  const key = JSON.stringify([record.address, record.spaceId])
  let turn = turns.get(key)
  if (!turn) {
    turn = peerEffectQueue()
    turns.set(key, turn)
  }
  return turn
}

/** One native host, independent durable engines, and one vault-wide placement coordinator. */
export class TokenEngines {
  private readonly engines = new ConnectionEngines()
  private readonly reportedStartupFailures = new WeakSet<object>()
  private readonly live = new Map<string, TokenEngineRuntime>()
  private readonly pending = new Set<string>()
  private readonly drained = new Set<string>()
  private peerRecords: TokenConnectionRecord[] = []
  /** Connections kept from syncing that run, paused, only to bring their offloaded files back. */
  private readonly recovering = new Set<string>()
  private readonly retries = new Map<
    string,
    (assertCurrent: () => void, prepareStart?: () => void) => Promise<void>
  >()
  private readonly startupCancels = new Map<string, () => void>()
  private readonly wakeStartupRetries = new Map<string, () => void>()
  private readonly activityEpoch = new Map<string, number>()
  private readonly activityReports = new Map<string, number>()
  private readonly notSyncedReads = new Map<string, Promise<void>>()
  private readonly progressStates = new Map<string, EngineStatus['state']>()
  private readonly offloadPorts = new Map<
    string,
    Awaited<ReturnType<typeof tokenOffloadConnection>>
  >()
  private closed = false
  private drainingUploads = false
  private closing: Promise<void> | undefined
  private rebuilding: Promise<void> = Promise.resolve()
  private readonly localFiles: TokenAttachmentHost
  private readonly localOnly: LocalOnlyCopies
  private readonly renameEvent: EventRef
  private readonly deleteEvent: EventRef
  private readonly stopBackgroundActivity: () => void
  constructor(
    private readonly app: App,
    private readonly ui: TokenUi,
    private readonly key: (reference: string) => string | null,
    private readonly deps: SyncServiceDeps = {},
    private scriptsFolder = 'Scripts',
    private readonly ownSettings?: { path: string; arrived(): void }
  ) {
    ui.scopeInventory = () =>
      scopeInventory(
        app.vault
          .getAllLoadedFiles()
          .filter((file) => file.path !== '/')
          .map((file) => ({
            path: file.path,
            folder: 'children' in file,
            groups:
              'extension' in file
                ? app.metadataCache.getFileCache(file as import('obsidian').TFile)?.frontmatter
                    ?.groups
                : undefined,
            links: Object.keys(app.metadataCache.resolvedLinks?.[file.path] ?? {}),
          }))
      )
    this.stopBackgroundActivity = observeBackgroundActivity(app, (owner, text) => {
      for (const row of owner ? ui.registry.records() : ui.rows.value) {
        if (owner && row.id !== owner) continue
        ui.recordEvent(row.id, text)
        ui.publish(row.id, { backgroundAttention: text })
      }
    })
    this.localOnly = new LocalOnlyCopies(ui.registry)
    ui.existingLocalCopies = async (id, paths) => {
      const record = ui.registry.records().find((one) => one.id === id)
      if (!record || !this.drained.has(id)) throw new Error('Connection must be drained first')
      const found: string[] = [],
        budget = new SyncTaskBudget()
      for (const path of paths) {
        if (this.closed) throw new Error('Connection host closed; recovery required')
        const pause = budget.metadataRow()
        if (pause !== undefined) await pause
        if (await this.keptHere(this.localOnly.physical(record, path))) found.push(path)
      }
      return found
    }
    ui.recordedFiles = async (id, fileIds) => {
      const record = ui.registry.records().find((one) => one.id === id)
      if (!record || !this.drained.has(id)) throw new Error('Connection must be drained first')
      const store = await openTokenLedger(factoryOf(this.deps), ui.registry, record, () => {
        if (this.closed) throw new Error('Connection host closed; recovery required')
      })
      try {
        const found = [],
          budget = new SyncTaskBudget()
        for await (const entry of store.all()) {
          const pause = budget.metadataRow()
          if (pause !== undefined) await pause
          if (fileIds.has(entry.fileId)) found.push({ file_id: entry.fileId, path: entry.path })
        }
        return found
      } finally {
        store.close()
      }
    }
    const externalDocument = async (id: string) => {
      const ledgerId = ui.registry.records().find((one) => one.id === id)?.ledgerId
      const documents = await this.externalDocuments()
      return documents.find((one) => one.ledgerId === ledgerId)
    }
    /** Only a connection that has started can bring files back or prove that they all are. */
    const startedForDeparture = async (id: string) => {
      if (!this.startupCancels.has(id) || this.live.has(id)) return
      if ((await externalDocument(id))?.files.length) await this.engines.started(id)
    }
    ui.offloadedFiles = async (id) => {
      const document = await externalDocument(id)
      return document ? offloadedFiles(document) : []
    }
    ui.offloadLedgers = async () => {
      const records = ui.registry.records()
      const ledgers = []
      for (const document of await this.externalDocuments()) {
        const id = records.find((one) => one.ledgerId === document.ledgerId)?.id
        const files = []
        // Nobody follows the records of a connection that left; an original may be here again.
        for (const file of offloadedFiles(document))
          if (id || !(await vaultDisk(this.app.vault).stat(file.path))) files.push(file)
        ledgers.push({ id, files })
      }
      return ledgers
    }
    ui.bringBack = async (id, files) => {
      await this.withRecovery(id, async () => {
        await startedForDeparture(id)
        const port = this.offloadPorts.get(id)
        // A connection that did not start or was stopped cannot download: the deletion waits.
        if (!port || this.drained.has(id)) throw new OnlyOnServer(files[0].path)
        await port.bringBack(files)
      })
    }
    ui.forgetMissingKeptCopy = async (path) => {
      await this.localOnly.forgetMissing(path, (candidate) => this.keptHere(candidate))
      for (const record of ui.registry.records()) {
        ui.publish(record.id, {
          missingKeptCopies: ui.activity.value[record.id]?.missingKeptCopies?.filter(
            (one) => one !== path
          ),
        })
        if (!ui.runtimes.has(record.id))
          await ui
            .retryConnection(record.id, () => {})
            .catch((error) => this.failed(record.id, error))
      }
    }
    ui.localOnlyChanged = () => this.localOnly.refresh()
    ui.releaseLocalOnly = async (id, paths) => {
      try {
        await this.localOnly.assertPublishSafe((path) => this.keptHere(path))
        await this.localOnly.releaseSelected(id, paths, async (held) => {
          // Every connection may have seen this physical copy before it became local-only.
          // Keep its exclusion until all stopped ledgers have retired the old server identity.
          const records = ui.registry.records()
          for (const record of records) {
            await ui.stopRuntime(record.id)
            await ui.connectionChangeGuard(record.id, undefined, undefined, undefined, true)
          }
          for (const record of records) {
            const store = await openTokenLedger(factoryOf(this.deps), ui.registry, record, () => {
              if (
                this.closed ||
                !ui.registry
                  .records()
                  .some((one) => one.id === record.id && one.ledgerId === record.ledgerId)
              )
                throw new Error('Connection changed')
            })
            try {
              await retireLocalOnlyLedger(store, (path) =>
                held(this.localOnly.physical(record, path))
              )
            } finally {
              store.close()
            }
          }
        })
      } finally {
        await ui.connectionsChanged()
      }
    }
    ui.fencePublicationJournal = async (id, paths) => {
      const record = ui.registry.records().find((one) => one.id === id)
      if (!record) throw new Error('Connection unavailable')
      const store = await openTokenLedger(factoryOf(this.deps), ui.registry, record, () => {
        if (
          this.closed ||
          !ui.registry.records().some((one) => one.id === id && one.ledgerId === record.ledgerId)
        )
          throw new Error('Connection changed')
      })
      try {
        await quarantineLocalOnlyJournal(store, (path) =>
          paths.some(
            (root) =>
              caseKey(path) === caseKey(root) || caseKey(path).startsWith(caseKey(root) + '/')
          )
        )
      } finally {
        store.close()
      }
    }
    ui.itemSets.install()
    ui.itemSets.copyCounts = (id) => this.detachedCopies(id, false)
    ui.itemSets.removeLocal = async (id) => {
      await this.detachedCopies(id, true)
    }
    externalActionsOf.set(app.vault, this)
    this.localFiles = new TokenAttachmentHost(app, (path) =>
      tokenOffloadsOf(app.vault, pathCoordinatorOf(app.vault)).isOffloaded(path)
    )
    this.renameEvent = app.vault.on('rename', async (file, from) => {
      this.localOnly.renamed(from, file.path)
      const identityRename = this.localFiles.renamed(from, file.path)
      const pins = this.devicePins()
      const moved = pins.map((path) =>
        caseKey(path) === caseKey(from) || caseKey(path).startsWith(caseKey(from) + '/')
          ? file.path + path.slice(from.length)
          : path
      )
      if (JSON.stringify(moved) !== JSON.stringify(pins)) this.saveDevicePins(moved)
      for (const runtime of this.live.values()) runtime.localRenamed(from, file.path)
      try {
        await identityRename
      } catch (error) {
        console.error('[Abele Sync attachment identity rename]', error)
      }
    })
    this.deleteEvent = app.vault.on('delete', (file) =>
      this.localOnly.deleted(
        file.path,
        (path) => !!app.vault.getAbstractFileByPath(path) || this.offloadedElsewhere(path)
      )
    )
    ui.connectionsChanged = async (assertCurrent) => {
      assertCurrent?.()
      this.start()
      // Enrollment supplies its cancellation check and detaches startup. Settings
      // writers and recovery callers need the completed startup outcome.
      if (!assertCurrent) await this.engines.settled()
    }
    ui.hasStartupRetry = (id) => this.wakeStartupRetries.has(id)
    ui.startupPauseChanged = (id) => this.wakeStartupRetries.get(id)?.()
    ui.discoveryReachabilityChanged = (ids, reachable) => {
      for (const id of ids) this.live.get(id)?.discoveryReachable(reachable)
      tokenOffloadsOf(this.app.vault, pathCoordinatorOf(this.app.vault)).changed()
    }
    ui.disconnectRuntime = async (id) => {
      await this.engines.remove(id)
      this.activityEpoch.delete(id)
      this.activityReports.delete(id)
    }
    ui.stopRuntime = async (id, leaving = false, refreshOffloadedHead = false) => {
      if (leaving) await startedForDeparture(id)
      const runtime = this.live.get(id)
      // Cancel producers before hydration waits for the engine's exclusive queue.
      // Pause keeps authenticated access and recovery ownership available for hydration.
      if (runtime && !this.drained.has(id)) await runtime.pauseForDisconnect()
      if (leaving) await runtime?.prepareConnectionChange(true)
      // Remote-only files still need authenticated hydration before transport is revoked.
      // This preparation shares the bounded deletion wait and retains every recovery guard.
      // A connection that only pauses for a change elsewhere keeps its files on the server.
      if (leaving) await this.offloadPorts.get(id)?.prepareDisconnect(refreshOffloadedHead)
      // Abort network work, but keep the host's ownership and recovery ports until the
      // writer drains and departure safety is checked. Only disconnect removes the host.
      if (runtime) {
        this.offloadPorts.get(id)?.stopReturning()
        await runtime.disconnect()
        ui.runtimes.delete(id)
      } else await this.engines.remove(id)
      this.drained.add(id)
    }
    /** The server deleted what the access opened, so nothing can be downloaded through it again. */
    const accessDeleted = (id: string) =>
      !!ui.registry.records().find((one) => one.id === id)?.state[
        'abele-sync-token-state:scope-deleted'
      ]
    ui.prepareDisconnect = async (id, refreshOffloadedHead = false) => {
      await startedForDeparture(id)
      // Unpublished startup has no UI claim to retain: cancel and drain it before
      // inspecting departure safety, so a late start cannot revoke that claim.
      if (this.live.has(id) && this.startupCancels.has(id) && !ui.runtimes.has(id)) {
        await this.live.get(id)?.prepareConnectionChange(true)
        // Hydration and its departure proof still need the current authenticated
        // port. Removing startup first would close it before the safety guard.
        await this.offloadPorts
          .get(id)
          ?.prepareDisconnect(refreshOffloadedHead)
          .catch((error: unknown) => {
            if (!accessDeleted(id)) throw error
            console.debug('[Abele Sync] Offloaded files stay on the server', id, error)
          })
        await this.engines.remove(id)
        this.drained.add(id)
        return
      }
      if (this.live.has(id) && !this.drained.has(id)) {
        await ui.stopRuntime(id, true, refreshOffloadedHead).catch(async (error: unknown) => {
          // Often this very attempt finds out that the access is over.
          if (!accessDeleted(id)) throw error
          console.debug('[Abele Sync] Offloaded files stay on the server', id, error)
          await this.live.get(id)?.prepareConnectionChange(true)
          await ui.stopRuntime(id)
        })
        return
      }
      // Without a running connection nothing can come back, so it may not be given up yet.
      // Once the server itself took the access away, there is nothing to wait for.
      const state = ui.registry.records().find((one) => one.id === id)?.state
      const deletion = state?.[SERVER_DELETE] as ServerDeletion | undefined
      if (deletion && !deletion.itemDeletion && !this.live.has(id)) {
        // It has not run since the app started, so nothing of it writes any more. Whether files
        // are still only on the server is checked before it may leave.
        await this.engines.remove(id)
        this.drained.add(id)
        return
      }
      if (
        state?.['abele-sync-token-state:scope-deleted'] ||
        deletion ||
        ui.itemSets.store.forRecord(id)?.item.detached
      )
        return
      const files = (await ui.offloadedFiles(id)).length
      const ended = () => {
        const record = ui.registry.records().find((one) => one.id === id)
        return (
          record?.status === 'needs-token' ||
          !!record?.state['abele-sync-token-state:scope-deleted']
        )
      }
      if (
        !files &&
        (ended() || this.drained.has(id) || !(await externalDocument(id))?.files.length)
      )
        return
      await this.withRecovery(id, async () => {
        await this.engines.started(id)
        const usable = this.offloadPorts.has(id) && !this.drained.has(id)
        // Only the start may have found out that the access is over. A file still on the server
        // keeps the connection while a new token could bring it back, not once it was deleted.
        if (!usable && (accessDeleted(id) || (!files && ended()))) return
        if (!usable)
          throw new ExternalRecoveryRequired('offloaded files are still only on the server')
        await ui.stopRuntime(id, true)
      })
    }
    ui.connectionForgotten = async (id) => {
      this.refreshDestinations()
      await this.engines.remove(id)
      // Not with the runtime: a record that stays is watched through this very port.
      TokenSettingsPort.forget(ui, id)
      if (ui.registry.records().length === 0) releaseVaultPathGuard(this.app.vault)
      // What it could not bring back may be within reach of another connection.
      else if (this.leftBehind().any()) void this.flushUploads()
    }
    ui.retryConnection = async (id, assertCurrent, prepareStart) => {
      assertCurrent()
      const state = ui.registry.records().find((one) => one.id === id)?.state
      const stop = state?.[STARTUP_STOP]
      if (typeof stop === 'string' && !prepareStart) throw new Error(stop)
      if (state?.[SERVER_DELETE] || state?.['abele-sync-token-state:scope-deleted'])
        throw new Error('Server deletion is awaiting confirmation; this connection cannot restart.')
      const retry = this.retries.get(id)
      if (retry) await retry(assertCurrent, prepareStart)
      else {
        await ui.connectionsChanged(() => {
          assertCurrent()
          prepareStart?.()
        })
        await this.engines.settled()
        assertCurrent()
      }
    }
    ui.connectionChangeGuard = async (
      id,
      assertCurrent = () => {},
      scope,
      phase,
      staying = false
    ) => {
      assertCurrent()
      phase?.('installation')
      if (this.closed) throw new Error('Connection host closed; recovery required')
      if (!id) {
        // A new connection owns no durable recovery work yet.
        const journalApp = connectionJournalApp(this.app, crypto.randomUUID())
        const root = scope?.kind === 'folder' && scope.path !== '/' ? scope.path : undefined
        const app = root
          ? connectionInspectionApp(
              journalApp,
              connectionAdapter(vaultDisk(this.app.vault), root, root),
              root
            )
          : journalApp
        await requireExternalEnrollmentSafety(app)
        await requireExternalLifecycleSafety(
          app,
          factoryOf(this.deps),
          undefined,
          true,
          undefined,
          assertCurrent,
          {},
          false,
          true
        )
        return
      }
      const record = this.ui.registry.records().find((one) => one.id === id)
      const root =
        record?.scopePlacement?.local ??
        (record?.scope?.kind === 'folder' ? (record.localRoot ?? record.scope.path) : undefined)
      const scopedApp =
        root && root !== '/'
          ? connectionInspectionApp(
              connectionJournalApp(this.app, id),
              connectionAdapter(vaultDisk(this.app.vault), root, connectionPrivateRoot(id)),
              root,
              connectionPrivateRoot(id)
            )
          : connectionJournalApp(this.app, id)
      const inspecting = this.startupCancels.has(id) && !ui.runtimes.has(id)
      const deleting = !!record?.state?.[SERVER_DELETE]
      // A drained runtime's offload port was prepared before it closed. Repeating
      // that preparation would ask a revoked port to mutate durable recovery state.
      if (id && !this.drained.has(id)) {
        if (!deleting) await this.live.get(id)?.prepareConnectionChange()
        if (!staying) await this.offloadPorts.get(id)?.prepareDisconnect()
      }
      if (deleting || this.drained.has(id)) {
        const stopped = () => {
          assertCurrent()
          const current = this.ui.registry.records().find((one) => one.id === id)
          if (
            this.closed ||
            !this.drained.has(id) ||
            !current ||
            (deleting && !current.state?.[SERVER_DELETE])
          )
            throw new Error(
              'Server deletion is awaiting confirmation; this connection cannot restart.'
            )
        }
        stopped()
        if (record) {
          const store = await openTokenLedger(
            factoryOf(this.deps),
            this.ui.registry,
            record,
            stopped
          )
          try {
            const files = new ObsidianFileSystem(scopedApp, {
              connectionId: id,
              journalOwner: id,
              beforeEngineMutation: async () => stopped(),
            })
            if (await store.getMeta('pull-cleanup-head')) {
              await recoverPendingPullWrites(files, store, [])
              if (await store.getMeta('pull-cleanup-head'))
                throw new Error('Connection cleanup requires recovery')
            }
            // After a deletion on the server even bytes that were only arriving are kept.
            await files.settleAbandonedReceipts(store, deleting ? 'keep' : 'discard')
          } finally {
            store.close()
          }
        }
        if (deleting) {
          phase?.('retained')
          await settleStoppedInstallationsForDeletion(scopedApp, stopped)
        }
      }
      // Only a connection that leaves has to prove that everything it offloaded is back. One
      // whose access ended cannot prove it any more: its records stay, and it may still leave.
      const ended =
        !deleting &&
        (!this.live.has(id) || this.drained.has(id)) &&
        (!!record?.state?.['abele-sync-token-state:scope-deleted'] ||
          (record?.status === 'needs-token' && !(await ui.offloadedFiles(id)).length))
      phase?.('retained')
      await requireExternalLifecycleSafety(
        scopedApp,
        factoryOf(this.deps),
        undefined,
        true,
        staying || ended
          ? undefined
          : this.ui.registry.records().find((one) => one.id === id)?.ledgerId,
        assertCurrent,
        { stage: (label) => phase?.(label === 'Listing the vault' ? 'listing' : 'classification') },
        !inspecting,
        false,
        false,
        deleting
      )
      assertCurrent()
      if (this.closed) throw new Error('Connection host closed; recovery required')
      if (inspecting) this.startupCancels.get(id)?.()
    }
  }
  /** What every ledger on this device says about offloaded files, each file under one owner. */
  private async externalDocuments() {
    return withoutTakenOver(await activeExternalDocuments(this.app, factoryOf(this.deps)))
  }
  /** Its connection is gone from this device. One that is paused, starting, being deleted or
   * replaced still has its record. */
  private hasLeft(ledgerId: string): boolean {
    return !this.ui.registry.hasRecord((one) => one.ledgerId === ledgerId)
  }
  private leftBehind(): LeftBehind {
    const manager = tokenOffloadsOf(this.app.vault, pathCoordinatorOf(this.app.vault))
    const left = () => manager.unattended().filter((id) => this.hasLeft(id))
    return {
      any: () => left().length > 0,
      has: (id) => this.hasLeft(id),
      documents: async () => {
        const ids = new Set(left())
        return (await this.externalDocuments()).filter((one) => ids.has(one.ledgerId))
      },
    }
  }
  private offloadedElsewhere(path: string): boolean {
    return tokenOffloadsOf(this.app.vault, pathCoordinatorOf(this.app.vault)).isOffloaded(path)
  }
  /** A copy this device keeps for itself, on its disk or offloaded to another server. */
  private async keptHere(path: string): Promise<boolean> {
    return !!(await vaultDisk(this.app.vault).stat(path)) || this.offloadedElsewhere(path)
  }
  updateScriptsFolder(folder: string): Promise<void> {
    const work = this.rebuilding.then(async () => {
      if (this.closed || folder === this.scriptsFolder) return
      await this.engines.reset()
      if (this.closed) return
      this.scriptsFolder = folder
      this.ui.reviews?.executables.updatePaths({ scriptsFolder: folder })
      this.ui.reviews?.attachments.updatePaths({ scriptsFolder: folder })
      this.announce()
      this.start()
      await this.engines.settled()
    })
    // A failed drain remains a recovery barrier rather than opening a new engine over it.
    this.rebuilding = work
    return work
  }
  /** Cold-start links wait before Obsidian has finished indexing the vault. */
  announce(): void {
    if (this.closed) return
    for (const record of this.ui.registry.records())
      if (
        record.secretReference &&
        !record.paused &&
        record.scope &&
        !record.pending &&
        record.status !== 'needs-token' &&
        !record.state['abele-sync-token-state:scope-deleted'] &&
        !record.state[SERVER_DELETE]
      )
        this.ui.registry.setStatus(record.id, 'joining')
    this.ui.refresh()
  }
  presentReviews(): void {
    if (this.closed) return
    for (const id of this.live.keys()) {
      const port = TokenSettingsPort.forConnection(this.ui, id, this.app)
      port.heldPrompt.foreground()
      port.settingsPrompt.foreground()
    }
  }
  /** Resume/pocket events share the same engine operations as explicit Sync now. */
  private backgrounded = typeof document !== 'undefined' && document.visibilityState === 'hidden'
  retryOfflineStartups(): void {
    for (const wake of [...this.wakeStartupRetries.values()]) wake()
  }
  async foreground(visible: boolean): Promise<void> {
    if (this.closed) return
    if (visible) this.retryOfflineStartups()
    const watchGap = this.backgrounded
    for (const runtime of this.live.values())
      runtime.trace.log(
        `sync: request lifecycle visible=${visible} watch-gap=${watchGap} page=${typeof document === 'undefined' ? 'unknown' : document.visibilityState}`
      )
    this.backgrounded = !visible
    if (visible && (await this.ui.itemSets.refreshAll((id) => this.live.has(id)))) {
      this.start()
      await this.engines.settled()
    }
    if (visible) this.presentReviews()
    await this.flushUploads(visible, watchGap)
  }
  private async flushUploads(inspect = false, watchGap = true): Promise<void> {
    await Promise.all(
      [...this.live].map(async ([id, runtime]) => {
        if (this.ui.registry.records().find((record) => record.id === id)?.paused) return
        try {
          if (inspect) await runtime.inspect(watchGap)
          else await runtime.sync()
        } catch (error) {
          this.failed(id, error)
        }
      })
    )
  }
  start(): void {
    if (this.closed) return
    this.peerRecords = this.ui.registry.records()
    const teardown = pendingTeardown(this.app)
    const documents = teardown.then(() => this.externalDocuments())
    const beforeOpening = documents.then(async (found) => {
      const manager = tokenOffloadsOf(this.app.vault, pathCoordinatorOf(this.app.vault))
      const records = this.ui.registry.records()
      for (const document of found) {
        if (this.closed) return
        const record = records.find((one) => one.ledgerId === document.ledgerId)
        const placement = record && localPlacementOf(record)
        const toLocal = (path: string) => {
          try {
            return placement?.toLocal(path) ?? path
          } catch {
            // A private work file, or a name from before the server folder was renamed.
            return path
          }
        }
        manager.remember(
          document.ledgerId,
          absentOriginals(document).map((one) => ({ ...one, path: toLocal(one.path) })),
          [
            ...document.files.flatMap((one) =>
              one.projectionPath ? [toLocal(one.projectionPath)] : []
            ),
            ...document.operations.flatMap((one) =>
              one.ownedArtifacts.map((artifact) => toLocal(artifact.path))
            ),
          ],
          deletedOriginals(document).map((one) => ({ ...one, path: toLocal(one.path) }))
        )
      }
    })
    this.ui.clearInterruptedProtection()
    // Stages consume these barriers independently; observe rejection immediately.
    void documents.catch(() => {})
    void beforeOpening.catch(() => {})
    void documents
      .then((found) => {
        if (!this.closed && this.dropUnsentDeletions(found)) this.start()
      })
      .catch(() => {})
    const records = this.ui.registry
      .records()
      .filter(
        (one) =>
          one.secretReference &&
          one.scope &&
          (this.recovering.has(one.id) || this.ui.deviceScopes.runnable(one.id)) &&
          !this.ui.itemSets.store.forRecord(one.id)?.item.detached &&
          !one.pending &&
          one.status !== 'needs-token' &&
          !one.state['abele-sync-token-state:scope-deleted'] &&
          !one.state[STARTUP_STOP] &&
          !one.state[SERVER_DELETE]
      )
    this.engines.start(
      records.map((one) => one.id),
      (id) =>
        this.create(
          records.find((one) => one.id === id),
          { teardown, documents, ready: beforeOpening }
        ),
      (id, error) => {
        if (error && typeof error === 'object' && this.reportedStartupFailures.has(error)) return
        this.failed(id, error)
      }
    )
    // Item discovery can change persisted connections. Keep it behind recovery and
    // inspection, just like the engine it may extend; blocked rows do no network work.
    void this.engines
      .settled()
      .then(async () => {
        if (this.closed) return
        if (await this.ui.itemSets.refreshAll((id) => this.live.has(id))) this.start()
        await this.ui.settleLateDeletions()
      })
      .catch((error) => console.debug('[Abele Sync items]', error))
    this.refreshDestinations()
    // A scope change is waiting for that connection; it starts everything again when it is done.
    if (this.recovering.size) return
    void this.ui.deviceScopes
      .resume()
      .catch((error) => console.debug('[Abele Sync device scope]', error))
  }
  /** A connection the device scope replaced does not sync any more, but its key still works.
   * While it has files only on the server, let it run paused for as long as they need it. */
  private async withRecovery(id: string, work: () => Promise<void>): Promise<void> {
    if (this.offloadPorts.has(id) || this.recovering.has(id) || this.ui.deviceScopes.runnable(id))
      return work()
    await this.engines.remove(id)
    this.recovering.add(id)
    try {
      this.start()
      await this.engines.started(id)
      await work()
    } finally {
      this.recovering.delete(id)
      // It proved its departure or failed to; either way it goes back to not running.
      await this.engines.remove(id)
      this.drained.add(id)
    }
  }
  /** Earlier versions saved a deletion before preparing it and never said when it was sent. They
   * sent it only once the connection had proven that all its files were back, so an attempt
   * without that proof reached nobody and its connection goes on. */
  private dropUnsentDeletions(found: Awaited<ReturnType<typeof activeExternalDocuments>>): boolean {
    let dropped = false
    for (const record of this.ui.registry.records()) {
      const attempt = record.state[SERVER_DELETE] as ServerDeletion | undefined
      if (!attempt || attempt.itemDeletion || attempt.phase || attempt.result) continue
      const document = found.find((one) => one.ledgerId === record.ledgerId)
      if (!document) continue
      const proven = document.operations.some(
        (op) => op.kind === 'disconnect-preparation' && op.phase === 'disconnect-ready'
      )
      if (proven && !offloadedFiles(document).length) continue
      this.ui.dropUnsentDeletion(record.id)
      dropped = true
    }
    return dropped
  }
  private failed(
    id: string,
    error: unknown,
    retrying = false,
    unexpectedStartupResponse = false
  ): void {
    if (this.closed || !this.ui.registry.records().some((one) => one.id === id)) return
    const code = (error as { code?: string })?.code
    if (code === 'startup-safety') {
      this.ui.finishStartup(id, 'complete')
      this.ui.registry.setStatus(id, 'paused')
      return
    }
    if (code === 'forbidden' || code === 'scope_removed')
      void this.ui.itemSets
        .refreshAll((id) => this.live.has(id))
        .then((changed) => {
          if (changed && !this.closed) this.start()
        })
    if (code === 'startup-cancelled') return
    if (
      code !== 'scope_deleted' &&
      this.ui.registry.records().find((one) => one.id === id)?.state[
        'abele-sync-token-state:scope-deleted'
      ]
    )
      return
    if (code === 'scope_deleted') {
      this.ui.registry.storage(id).saveLocalStorage('abele-sync-token-state:scope-deleted', true)
      void this.live
        .get(id)
        ?.pause(true)
        .catch(() => {})
    }
    this.ui.finishStartup(id, 'failed')
    this.ui.registry.setStatus(
      id,
      code === 'unauthorized' || code === 'forbidden'
        ? 'needs-token'
        : code === 'scope_updating' || code === 'scope_unavailable' || code === 'scope_deleted'
          ? code === 'scope_deleted'
            ? 'scope_unavailable'
            : code
          : retrying ||
              (this.ui.runtimes.has(id) &&
                !(error instanceof NativeReadTimeout) &&
                (code === 'offline' || code === 'unreachable'))
            ? 'offline'
            : 'error'
    )
    const failure = {
      stage: this.ui.activity.value[id]?.startup?.stage,
      ...failureDetails(error),
      message: error instanceof Error ? error.message : (JSON.stringify(error) ?? 'unknown'),
    }
    console.debug('[Abele Sync failure]', id, failure)
    this.ui.publish(id, {
      error:
        error instanceof NativeReadTimeout
          ? [failure.stage, error.message].filter(Boolean).join(': ')
          : connectionError(error, !this.ui.runtimes.has(id)),
      failure,
      unexpectedStartupResponse,
      inspection: undefined,
    })
  }
  private create(
    record: TokenConnectionRecord,
    beforeOpening: { teardown: Promise<void>; documents: Promise<unknown>; ready: Promise<void> }
  ): ConnectionRuntime {
    record.localRoot = this.ui.registry.pinLocalRoot(record.id)
    let active = true,
      runtime: TokenEngineRuntime | undefined
    let closeStore: (() => void) | undefined,
      closeCopies: (() => void) | undefined,
      unbind: (() => void) | undefined,
      unbindStarting: (() => void) | undefined
    let stateHandle: IndexedDbStateStore | undefined
    let opening: Promise<IndexedDbStateStore> | undefined
    const credential = this.key(record.secretReference)
    let fence: RuntimeFence | undefined
    const claim = () =>
      new RuntimeFence(
        this.app,
        record.ledgerId,
        () =>
          active &&
          (!this.closed || this.drainingUploads) &&
          (!stateHandle || stateHandle.permitsEngineEffects) &&
          this.key(record.secretReference) === credential &&
          this.ui.registry.hasRecord(
            (one) =>
              one.id === record.id &&
              one.ledgerId === record.ledgerId &&
              one.secretReference === record.secretReference &&
              one.address === record.address &&
              one.spaceId === record.spaceId &&
              one.tokenId === record.tokenId &&
              one.scope?.kind === record.scope?.kind &&
              one.scope?.id === record.scope?.id
          )
      )
    let starting: Promise<void> | undefined
    let draining: Promise<void> | undefined
    let startup = new AbortController()
    let connectivity: { retry: boolean; kind: 'network' | 'html' | 'redirect' } = {
      retry: false,
      kind: 'network',
    }
    let safetyDiagnostic: string | undefined
    let autoCheck: (() => void) | undefined
    let prefetchedConnection: Promise<Response> | undefined
    const cancel = () => {
      const error = Object.assign(new Error('Vault inspection cancelled'), {
        code: 'startup-cancelled',
      })
      startup.abort(error)
      this.ui.finishStartup(record.id, 'cancelled')
      active = false
      this.offloadPorts.get(record.id)?.stopReturning()
      runtime?.invalidate()
      fence?.release()
      unbindStarting?.()
      unbind?.()
      this.live.delete(record.id)
    }
    const assertActive = () => {
      startup.signal.throwIfAborted()
      if (!active || this.closed) throw new Error('Sync startup cancelled')
      autoCheck?.()
      fence?.assertOwned()
    }
    const stage = async <T>(
      name: string,
      work: (signal: AbortSignal) => Promise<T>,
      progressing = false
    ): Promise<T> => {
      const run = async (): Promise<T> => {
        assertActive()
        this.ui.startupStage(record.id, name)
        let timer: number | undefined
        let cancelWait: (() => void) | undefined
        try {
          let result: T
          if (!progressing) {
            let workError: unknown
            try {
              result = await connectStage(
                name,
                `${name} could not finish starting sync. Try Sync now again.`,
                async (_check, stageSignal) => {
                  assertActive()
                  let value: T
                  try {
                    value = await work(stageSignal)
                  } catch (error) {
                    assertActive()
                    workError = error
                    throw error
                  }
                  assertActive()
                  return value
                },
                startup.signal
              )
            } catch (error) {
              // Keep the diagnostic failure for recovery callers; timeout/cancel
              // still wins over a late failure from revoked work.
              if (workError !== undefined && !startup.signal.aborted) throw workError
              throw error
            }
          } else {
            result = await Promise.race([
              work(startup.signal),
              new Promise<never>((_, reject) => {
                cancelWait = () => {
                  const reason: unknown = startup.signal.reason
                  reject(reason instanceof Error ? reason : new Error('Sync startup cancelled'))
                }
                startup.signal.addEventListener('abort', cancelWait, { once: true })
                if (startup.signal.aborted) cancelWait()
                const check = () => {
                  const current = this.ui.activity.value[record.id]?.startup
                  const remaining = 120000 - (Date.now() - (current?.progressAt ?? Date.now()))
                  if (remaining <= 0) {
                    const error = Object.assign(
                      new Error(`${current?.stage ?? name} stalled. Try Sync now again.`),
                      { code: 'startup-stage' }
                    )
                    startup.abort(error)
                    reject(error)
                  } else timer = window.setTimeout(check, Math.min(1000, remaining))
                }
                timer = window.setTimeout(check, 1000)
              }),
            ])
          }
          assertActive()
          this.ui.finishStartup(record.id, 'complete')
          return result
        } finally {
          window.clearTimeout(timer)
          if (cancelWait) startup.signal.removeEventListener('abort', cancelWait)
        }
      }
      try {
        return await (this.deps.startupTimeline?.stage('connection', name, run) ?? run())
      } catch (error) {
        if (
          name === 'Checking saved sync state' &&
          error instanceof Error &&
          typeof Reflect.get(error, 'recoverySubstep') !== 'string'
        )
          Object.assign(error, { recoverySubstep: 'stage-boundary' })
        throw error
      }
    }
    const start = async () => {
      await (this.deps.startupTimeline?.stage('connection', 'Flushing registry', () =>
        this.ui.registry.flush()
      ) ?? this.ui.registry.flush())
      await stage('Waiting for previous sync', () => beforeOpening.teardown)
      this.ui.startupStage(record.id, 'Waiting for vault index')
      await waitForStartupIndex(this.app.workspace, startup.signal)
      assertActive()
      this.ui.finishStartup(record.id, 'complete')
      await stage('Reading offloaded file records', async () => {
        await beforeOpening.documents
        await beforeOpening.ready
        assertActive()
      })
      if (!active || this.closed) return
      fence = claim()
      this.pending.add(record.id)
      this.refreshDestinations()
      const key = this.key(record.secretReference)
      if (!key || !record.scope) throw new Error('Connection needs its token')
      let localRoot = this.ui.registry.pinLocalRoot(record.id)
      const scopedRoot =
        record.scopePlacement?.local ??
        (record.scope.kind === 'folder' && localRoot !== '/' ? localRoot : undefined)
      const adapter = scopedRoot
        ? connectionAdapter(
            vaultDisk(this.app.vault),
            () => record.scopePlacement?.local ?? localRoot,
            connectionPrivateRoot(record.id)
          )
        : vaultDisk(this.app.vault)
      const journalApp = connectionJournalApp(this.app, record.id)
      const connectionApp = scopedRoot
        ? connectionInspectionApp(
            journalApp,
            adapter,
            () => record.scopePlacement?.local ?? localRoot,
            connectionPrivateRoot(record.id)
          )
        : journalApp

      let inventory:
        | ReadonlyMap<string, { path: string; size: number; mtime: number; ctime?: number }>
        | undefined
      let inspectionRows: readonly InspectionEntry[] | undefined
      let inspectionLoad: Promise<readonly InspectionEntry[]> | undefined
      const loadInspection = () =>
        (inspectionLoad ??= (async () => {
          const rows = inspectionRows ?? (await inspectionCache(connectionApp).load())
          assertActive()
          inspectionRows = rows
          // Persisted rows are per-file hints, not a complete current listing. Only
          // the fresh inspection callback below can supply the startup inventory;
          // otherwise settings added since that cache was saved would be omitted.
          return rows
        })())
      const inspection = {
        scope: scopedRoot,
        deferCache: true,
        inventory: (files: typeof inventory) => {
          inventory = files
        },
        cached: (rows: readonly InspectionEntry[]) => {
          inspectionRows = rows
        },
        signal: startup.signal,
        stage: (name: string) => {
          assertActive()
          this.ui.startupStage(record.id, name)
        },
        inventoryProgress: (completed: number, total: number) => {
          assertActive()
          this.ui.startupProgress(record.id, completed, total)
        },
        progress: (completed: number, total: number) => {
          assertActive()
          this.ui.inspectionProgress(record.id, completed, total)
        },
      }
      await stage(
        'Checking recovery records',
        () =>
          requireExternalLifecycleSafety(
            connectionApp,
            factoryOf(this.deps),
            undefined,
            true,
            undefined,
            assertActive,
            inspection,
            false,
            true,
            true
          ),
        true
      )
      assertActive()
      const state = await stage('Opening sync storage', async () => {
        opening = openTokenLedger(factoryOf(this.deps), this.ui.registry, record, assertActive)
        const opened = await opening
        if (startup.signal.aborted) {
          opened.close()
          assertActive()
        }
        return opened
      })
      stateHandle = state
      closeStore = () => state.close()
      assertActive()
      const storage = this.ui.registry.storage(record.id)
      const externalPlacement = localPlacementOf(record, localRoot)
      state.onRecoveryRequired((error) => {
        active = false
        fence?.release()
        this.failed(record.id, error)
      })
      state.onClosedElsewhere(() => {
        active = false
        fence?.release()
        this.failed(record.id, new Error('Connection opened elsewhere'))
      })
      const own = new OwnSettingsWatch(
        this.ownSettings?.path ?? `${this.app.vault.configDir}/plugins/abele/data.json`,
        () => this.ownSettings?.arrived()
      )
      const binding = await stage('Checking connection identity', () =>
        tokenExternalBinding(record, key)
      )
      assertActive()
      const physicalPath = (path: string) => externalPlacement?.toLocal(path) ?? path
      const groupCandidates = new Set<string>([physicalPath(record.scope.path).normalize('NFC')])
      let localCandidates = new Set<string>()
      if (record.scope.kind === 'group')
        for await (const entry of state.all())
          groupCandidates.add(physicalPath(entry.path).normalize('NFC'))
      let discoveryScope = record.scope
      await stage('Checking kept copies', () =>
        this.localOnly.assertPublishSafe(
          (path) => this.keptHere(path),
          (paths) => this.ui.publish(record.id, { missingKeptCopies: paths })
        )
      )
      await quarantineLocalOnlyJournal(state, (path) =>
        this.localOnly.has(externalPlacement?.toLocal(path) ?? path)
      )
      const discoveryRoots = record.scope.kind === 'folder' ? [localRoot] : []
      const discovery =
        record.scope.kind === 'folder' && record.scope.path === '/'
          ? undefined
          : {
              roots: discoveryRoots,
              includes: (path: string) =>
                discoveryScope.kind === 'folder'
                  ? path === localRoot || path.startsWith(localRoot + '/')
                  : groupCandidates.has(path.normalize('NFC')) ||
                    localCandidates.has(path.normalize('NFC')),
            }
      const physicalLedger = externalPlacement?.localState(state) ?? state
      const ordinary = new ObsidianFileSystem(this.app, {
        adapter,
        connectionId: scopedRoot ? record.id : undefined,
        journalOwner: record.id,
        diagnostic: (operation, startedAt, outcome, paths) =>
          runtime?.trace.record(operation, startedAt, outcome, paths),
        fileScope: () =>
          runtime ? runtime.folderScope() : record.scope.kind === 'folder' ? localRoot : undefined,
        discovery,
        startupInventory: () => inventory,
        prepareStartupInventory: async () => {
          await loadInspection()
        },
        onIndexWait: (waiting) => this.ui.publish(record.id, { indexWaiting: waiting }),
        indexWaitSignal: () => runtime?.indexWaitSignal() ?? startup.signal,
        runtimeFence: fence,
        ledger: physicalLedger,
        preserveEmptyDirectories: true,
        pollMs: pollMsOf(this.deps),
        deferOrdinaryVerification: true,
        onEngineWrite: (path) => {
          own.noteWrite(path)
          runtime?.written(path)
          void tokenOffloadsOf(this.app.vault, pathCoordinatorOf(this.app.vault))
            .published(path)
            .catch((error: unknown) =>
              console.debug('[abele-sync] a published original is held for recovery', error)
            )
        },
      })
      physicalLedger.observeCommittedEntries((entries) => ordinary.acknowledgeWrites(entries))
      const waitForIndex = () => ordinary.waitForStartupIndex(startup.signal)
      await (this.deps.startupTimeline?.stage(
        'connection',
        'Waiting for host index',
        waitForIndex
      ) ?? waitForIndex())
      assertActive()
      const approved = this.ui.startupApprovals.delete(record.id)
      if (!approved) {
        let reason: string | null = null
        try {
          const excludedLocalFolders = record.selective.excludedFolders
            .map(excludedFolderPrefix)
            .filter(Boolean)
            .flatMap((path) => {
              if (!externalPlacement) return [path]
              // Compare server boundaries before translating to physical host paths.
              if (withinRoot(path, externalPlacement.server))
                return [externalPlacement.toLocal(path)]
              if (withinRoot(externalPlacement.server, path)) return [externalPlacement.local]
              return []
            })
          reason = await startupSafetyReason(
            state,
            async () => ({ files: this.app.vault.getFiles().map((file) => file.path) }),
            scopedRoot ?? '',
            assertActive,
            [
              this.app.vault.configDir,
              stagingDirectory(this.app.vault.configDir),
              privateRecoveryDirectory(this.app.vault.configDir),
              ...excludedLocalFolders,
            ],
            record.scope.kind === 'group',
            (path) => externalPlacement?.toLocal(path) ?? path
          )
        } catch (error) {
          assertActive()
          const message = `Sync startup safety check cannot judge local files; continuing without a safety stop: ${error instanceof Error ? error.message : String(error)}`
          console.debug('[abele-sync]', message)
          if (message !== safetyDiagnostic) this.ui.recordEvent(record.id, message)
          safetyDiagnostic = message
        }
        assertActive()
        if (reason) {
          storage.saveLocalStorage(STARTUP_STOP, reason)
          this.ui.registry.setPaused(record.id, true)
          const binding = this.ui.itemSets.store.forRecord(record.id)
          if (binding) this.ui.itemSets.store.pause(binding.connection.id, binding.item.id, true)
          await this.ui.registry.flush()
          this.ui.recordEvent(record.id, reason)
          this.ui.publish(record.id, { safetyStop: reason, inspection: undefined })
          safetyNotice(this.app, 'startup-files-missing', reason)
          throw Object.assign(new Error(reason), { code: 'startup-safety' })
        }
      }
      const attempt = connectivity
      if ((await ordinary.needsRecoveryHandshake()) || (await state.getExternalState()) !== null)
        await stage('Checking server restore generation', async (signal) => {
          const transport = transportOf(this.deps)
          let transportFailure: { error: unknown } | undefined
          // SDK fetch treats unclassified callback exceptions as network failures.
          const local = async <T>(work: () => T | Promise<T>): Promise<T> => {
            try {
              return await work()
            } catch (error) {
              if (error instanceof EngineError && error.code !== 'offline') throw error
              throw new EngineError(
                'io',
                error instanceof Error ? error.message : String(error),
                error
              )
            }
          }
          const network = async <T>(work: () => Promise<T>): Promise<T> => {
            const timedOut = () => {
              if (active && !startup.signal.aborted) attempt.retry = true
            }
            signal.throwIfAborted()
            signal.addEventListener('abort', timedOut, { once: true })
            try {
              return await work()
            } catch (error) {
              if (!(error instanceof NativeReadTimeout)) transportFailure = { error }
              throw error
            } finally {
              signal.removeEventListener('abort', timedOut)
            }
          }
          const client = new V2EngineClient(
            this.ui.itemSets.encoded(record, this.ui.deviceScopes.itemOf(record.id)),
            {
              item: this.ui.deviceScopes.itemOf(record.id)?.id,
              fetch: async (input, init) => {
                const { connection, expected, headers } = await local(async () => {
                  assertActive()
                  const connection =
                    new URL(
                      typeof input === 'string'
                        ? input
                        : input instanceof URL
                          ? input.href
                          : input.url
                    ).pathname === '/v2/connection'
                  const headers = new Headers(init?.headers)
                  const expected = await state.getMeta(GENERATION_KEY)
                  if (!connection && expected) headers.set(RESTORE_HEADER, expected)
                  assertActive()
                  return { connection, expected, headers }
                })
                const response = await network(async () => {
                  try {
                    const request: StartupProbeInit = {
                      ...init,
                      headers,
                      signal,
                      startupProbe: record.id,
                    }
                    return await transport(input, request)
                  } catch (error) {
                    if (
                      connection &&
                      (error instanceof DesktopSyncRedirectRefusal ||
                        nativeSyncFailure(error)?.redirectRefused)
                    ) {
                      attempt.kind = 'redirect'
                      throw new EngineError(
                        'offline',
                        'Server connection refused a redirect',
                        error
                      )
                    }
                    throw error
                  }
                })
                if (
                  connection &&
                  response.status === 200 &&
                  /^text\/html(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')
                ) {
                  void response.body?.cancel().catch(() => {})
                  const error = new EngineError('offline', 'Server connection returned HTML')
                  attempt.kind = 'html'
                  transportFailure = { error }
                  throw error
                }
                await local(async () => {
                  signal.throwIfAborted()
                  assertActive()
                  if (!connection) assertResponseGeneration(response, expected)
                  if (!response.ok || !connection) return
                  const generation = response.headers.get(RESTORE_HEADER)
                  await fenceHostGeneration(
                    state,
                    generation,
                    (archive) => ordinary.retireGeneration(generation, archive),
                    async (archive) => {
                      const reviews = this.ui.reviews?.executables
                      if (!reviews) return
                      await archive(
                        (await reviews.state()).filter((one) => one.source.id === record.id)
                      )
                      await reviews.forgetSource(record.id)
                    }
                  )
                  await reconcileGeneration(state, generation ?? undefined)
                })
                // Recovery uses the SDK's text decoder and binary content reads.
                return new Proxy(response, {
                  get(target, key) {
                    if (key === 'text') return () => network(() => target.text())
                    if (key === 'arrayBuffer') return () => network(() => target.arrayBuffer())
                    const value = Reflect.get(target, key, target)
                    return typeof value === 'function' ? value.bind(target) : value
                  },
                })
              },
            }
          )
          try {
            const head = await client.state()
            await fenceRestoredJournal(
              state,
              head.head_seq,
              engineRemovalFileSystem(externalPlacement?.fileSystem(ordinary) ?? ordinary),
              undefined,
              client
            )
            await ordinary.fenceRecovery(state, head.head_seq)
          } catch (error) {
            attempt.retry ||=
              error instanceof EngineError &&
              !(error instanceof NativeReadTimeout) &&
              ((error.code === 'offline' &&
                transportFailure !== undefined &&
                (error === transportFailure.error || error.cause === transportFailure.error)) ||
                (error.code === 'protocol' &&
                  'status' in error &&
                  [502, 503, 504].includes(Number(error.status))))
            throw error
          }
        })
      await stage('Recovering local files', async () => {
        await ordinary.recover()
        await ordinary.settleAbandonedReceipts(state)
      })
      // Validate retained recovery bytes here. recoverExternalState below owns the
      // single full projection inspection, including configuration/control files.
      await stage(
        'Checking retained recovery bytes',
        () =>
          requireExternalLifecycleSafety(
            connectionApp,
            factoryOf(this.deps),
            undefined,
            true,
            undefined,
            assertActive,
            inspection,
            false,
            false,
            false,
            true,
            true
          ),
        true
      )
      await stage(
        'Checking saved sync state',
        async () => {
          let recoverySubstep = 'scope-inspection'
          try {
            const scopedInspection: import('./external/pluginSafety').ProjectionInspection = {
              ...inspection,
            }
            if (!(record.scope.kind === 'folder' && record.scope.path === '/')) {
              scopedInspection.roots = record.scope.kind === 'folder' ? [localRoot] : []
              const paths: string[] = []
              if (record.scope.kind === 'group') {
                recoverySubstep = 'scope-paths'
                for await (const entry of state.all()) paths.push(physicalPath(entry.path))
              }
              scopedInspection.paths = paths
              // Runtime discovery also incorporates server-named group members.
              if (record.scope.kind === 'group') scopedInspection.inventory = undefined
            }
            recoverySubstep = 'recover-external-state'
            return await recoverExternalState(
              connectionApp,
              state,
              record.ledgerId,
              record.ledgerId,
              binding,
              fence,
              factoryOf(this.deps),
              scopedInspection,
              (phase) => {
                const match = /^connection:Recovery (.*):(begin|end)$/.exec(phase)
                if (match?.[2] === 'begin') recoverySubstep = match[1]
                this.deps.startupTimeline?.mark(phase)
              },
              () => {
                const encoded = this.ui.itemSets.encoded(
                  record,
                  this.ui.deviceScopes.itemOf(record.id)
                )
                const item = this.ui.deviceScopes.itemOf(record.id)?.id
                let response: Response | undefined
                const client = new V2EngineClient(encoded, {
                  item,
                  fetch: async (input, init) => {
                    const received = await transportOf(this.deps)(input, init)
                    response = received.clone()
                    return received
                  },
                })
                prefetchedConnection = client.connection(startup.signal).then(
                  () => response,
                  (error) => {
                    if (response) return response
                    throw error
                  }
                )
                // Recovery may fail before the engine consumes the result.
                void prefetchedConnection.catch(() => {})
              }
            )
          } catch (error) {
            if (
              error instanceof Error &&
              recoverySubstep &&
              typeof Reflect.get(error, 'recoverySubstep') !== 'string'
            )
              Object.assign(error, { recoverySubstep })
            throw error
          }
        },
        true
      )
      assertActive()
      this.ui.publish(record.id, { inspection: undefined })
      {
        assertActive()
        fence.activate()
        await ordinary.discardPrivateDownloads()
        const manager = tokenOffloadsOf(this.app.vault, pathCoordinatorOf(this.app.vault))
        const offloads = await stage('Preparing file access', () =>
          tokenOffloadConnection({
            app: connectionApp,
            factory: factoryOf(this.deps),
            state,
            ledgerId: record.ledgerId,
            binding,
            fence,
            // The filesystem filters before representation reads candidate prefixes.
            fs: ordinary,
            inspectionRows: loadInspection,
            placement: externalPlacement,
            manager,
            hasPeers: () => hasPeers(),
            peers: () => (runtime && hasPeers() ? peerPort : undefined),
            scriptsFolder: () => this.scriptsFolder,
            client: () => runtime.client,
            available: () => runtime?.available ?? true,
            sync: () => runtime.sync(),
            retryNotSynced: (paths) => runtime.retryNotSynced(paths),
            exclusive: (work) => (runtime ? runtime.engine.runExclusive(work) : work()),
            includes: (path) =>
              runtime
                ? runtime.covers(path)
                : record.scope.kind === 'folder' &&
                  (record.scope.path === '/' || withinSyncPath(path, localRoot)),
            capture: (paths, fingerprint) =>
              editCopiesOf(this.app.vault).capture(ordinary, paths, fingerprint),
            rememberIdentity: (path) => this.localFiles.remember(path),
            hydratedIdentity: (path) => this.localFiles.hydrated(path),
            leftBehind: this.leftBehind(),
          })
        )
        this.offloadPorts.set(record.id, offloads)
        assertActive()
        // Hashing a finished download may take longer than an ordinary stage allows.
        await stage('Preparing file access', () => offloads.recover(), true)
        const fs = coordinatedFileSystem(
          offloads.fs,
          pathCoordinatorOf(this.app.vault),
          () => fence.assertReady(),
          async (paths) => {
            const capture = async () => {
              // placementFiles includes existing targets and descendants. An absent
              // path has no edit to archive; publication still rechecks it under the lease.
              const affected = new Set<string>()
              for await (const info of ordinary.placementFiles(paths)) affected.add(info.path)
              await editCopiesOf(this.app.vault).capture(ordinary, [...affected])
            }
            if (runtime) await runtime.trace.run('preserve local edit copies', capture, true)
            else await capture()
          }
        )
        let heldAtExchangeStart = (_path: string) => false
        let hadHeldCopies = false
        const { TokenEngineRuntime } = await import('./tokenEngineRuntime')
        assertActive()
        if (!this.ui.reviews) throw new Error('Device reviews are not available')
        const current = this.ui.registry.records().find((one) => one.id === record.id)
        fence.assertReady()
        this.localOnly.refresh()
        const contains = (root: string | undefined, path: string) =>
          root === undefined || root === '/' || withinSyncPath(path, root)
        const peerRoot = (peer: TokenConnectionRecord) =>
          peer.scopePlacement?.local ?? peer.localRoot ?? peer.scope?.path ?? '/'
        const isPeer = (peer: TokenConnectionRecord) =>
          peer.id !== record.id &&
          peer.address === record.address &&
          peer.spaceId === record.spaceId &&
          peer.scope !== null &&
          (peer.scope.kind !== 'folder' ||
            contains(localRoot, peerRoot(peer)) ||
            contains(peerRoot(peer), localRoot ?? '/'))
        const peers = () => this.peerRecords.filter(isPeer)
        const hasPeers = () => this.peerRecords.some(isPeer)
        const peerStores = new Map<string, Promise<IndexedDbStateStore>>()
        const closeOwnStore = closeStore
        closeStore = () => {
          closeOwnStore?.()
          for (const handle of peerStores.values())
            void handle.then(
              (store) => store.close(),
              () => {}
            )
          peerStores.clear()
        }
        const peerStore = (peer: TokenConnectionRecord) => {
          const current = peerStores.get(peer.ledgerId)
          if (current !== undefined) return current
          const opening = openTokenLedger(
            factoryOf(this.deps),
            this.ui.registry,
            peer,
            assertActive,
            true
          )
          peerStores.set(peer.ledgerId, opening)
          void opening.then(
            (store) => store.onClosedElsewhere(() => peerStores.delete(peer.ledgerId)),
            () => peerStores.delete(peer.ledgerId)
          )
          return opening
        }
        await Promise.allSettled(peers().map(peerStore))
        assertActive()
        const publications = peerPublications({
          state,
          physical: physicalPath,
          local: (path) =>
            contains(localRoot, path) ? (externalPlacement?.toServer(path) ?? path) : undefined,
          hasPeers,
          overlaps: (path) =>
            peers().some((peer) => peer.scope?.kind !== 'folder' || contains(peerRoot(peer), path)),
          indexed: (path) => ordinary.peerIndexedFile(path),
          object: ordinary.fileIdentity?.bind(ordinary),
          readPeers: (read, physical) => {
            const current = peers()
            const ids = new Set(current.map((peer) => peer.ledgerId))
            for (const [id, handle] of peerStores) {
              if (ids.has(id)) continue
              peerStores.delete(id)
              void handle.then(
                (store) => store.close(),
                () => {}
              )
            }
            return Promise.all(
              current
                .filter(
                  (peer) =>
                    physical === undefined ||
                    peer.scope?.kind !== 'folder' ||
                    contains(peerRoot(peer), physical)
                )
                .map(async (peer) =>
                  read(await peerStore(peer), localPlacementOf(peer, peerRoot(peer)))
                )
            )
          },
          readPeerPage: (physical, read) =>
            Promise.all(
              peers().flatMap((peer) => {
                const root = peerRoot(peer)
                const indices = physical.flatMap((path, index) =>
                  path === undefined || peer.scope?.kind !== 'folder' || contains(root, path)
                    ? [index]
                    : []
                )
                if (!indices.length) return []
                return [
                  peerStore(peer).then(
                    (ledger) => read(indices, ledger, localPlacementOf(peer, root)),
                    () => read(indices)
                  ),
                ]
              })
            ),
        })
        const vault = this.app.vault
        const peerPort = {
          ...publications,
          reconciliationOwner: record.id,
          get withEffectTurn() {
            return peerTurnFor(vault, record)
          },
        }
        runtime = new TokenEngineRuntime({
          peerPublications: () => (hasPeers() ? peerPort : undefined),
          prunePeerPublications: (commit) => publications.prune(commit),
          startupMark: (phase) => this.deps.startupTimeline?.mark(phase),
          transferBudget: transferBudgetOf(this.app.vault),
          mobile: Platform.isMobile,
          id: record.id,
          localRoot,
          scopePlacement: current.scopePlacement,
          comparing: (comparison) =>
            !this.closed &&
            this.ui.queueProgress(
              record.id,
              () => this.ui.publish(record.id, { comparison }),
              'transfer'
            ),
          progress: (transfer) => !this.closed && this.ui.publishTransfer(record.id, transfer),
          event: (text) => this.ui.recordEvent(record.id, text),
          encoded: this.ui.itemSets.encoded(record, this.ui.deviceScopes.itemOf(record.id)),
          item: this.ui.deviceScopes.itemOf(record.id)?.id,
          scope: record.scope,
          retainedChanged: (items) => this.ui.itemSets.retainedChanged(record.id, items),
          localOnly: (path) => {
            const local = physicalPath(path)
            return heldAtExchangeStart(local) || this.localOnly.has(local)
          },
          anyLocalOnly: () => hadHeldCopies || this.localOnly.any,
          uploadAllowed: (path) => {
            const physical = externalPlacement?.toLocal(path) ?? path
            return this.ui.itemSets.mayUpload(record.id, physical, (id, candidate) => {
              return id === record.id
                ? (runtime?.covers(candidate) ?? false)
                : !!this.live.get(id)?.covers(candidate)
            })
          },
          discoveryCandidates: (paths) => {
            for (const path of paths) groupCandidates.add(physicalPath(path).normalize('NFC'))
          },
          discoveryLocalCandidates: (paths) => {
            localCandidates = new Set(paths.map(physicalPath))
          },
          discoveryScope: (scope) => {
            this.ui.registry.setScopePath(record.id, scope.path)
            this.peerRecords = this.ui.registry.records()
            discoveryScope = scope
            if (externalPlacement && scope.kind === 'folder') {
              externalPlacement.server = scope.path
              externalPlacement.local = localRoot
            }
            // VaultDirectories retains this array; update its roots before the
            // client's prepare/scan proceeds under the new authoritative path.
            discoveryRoots.splice(
              0,
              discoveryRoots.length,
              ...(scope.kind === 'folder' ? [localRoot] : [])
            )
          },
          fs,
          indexWaitRunSignal: (signal) =>
            Reflect.get(ordinary, Symbol.for('abele.sync.index-wait-signal-v1')).call(
              ordinary,
              signal
            ),
          followRecoveredRoot: (from, to) => ordinary.followRecoveredRoot(from, to),
          localRootChanged: (path) => {
            this.ui.registry.setLocalRoot(record.id, path)
            this.peerRecords = this.ui.registry.records()
            localRoot = path
            if (externalPlacement) externalPlacement.local = path
            discoveryRoots.splice(0, discoveryRoots.length, path)
          },
          inspectRoot: (path) => inspectFolder(vaultDisk(this.app.vault), path),
          verifyRootFileSystem: (root) =>
            new ObsidianFileSystem(this.app, {
              adapter: connectionAdapter(
                vaultDisk(this.app.vault),
                root,
                connectionPrivateRoot(record.id)
              ),
              fileScope: root,
              connectionId: record.id,
              journalOwner: record.id,
              runtimeFence: fence,
            }),
          state,
          engineState: offloads.state,
          engineClient: offloads.client,
          preparePlacement: (paths, deleted) =>
            manager.prepareIncoming(
              record.ledgerId,
              paths,
              ordinary,
              (id) => this.hasLeft(id),
              deleted
            ),
          takeOver: offloads.takeOver,
          exchanged: offloads.bringTaken,
          recoverPlacement: () => ordinary.recover(),
          abandonedReceipts: {
            any: () => ordinary.hasReceipts(),
            settle: () => ordinary.settleAbandonedReceipts(state),
          },
          retirePlacement: (generation, archive) => ordinary.retireGeneration(generation, archive),
          fencePlacement: (head) => ordinary.fenceRecovery(state, head),
          scopeInput: async (selective) => {
            // The root ignore file belongs to the vault, outside a folder connection's
            // native file scope. Read its identity through the vault's own adapter.
            const text = await readIgnore(this.app)
            const items = record.state[SCOPE_BOOTSTRAP]
              ? readDeviceScope(this.ui.registry.storage(record.id))
              : null
            const index = items?.some((item) => item.kind === 'group')
              ? this.ui.scopeInventory()
              : null
            const selection = deviceScopeMatcher(items, (item) => index?.members(item.path) ?? [])
            const ignored = ignoreFor(this.app.vault.configDir, text)
            // The release counter rewinds the pull at the next exchange. Until then,
            // a release must not expose old local bytes to the current push scan.
            const released = this.ui.registry.storage(record.id).loadLocalStorage(FENCES_RELEASED)
            heldAtExchangeStart = this.localOnly.snapshot()
            hadHeldCopies = this.localOnly.any
            return {
              localCandidates:
                record.scope.kind === 'group'
                  ? localGroupCandidates(
                      physicalPath(discoveryScope.path),
                      this.app.vault.getMarkdownFiles().map((file) => ({
                        path: file.path,
                        groups: this.app.metadataCache.getFileCache(file)?.frontmatter?.groups,
                      }))
                    )
                      .filter(
                        (path) =>
                          !record.scopePlacement ||
                          path === record.scopePlacement.local ||
                          path.startsWith(record.scopePlacement.local + '/')
                      )
                      .map((path) => externalPlacement?.toServer(path) ?? path)
                  : record.scope.kind === 'file'
                    ? [discoveryScope.path]
                    : undefined,
              key:
                (await scopeKey(selective, text)) +
                (items ? ':' + JSON.stringify(items) : '') +
                (released ? ':released:' + JSON.stringify(released) : ''),
              ignore: { ignores: (path) => selection.ignores(path) || ignored.ignores(path) },
            }
          },
          applied: (change) => this.ui.deviceScopes.applied(record.id, change),
          reviews: this.ui.reviews,
          fetch: (input, init) => {
            const path = new URL(
              typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
            ).pathname
            if (path === '/v2/connection' && prefetchedConnection !== undefined) {
              const pending = prefetchedConnection
              prefetchedConnection = undefined
              init?.signal?.throwIfAborted()
              return pending.then((response) => {
                init?.signal?.throwIfAborted()
                return response
              })
            }
            return transportOf(this.deps)(input, init)
          },
          WebSocket: socketOf(this.deps),
          paths: { scriptsFolder: this.scriptsFolder, configRoots: [this.app.vault.configDir] },
          paused: current.paused || this.recovering.has(record.id),
          settleDurability: async () => {
            await ordinary.settleMutations(true)
            await directEntryDurability(vaultDisk(this.app.vault)).settled()
          },
          rootIssue: current.rootIssue,
          serverRoot: current.serverRoot,
          serverRootChanged: (path) => this.ui.registry.setServerRoot(record.id, path),
          rootExists:
            record.scope.kind === 'folder' && record.scope.path !== '/'
              ? async () => (await vaultDisk(this.app.vault).stat(localRoot))?.type === 'folder'
              : undefined,
          watchRoot:
            record.scope.kind === 'folder'
              ? (notice) => {
                  const saved = this.ui.registry
                    .records()
                    .find((row) => row.id === record.id)?.rootIssue
                  return watchScopeRoot(
                    this.app,
                    saved?.kind === 'moved' ? saved.path : localRoot,
                    notice
                  )
                }
              : undefined,
          rootChanged: (issue) => {
            this.ui.registry.setRootIssue(record.id, issue)
            this.ui.publish(record.id, {
              inspection: undefined,
              comparison: undefined,
              ...(issue?.kind === 'server-renamed'
                ? {
                    error: `Shared folder renamed on the server: ${issue.from} → ${issue.to}; sync stopped`,
                  }
                : {}),
            })
          },
          selective: current.selective,
          fallbackMs: fallbackMsOf(this.deps),
          expectedSource: reviewSourceOf(record),
          localFiles: this.localFiles,
          ownSettingsPath:
            this.ownSettings?.path ?? `${this.app.vault.configDir}/plugins/abele/data.json`,
          assertHeld: () => fence.assertReady(),
          publicationChanged: () => {
            if (runtime) this.progressChanged(record.id, runtime.statusWithQuiet())
          },
          changed: (status, report) => {
            if (report) {
              ordinary.completeInitialExchange()
              own.settle()
              if (!this.ui.registry.hasRecord((one) => one.id === record.id && one.paused))
                void offloads.bringTaken().catch((error: unknown) => {
                  console.debug('[abele-sync] background offload work stopped', error)
                })
            }
            this.progressChanged(record.id, status, report)
          },
          failed: (error) => {
            own.settle()
            this.failed(record.id, error)
          },
          covers: async (path) =>
            [...this.live].some(([id, one]) => id !== record.id && one.covers(path)),
        })
        const copies = await stage('Opening edit history', () =>
          registerConnectionEditCopies(
            factoryOf(this.deps),
            editCopiesOf(this.app.vault),
            record.id,
            JSON.stringify([record.address, record.spaceId, record.tokenId, record.ledgerId]),
            externalPlacement?.localState(state) ?? state,
            (path, size) => runtime.acceptsLocal(path, size),
            () => fence.assertReady()
          )
        )
        closeCopies = copies.close
        assertActive()
        this.live.set(record.id, runtime)
        const controls = { pause: runtime.pause.bind(runtime) }
        this.ui.startingRuntimes.set(record.id, controls)
        unbindStarting = () => {
          if (this.ui.startingRuntimes.get(record.id) === controls)
            this.ui.startingRuntimes.delete(record.id)
        }
        // Pause can arrive while start awaits, or while dependencies were opening.
        const saved = this.ui.effectiveRuntimePause(record.id)
        const paused = saved === undefined ? saved : saved || this.recovering.has(record.id)
        // Resume schedules an exchange, so use it only for a runtime constructed paused.
        if (paused !== undefined && (paused || current.paused)) await runtime.pause(paused)
        await stage('Starting file exchange', () => runtime.start())
        assertActive()
        if (this.ui.effectiveRuntimePause(record.id)) {
          await runtime.pause(true)
          assertActive()
        }
        unbindStarting()
        this.pending.delete(record.id)
        unbind = this.ui.bind(record.id, {
          vaultCheck: runtime.vaultCheckSource(),
          scanSnapshot: () => runtime.trace.snapshot(),
          assertCurrent: () => fence.assertReady(),
          sync: () => runtime.sync(),
          retryNotSynced: (paths) => runtime.retryNotSynced(paths),
          reconcile: () => runtime.reconcile(),
          restoreRoot: () => runtime.restoreRoot(),
          followRoot: () => runtime.followRoot(),
          followServerRoot: () => runtime.followServerRoot(),
          removeRetainedCopy: (id) => runtime.removeRetainedCopy(id),
          pause: (paused, options) => runtime.pause(paused, options),
          updateSelective: (selective) => runtime.updateSelective(selective),
          opened: (path) => runtime.opened(path),
          resolve: (id) => runtime.resolve(id),
          publishAttachment: (id) => runtime.publishAttachment(id),
          historyClient: runtime.historyClient(),
          acceptsLocal: (path, size) => runtime.acceptsLocal(path, size),
          localPath: (path) => runtime.localPath(path),
          entryFor: (path) => runtime.entryFor(path),
          heldDeletes: () => runtime.heldDeletes(),
          decideDeletes: (kind, ids) => runtime.decideDeletes(kind, ids),
          deferred: () => runtime.deferred(),
          applyDeferred: (ids) => runtime.applyDeferred(ids),
          keepLocal: (paths, ids) => runtime.keepLocal(paths, ids),
          apply: (candidate, assertAllowed) => runtime.apply(candidate, assertAllowed),
          disconnect: async () => {
            active = false
            offloads.stopReturning()
            fence?.release()
            await runtime.disconnect()
            this.live.delete(record.id)
            unbind?.()
            closeCopies?.()
            closeStore?.()
            offloads.close()
            this.offloadPorts.delete(record.id)
            this.refreshDestinations()
          },
        })
      }
      this.startupCancels.delete(record.id)
    }
    const retry: {
      timer?: number
      delay: number
      running: boolean
      resumeRequested: boolean
      kind?: typeof connectivity.kind
      unexpected: number
    } = { delay: 5000, running: false, resumeRequested: false, unexpected: 0 }
    let retired = false
    const clearRetry = () => {
      window.clearTimeout(retry.timer)
      retry.timer = undefined
      this.wakeStartupRetries.delete(record.id)
    }
    const eligible = () => {
      const current = this.ui.registry.records().find((one) => one.id === record.id)
      return (
        !retired &&
        !this.closed &&
        !this.drained.has(record.id) &&
        current?.ledgerId === record.ledgerId &&
        current.secretReference === record.secretReference &&
        this.key(current.secretReference) === credential &&
        !current.pending &&
        current.status !== 'needs-token' &&
        !current.state[STARTUP_STOP] &&
        !current.state[SERVER_DELETE] &&
        !current.state['abele-sync-token-state:scope-deleted'] &&
        this.ui.deviceScopes.runnable(record.id, true) &&
        !this.ui.itemSets.store.forRecord(record.id)?.item.detached
      )
    }
    const retryCancelled = Object.assign(new Error('Sync startup cancelled'), {
      code: 'startup-cancelled',
    })
    const paused = () =>
      this.ui.effectiveRuntimePause(record.id) !== false ||
      !this.ui.deviceScopes.runnable(record.id)
    const retryBlocked = () => paused() || this.ui.startupRetryBlocked(record.id)
    const retryInterrupted = (error: unknown) =>
      (error === retryCancelled || (error instanceof Error && error.cause === retryCancelled)) &&
      eligible()
    const assertRetry = () => {
      if (!eligible() || retryBlocked()) throw retryCancelled
    }
    const wake = () => {
      clearRetry()
      if (!eligible()) return
      if (retry.running) {
        if (!paused()) retry.resumeRequested = true
        this.wakeStartupRetries.set(record.id, wake)
        return
      }
      if (retryBlocked()) {
        scheduleRetry()
        return
      }
      retry.running = true
      const observedStart = starting
      this.wakeStartupRetries.set(record.id, wake)
      void this.ui
        .retryConnection(record.id, assertRetry)
        .catch((error: unknown) => {
          // A pause or departure during the barrier can leave the retry owed.
          if (retryInterrupted(error)) scheduleRetry()
          else if (starting === observedStart) clearRetry()
        })
        .finally(() => {
          retry.running = false
          if (retry.resumeRequested && this.wakeStartupRetries.has(record.id)) wake()
          retry.resumeRequested = false
        })
    }
    const scheduleRetry = () => {
      if (retry.timer !== undefined || !eligible()) return
      this.wakeStartupRetries.set(record.id, wake)
      if (paused()) return
      const delay = retry.unexpected >= 3 ? 60000 : retry.delay
      retry.timer = window.setTimeout(wake, delay)
      retry.delay = Math.min(60000, delay * 2)
    }
    const begin = (check?: () => void) => {
      // Retry callbacks can outlive a deletion timeout or wait across its durable marker.
      // Check at the actual start boundary, before replacing any owned runtime or fence.
      const state = this.ui.registry.records().find((one) => one.id === record.id)?.state
      const stop = state?.[STARTUP_STOP]
      if (typeof stop === 'string') throw new Error(stop)
      if (state?.[SERVER_DELETE] || state?.['abele-sync-token-state:scope-deleted'])
        throw new Error('Server deletion is awaiting confirmation; this connection cannot restart.')
      clearRetry()
      if (check) this.wakeStartupRetries.set(record.id, wake)
      autoCheck = check
      const priorFailure = this.ui.activity.value[record.id]?.failure
      connectivity = { retry: false, kind: 'network' }
      this.drained.delete(record.id)
      active = true
      fence = undefined
      stateHandle = undefined
      runtime = undefined
      closeStore = undefined
      closeCopies = undefined
      unbind = undefined
      unbindStarting = undefined
      startup = new AbortController()
      this.startupCancels.set(record.id, cancel)
      if (!check) {
        this.ui.registry.setStatus(record.id, 'joining')
        this.ui.publish(record.id, {
          inspection: { completed: 0, total: 0 },
          error: undefined,
          failure: undefined,
          unexpectedStartupResponse: undefined,
        })
      }
      draining = start()
        .then(() => {
          autoCheck = undefined
          clearRetry()
          retry.delay = 5000
          retry.kind = undefined
          retry.unexpected = 0
          if (check && this.ui.activity.value[record.id]?.failure === priorFailure)
            this.ui.publish(record.id, {
              error: undefined,
              failure: undefined,
              unexpectedStartupResponse: undefined,
            })
          else if (this.ui.activity.value[record.id]?.unexpectedStartupResponse)
            this.ui.publish(record.id, { unexpectedStartupResponse: undefined })
        })
        .catch(async (error) => {
          const cancelled = startup.signal.aborted
          const failure = cancelled ? startup.signal.reason : error
          const offline = !cancelled && connectivity.retry && eligible()
          const interrupted = retryInterrupted(failure)
          const previousKind = retry.kind
          const wasUnexpected = retry.unexpected >= 3
          if (offline) {
            retry.kind = connectivity.kind
            retry.unexpected = connectivity.kind === 'network' ? 0 : retry.unexpected + 1
          }
          if (!interrupted && (!offline || !check || previousKind !== retry.kind))
            this.failed(
              record.id,
              offline && !(failure instanceof EngineError && failure.code === 'offline')
                ? new EngineError(
                    'offline',
                    failure instanceof Error ? failure.message : String(failure),
                    failure
                  )
                : failure,
              offline,
              offline && retry.unexpected >= 3
            )
          else if (offline && wasUnexpected !== retry.unexpected >= 3)
            this.ui.publish(record.id, { unexpectedStartupResponse: retry.unexpected >= 3 })
          if (!offline && !interrupted) {
            clearRetry()
            retry.delay = 5000
            retry.kind = undefined
            retry.unexpected = 0
          }
          if (failure && typeof failure === 'object') this.reportedStartupFailures.add(failure)
          cancel()
          this.startupCancels.delete(record.id)
          await runtime?.disconnect()
          this.pending.delete(record.id)
          this.live.delete(record.id)
          this.refreshDestinations()
          unbind?.()
          closeCopies?.()
          closeStore?.()
          this.offloadPorts.get(record.id)?.close()
          this.offloadPorts.delete(record.id)
          if (offline || interrupted) scheduleRetry()
          throw failure
        })
      starting = draining
      return starting
    }
    this.retries.set(record.id, async (assertCurrent, prepareStart) => {
      assertCurrent()
      const observedStart = starting
      // Sync now joins a startup already waiting for the host index. That wait
      // can outlast the bounded retry stage without indicating a sync failure.
      if (this.startupCancels.has(record.id)) {
        await draining?.catch(() => {})
        assertCurrent()
        if (this.closed) return
      }
      if (this.ui.runtimes.has(record.id)) return
      this.ui.startupStage(record.id, 'Waiting to retry sync')
      if (assertCurrent !== assertRetry)
        this.ui.publish(record.id, { error: undefined, failure: undefined })
      let barrierError: unknown
      try {
        await connectStage(
          'retry opening sync',
          'Could not finish starting sync. Try Sync now again.',
          async (assertRetry) => {
            await draining?.catch(() => {})
            try {
              await beforeOpening.ready
            } catch (error) {
              assertRetry()
              barrierError = error
              throw error
            }
            assertRetry()
          }
        )
        this.ui.finishStartup(record.id, 'complete')
      } catch (error) {
        const failure = barrierError ?? error
        this.failed(record.id, failure)
        throw failure
      }
      assertCurrent()
      if (this.closed) return
      // A Sync now pressed during startup joins that attempt; it must not replace the
      // runtime that finished while we awaited draining and its recovery barrier.
      if (this.ui.runtimes.has(record.id)) return
      if (this.startupCancels.has(record.id)) {
        await draining
        assertCurrent()
        return
      }
      // A manual retry that completed during this wait owns its result, including a refusal.
      if (assertCurrent === assertRetry && starting !== observedStart) return
      prepareStart?.()
      await begin(assertCurrent === assertRetry ? assertRetry : undefined)
    })
    return {
      start: begin,
      invalidate: () => {
        retired = true
        clearRetry()
        cancel()
        this.startupCancels.delete(record.id)
        this.retries.delete(record.id)
      },
      close: async () => {
        this.ui.cancelProgress(record.id)
        await starting?.catch(() => {})
        await draining?.catch(() => {})
        await opening?.catch(() => {})
        await runtime?.close()
        this.progressStates.delete(record.id)
        this.pending.delete(record.id)
        this.live.delete(record.id)
        this.refreshDestinations()
        unbind?.()
        closeCopies?.()
        closeStore?.()
        this.offloadPorts.get(record.id)?.close()
        this.offloadPorts.delete(record.id)
        fence?.release()
      },
    }
  }
  private refreshDestinations(): void {
    this.peerRecords = this.ui.registry.records()
    editCopiesOf(this.app.vault).expect([...this.pending, ...this.live.keys()])
  }
  evict(id: string, path: string) {
    if (this.devicePins().some((pin) => caseKey(pin) === caseKey(path)))
      return Promise.resolve({ status: 'pinned' as const, reclaimedBytes: 0 })
    const port = this.offloadPorts.get(id)
    if (!port) throw new Error('Connection is unavailable')
    return port.evict(path)
  }
  private offloadPort(path: string, connection?: string) {
    const candidates = [...this.offloadPorts].filter(
      ([id, port]) => (!connection || id === connection) && port.includes(path)
    )
    // Prefer the narrowest live scope. Each port still verifies its own retained identity
    // and authority; a refusal never retries deletion through another connection.
    candidates.sort(([a], [b]) => {
      const depth = (id: string) =>
        this.ui.registry.records().find((row) => row.id === id)?.scope?.path.length ?? 0
      return depth(b) - depth(a) || a.localeCompare(b)
    })
    const selected = candidates[0]
    if (!selected) throw new Error('No available connection holds this file')
    return selected[1]
  }
  actions(connection?: string): ExternalFileActions {
    const selected = new Map<string, Awaited<ReturnType<typeof tokenOffloadConnection>>>()
    const portFor = (path: string) => {
      let port = selected.get(path)
      if (!port) selected.set(path, (port = this.offloadPort(path, connection)))
      return port
    }
    return new ExternalFileActions({
      inspect: async (path) => {
        const chosen = portFor(path)
        const result = await chosen.inspect(path)
        if (this.devicePins().some((pin) => caseKey(pin) === caseKey(path))) result.pinned = true
        for (const port of this.offloadPorts.values())
          if (port !== chosen && port.includes(path) && (await port.pinned(path)))
            result.pinned = true
        for (const activity of Object.values(this.ui.activity.value))
          if (activity.refused?.some((item) => item.path === path)) result.blocked = 'refused'
        this.app.workspace.iterateAllLeaves((leaf) => {
          const view = leaf.view as typeof leaf.view & { file?: { path: string } }
          if (view.file?.path === path || view.getState?.()?.file === path) result.blocked = 'busy'
        })
        return result
      },
      evict: (path, version) => portFor(path).evict(path, version),
    })
  }
  async pin(path: string, pinned: boolean): Promise<void> {
    if (pinned) this.saveDevicePins([...new Set([...this.devicePins(), path])])
    const ports = [...this.offloadPorts.values()].filter((port) => port.includes(path))
    if (!ports.length) throw new Error('No available connection holds this file')
    for (const port of ports) {
      const result = await port.setPinned(path, pinned)
      if (result.status !== 'complete') throw new Error(result.status)
    }
    if (!pinned)
      this.saveDevicePins(this.devicePins().filter((pin) => caseKey(pin) !== caseKey(path)))
  }
  private devicePins(): string[] {
    return devicePins(this.app)
  }
  private saveDevicePins(paths: string[]): void {
    this.app.saveLocalStorage('abele-external-pins-v1', paths)
    if (JSON.stringify(this.devicePins()) !== JSON.stringify(paths))
      throw new Error('Device pin preference was not saved')
  }
  async hydrate(path: string): Promise<void> {
    const manager = tokenOffloadsOf(this.app.vault, pathCoordinatorOf(this.app.vault))
    const original = manager.originalPath(path)
    if (original === path && path.endsWith('.abele-ref')) throw new Error('unavailable')
    const placed = await manager.prepare([original])
    for (const now of placed.length ? placed : [original])
      if (!(await vaultDisk(this.app.vault).exists(now))) throw new Error('unavailable')
  }
  private refreshNotSynced(id: string, runtime: TokenEngineRuntime): void {
    if (this.notSyncedReads.has(id)) return
    if (runtime.notSyncedDirty) this.ui.publish(id, { notSyncedLoading: true })
    let failed = false
    const current = () =>
      !this.closed &&
      this.live.get(id) === runtime &&
      this.ui.registry.records().some((row) => row.id === id)
    const read: Promise<void> = runtime
      .notSynced()
      .then((rows) => {
        if (current())
          this.ui.publish(id, { notSynced: rows, notSyncedError: false, notSyncedLoading: false })
      })
      .catch((error) => {
        failed = true
        console.debug('[abele-sync] cannot read files held from sync', error)
        if (current())
          this.ui.publish(id, {
            notSynced: undefined,
            notSyncedError: true,
            notSyncedLoading: false,
          })
      })
      .then(() => {
        if (this.notSyncedReads.get(id) !== read) return
        this.notSyncedReads.delete(id)
        const next = this.live.get(id)
        if (!this.closed && next && (next !== runtime || (!failed && runtime.notSyncedDirty)))
          this.refreshNotSynced(id, next)
      })
    this.notSyncedReads.set(id, read)
  }
  private progressChanged(id: string, status: EngineStatus, report?: SyncReport): void {
    if (this.closed) return
    const previous = this.progressStates.get(id)
    this.progressStates.set(id, status.state)
    const runtime = this.live.get(id)
    const publish = () => {
      if (this.live.get(id) !== runtime) return
      void this.changed(id, status, report).catch((error) => {
        if (this.live.get(id) === runtime) this.failed(id, error)
      })
    }
    if (!report && status.state === 'syncing' && previous === 'syncing')
      this.ui.queueProgress(id, publish)
    else {
      // Completion reports must all be noticed; pause/error/idle supersede old ticks.
      this.ui.cancelProgress(id, 'engine')
      publish()
    }
  }
  private async changed(id: string, status: EngineStatus, report?: SyncReport): Promise<void> {
    if (this.closed) return
    const record = this.ui.registry.records().find((one) => one.id === id)
    if (!record) return
    if (report) void this.ui.settleLateDeletions()
    if (report)
      void this.ui.itemSets
        .refreshAll((id) => this.live.has(id))
        .then((changed) => {
          if (changed && !this.closed) this.start()
        })
    tokenOffloadsOf(this.app.vault, pathCoordinatorOf(this.app.vault)).changed()
    if (record.rootIssue) return
    if (record.state['abele-sync-token-state:scope-deleted']) return
    if (record.state[SERVER_DELETE]) return
    const epoch = (this.activityEpoch.get(id) ?? 0) + 1
    this.activityEpoch.set(id, epoch)
    const reportEpoch = (this.activityReports.get(id) ?? 0) + (report ? 1 : 0)
    this.activityReports.set(id, reportEpoch)
    const runtime = this.live.get(id)
    const failureReason = this.ui.activity.value[id]?.error ?? connectionError({ code: 'offline' })
    if (record.status !== 'needs-token' && record.status !== status.state)
      this.ui.registry.setStatus(id, status.state)
    const activity: Parameters<TokenUi['publish']>[1] = {
      ...(status.state === 'syncing' ? {} : { total: undefined }),
      pending: Math.max(status.pending, status.waiting ?? 0),
      waiting: status.waiting ?? 0,
      waitingFiles: status.waitingFiles ?? [],
      heldDeletes: status.heldDeletes ?? 0,
      deferred: status.deferred ?? 0,
      reconciliation: status.reconciliation,
    }
    const classification = this.offloadPorts.get(id)?.classification()
    if (classification) activity.classification = classification
    if (runtime) this.refreshNotSynced(id, runtime)
    let unsent: Awaited<ReturnType<TokenEngineRuntime['pendingLocalDetails']>> | undefined
    if (status.state === 'offline') {
      try {
        unsent = await runtime?.pendingLocalDetails()
      } catch (error) {
        // An offline inventory may outlive a retry or host rebuild. Its failure
        // belongs to that observation, never the replacement connection/pass.
        if (this.closed || this.live.get(id) !== runtime || this.activityEpoch.get(id) !== epoch)
          return
        throw error
      }
    }
    if (unsent) activity.pending = unsent.count
    const publications = this.live.get(id)?.publications() ?? []
    activity.pending = (activity.pending ?? 0) + publications.length
    activity.refused = [
      ...Array.from(runtime?.pushRefusalRows?.() ?? [], (one) => ({
        path: one.path,
        reason:
          connectionError({ code: one.code }) +
          (one.size === undefined ? '' : ` (${one.size} B / ${one.limit ?? '?'} B)`),
        ...(waitingCode(one.code) ? { waiting: true } : {}),
      })),
      ...publications.map((one) => ({
        path: one.path,
        reason: one.reason,
        ...(waitingReason(one.reason) ? { waiting: true } : {}),
      })),
      ...(status.waitingFiles ?? []).map((one) => {
        const code = ErrorCodeSchema.safeParse(one.reason.split(':', 1)[0])
        return {
          path: one.path,
          reason:
            one.phase === 'push' && !one.local && code.success
              ? connectionError({ code: code.data })
              : one.reason,
          ...(!one.local && waitingReason(one.reason) ? { waiting: true } : {}),
        }
      }),
    ]
    // Starting another attempt is not evidence that previously unsent bytes arrived.
    if (status.state === 'syncing' && !report) {
      const previous = this.ui.activity.value[id]?.refused ?? []
      const paths = new Set(activity.refused.map((one) => one.path))
      const budget = new SyncTaskBudget()
      for (const one of previous) {
        // Preserve duplicate retained evidence just as the previous filter did.
        if (!paths.has(one.path)) activity.refused.push(one)
        const pause = budget.metadataRow()
        if (pause !== undefined) await pause
      }
      activity.pending = Math.max(activity.pending, this.ui.activity.value[id]?.pending ?? 0)
    }
    if (unsent)
      activity.refused.push(
        ...unsent.paths.map((path) => ({
          path,
          reason: failureReason,
          waiting: true,
        }))
      )
    if (status.lastSyncAt) activity.lastSync = Date.parse(status.lastSyncAt)
    if (report) {
      activity.error = undefined
      activity.startup = undefined
      activity.completed = report.pull.applied + (report.secondPull?.applied ?? 0)
      if (status.state === 'syncing') {
        activity.total = activity.completed + status.pending
      }
      // A completion is an event, not a replaceable status snapshot. Directory,
      // retry and publication status updates may overtake the awaited path lookups.
      await TokenSettingsPort.forConnection(this.ui, id, this.app).noticed(
        runtime?.statusWithQuiet() ?? status,
        report
      )
      const results = report.push.committed?.results ?? []
      const refused = await Promise.all(
        report.push.rejected.map(async (one) => ({
          path:
            one.path ??
            ('path' in one.op
              ? one.op.path
              : 'to_path' in one.op
                ? one.op.to_path
                : ((await this.live
                    .get(id)
                    ?.pathFor(one.op.file_id)
                    .catch((): null => null)) ?? 'A file')),
          reason:
            connectionError({ code: one.code }) +
            (one.size === undefined ? '' : ` (${one.size} B / ${one.limit ?? '?'} B)`),
          ...(waitingCode(one.code) ? { waiting: true } : {}),
        }))
      )
      const replaced = new Set(refused.map((one) => one.path))
      activity.refused = [...activity.refused.filter((one) => !replaced.has(one.path)), ...refused]
      const copies = results.flatMap((one) =>
        one.status === 'conflict' ? [one.conflict_path] : []
      )
      // A copy stays listed until its file is gone: the next run says nothing of older ones.
      const earlier = await Promise.all(
        (this.ui.activity.value[id]?.conflicts ?? []).map(async (path) =>
          (await this.stillHere(path)) ? [path] : []
        )
      )
      activity.conflicts = [...new Set([...earlier.flat(), ...copies])]
    }
    // Collision evidence survives status-only notifications until the next scan.
    const collisions = report?.collisions ?? runtime?.pathCollisions ?? []
    const points = (path: string) =>
      Array.from(path)
        .map((char) => 'U+' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'))
        .join(' ')
    for (const collision of collisions) {
      const kind =
        collision.path.normalize('NFC') === collision.with.normalize('NFC')
          ? 'Normalization'
          : 'Case'
      const reason = `${kind} collision: ${collision.path} (${points(collision.path)}); ${collision.with} (${points(collision.with)})`
      if (!activity.refused.some((row) => row.path === collision.path && row.reason === reason))
        activity.refused.push({ path: collision.path, reason })
    }
    if (status.state === 'syncing' && !report)
      activity.pending = Math.max(activity.pending, collisions.length)
    else activity.pending += collisions.length
    if (activity.total !== undefined) activity.total += collisions.length
    if (this.activityEpoch.get(id) !== epoch) {
      if (
        report &&
        runtime &&
        !this.closed &&
        this.live.get(id) === runtime &&
        this.activityReports.get(id) === reportEpoch &&
        this.ui.registry.records().some((one) => one.id === id)
      ) {
        const current = this.ui.activity.value[id]
        const refused = [...(current?.refused ?? [])]
        const paths = new Set(refused.map((one) => one.path))
        for (const item of activity.refused) {
          if (!paths.has(item.path)) {
            paths.add(item.path)
            refused.push(item)
          }
        }
        this.ui.publish(id, {
          completed: activity.completed,
          pending: Math.max(current?.pending ?? 0, report.collisions.length),
          total:
            runtime.engine.status.state === 'syncing'
              ? (activity.completed ?? 0) +
                Math.max(current?.pending ?? 0, report.collisions.length)
              : undefined,
          conflicts: activity.conflicts,
          refused,
          ...(activity.lastSync === undefined ? {} : { lastSync: activity.lastSync }),
          ...(runtime.engine.status.state === 'idle' &&
          runtime.engine.status.lastSyncAt === status.lastSyncAt
            ? { error: undefined, startup: undefined }
            : {}),
        })
      }
      // A slow pending scan may finish during the next attempt. Keep its evidence,
      // but never replace a later successful report or a replacement runtime.
      if (
        unsent &&
        !this.closed &&
        this.live.get(id) === runtime &&
        this.activityReports.get(id) === reportEpoch &&
        this.ui.registry.records().some((one) => one.id === id)
      ) {
        const current = this.ui.activity.value[id]
        const refused = [...(current?.refused ?? [])]
        const paths = new Set(refused.map((one) => one.path))
        for (const path of unsent.paths) {
          if (!paths.has(path)) {
            paths.add(path)
            refused.push({ path, reason: failureReason, waiting: true })
          }
        }
        this.ui.publish(id, { refused, pending: Math.max(current?.pending ?? 0, unsent.count) })
      }
      return
    }
    if (!this.closed && this.ui.registry.records().some((one) => one.id === id))
      this.ui.publish(id, activity, status.state !== 'syncing')
    if (!report && !this.closed && this.ui.registry.records().some((one) => one.id === id))
      await TokenSettingsPort.forConnection(this.ui, id, this.app).noticed(status, report)
  }
  /** Obsidian's index answers for a note; a config file, or one just written, is looked up. */
  private async stillHere(path: string): Promise<boolean> {
    if (this.app.vault.getAbstractFileByPath(path)) return true
    try {
      return (await vaultDisk(this.app.vault).stat(path)) !== null
    } catch (error) {
      console.debug('[abele-sync] a conflict copy could not be checked', error)
      return true
    }
  }
  /** Explicit reset/unload cancellation; does not forget records or bypass departure checks. */
  private async detachedCopies(
    id: string,
    remove: boolean
  ): Promise<{ files: number; edited: number; kept: number }> {
    const binding = this.ui.itemSets.store.forRecord(id)
    if (!binding?.item.detached) throw new Error('Only an item no longer shared may lose its copy')
    const record = this.ui.registry.records().find((one) => one.id === id)
    if (!record?.scope) throw new Error('Connection is unavailable')
    // Counting changes nothing, so files that are still only on the server do not matter yet.
    await this.ui.connectionChangeGuard(id, undefined, undefined, undefined, !remove)
    await this.engines.remove(id)
    let active = true
    const fence = new RuntimeFence(
      this.app,
      record.ledgerId,
      () => active && !!this.ui.itemSets.store.forRecord(id)?.item.detached
    )
    let store: IndexedDbStateStore | undefined
    try {
      store = await openTokenLedger(factoryOf(this.deps), this.ui.registry, record, () =>
        fence.assertOwned()
      )
      fence.activate()
      const raw = new ObsidianFileSystem(this.app, { runtimeFence: fence, journalOwner: id })
      const placement = localPlacementOf(record)
      const fs = placement?.fileSystem(raw) ?? raw
      const covered = (path: string) =>
        retainedCopyCovered(
          this.ui.registry.records(),
          this.live,
          id,
          placement?.toLocal(path) ?? path
        )
      const retained = new RetainedShareCopies(store)
      const copies = new Proxy(store, {
        get(target, key) {
          if (key === 'all')
            return async function* () {
              const seen = new Set<string>()
              for await (const entry of target.all()) {
                seen.add(entry.path)
                yield entry
              }
              for (const entry of await retained.read()) if (!seen.has(entry.path)) yield entry
            }
          if (key === 'delete')
            return async (path: string) => {
              for (const entry of await retained.read())
                if (entry.path === path) await retained.forget(entry.fileId)
              await target.delete(path)
            }
          const value = Reflect.get(target, key)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
      if (remove)
        await removeDetachedCopies({
          fs,
          state: copies,
          detached: () => !!this.ui.itemSets.store.forRecord(id)?.item.detached,
          covered,
          localPath: (path) => placement?.toLocal(path) ?? path,
          lease: (path, work) =>
            pathCoordinatorOf(this.app.vault).run([path], work, () => fence.assertReady()),
        })
      let files = 0,
        edited = 0,
        kept = 0
      for await (const entry of copies.all()) {
        if (!(await fs.stat(entry.path))) continue
        files++
        const fingerprint = await fingerprintFile(fs, entry.path, sha256)
        if (fingerprint.sha !== entry.sha || fingerprint.size !== entry.size) edited++
        else if (covered(entry.path)) kept++
      }
      return { files, edited, kept }
    } finally {
      store?.close()
      active = false
      fence.release()
    }
  }
  cancelStartup(): void {
    for (const cancel of this.startupCancels.values()) cancel()
  }
  close(flushUploads = true): Promise<void> {
    if (this.closing !== undefined) return this.closing
    const prior = pendingTeardown(this.app)
    this.drainingUploads = flushUploads
    this.closed = true
    for (const wake of this.wakeStartupRetries.values()) wake()
    // A hand-over download can own an engine queue needed by the upload flush.
    // Cancel it before joining the flush. Its ledger will retry it on restart.
    for (const port of this.offloadPorts.values()) port.stopReturning()
    this.progressStates.clear()
    this.ui.cancelProgress()
    this.stopBackgroundActivity()
    this.ui.itemSets.uninstall()
    if (externalActionsOf.get(this.app.vault) === this) externalActionsOf.delete(this.app.vault)
    this.cancelStartup()
    this.app.vault.offref(this.renameEvent)
    this.app.vault.offref(this.deleteEvent)
    this.ui.connectionsChanged = async () => {}
    this.ui.startupPauseChanged = () => {}
    this.ui.connectionForgotten = async () => {}
    // Reset cancels readers before draining; a fresh exchange could block the
    // cancellation it is waiting for. Ordinary unload retains its upload flush.
    this.closing = flushUploads
      ? this.flushUploads().finally(() => {
          this.drainingUploads = false
          return this.engines.close()
        })
      : this.engines.close()
    recordTeardown(this.app, Promise.all([prior, this.closing]))
    return this.closing
  }
}
