import { SizeRefusals } from './sizeRefusals'
import { HANDLED_MANIFEST_FILES, type HandledManifestPage } from './manifestDelivery'
import { ExternalRecoveryRequired } from './external/recovery'
import { runtimeVaultCheck } from './vaultCheckRuntime'
import { PreparedUploads, PREPARED_UPLOAD_LIFETIME } from './preparedUploads'
import { localOnlyJournalState } from './localOnlyJournal'
import { ProgressiveLocalScan } from './progressiveLocalScan'
import { discoveryPriorityOf } from './transferBudget'
import { SyncTaskBudget, waitForSyncRead, yieldSyncTask } from './syncTaskBudget'
import { gateMobileSource } from './mobileLargeFileGate'
import { FINGERPRINT_UPLOAD, PHONE_FALLBACK_BYTES } from './mobileWholeRead'
import { connectionPrivateRoot } from './connectionPaths'
import { engineRemovalFileSystem, removalRecoveryKey } from './privateRemovalFileSystem'
import { assertPhysicalPath } from './external/projection'
import { NotSyncedState, notSyncedMetadata } from './notSyncedState'
import { scopedFileSystem, FolderScopeError } from './scopedFileSystem'
import { withinSyncPath } from './scope'
import { LocalPaths } from '@abele/sync-sdk/core'
import { ServerFolderPaths } from './serverFolderPaths'
import { vaultRootFailure } from './vaultPathLinks'
import { sha256 } from './external/hash'
import { nativeSyncFailure } from './mobileTransport'
import {
  SyncEngine,
  SyncCancelled,
  V2EngineClient,
  selectiveDefaults,
  scan,
  isExcluded,
  applyStaged,
  ExpectedWrites,
  EngineError,
  fingerprintFile,
  downloadToStage,
  TransferBudget,
  receiveToStage,
  GENERATION_KEY,
  readReconciliation,
  fenceRestoredJournal,
  recoverPendingPullWrites,
  recoverRemovals,
  type FileSystem,
  type ChunkSource,
  type StateEntry,
  type StateStore,
  type EngineClient,
  type SyncReport,
  type EngineStatus,
  type SelectiveSettings,
  type PathMatcher,
  type PeerPublications,
} from '@abele/sync-sdk/core'
import { ExchangeTrace } from './exchangeTrace'
import { SyncActivityLog, appliedActivity, isSyncTriggerLine } from './activityLog'
import { connectStage, connectionError } from './tokenUi'
import {
  PathSchema,
  V2ManifestSchema,
  V2ChangesSchema,
  V2ConnectionSchema,
  ErrorCodeSchema,
  AbeleError,
  decodeAccessToken,
  normalisePath,
  validatePath,
  type V2ManifestItem,
  type V2Change,
  type V2Connection,
  type ChangeItem,
} from '@abele/sync-sdk/protocol'
import type { ConnectionRuntime } from './connectionEngines'
import type { TokenUiRuntime, DeviceReviews } from './tokenUi'
import type { ExecutableCandidate } from './executableReview'
import { executablePath, configurationPath, type ExecutablePaths } from './stagedPluginCode'
import type { ReviewSource } from './reviewState'
import { sourceIdentity } from './reviewState'
import type { ConsentTarget } from './attachmentConsent'
import { TokenActions } from './tokenActions'
import { TokenAssetOutbox, ASSET_IDENTITIES, assetIdentitiesSchema } from './tokenAssetOutbox'
import { PLACEMENT } from './pathCoordinator'
import { reviewFileSystem } from './reviewFileSystem'
import { TransferProgress, type TransferSnapshot } from './transferProgress'
import { RESTORE_HEADER, assertResponseGeneration, fenceHostGeneration } from './restoreFence'
import type { ScopeRootIssue } from './scopeRoot'
import { LocalFolderPlacement, LocalPlacementError } from './localFolderPlacement'
import { verifyFolderSet, type FolderEntries } from './verifyFolderSet'
import { tokenScope } from './v2/client'
import { RetainedShareCopies } from './retainedShareCopies'
import { boundedNativeRead } from './nativeReadDeadline'
import type { ConnectionItem } from './shareSets'
import { UploadQuietPeriod } from './uploadQuietPeriod'
import type { SyncStartupPhase } from './startupTimeline'
import type { ListedFile } from './external/takeOver'

export interface TokenEngineOptions {
  mobile?: boolean
  id: string
  encoded: string
  item?: string
  /** Persisted server selector; v2 token previews carry scope identities, not target IDs. */
  scope?: V2Connection['scope']
  localOnly?(path: string): boolean
  /** Whether any path is kept only on this device, so that most vaults look nothing up. */
  anyLocalOnly?(): boolean
  uploadAllowed?(path: string): boolean
  retainedChanged?(items: ConnectionItem[]): void
  fs: FileSystem
  indexWaitRunSignal?(signal?: AbortSignal): void
  state: StateStore
  peerPublications?(): PeerPublications | undefined
  prunePeerPublications?(commit: (work: () => Promise<void>) => Promise<void>): Promise<void>
  reviews: DeviceReviews
  fetch: typeof fetch
  startupMark?(phase: SyncStartupPhase): void
  transferBudget?: TransferBudget
  WebSocket?: typeof WebSocket
  paths?: ExecutablePaths
  ownSettingsPath?: string
  applied?(change: import('@abele/sync-sdk/core').AppliedChange): void
  /** `deleted`: files the server has just deleted, which nothing can bring back. */
  preparePlacement?(paths: readonly string[], deleted?: readonly string[]): Promise<void>
  /** Files an earlier connection left only on the server, where the server's answer names them. */
  takeOver?(
    listed: ReadonlyMap<string, ListedFile | null>,
    excluded: (path: string, size: number) => boolean
  ): Promise<void>
  /** An exchange is complete and the engine's queue is free. */
  exchanged?(): Promise<void>
  recoverPlacement?(): Promise<void>
  retirePlacement?(generation: string, archive: (value: unknown) => Promise<void>): Promise<void>
  fencePlacement?(head: number): Promise<void>
  engineClient?(client: EngineClient): EngineClient
  engineState?: StateStore
  publicationChanged?(): void
  /** What interrupted downloads left behind; `settle` runs while nothing is being received. */
  abandonedReceipts?: { any(): Promise<boolean>; settle(): Promise<void> }
  scopeInput?(
    selective: SelectiveSettings
  ): Promise<{ key: string; ignore: PathMatcher; localCandidates?: readonly string[] }>
  paused?: boolean
  /** Wait for already-issued namespace barriers, including yielded ancestor chains. */
  settleDurability?(): Promise<void>
  serverRoot?: string
  serverRootChanged?(path: string): void
  rootIssue?: ScopeRootIssue
  rootChanged?(issue: ScopeRootIssue | undefined): void
  localRoot?: string
  scopePlacement?: { server: string; local: string }
  followRecoveredRoot?(from: string, to: string): void | Promise<void>
  localRootChanged?(path: string): void
  verifyRootFileSystem?(path: string): FileSystem
  inspectRoot?(path: string): Promise<FolderEntries>
  watchRoot?(notice: (issue: ScopeRootIssue) => void): () => void
  rootExists?(): Promise<boolean>
  selective?: SelectiveSettings
  fallbackMs?: number
  assertHeld?(): void
  changed(status: EngineStatus, report?: SyncReport): void
  comparing?(progress?: { completed: number; total: number }): void
  pulling?(progress?: { stage: string; completed: number; total: number }): void
  progress?(progress?: TransferSnapshot): void
  event?(text: string): void
  failed(error: unknown): void
  covers(path: string): Promise<boolean>
  /** Server/ledger-named group candidates, before host representation inspection. */
  discoveryCandidates?(paths: readonly string[]): void
  discoveryLocalCandidates?(paths: readonly string[]): void
  discoveryScope?(scope: V2Connection['scope']): void
  expectedSource?: ReviewSource
  localFiles?: {
    note(path: string): Promise<{ id: string; targets: ConsentTarget[] } | null>
    resolve(id: string): ConsentTarget | null
  }
}
// Match the pusher's definitive per-file refusal/retry boundary. Access denial,
// pacing and transient server failures must still stop speculative preparation.
function earlyUploadRefusal(error: unknown): error is AbeleError {
  return (
    error instanceof AbeleError &&
    error.status >= 400 &&
    error.status < 500 &&
    !['rate_limited', 'unauthorized', 'forbidden'].includes(error.code)
  )
}

// Only call at the local source port: the pusher retries these filesystem
// failures per file, but the same codes from storage/transport must propagate.
function earlySourceRefusal(error: unknown): boolean {
  if (error instanceof AbeleError && error.code === 'forbidden') return true
  let cause = error
  for (let depth = 0; cause && depth < 8; depth++) {
    const failure = cause as { code?: string; cause?: unknown }
    if (
      ['EIO', 'EACCES', 'EPERM', 'ENOSPC', 'EROFS', 'EBUSY', 'ETXTBSY'].includes(failure.code ?? '')
    )
      return true
    cause = failure.cause
  }
  return false
}

/** Host wiring around the retained engine. All exchange and journaling belongs to core. */
export class TokenEngineRuntime
  implements ConnectionRuntime, Omit<TokenUiRuntime, 'historyClient'>
{
  pathCollisions: SyncReport['collisions'] = []
  readonly pushRefusals = new Map<string, SyncReport['push']['rejected'][number]>()
  pushRefusalRows(): SyncReport['push']['rejected'] {
    const rows = [...this.pushRefusals.values()]
    return this.placement?.localMetadata(rows) ?? rows
  }
  private readonly sizeRefusals: SizeRefusals
  private async recordNotSyncedRefusal(
    row: SyncReport['push']['rejected'][number],
    state?: StateStore
  ): Promise<void> {
    if (row.path === undefined) return
    await this.sizeRefusals.record(row, state ?? this.options.engineState ?? this.options.state)
    const size = row.size ?? ('size' in row.op ? row.op.size : undefined)
    const limit = row.limit ?? this.authority?.limits.max_file_bytes
    const bounds =
      row.code === 'too_large' && limit !== undefined ? ` (${size ?? '?'} B / ${limit} B)` : ''
    const expected =
      'sha' in row.op &&
      typeof row.op.sha === 'string' &&
      'size' in row.op &&
      typeof row.op.size === 'number' &&
      'mtime' in row.op &&
      typeof row.op.mtime === 'number'
        ? { sha: row.op.sha, size: row.op.size, mtime: row.op.mtime }
        : undefined
    return this.notSyncedState.recordRefusal(
      row.path,
      `${row.code}: ${row.message}${bounds}`,
      expected,
      state
    )
  }
  readonly trace = new ExchangeTrace()
  private readonly notSyncedState: NotSyncedState
  private notSyncedLocal?: {
    source: import('./notSynced').NotSyncedItem[]
    root: string
    rows: import('./notSynced').NotSyncedItem[]
  }
  get notSyncedDirty(): boolean {
    return this.notSyncedState.dirty
  }
  async notSynced() {
    const rows = await this.notSyncedState.snapshot()
    const root = `${this.placement?.local ?? ''}/${this.placement?.server ?? ''}`
    if (this.notSyncedLocal?.source === rows && this.notSyncedLocal.root === root)
      return this.notSyncedLocal.rows
    const included = rows.filter(
      (row) =>
        !this.outsideScope(row.path) &&
        !this.options.localOnly?.(row.path) &&
        this.client.includes(row.path) &&
        !this.ignore?.ignores(this.placement?.toLocal(row.path) ?? row.path) &&
        !this.selectiveExcluded(row.path, 0)
    )
    const local = this.placement?.localMetadata(included) ?? included
    this.notSyncedLocal = { source: rows, root, rows: local }
    return local
  }
  async retryNotSynced(paths: readonly string[]): Promise<void> {
    this.assertHeld()
    await this.engine.retryPaths(
      paths.map((path) => this.placement?.toServer(path, 'TokenEngineRuntime') ?? path)
    )
  }
  private readonly quiet: UploadQuietPeriod
  private notifyLocal: ((paths: string[]) => void) | undefined
  private readonly incomingQuietConflicts = new Set<string>()
  /** Pacing is pending work, rather than a file failure requiring user action. */
  statusWithQuiet(status: EngineStatus = this.engine.status): EngineStatus {
    const waitingFiles = status.waitingFiles?.filter(
      (row) => !UploadQuietPeriod.isQuiet({ code: 'rate_limited', message: row.reason })
    )
    return {
      ...status,
      ...(status.state === 'idle' && this.localContentScan.pending
        ? { state: 'syncing' as const }
        : {}),
      ...(this.fatalFailure !== undefined && !this.userPaused
        ? { state: 'error' as const, lastError: connectionError(this.fatalFailure) }
        : {}),
      ...(this.pausePending
        ? { state: 'syncing' as const }
        : this.pauseFailure !== undefined
          ? {
              state: 'offline' as const,
              lastError:
                this.pauseFailure instanceof Error
                  ? this.pauseFailure.message
                  : connectionError(this.pauseFailure),
            }
          : {}),
      pending: Math.max(status.pending, this.quiet.pending, this.localContentScan.deferredCount),
      ...(waitingFiles ? { waitingFiles, waiting: waitingFiles.length } : {}),
    }
  }
  /** Hashes whose bytes this server holds: own uploads and fully verified received versions.
   * Only lets a matching local receipt stand in for rereading a large file. */
  private readonly wholeReadUploads = new Set<string>()
  /** Own uploads no commit has used yet. A scoped server admits a new sha only against this
   * principal's own upload and spends it on commit, so only these may skip the blob upload. */
  private readonly uploadPayloadStarted = new Map<string, number>()
  private readonly uploadEntitlements = new Map<string, { at: number; context: string }>()
  private readonly uploadFingerprints = new Map<
    string,
    { signal: AbortSignal; run: number; work: Promise<unknown> }
  >()
  private readonly largeUploadPaths = new Set<string>()
  readonly engine: SyncEngine
  readonly client: V2EngineClient
  private check?: ReturnType<typeof runtimeVaultCheck>
  vaultCheckSource() {
    return (this.check ??= runtimeVaultCheck({
      fs: this.localFs,
      encoded: this.options.encoded,
      item: this.options.item,
      fetch: (input, init) => {
        this.assertHeld()
        return this.options.fetch(input, init)
      },
      localPath: (path) => this.localPath(this.serverPaths?.map({ path }, true).path ?? path),
      excluded: (path, size) => !this.acceptsLocal(path, size),
      exclusionFact: (path) =>
        !this.selective.audio && /\.(mp3|wav|m4a|3gp|flac|ogg|oga|opus)$/i.test(path)
          ? 'audio'
          : 'rule',
      entry: (path) => this.entryFor(path),
      pending: async (path, sha) => {
        const entry = await this.entryFor(path)
        if (entry && entry.sha !== sha) return true
        const journal = await (this.options.engineState ?? this.options.state).getJournal()
        const wirePath = this.placement?.toServer(path, 'vault check') ?? path
        return (
          journal?.ops.some(
            (op) => 'path' in op && op.path === wirePath && 'sha' in op && op.sha === sha
          ) ?? false
        )
      },
      send: async (path) => {
        const stat = await this.localFs.stat(path)
        if (!stat || !this.acceptsLocal(path, stat.size))
          throw new Error('File is no longer in scope')
        await this.retryNotSynced([path])
        await this.sync()
      },
    }))
  }
  readonly actions: TokenActions
  private readonly outbox: TokenAssetOutbox
  private readonly transferBudget: TransferBudget
  private readonly discoveryPriority: ReturnType<typeof discoveryPriorityOf>
  private activePlacements = 0
  private updateDiscoveryPriority(): void {
    this.discoveryPriority?.set(
      this,
      this.activePlacements > 0 ||
        (this.active &&
          this.engine?.status.state === 'syncing' &&
          this.progress.stage === 'Downloading' &&
          !this.progress.settled)
    )
  }
  private active = true
  private startupReconciliationStarted = false
  private startupReportComplete = false
  private startupIdlePublished = false
  private startupIdleTimer: number | undefined
  private startupIdleGeneration = 0
  private startupLastActivityAt = Date.now()
  private cancelStartupIdle(activity = false): void {
    if (activity) this.startupLastActivityAt = Date.now()
    this.startupIdleGeneration++
    window.clearTimeout(this.startupIdleTimer)
    this.startupIdleTimer = undefined
  }
  private scheduleStartupIdle(): void {
    if (!this.options.startupMark || this.startupIdlePublished) return
    this.cancelStartupIdle()
    const generation = this.startupIdleGeneration
    const check = () => {
      if (!this.active || generation !== this.startupIdleGeneration) return
      if (this.engine.status.state !== 'idle') return
      if (!this.startupReportComplete) return
      if (this.localContentScan.pending) return
      // A held deletion is a pending decision, even when the exchange itself is quiet.
      if ((this.engine.status.heldDeletes ?? 0) > 0) return
      if (this.quiet.pending) {
        this.startupIdleTimer = window.setTimeout(check, 500)
        return
      }
      this.startupIdleTimer = undefined
      this.startupIdlePublished = true
      this.options.startupMark?.('reconcile:cycle:end')
      this.options.startupMark?.('idle')
    }
    // The host batches vault events for 300 ms. A long completed cycle has already
    // outlasted that window; only recent activity needs more time to go quiet.
    const remaining = Math.max(0, 500 - (Date.now() - this.startupLastActivityAt))
    if (remaining === 0) check()
    else this.startupIdleTimer = window.setTimeout(check, remaining)
  }
  private serverAvailable = true
  private rootIssue: ScopeRootIssue | undefined
  private unroot: (() => void) | undefined
  private rootControl = false
  private readonly requests = new AbortController()
  private readonly readRequests = new Set<AbortController>()
  private reviewYield = 0
  // Counts installations that stopped a run, so a caller can tell its run was yielded.
  private reviewInterruptions = 0
  private reviewApplications = Promise.resolve()
  private readonly reviewYielded = new EngineError(
    'offline',
    'Sync yielded for approved installation'
  )
  private readonly transportObservers = new Set<
    (path: string, active: boolean, successful?: boolean, rangeOffset?: number) => void
  >()
  observeTransport(
    listener: (path: string, active: boolean, successful?: boolean, rangeOffset?: number) => void
  ): () => void {
    if (!this.active) return () => {}
    this.transportObservers.add(listener)
    return () => {
      this.transportObservers.delete(listener)
    }
  }
  private observeRequest(
    path: string,
    active: boolean,
    successful?: boolean,
    rangeOffset?: number
  ): void {
    for (const listener of this.transportObservers) {
      try {
        listener(path, active, successful, rangeOffset)
      } catch {
        /* Diagnostics cannot affect an exchange. */
      }
    }
  }
  private permitted = true
  private generation: string | null = null
  private readyToPublish = false
  private acceptHandshake = false
  private ignore: PathMatcher | null = null
  private ignoreMemoRules: PathMatcher | null = null
  private readonly ignoreResults = new Map<string, boolean>()
  private authority: V2Connection | null = null
  private readonly compared = new Set<string>()
  private readonly comparisonBudget = new SyncTaskBudget()
  private inventoryTotal = 0
  private comparisonPublished = 0
  private comparisonRun = 0
  private comparisonCancellation = new AbortController()
  private indexWaitCancellation = new AbortController()
  indexWaitSignal(): AbortSignal {
    return this.indexWaitCancellation.signal
  }
  private renewIndexWait(): void {
    if (this.indexWaitCancellation.signal.aborted)
      this.indexWaitCancellation = new AbortController()
  }
  private held = new Set<string>()
  private readonly manifestIds = new Set<string>()
  // Only the current wire page: reviewed files and directories have separate delivery paths.
  private readonly manifestDeliveries = new Map<string, { path: string; versionId: string }>()
  private manifestDeliveryPage?: { next: string | null; cursor: number }
  private verifyManifestDelivery(
    page: Awaited<ReturnType<EngineClient['manifest']>>,
    client: EngineClient
  ): void {
    const wirePage = this.manifestDeliveryPage
    if (!wirePage || page.next !== wirePage.next || page.head_seq !== wirePage.cursor)
      throw new EngineError(
        'protocol',
        'The server inventory checkpoint was not completely delivered; sync stopped'
      )
    const delivered = new Map(
      [...page.items, ...((page as HandledManifestPage)[HANDLED_MANIFEST_FILES] ?? [])].map(
        (item) => [item.file_id, item.version_id]
      )
    )
    for (const [id, { path, versionId }] of this.manifestDeliveries)
      if (delivered.get(id) !== versionId && client.includes?.(path) !== false) {
        console.debug('[abele-sync] manifest file missing from engine delivery', path)
        throw new EngineError(
          'protocol',
          'The server inventory was not completely delivered; sync stopped'
        )
      }
    this.manifestDeliveries.clear()
    this.manifestDeliveryPage = undefined
  }
  private readonly groupCandidates = new Set<string>()
  private localCandidates = new Set<string>()
  private readonly assetPaths = new Map<string, string>()
  private pulling = false
  private readonly pullPaths = new Set<string>()
  private readonly pulledPaths = new Set<string>()
  private readonly progress: TransferProgress
  private readonly uploadProgress: TransferProgress
  private activeUploads = 0
  private journalActive = false
  private readonly preparedUploads: PreparedUploads
  private prepareScanUpload!: (
    path: string,
    identity: { sha: string; size: number },
    signal?: AbortSignal
  ) => Promise<void>
  private readonly scanUploads = new Set<Promise<void>>()
  private readonly scanUploadHashes = new Map<string, Promise<void>>()
  private resumePendingUploads: (() => Promise<void>) | undefined
  private scanUploadFailure: unknown
  private scanUploadPrimed = false
  private readonly sentUploadHashes = new Set<string>()
  private readonly folderProgress: TransferProgress
  private readonly pendingFolders = new Set<string>()
  private readonly clearActivity: () => void
  private preparingFolders(paths: string[]): void {
    paths = paths.filter(
      (path) =>
        this.client.includes(path) &&
        !this.ignore?.ignores(path + '/') &&
        !this.selective.excludedFolders.some(
          (folder) => path === folder || path.startsWith(folder + '/')
        )
    )
    if (!paths.length) return
    this.pendingFolders.clear()
    this.folderProgress.begin('Preparing folders', false)
    for (const path of paths) {
      this.pendingFolders.add(path)
      this.folderProgress.add(path, 0)
    }
    this.folderProgress.inventoryComplete()
  }
  private folderPrepared(path: string): void {
    if (!this.pendingFolders.delete(path)) return
    this.folderProgress.done(path)
    if (!this.pendingFolders.size) {
      this.folderProgress.clear()
      this.progress.refresh()
    }
  }
  /** A consumed page may retain or exclude a directory without calling mkdir. */
  private finishFolderPreparation(): void {
    if (!this.pendingFolders.size) return
    this.pendingFolders.clear()
    this.folderProgress.clear()
    this.progress.refresh()
  }
  private readonly incomingNames = new Map<string, string>()
  private readonly receivedPaths = new Set<string>()
  private readonly uploadNames = new Map<string, string>()
  private pullProgress(stage = 'Receiving files'): void {
    if (this.pulling)
      this.options.pulling?.({
        stage,
        completed: this.pulledPaths.size,
        total: this.pullPaths.size,
      })
  }
  private pulled(path: string): void {
    const received = this.receivedPaths.has(path)
    if (!received) this.progress.reused(path)
    this.progress.done(path)
    if (this.pulling && this.pullPaths.has(path)) {
      this.pulledPaths.add(path)
      this.pullProgress()
    }
  }
  private unstatus: () => void
  private readonly token
  private readonly selective: SelectiveSettings
  private readonly placement?: LocalFolderPlacement
  private readonly serverPaths?: ServerFolderPaths
  private readonly localFs: FileSystem
  private readonly localContentScan = new ProgressiveLocalScan({
    milliseconds: 1000,
    concurrency: 8,
    foregroundMilliseconds: 25,
    canRead: () => this.discoveryPriority.available,
    claimRead: () => this.discoveryPriority.claimRead(),
  })
  private localContentTimer?: number
  private scanCountsBefore = { hashed: 0, reused: 0 }
  private scanSummaryPublished = true
  private scanCounts() {
    const read = Reflect.get(this.localFs, Symbol.for('abele.sync.scan-hash-counts-v1'))
    return typeof read === 'function'
      ? (read.call(this.localFs) as typeof this.scanCountsBefore)
      : { hashed: 0, reused: 0 }
  }
  private publishScanSummary(): void {
    if (this.scanSummaryPublished) return
    this.scanSummaryPublished = true
    const counts = this.scanCounts()
    const summary = {
      hashed: counts.hashed - this.scanCountsBefore.hashed,
      reused: counts.reused - this.scanCountsBefore.reused,
      deferred: this.localContentScan.deferredCount,
      elapsedMs: this.localContentScan.elapsedMs,
    }
    this.trace.log('sync: local scan ' + JSON.stringify(summary))
    console.debug('[abele-sync] local scan', summary)
  }
  private scheduleLocalContent(): void {
    window.clearTimeout(this.localContentTimer)
    this.localContentTimer = undefined
    if (!this.active || !this.localContentScan.pending || this.engine.status.state !== 'idle')
      return
    this.localContentTimer = window.setTimeout(() => {
      this.localContentTimer = undefined
      if (!this.active || this.engine.status.state !== 'idle') return
      // Holds prevent publishing startup idle, but their decisions need a complete
      // scan. Continue discovery once the preceding exchange report is settled.
      if (
        !this.discoveryPriority.mayScan ||
        (this.options.startupMark && !this.startupReportComplete)
      ) {
        this.scheduleLocalContent()
        return
      }
      void this.sync(false).catch((error) =>
        console.debug('[abele-sync] background content scan stopped', error)
      )
    }, 1000)
  }
  constructor(private readonly options: TokenEngineOptions) {
    const changed = options.changed.bind(options)
    options = this.options = {
      ...options,
      changed: (status, report) => changed(this.statusWithQuiet(status), report),
    }
    if (options.localOnly) {
      const held = (path: string) => options.localOnly?.(path) ?? false
      const original = options.state
      options.state = localOnlyJournalState(original, held)
      if (options.engineState)
        options.engineState =
          options.engineState === original
            ? options.state
            : localOnlyJournalState(options.engineState, held)
    }
    const item = options.item
    if (item) {
      const fetcher = options.fetch
      options.fetch = (input, init) => {
        const headers = new Headers(
          init?.headers ?? (input instanceof Request ? input.headers : undefined)
        )
        headers.set('abele-scope-item', item)
        return fetcher(input, { ...init, headers })
      }
    }
    const activityLog = new SyncActivityLog(
      (line) => options.event?.(line),
      Date.now,
      (work, delay) => {
        const timer = window.setTimeout(work, delay)
        return () => window.clearTimeout(timer)
      }
    )
    const comparing = (value?: { completed: number; total: number }) => {
      if (
        value &&
        this.progress.stage === 'Downloading' &&
        this.progress.settled &&
        !this.pendingFolders.size
      )
        this.progress.clear()
      // A local read may also happen during a pull or upload; retain that active transfer.
      if (!this.progress.stage && !this.journalActive && !this.activeUploads)
        activityLog.update(
          value ? { stage: 'Comparing files', ...value, totalKnown: true } : undefined
        )
      options.comparing?.(value)
    }
    this.progress = new TransferProgress(
      (one) => {
        this.updateDiscoveryPriority()
        if (!this.pendingFolders.size) {
          activityLog.update(one)
          options.progress?.(one)
        }
      },
      Date.now,
      (work, delay) => {
        const timer = window.setTimeout(work, delay)
        return () => window.clearTimeout(timer)
      }
    )
    this.uploadProgress = new TransferProgress(
      (one) => {
        // The SDK exposes a journal batch, not the whole run's content inventory.
        const shown: TransferSnapshot | undefined =
          one &&
          (one.stage === 'Uploading'
            ? { ...one, total: undefined, totalBytes: undefined, totalKnown: false }
            : {
                stage: one.stage,
                completed: 0,
                total: undefined,
                totalBytes: undefined,
                bytes: undefined,
                totalKnown: false,
              })
        activityLog.update(shown)
        options.progress?.(shown)
      },
      Date.now,
      (work, delay) => {
        const timer = window.setTimeout(work, delay)
        return () => window.clearTimeout(timer)
      }
    )
    this.folderProgress = new TransferProgress(
      (one) => {
        activityLog.update(one)
        options.progress?.(one)
      },
      Date.now,
      (work, delay) => {
        const timer = window.setTimeout(work, delay)
        return () => window.clearTimeout(timer)
      }
    )
    this.clearActivity = () => {
      this.comparisonCancellation.abort()
      this.comparisonRun++
      this.pendingFolders.clear()
      this.progress.clear()
      this.uploadProgress.clear()
      this.folderProgress.clear()
      // SDK status settles before onSync confirms the completed comparison.
      // Stop its heartbeat now; retain the floor until onSync or the next prepare.
      activityLog.update()
      this.pulling = false
      options.pulling?.()
      options.comparing?.()
    }
    this.localFs = options.fs
    this.transferBudget = options.transferBudget ?? new TransferBudget()
    this.discoveryPriority = discoveryPriorityOf(this.transferBudget)
    this.selective = structuredClone(options.selective ?? selectiveDefaults())
    const decoded = decodeAccessToken(options.encoded)
    this.token = { ...decoded, scope: options.scope ?? tokenScope(decoded, options.item) }
    const placementRoot = () =>
      options.scopePlacement?.local ?? options.localRoot ?? this.token.scope.path
    if ((this.token.scope.kind === 'folder' || options.scopePlacement) && placementRoot() !== '/')
      options.fs = scopedFileSystem(
        options.fs,
        (path) => {
          assertPhysicalPath(path)
          const root = placementRoot()
          if (path !== root && !path.startsWith(root + '/'))
            throw new FolderScopeError(
              'The local file is outside this connection; sync stopped: ' + path
            )
        },
        (path) => {
          const root = placementRoot()
          return path === root || path.startsWith(root + '/')
        },
        connectionPrivateRoot(options.id),
        placementRoot
      )
    if (this.token.scope.kind === 'folder' && this.token.scope.path !== '/') {
      this.serverPaths = new ServerFolderPaths(
        this.token.scope.path,
        options.serverRoot ?? this.token.scope.path
      )
      this.placement = new LocalFolderPlacement(
        this.token.scope.path,
        options.localRoot ?? this.token.scope.path
      )
      options.fs = this.placement.fileSystem(options.fs)
      const prepare = options.preparePlacement?.bind(options)
      if (prepare)
        options.preparePlacement = (paths, deleted) =>
          prepare(
            paths.map((path) => this.placement.toLocal(path)),
            deleted
          )
    }
    if (options.scopePlacement && this.token.scope.kind !== 'folder') {
      this.placement = new LocalFolderPlacement(
        options.scopePlacement.server,
        options.scopePlacement.local
      )
      options.fs = this.placement.fileSystem(options.fs)
      const prepare = options.preparePlacement?.bind(options)
      if (prepare)
        options.preparePlacement = (paths, deleted) =>
          prepare(
            paths.map((path) => this.placement.toLocal(path)),
            deleted
          )
    }
    options.fs = engineRemovalFileSystem(options.fs)
    // Watch reports and ledger entries use server paths, so scheduling must read
    // through the same scope and local-folder placement as the engine.
    this.quiet = new UploadQuietPeriod(
      options.fs,
      (paths) => this.notifyLocal?.(paths),
      () => {
        if (this.engine && this.active) options.changed(this.engine.status)
      }
    )
    if (this.token.scope.kind === 'group') this.nameCandidates([this.token.scope.path])
    const transport: typeof fetch = (input, init) =>
      this.trace.run(
        (init?.method ?? 'GET') +
          ' ' +
          new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
            .pathname,
        async () => {
          this.assertHeld()
          if (
            this.reviewYield &&
            (!init?.method || init.method === 'GET' || init.method === 'HEAD')
          )
            throw this.reviewYielded
          let response: Response
          let successful = false
          const path = new URL(
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          ).pathname
          if (path.startsWith('/v2/uploads/') && init?.method === 'PUT') {
            this.sentUploadHashes.add(path.split('/')[3])
            this.uploadPayloadStarted.set(path.split('/')[3], Date.now())
            this.uploadProgress.phase('Uploading')
          }
          if (
            (path === '/v2/commit' ||
              path === '/v2/group-assets' ||
              path.endsWith('/external/verify')) &&
            typeof init?.body === 'string'
          ) {
            const publication = JSON.parse(init.body)
            this.assertScopedPayload(publication)
            if (path !== '/v2/commit' && typeof publication?.sha === 'string') {
              await this.spendPreparedUploads([publication.sha])
            }
          }
          const expectedGeneration =
            this.generation ?? (await options.state.getMeta(GENERATION_KEY))
          const handshake = path === '/v2/connection' && this.acceptHandshake
          const headers = new Headers(
            init?.headers ?? (input instanceof Request ? input.headers : undefined)
          )
          if (!handshake && expectedGeneration) headers.set(RESTORE_HEADER, expectedGeneration)
          if (handshake) headers.delete(RESTORE_HEADER)
          const range = /^bytes=(\d+)-\d+$/.exec(new Headers(init?.headers).get('range') ?? '')
          const rangeOffset = range ? Number(range[1]) : undefined
          this.observeRequest(path, true, undefined, rangeOffset)
          const request = new AbortController()
          if (!init?.method || init.method === 'GET' || init.method === 'HEAD')
            this.readRequests.add(request)
          const abort = () => request.abort()
          const callerSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
          for (const signal of [callerSignal, this.requests.signal]) {
            if (signal?.aborted) abort()
            else signal?.addEventListener('abort', abort, { once: true })
          }
          try {
            const outgoing =
              this.serverPaths &&
              typeof init?.body === 'string' &&
              (path === '/v2/commit' || path.endsWith('/external/verify'))
                ? {
                    ...init,
                    body: JSON.stringify(this.serverPaths.map(JSON.parse(init.body), false)),
                  }
                : init
            const requestUrl = new URL(
              typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
            )
            const prefix = requestUrl.searchParams.get('path_prefix')
            if (this.serverPaths && prefix)
              requestUrl.searchParams.set(
                'path_prefix',
                this.serverPaths.map({ path: prefix }, false).path
              )
            response = await options.fetch(prefix && this.serverPaths ? requestUrl : input, {
              ...outgoing,
              headers,
              signal: request.signal,
            })
            successful = response.ok
            if (response.ok) this.serverAvailable = true
            if (response.status >= 500) this.serverAvailable = false
          } catch (error) {
            // A local scan/installation cancellation can also put the engine in
            // its offline state. Only an actual un-aborted transport failure
            // establishes that server attachments are unavailable.
            if (!request.signal.aborted && !(error instanceof SyncCancelled))
              this.serverAvailable = false
            if (this.reviewYield && request.signal.aborted) throw this.reviewYielded
            const native = nativeSyncFailure(error)
            if (native) {
              this.trace.log(native.message)
            }
            throw error
          } finally {
            this.readRequests.delete(request)
            this.observeRequest(path, false, successful, rangeOffset)
            callerSignal?.removeEventListener('abort', abort)
            this.requests.signal.removeEventListener('abort', abort)
          }
          this.assertHeld()
          const url = new URL(
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          )
          if (url.pathname !== '/v2/connection')
            assertResponseGeneration(response, expectedGeneration)
          if (!response.ok) {
            const refusal = await response
              .clone()
              .json()
              .catch((): null => null)
            if (refusal?.error?.code === 'scope_deleted') {
              this.permitted = false
              this.engine?.pause()
              const error = Object.assign(new Error('Scope deleted on the server'), {
                code: 'scope_deleted',
              })
              this.runFailure = error
              options.failed(error)
              throw error
            }
            if (response.status === 401 || response.status === 403) this.permitted = false
            if (response.status >= 500) {
              // Read a clone so the protocol client can still decode classified refusals.
              const body = await response
                .clone()
                .json()
                .catch((): null => null)
              const code = ErrorCodeSchema.safeParse(body?.error?.code)
              if (
                !code.success ||
                code.data === 'internal' ||
                typeof body?.error?.message !== 'string'
              )
                throw new EngineError('offline', 'The sync server is temporarily unavailable')
            }
            return response
          }
          if (url.pathname.startsWith('/v2/uploads/') && init?.method === 'PUT') {
            const body = init.body
            const size = ArrayBuffer.isView(body)
              ? body.byteLength
              : body instanceof ArrayBuffer
                ? body.byteLength
                : 0
            this.uploadProgress.bytes(url.pathname, 0, size)
          }
          if (url.pathname === '/v2/connection') {
            const generation = response.headers.get(RESTORE_HEADER)
            // A connection GET during state()/publication is not a fresh prepare handshake.
            if (!handshake) assertResponseGeneration(response, expectedGeneration)
            this.acceptHandshake = false
            await fenceHostGeneration(
              options.state,
              generation,
              (save) => options.retirePlacement?.(generation, save) ?? Promise.resolve(),
              async (save) => {
                await save(
                  (await options.reviews.executables.state()).filter(
                    (one) => one.source.id === options.id
                  )
                )
                await options.reviews.executables.forgetSource(options.id)
              }
            )
            const authority = V2ConnectionSchema.parse(await response.clone().json())
            this.permitted = authority.status === 'active'
            if (
              authority.scope.kind !== this.token.scope.kind ||
              authority.scope.id !== this.token.scope.id
            )
              throw new EngineError('protocol', 'Token selector identity changed')
            if (
              this.permitted &&
              this.serverPaths &&
              authority.scope.path !== this.serverPaths.remote
            ) {
              if (!PathSchema.safeParse(authority.scope.path).success)
                throw new FolderScopeError(
                  'The server returned an invalid shared-folder name; sync stopped'
                )
              const issue = {
                kind: 'server-renamed' as const,
                from: this.serverPaths.remote,
                to: authority.scope.path,
              }
              this.scopeRootGone(issue)
              throw new FolderScopeError(
                `Shared folder renamed on the server: ${issue.from} → ${issue.to}; sync stopped`
              )
            }
            this.authority = this.serverPaths
              ? { ...authority, scope: { ...authority.scope, path: this.serverPaths.canonical } }
              : authority
            if (this.permitted) options.discoveryScope?.(this.authority.scope)
            return Response.json(this.authority, { headers: response.headers })
          } else if (url.pathname === '/v2/manifest') {
            const page = V2ManifestSchema.parse(await this.received(await response.json()))
            this.manifestDeliveries.clear()
            this.manifestDeliveryPage = { next: page.next, cursor: page.cursor }
            this.assertIncomingPaths(page.items.map((item) => item.path))
            if (this.progress.stage !== 'Downloading') this.progress.begin('Downloading')
            if (this.pulling) {
              for (const item of page.items) this.pullPaths.add(item.path)
              this.pullProgress('Receiving files')
            }
            if (!url.searchParams.get('next')) this.manifestIds.clear()
            for (const item of page.items) this.manifestIds.add(item.file_id)
            this.nameCandidates(page.items.map((item) => item.path))
            await this.takeOver(page.items.map((item) => [item.file_id, item]))
            const feedEntries = Symbol.for('abele.sync.feed-entries-v1')
            const state = options.state as StateStore & {
              [feedEntries]?(ids: readonly string[], signal?: AbortSignal): Promise<StateEntry[]>
            }
            const entries = state[feedEntries]
              ? new Map(
                  (
                    await state[feedEntries](page.items.map((item) => item.file_id), callerSignal)
                  ).map((entry) => [entry.fileId, entry.versionId])
                )
              : undefined
            const incomingPaths: string[] = []
            for (const item of page.items) {
              const known = entries
                ? entries.get(item.file_id)
                : (await state.byFileId(item.file_id))?.versionId
              if (known !== item.version_id)
                incomingPaths.push(item.path)
            }
            const incoming = new Set(incomingPaths)
            for (const item of page.items)
              if (
                item.kind !== 'directory' &&
                incoming.has(item.path) &&
                !this.localExcluded(item.path, item.size)
              ) {
                this.incomingNames.set(item.file_id, item.path)
                this.progress.add(item.path, item.size)
              }
            this.progress.inventoryComplete(page.next === null)
            this.preparingFolders(
              page.items.filter((item) => item.kind === 'directory').map((item) => item.path)
            )
            if (incomingPaths.length) await options.preparePlacement?.(incomingPaths)
            const items: V2ManifestItem[] = []
            for (const item of page.items)
              if (!(await this.reviewItem(item, null, page.cursor))) {
                await this.joinItem(item)
                items.push(item)
                if (item.kind !== 'directory')
                  this.manifestDeliveries.set(item.file_id, {
                    path: item.path,
                    versionId: item.version_id,
                  })
                if (!incoming.has(item.path)) this.pulled(item.path)
              } else {
                if (item.kind === 'directory') this.folderPrepared(item.path)
                this.progress.done(item.path)
                if (this.pulling) {
                  this.pulledPaths.add(item.path)
                  this.pullProgress()
                }
                options.event?.('Received for review ' + item.path)
              }
            if (page.next === null) await this.reviewMissingExecutables()
            await this.refreshHolds()
            return Response.json({ ...page, items }, { headers: response.headers })
          } else if (url.pathname === '/v2/changes') {
            const page = V2ChangesSchema.parse(await this.received(await response.json()))
            this.assertIncomingPaths(
              page.items.flatMap((event) =>
                event.type === 'content'
                  ? [event.path, event.item.path, ...(event.prev_path ? [event.prev_path] : [])]
                  : [event.path]
              )
            )
            const scope = this.authority?.scope ?? this.token.scope
            if (
              scope.kind === 'folder' &&
              scope.path !== '/' &&
              page.items.some(
                (event) =>
                  event.type !== 'content' &&
                  (event.file_id === scope.id || event.path === scope.path)
              )
            ) {
              const error = new AbeleError(
                'scope_unavailable',
                'The server folder was removed; local files were kept'
              )
              return Response.json(error.toBody(), { status: error.status })
            }
            if (this.progress.stage !== 'Downloading') this.progress.begin('Downloading')
            this.nameCandidates(
              page.items.flatMap((event) =>
                event.type === 'content'
                  ? [event.item.path, ...(event.prev_path ? [event.prev_path] : [])]
                  : [event.path]
              )
            )
            await this.takeOver(
              page.items.map((one) =>
                one.type === 'content' ? [one.item.file_id, one.item] : [one.file_id, null]
              )
            )
            const incomingPaths: string[] = []
            for (const one of page.items)
              if (
                one.type !== 'content' ||
                (await options.state.byFileId(one.item.file_id))?.versionId !== one.item.version_id
              )
                incomingPaths.push(
                  ...(one.type === 'content'
                    ? [one.item.path, ...(one.prev_path ? [one.prev_path] : [])]
                    : [one.path])
                )
            const incoming = new Set(incomingPaths)
            for (const event of page.items)
              if (
                event.type === 'content' &&
                event.item.kind !== 'directory' &&
                incoming.has(event.item.path) &&
                !this.localExcluded(event.item.path, event.item.size)
              ) {
                this.incomingNames.set(event.item.file_id, event.item.path)
                this.progress.add(event.item.path, event.item.size)
              }
            this.progress.inventoryComplete(page.next === null)
            this.preparingFolders(
              page.items.flatMap((event) =>
                event.type === 'content' && event.item.kind === 'directory' ? [event.item.path] : []
              )
            )
            if (incomingPaths.length) {
              const live = new Map(page.items.map((one) => [one.file_id, one.type === 'content']))
              await options.preparePlacement?.(
                incomingPaths,
                [...live].flatMap(([id, exists]) => (exists ? [] : [id]))
              )
            }
            const items: V2Change[] = []
            for (const event of page.items) {
              if (event.type !== 'content')
                for (const [path, id] of this.assetPaths)
                  if (id === event.file_id) this.assetPaths.delete(path)
              const reviewed =
                event.type === 'content'
                  ? await this.reviewItem(event.item, event.prev_path, event.cursor)
                  : await this.reviewDeparture(event)
              if (!reviewed) items.push(event)
              else if (event.type === 'content') {
                if (event.item.kind === 'directory') this.folderPrepared(event.item.path)
                this.progress.done(event.item.path)
                options.event?.('Received for review ' + event.item.path)
              }
            }
            await this.refreshHolds()
            return Response.json({ ...page, items }, { headers: response.headers })
          } else if (
            url.pathname === '/v2/commit' ||
            url.pathname === '/v2/trash' ||
            url.pathname === '/v2/trash/restore' ||
            /^\/v2\/files\/[^/]+\/(history|head|restore|external\/verify)$/.test(url.pathname)
          ) {
            const payload = await this.received(await response.clone().json())
            this.assertScopedPayload(payload)
            return Response.json(payload, { headers: response.headers })
          }
          if (
            url.pathname === '/v2/commit' ||
            url.pathname === '/v2/group-assets' ||
            url.pathname === '/v2/trash' ||
            url.pathname === '/v2/trash/restore' ||
            /^\/v2\/files\/[^/]+\/(history|head|restore|external\/verify)$/.test(url.pathname)
          )
            this.assertScopedPayload(await response.clone().json())
          return response
        }
      )
    this.client = new V2EngineClient(options.encoded, {
      fetch: transport,
      item: options.item,
      ...(options.WebSocket ? { WebSocket: options.WebSocket } : {}),
    })
    this.preparedUploads = new PreparedUploads(options.state, () => this.uploadContext())
    this.sizeRefusals = new SizeRefusals(
      options.engineState ?? options.state,
      options.fs,
      () => this.uploadContext(),
      () => this.authority?.limits.max_file_bytes
    )
    options.fs = this.localContentScan.fileSystem(options.fs)
    const hasBlob = this.client.hasBlob.bind(this.client)
    this.client.hasBlob = async (sha, signal) => {
      if (!this.activeUploads && this.uploadProgress.stage)
        this.uploadProgress.phase('Checking the vault')
      if (this.hasUploadEntitlement(sha)) return true
      const preparedAt = await this.preparedUploads.preparedAt(sha)
      if (preparedAt !== undefined) {
        this.rememberUploadEntitlement(sha, preparedAt)
        return true
      }
      const startedAt = Date.now()
      const present = await hasBlob(sha, signal)
      if (present) {
        await this.preparedUploads.observe(sha, startedAt)
        this.rememberUploadEntitlement(sha, startedAt)
      }
      return present
    }
    const prepare = this.client.prepare.bind(this.client)
    let resumeBeforePull = false
    const resumePreparedUploads = async () => {
      const resume = this.resumePendingUploads
      this.resumePendingUploads = undefined
      await resume?.()
    }
    Object.assign(this.client, {
      [Symbol.for('abele.sync.resume-prepared-uploads-v1')]: async () => {
        if (resumeBeforePull) await resumePreparedUploads()
      },
    })
    const prepareConnection = this.client.prepareConnection.bind(this.client)
    let preparedHead: Awaited<ReturnType<typeof this.client.state>> | undefined
    const refreshGeneration = async () => {
      const generation = await options.state.getMeta(GENERATION_KEY)
      if (generation !== this.generation) {
        this.wholeReadUploads.clear()
        this.uploadEntitlements.clear()
      }
      this.generation = generation
    }
    this.client.prepareConnection = async (signal) => {
      preparedHead = undefined
      if (!options.peerPublications?.()) return prepareConnection(signal)
      this.acceptHandshake = true
      await prepareConnection(signal)
      await refreshGeneration()
      // A peer may need to reach this same feed request before either recovery can continue.
      preparedHead = await this.client.state()
    }
    const inventoryFs = (fs: FileSystem): FileSystem =>
      new Proxy(fs, {
        get: (target, name) => {
          if (name === 'list')
            return async function* (this: TokenEngineRuntime) {
              for await (const info of target.list())
                if (this.namedCandidate(info.path) && !this.localExcluded(info.path, info.size))
                  yield info
            }.bind(this)
          const value = Reflect.get(target, name)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    const scanLocal = this.client.scanLocal.bind(this.client)
    this.client.scanLocal = (fs, signal, changed) => scanLocal(inventoryFs(fs), signal, changed)
    const includes = this.client.includes.bind(this.client)
    this.client.includes = (path) =>
      includes(path) || (this.active && this.permitted && this.assetPaths.has(path))
    const connect = this.client.connection.bind(this.client)
    this.client.connection = async (signal) => {
      options.startupMark?.('reconcile:inventory:connection:begin')
      try {
        return await connect(signal)
      } finally {
        options.startupMark?.('reconcile:inventory:connection:end')
      }
    }
    this.client.prepare = async (
      fs,
      state,
      excluded,
      signal,
      deferLocalScan,
      peers,
      connectionPrepared
    ) => {
      this.localContentScan.begin(signal, this.engine.status.lastSyncAt ? 4000 : 1000)
      this.scanCountsBefore = this.scanCounts()
      this.scanSummaryPublished = false
      options.indexWaitRunSignal?.(signal)
      this.comparisonCancellation.abort()
      this.comparisonCancellation = new AbortController()
      this.comparisonRun++
      this.journalActive = false
      this.largeUploadPaths.clear()
      this.readyToPublish = false
      this.resumePendingUploads = undefined
      this.acceptHandshake = !connectionPrepared
      if (options.rootExists && (await state.getCursor()) > 0 && !(await options.rootExists()))
        this.scopeRootGone({ kind: 'deleted' })
      this.assertHeld()
      this.compared.clear()
      activityLog.reset()
      this.assetPaths.clear()
      if (this.token.scope.kind === 'group') {
        const paths: string[] = []
        for await (const entry of state.all()) paths.push(entry.path)
        this.nameCandidates(paths)
      }
      if (options.scopeInput) {
        const input = await options.scopeInput(this.selective)
        this.assertHeld()
        this.localCandidates = new Set(input.localCandidates ?? [])
        options.discoveryLocalCandidates?.([...this.localCandidates])
        const prior = await state.getMeta('scope')
        this.ignore = input.ignore
        if (prior !== input.key) {
          await state.setCursor(0)
          await state.setMeta('scope', input.key)
        }
      }
      this.pulling = (await state.getCursor()) === 0
      this.uploadProgress.clear()
      this.sentUploadHashes.clear()
      this.uploadPayloadStarted.clear()
      this.folderProgress.clear()
      this.pendingFolders.clear()
      this.progress.begin('Checking the vault', false)
      this.incomingNames.clear()
      this.receivedPaths.clear()
      this.uploadNames.clear()
      this.pullPaths.clear()
      this.pulledPaths.clear()
      this.pullProgress('Reading server inventory')
      options.startupMark?.('reconcile:inventory:begin')
      try {
        const timedState = new Proxy(state, {
          get(target, name) {
            if (name === 'all')
              return async function* () {
                options.startupMark?.('reconcile:inventory:ledger-rows:begin')
                try {
                  yield* target.all()
                } finally {
                  options.startupMark?.('reconcile:inventory:ledger-rows:end')
                }
              }
            const value = Reflect.get(target, name)
            return typeof value === 'function' ? value.bind(target) : value
          },
        })
        await prepare(
          inventoryFs(fs),
          timedState,
          excluded,
          signal,
          deferLocalScan,
          peers,
          connectionPrepared
        )
      } finally {
        options.startupMark?.('reconcile:inventory:end')
      }
      options.startupMark?.('reconcile:server-head:begin')
      await refreshGeneration()
      const reconciliation = await readReconciliation(options.state)
      options.changed({ ...this.engine.status, reconciliation })
      const head = preparedHead ?? (await this.client.state())
      preparedHead = undefined
      options.startupMark?.('reconcile:server-head:end')
      options.startupMark?.('reconcile:post-head:begin')
      await fenceRestoredJournal(options.state, head.head_seq, fs, undefined, this.client)
      await options.fencePlacement?.(head.head_seq)
      await this.outbox.restore()
      this.resumePendingUploads = async () => {
        let resumeFailure: unknown
        try {
          for (const pending of await this.preparedUploads.pending()) {
            if (await this.preparedUploads.known(pending.sha)) {
              await this.preparedUploads.discard(pending.sha)
              continue
            }
            if (
              !this.namedCandidate(pending.path) ||
              this.localExcluded(pending.path, pending.size) ||
              options.uploadAllowed?.(pending.path) === false
            ) {
              await this.preparedUploads.discard(pending.sha)
              continue
            }
            const current = await options.fs.stat(pending.path)
            if (!current || current.size !== pending.size) {
              await this.preparedUploads.discard(pending.sha)
              continue
            }
            await this.prepareScanUpload(pending.path, pending, signal)
          }
        } finally {
          await Promise.all(this.scanUploads)
          resumeFailure = this.scanUploadFailure
          this.scanUploadFailure = undefined
          if (resumeFailure) this.scanUploadPrimed = false
        }
        if (resumeFailure) throw resumeFailure
      }
      // Ordinary startup applies incoming changes before a potentially large resumed payload.
      // Unresolved publication/reconciliation already precedes the SDK startup pull.
      resumeBeforePull =
        (await state.getJournal()) !== null ||
        (reconciliation !== null && reconciliation.phase !== 'complete')
      if (this.token.scope.kind === 'group') {
        const identities = assetIdentitiesSchema.parse(
          JSON.parse((await options.state.getMeta(ASSET_IDENTITIES)) ?? '[]')
        )
        for (const identity of identities) {
          const local = await this.resolve(identity.id),
            entry = await options.state.byFileId(identity.fileId)
          if (
            local &&
            entry &&
            includes(entry.wirePath ?? entry.path) &&
            !configurationPath(local.path, options.paths)
          )
            this.assetPaths.set(local.path, identity.fileId)
        }
      }
      options.startupMark?.('reconcile:post-head:end')
    }
    const rememberDeparture = async (id: string) => {
      const entry = await options.state.byFileId(id)
      if (entry) await new RetainedShareCopies(options.state).remember(entry)
      return true
    }
    if (options.mobile) this.client.onRemoval = rememberDeparture
    else
      this.client.onRemovalCohort = async (row) => {
        // Membership departure keeps the public shared copy. Physical deletions
        // use the SDK's capture cohorts; capturing here would hide that kept copy.
        return rememberDeparture(row.event.file_id)
      }
    /** A copy kept only here may lie under a name the server file had before. News about that
     * file, a move or its deletion, would reach the copy by identity, whatever path it names. */
    const besidesKept = async <T extends { file_id: string }>(items: T[]): Promise<T[]> => {
      if (!options.localOnly || !options.anyLocalOnly?.()) return items
      const others: T[] = []
      for (const item of items) {
        const entry = await options.state.byFileId(item.file_id)
        if (!entry || !(options.localOnly(entry.path) || options.localOnly(entry.wirePath)))
          others.push(item)
      }
      return others
    }
    const manifest = this.client.manifest.bind(this.client)
    this.client.manifest = async (...args) => {
      options.startupMark?.('reconcile:manifest:begin')
      try {
        const page = await manifest(...args)
        this.finishFolderPreparation()
        return { ...page, items: await besidesKept(page.items) }
      } finally {
        options.startupMark?.('reconcile:manifest:end')
      }
    }
    const changes = this.client.changes.bind(this.client)
    this.client.changes = async (...args) => {
      options.startupMark?.('reconcile:changes:begin')
      try {
        const page = await changes(...args)
        this.finishFolderPreparation()
        await this.publishRetainedCopies()
        return { ...page, items: await besidesKept(page.items) }
      } finally {
        options.startupMark?.('reconcile:changes:end')
      }
    }
    const openVersion = this.client.openVersion.bind(this.client)
    this.client.openVersion = async (fileId, versionId, expected, signal) => {
      const path = this.incomingNames.get(fileId) ?? (await options.state.byFileId(fileId))?.path
      if (path) this.progress.current(path)
      const opened = await openVersion(fileId, versionId, expected, signal)
      const source = options.mobile ? gateMobileSource(opened, signal) : opened
      let receivedThrough = 0
      return new Proxy(source, {
        get: (target, key) => {
          if (key === 'read')
            return async (offset: number, length: number, signal?: AbortSignal) => {
              const bytes = await target.read(offset, length, signal)
              if (offset === receivedThrough) receivedThrough += bytes.length
              if (path) this.receivedPaths.add(path)
              this.progress.bytes(fileId + ':' + versionId, offset, bytes.length)
              return bytes
            }
          if (key === 'assertUnchanged')
            return async () => {
              await target.assertUnchanged()
              if (receivedThrough === expected.size) this.wholeReadUploads.add(expected.sha)
            }
          const value = Reflect.get(target, key)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    }
    const versionBytes = this.client.versionBytes.bind(this.client)
    this.client.versionBytes = async (fileId, versionId) => {
      const path = this.incomingNames.get(fileId)
      if (path) this.progress.current(path)
      const bytes = await versionBytes(fileId, versionId)
      if (path) this.receivedPaths.add(path)
      this.progress.bytes(fileId + ':' + versionId, 0, bytes.length)
      return bytes
    }
    const finishPull = this.client.finishPull.bind(this.client)
    this.client.finishPull = async () => {
      options.startupMark?.('reconcile:finish-pull:begin')
      try {
        await finishPull()
        await resumePreparedUploads()
        this.progress.clear()
        comparing()
      } finally {
        options.startupMark?.('reconcile:finish-pull:end')
      }
    }
    const putBlob = this.client.putBlob.bind(this.client)
    this.client.putBlob = async (sha, bytes, signal) => {
      await this.sizeRefusals.assertAllowed(
        this.uploadNames.get(sha),
        { sha, size: bytes.length },
        signal
      )
      this.uploadPayloadStarted.delete(sha)
      this.activeUploads++
      try {
        if (!this.uploadProgress.stage) this.uploadProgress.begin('Checking the vault')
        if (this.activeUploads === 1) this.uploadProgress.phase('Checking the vault')
        this.uploadProgress.add(sha, bytes.length)
        const path = this.uploadNames.get(sha)
        if (path) this.uploadProgress.current(path)
        await putBlob(sha, bytes, signal)
        const sentAt = this.uploadPayloadStarted.get(sha)
        if (sentAt !== undefined) await this.preparedUploads.acknowledge(sha, sentAt)
        if (this.sentUploadHashes.has(sha)) this.uploadProgress.done(sha)
        this.uploadProgress.refresh()
      } finally {
        this.activeUploads--
      }
    }
    const putBlobSource = this.client.putBlobSource.bind(this.client)
    this.client.putBlobSource = async (...args) => {
      await this.sizeRefusals.assertAllowed(this.uploadNames.get(args[0].sha), args[0], args[2])
      this.uploadPayloadStarted.delete(args[0].sha)
      this.activeUploads++
      try {
        if (!this.uploadProgress.stage) this.uploadProgress.begin('Checking the vault')
        if (this.activeUploads === 1) this.uploadProgress.phase('Checking the vault')
        this.uploadProgress.add(args[0].sha, args[0].size)
        const path = this.uploadNames.get(args[0].sha)
        if (path) this.uploadProgress.current(path)
        await putBlobSource(...args)
        const sentAt = this.uploadPayloadStarted.get(args[0].sha)
        if (sentAt !== undefined) await this.preparedUploads.acknowledge(args[0].sha, sentAt)
        if (this.sentUploadHashes.has(args[0].sha)) this.uploadProgress.done(args[0].sha)
        this.uploadProgress.refresh()
      } finally {
        this.activeUploads--
      }
    }
    // Refusals can be assembled inside a scoped ledger callback as well as at root.
    this.notSyncedState = new NotSyncedState(options.engineState ?? options.state, (path) =>
      this.localExcluded(path, 0) || !this.client.includes(path)
        ? Promise.resolve(null)
        : this.options.fs.stat(path)
    )
    const refusalState = (state: StateStore): StateStore =>
      new Proxy(state, {
        get: (target, name) => {
          if (name === 'setMeta')
            return (key: string, value: string | null) => {
              // Pacing has its own clock, not exponential failure backoff. In particular
              // a restart must send durable unsent edits immediately, without a stale wait.
              if (
                key.startsWith('file-retry:') &&
                value &&
                UploadQuietPeriod.isQuiet({ code: 'rate_limited', message: value })
              )
                return target.setMeta(key, null)
              if (notSyncedMetadata(key)) this.notSyncedState.invalidate()
              return target.setMeta(key, value)
            }
          if (name === Symbol.for('abele.sync.push-refusal-v1'))
            return (row: SyncReport['push']['rejected'][number], scoped: StateStore = target) => {
              if (!this.active || row.path === undefined || UploadQuietPeriod.isQuiet(row)) return
              const path = row.path
              const publish = () => {
                this.pushRefusals.set(path, row)
                options.changed(this.engine.status)
              }
              if (scoped.afterCommit) scoped.afterCommit(publish)
              else publish()
              return this.recordNotSyncedRefusal(row, scoped)
            }
          if (name === 'transaction')
            return <T>(work: (tx: StateStore) => Promise<T>) =>
              target.transaction((tx) => work(refusalState(tx)))
          const value = Reflect.get(target, name)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    const progressStateFor = (state: StateStore): StateStore =>
      new Proxy(state, {
        get: (target, name) => {
          if (name === 'transaction')
            return <T>(work: (tx: StateStore) => Promise<T>) =>
              target.transaction((tx) => work(progressStateFor(tx)))
          if (name === 'setJournal')
            return async (journal: Awaited<ReturnType<StateStore['getJournal']>>) => {
              await target.setJournal(journal)
              const sources: Array<{ path: string; sha?: string }> = []
              for (const op of journal?.ops ?? []) {
                const path =
                  'path' in op
                    ? op.path
                    : 'to_path' in op
                      ? op.to_path
                      : await this.pathFor(op.file_id)
                if (path) sources.push({ path, ...('sha' in op ? { sha: op.sha } : {}) })
              }
              const publish = () => {
                // A transactional journal publishes source identity and progress only
                // after its durable commit, before uploads can consult cached refusals.
                if (journal) activityLog.finishComparison(this.inventoryTotal)
                this.journalActive = journal !== null
                if (!journal) return
                this.progress.clear()
                if (!this.uploadProgress.stage) this.uploadProgress.begin('Checking the vault')
                else this.uploadProgress.phase('Checking the vault')
                for (const { path, sha } of sources) {
                  this.uploadProgress.current(path)
                  if (sha !== undefined) this.uploadNames.set(sha, path)
                }
              }
              if (target.afterCommit) target.afterCommit(publish)
              else publish()
            }
          const value = Reflect.get(target, name)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    const progressState = progressStateFor(refusalState(options.engineState ?? options.state))
    const beginPull = this.trace.beginPull.bind(this.trace)
    const engineClient = options.engineClient?.(this.client) ?? this.client
    const hearIncoming = async (
      items: readonly { path: string; file_id: string; version_id?: string }[]
    ) => {
      for (const item of items) {
        if (!this.quiet.refusal(item.path)) continue
        const entry = await (options.engineState ?? options.state).byFileId(item.file_id)
        if (!entry || entry.versionId !== item.version_id)
          this.incomingQuietConflicts.add(item.path)
      }
    }
    this.prepareScanUpload = async (
      path: string,
      identity: { sha: string; size: number },
      signal?: AbortSignal
    ) => {
      if (
        !Reflect.get(options.fs, Symbol.for('abele.sync.scan-upload-source-v1')) ||
        !options.fs.openRead ||
        !this.authority ||
        identity.size > this.authority.limits.max_file_bytes ||
        this.client.pathRefusal?.(path)
      )
        return
      const preparedAt = await this.preparedUploads.preparedAt(identity.sha)
      if (preparedAt !== undefined) {
        this.rememberUploadEntitlement(identity.sha, preparedAt)
        return
      }
      const matching = this.scanUploadHashes.get(identity.sha)
      if (matching !== undefined) await matching
      if (this.scanUploads.size >= 2) await Promise.race(this.scanUploads)
      if (this.scanUploadFailure) throw this.scanUploadFailure
      signal?.throwIfAborted()
      this.assertHeld()
      await this.preparedUploads.begin({ path, ...identity })
      let sourceRefusal: unknown
      const localSource = async <T>(work: () => Promise<T>): Promise<T> => {
        try {
          return await work()
        } catch (error) {
          if (earlySourceRefusal(error)) sourceRefusal = error
          throw error
        }
      }
      const task = this.transferBudget
        .run(async () => {
          signal?.throwIfAborted()
          this.assertHeld()
          if (await this.client.hasBlob(identity.sha, signal)) {
            await this.preparedUploads.discard(identity.sha)
            this.scanUploadPrimed = true
            return
          }
          signal?.throwIfAborted()
          this.assertHeld()
          const source = await localSource(() => options.fs.openRead(path))
          let sourceChanged = false
          const checkedSource = new Proxy(source, {
            get(target, key) {
              const value = Reflect.get(target, key)
              if (key === 'assertUnchanged')
                return async () => {
                  try {
                    await localSource(() => target.assertUnchanged())
                  } catch (error) {
                    if (error instanceof EngineError && error.code === 'conflict')
                      sourceChanged = true
                    throw error
                  }
                }
              return typeof value === 'function'
                ? (...args: unknown[]) => localSource(() => value.apply(target, args))
                : value
            },
          })
          try {
            if (source.size !== identity.size) {
              await this.preparedUploads.discard(identity.sha)
              return
            }
            this.uploadNames.set(identity.sha, path)
            await this.client.putBlobSource(
              identity,
              checkedSource,
              signal,
              this.transferBudget.maxChunkBytes
            )
            await checkedSource.assertUnchanged()
            this.wholeReadUploads.add(identity.sha)
            const preparedAt = await this.preparedUploads.preparedAt(identity.sha)
            if (preparedAt !== undefined) this.rememberUploadEntitlement(identity.sha, preparedAt)
            this.scanUploadPrimed = true
          } catch (error) {
            // Changed sources and policy refusals belong to the ordinary push report.
            if (sourceChanged) {
              console.debug('[abele-sync] local source changed; retaining ordinary push verdict')
              await this.preparedUploads.discard(identity.sha)
              return
            }
            throw error
          } finally {
            await checkedSource.close()
          }
        }, signal)
        .catch(async (error: unknown) => {
          try {
            signal?.throwIfAborted()
            this.assertHeld()
            const localRefused = sourceRefusal !== undefined && sourceRefusal === error
            if (!localRefused && !earlyUploadRefusal(error)) throw error
            await this.preparedUploads.discard(identity.sha)
            console.debug(
              '[abele-sync] early blob refused; retaining ordinary push verdict',
              localRefused ? 'local source unavailable' : (error as AbeleError).code
            )
          } catch (failure) {
            this.scanUploadFailure ??= failure
          }
        })
      this.scanUploads.add(task)
      this.scanUploadHashes.set(identity.sha, task)
      void task.then(() => {
        this.scanUploads.delete(task)
        if (this.scanUploadHashes.get(identity.sha) === task)
          this.scanUploadHashes.delete(identity.sha)
      })
      // Confirm the first useful transfer before spending the rest of the scan's I/O.
      if (!this.scanUploadPrimed) await task
    }
    // Returned batch views retain these same progress, trace and cancellation hooks.
    let runtimeFsHandler: ProxyHandler<FileSystem>
    options.startupMark?.('engine-construct')
    this.engine = new SyncEngine({
      get peerPublications() {
        return options.peerPublications?.()
      },
      placementConcurrency: 16,
      // A scheduler continuation is a read-only wait. Stop must release the engine
      // slot even if the renderer has not dispatched that continuation yet.
      yieldTask: () => {
        const signal = this.indexWaitCancellation.signal
        return this.trace.run('scan checkpoint', async () => {
          try {
            await waitForSyncRead(yieldSyncTask(), signal)
          } catch (error) {
            if (signal.aborted) throw new SyncCancelled()
            throw error
          }
        })
      },
      transferBudget: this.transferBudget,
      client: new Proxy(engineClient, {
        get: (target, name) => {
          // Whole-read uploads already own a server receipt. Consult it before
          // the pusher opens another source just to reach the transport check.
          if (name === 'checksBlobBeforeUpload' && this.uploadEntitlements.size) return false
          if (name === 'pathRefusal')
            return (path: string) =>
              target.pathRefusal?.(path) ??
              (this.incomingQuietConflicts.has(path) ? undefined : this.quiet.refusal(path))
          // Competing remote versions must use the engine's ordinary conflict path,
          // including any publication it needs to settle the two versions safely.
          if (name === 'manifest')
            return async (...args: Parameters<EngineClient['manifest']>) => {
              this.manifestDeliveries.clear()
              this.manifestDeliveryPage = undefined
              const page = await target.manifest(...args)
              this.verifyManifestDelivery(page, target)
              await hearIncoming(page.items)
              return page
            }
          if (name === 'changes')
            return async (...args: Parameters<EngineClient['changes']>) => {
              const page = await target.changes(...args)
              await hearIncoming(page.items)
              return page
            }
          const value = Reflect.get(target, name)
          return typeof value === 'function' ? value.bind(target) : value
        },
      }),
      fs: new Proxy(
        options.fs,
        (runtimeFsHandler = {
          get: (target, name) => {
            if (name === 'recoverConditionalFiles')
              return async () => {
                await this.trace.run('write recovery after restore handshake', async () => {
                  if (options.recoverPlacement) await options.recoverPlacement()
                  else await target.recoverConditionalFiles?.()
                })
                this.readyToPublish = true
              }
            if (name === Symbol.for('abele.sync.install-batch-v1')) {
              const install = Reflect.get(target, name)
              if (typeof install !== 'function') return install
              return (
                items: import('./nativeInstallBatch').InstallItem[],
                work: (view: FileSystem, flush: () => Promise<void>) => Promise<unknown>
              ) =>
                this.trace.nativeBatch(
                  items.map((item) => item.path),
                  async (proof) =>
                    install.call(target, items, (view: FileSystem, flush: () => Promise<void>) => {
                      const read = Reflect.get(
                        view,
                        Symbol.for('abele.sync.install-batch-proof-v1')
                      )
                      if (typeof read === 'function') proof(() => read.call(view))
                      return work(new Proxy(view, runtimeFsHandler), flush)
                    })
                )
            }
            if (name === Symbol.for('abele.sync.prepare-scan-upload-v1'))
              return this.prepareScanUpload
            if (name === Symbol.for('abele.sync.finish-scan-uploads-v1'))
              return async () => {
                // Discovery cancellation must not bypass native upload settlement:
                // its failure belongs to this pass, never the next prepare/recovery.
                let failure: unknown
                try {
                  await this.localContentScan.finish()
                } catch (error) {
                  failure = error
                }
                await Promise.all(this.scanUploads)
                failure ??= this.scanUploadFailure
                this.scanUploadFailure = undefined
                this.scanUploadPrimed = false
                if (failure) throw failure
              }
            if (name === Symbol.for('abele.sync.upload-owner-v1'))
              return (path: string) => options.uploadAllowed?.(path) ?? true
            if (name === 'watch' && target.watch)
              return (notify: (paths: string[]) => void) => {
                this.notifyLocal = notify
                const unwatch = target.watch((paths) => {
                  if (this.rootIssue) return
                  // Polling settings and editor activity also reports ignored files.
                  // They cannot change this connection's inventory; keep the ignore
                  // control file itself observable so scope changes still take effect.
                  // Reports name server paths, while ignore rules name local ones.
                  const relevant = paths.filter(
                    (path) =>
                      path === '.abele-sync-ignore' ||
                      !this.ignore?.ignores(
                        (this.placement?.toLocal(path) ?? path).normalize('NFC')
                      )
                  )
                  if (relevant.length) {
                    this.cancelStartupIdle(true)
                    void this.quiet.notice(relevant).catch((error) => {
                      console.debug('[abele-sync] cannot schedule local changes', error)
                      // An unavailable stat must not swallow the original change report.
                      if (this.active) notify(relevant)
                    })
                  }
                })
                return () => {
                  this.notifyLocal = undefined
                  unwatch()
                }
              }
            if (name === 'conditionalFile' && target.conditionalFile)
              return async (
                operation: Parameters<NonNullable<FileSystem['conditionalFile']>>[0]
              ) => {
                const applied = await this.trace.run(
                  'pull conditional ' + operation.effect.kind + ' ' + operation.path,
                  () => target.conditionalFile(operation),
                  true
                )
                if (
                  applied &&
                  (operation.effect.kind === 'write' || operation.effect.kind === 'install')
                ) {
                  this.actions.written(operation.path)
                  this.pulled(operation.path)
                  this.trace.written(operation.path)
                }
                return applied
              }
            if (name === 'writeAtomic')
              return async (path: string, bytes: Uint8Array, mtime: number) => {
                await this.trace.run(
                  'pull atomic write ' + path,
                  () => target.writeAtomic(path, bytes, mtime),
                  true
                )
                this.actions.written(path)
                this.pulled(path)
                this.trace.written(path)
              }
            if (name === 'mkdir' && target.mkdir)
              return async (path: string) => {
                await this.trace.run('mkdir ' + path, () => target.mkdir(path), true)
                this.folderPrepared(path)
                this.pulled(path)
              }
            if (name === 'beginAtomicWrite' && target.beginAtomicWrite)
              return async (...args: Parameters<NonNullable<FileSystem['beginAtomicWrite']>>) => {
                const stage = await this.trace.run(
                  'pull stage create ' + args[0],
                  () => target.beginAtomicWrite(...args),
                  true
                )
                const trace = this.trace
                const written = () => {
                  this.actions.written(args[0])
                  this.pulled(args[0])
                  this.trace.written(args[0])
                }
                return new Proxy(stage, {
                  get(target, key) {
                    if (key === 'commit')
                      return async (signal?: AbortSignal) => {
                        await trace.run(
                          'pull stage publish ' + args[0],
                          () => target.commit(signal),
                          true
                        )
                        written()
                      }
                    const value = Reflect.get(target, key)
                    if (
                      ['append', 'seal', 'discard'].includes(String(key)) &&
                      typeof value === 'function'
                    )
                      return (...parameters: unknown[]) =>
                        trace.run(
                          'pull stage ' + String(key) + ' ' + args[0],
                          () => value.apply(target, parameters),
                          true
                        )
                    return typeof value === 'function' ? value.bind(target) : value
                  },
                })
              }
            const value = Reflect.get(target, name)
            if (name === Symbol.for('abele.sync.trace-pull-v1')) return beginPull
            if (
              name === Symbol.for('abele.sync.directory-identity-v1') &&
              typeof value === 'function'
            )
              return (path: string) =>
                this.trace.run('directory identity ' + path, () => value.call(target, path), true)
            if (name === 'move')
              return async (from: string, to: string) => {
                await target.move(from, to)
                this.trace.written(to)
              }
            if ((name === 'list' || name === 'listDirectories') && typeof value === 'function') {
              const trace = this.trace
              const inventoried = (completed: number) => {
                if (name === 'list') this.inventoryTotal = completed
              }
              const candidate = (path: string) => this.namedCandidate(path)
              const largeUploads = this.largeUploadPaths
              const budget = this.comparisonBudget
              const cancellation = () => this.indexWaitCancellation.signal
              const checkRoot = () => this.checkRoot()
              const generation = () => (this.active ? this.comparisonRun : -1)
              const syncing = () => this.engine.status.state === 'syncing'
              const nameTracked = async () => {
                if (this.token.scope.kind !== 'group') return
                for await (const entry of options.state.all()) this.nameCandidates([entry.path])
              }
              return async function* () {
                options.startupMark?.(
                  `reconcile:${name === 'list' ? 'file-list' : 'directory-list'}:begin`
                )
                const run = generation()
                const managed = syncing()
                const signal = managed ? cancellation() : undefined
                const current = () => {
                  if (generation() < 0 || (managed && generation() !== run))
                    throw new SyncCancelled()
                }
                current()
                await checkRoot()
                current()
                await nameTracked()
                current()
                const finish = trace.begin('fs ' + String(name))
                let completed = 0
                try {
                  for await (const info of value.call(target)) {
                    try {
                      const checkpoint = budget.account(0, signal)
                      if (checkpoint !== undefined)
                        await trace.run('inventory checkpoint', () => checkpoint)
                    } catch (error) {
                      current()
                      throw error
                    }
                    current()
                    if (name === 'list' && !candidate(info.path)) continue
                    if (managed && name === 'list') {
                      if (info.size > PHONE_FALLBACK_BYTES) largeUploads.add(info.path)
                      else largeUploads.delete(info.path)
                    }
                    completed++
                    yield info
                  }
                } finally {
                  options.startupMark?.(
                    `reconcile:${name === 'list' ? 'file-list' : 'directory-list'}:end`
                  )
                  if (managed && generation() === run) {
                    inventoried(completed)
                    trace.inventory(completed)
                  }
                  finish(completed)
                }
              }
            }
            if (name === PLACEMENT && typeof value === 'function')
              return (
                paths: string[],
                work: () => Promise<unknown>,
                preserve: boolean | readonly string[] = true
              ) => {
                this.activePlacements++
                this.updateDiscoveryPriority()
                return this.trace
                  .run(
                    'placement ' + paths.join(', '),
                    () => value.call(target, paths, work, preserve),
                    true
                  )
                  .finally(() => {
                    this.activePlacements--
                    this.updateDiscoveryPriority()
                  })
              }
            if (name === 'fingerprintAfterAcceptance' && typeof value === 'function')
              return async (
                path: string,
                expected: { sha: string; size: number },
                signal?: AbortSignal
              ) => {
                const managed = this.engine.status.state === 'syncing'
                const run = this.comparisonRun
                const cancellation =
                  signal ?? (managed ? this.comparisonCancellation.signal : this.requests.signal)
                const current = () => {
                  if (
                    !this.active ||
                    (managed && run !== this.comparisonRun) ||
                    cancellation.aborted
                  )
                    throw new SyncCancelled()
                }
                await this.comparisonBudget.account(0)
                current()
                return this.trace.run('fs acceptance proof ' + path, async () => {
                  const result = await value.call(target, path, expected, cancellation)
                  current()
                  return result
                })
              }
            if (
              (name === 'read' ||
                name === 'stat' ||
                name === 'fingerprint' ||
                name === Symbol.for('abele.sync.fingerprint-fresh-v1')) &&
              typeof value === 'function'
            )
              return async (path: string, ...args: unknown[]) => {
                const managed = this.engine.status.state === 'syncing'
                const run = this.comparisonRun
                const signal =
                  (args[0] as AbortSignal | undefined) ??
                  (managed ? this.comparisonCancellation.signal : this.requests.signal)
                const forwarded =
                  args[0] === undefined &&
                  (name === 'fingerprint' || name === Symbol.for('abele.sync.fingerprint-fresh-v1'))
                    ? [signal, ...args.slice(1)]
                    : args
                const current = () => {
                  if (!this.active || (managed && run !== this.comparisonRun) || signal.aborted)
                    throw new SyncCancelled()
                }
                const invoke = () => {
                  current()
                  return value.call(target, path, ...forwarded)
                }
                await this.comparisonBudget.account(0)
                current()
                return this.trace.run('fs ' + String(name) + ' ' + path, async () => {
                  if (name === 'stat') {
                    const result = await invoke()
                    current()
                    return result
                  }
                  const total = this.inventoryTotal
                  if (managed && this.compared.size === 0) comparing({ completed: 0, total })
                  const bytes =
                    name === 'fingerprint' || name === Symbol.for('abele.sync.fingerprint-fresh-v1')
                      ? ((this.largeUploadPaths.has(path)
                          ? await this.fingerprintForUpload(target, path, signal)
                          : undefined) ?? (await invoke()))
                      : await connectStage(
                          'Comparing files',
                          'Comparing a local file could not finish. Try syncing again.',
                          invoke
                        )
                  current()
                  if (managed) this.compared.add(path)
                  if (
                    managed &&
                    (Date.now() - this.comparisonPublished >= 250 || this.compared.size === total)
                  ) {
                    this.comparisonPublished = Date.now()
                    comparing({ completed: this.compared.size, total })
                  }
                  return bytes
                })
              }
            return typeof value === 'function' ? value.bind(target) : value
          },
        })
      ),
      state: progressState,
      selective: this.selective,
      stillHeld: () => this.active && !this.rootIssue,
      ignore: { ignores: (path) => this.blocked(path) },
      // Host transport durably stages every executable delivery before core receives the page.
      defer: (path) =>
        executablePath(path, false, options.paths) ||
        (configurationPath(path, options.paths) && path !== options.ownSettingsPath),
      ...(options.paths?.scriptsFolder ? { scriptsFolder: options.paths.scriptsFolder } : {}),
      ...(options.fallbackMs ? { fallbackMs: options.fallbackMs } : {}),
      onApplied: async (change) => {
        options.applied?.(change)
        await this.notSyncedState.resolved(change.path)
        if (change.kind === 'move' && change.from) await this.notSyncedState.resolved(change.from)
        if (change.kind === 'delete') this.quiet.forget(change.path)
        if (change.kind === 'move' && change.from) this.quiet.forget(change.from)
        if (change.origin === 'remote') this.quiet.forget(change.path)
        if (change.origin === 'local' && (change.kind === 'upsert' || change.kind === 'move')) {
          this.quiet.synced(change.path)
          const info = await options.fs.stat(change.path)
          const entry = await (options.engineState ?? options.state).byFileId(change.fileId)
          if (info && entry && (info.size !== entry.size || info.mtime !== entry.mtime))
            await this.quiet.notice([change.path])
        }
        if (change.origin === 'remote' && change.kind === 'upsert') this.pulled(change.path)
        options.event?.(
          change.origin === 'remote' &&
            change.kind === 'upsert' &&
            !this.receivedPaths.has(change.path)
            ? 'Applied remote file ' + change.path
            : appliedActivity(change)
        )
      },
      onSync: (report) => {
        // Peer reads can run alongside sync. Retiring a page writes to the
        // same ledger as attachment effects and must take the engine slot.
        void options
          .prunePeerPublications?.((work) =>
            this.engine.runExclusive(async () => {
              if (this.active) await work()
            })
          )
          .catch((error: unknown) =>
            console.debug('[abele-sync] retained peer publications for later pruning', error)
          )
        this.publishScanSummary()
        options.startupMark?.('reconcile:report:begin')
        this.notSyncedState.invalidate()
        this.pathCollisions = this.placement?.localMetadata(report.collisions) ?? report.collisions
        this.notSyncedState.collisions(report.collisions)
        this.incomingQuietConflicts.clear()
        void this.quiet
          .settle(
            options.engineState ?? options.state,
            new Set(
              report.push.rejected
                .filter((row) => UploadQuietPeriod.isQuiet(row))
                .flatMap((row) => (row.path ? [row.path] : []))
            )
          )
          .catch((error) =>
            console.debug('[abele-sync] cannot settle local upload scheduling', error)
          )
        report = {
          ...report,
          push: {
            ...report.push,
            rejected: report.push.rejected.filter((row) => !UploadQuietPeriod.isQuiet(row)),
          },
        }
        this.pushRefusals.clear()
        for (const row of report.push.rejected)
          if (row.path !== undefined) {
            this.pushRefusals.set(row.path, row)
            void this.recordNotSyncedRefusal(row).catch((error) =>
              console.debug('[abele-sync] cannot publish refusal diagnostics', error)
            )
          }
        // An empty scan has no push journal, but still completed its metadata checks.
        activityLog.finishComparison(this.inventoryTotal)
        this.trace.finishPull(true)
        this.pendingFolders.clear()
        this.folderProgress.clear()
        this.progress.clear()
        this.uploadProgress.clear()
        this.pulling = false
        options.pulling?.()
        comparing()
        this.trace.finishFirstSync()
        options.changed(this.engine.status, this.placement?.localMetadata(report) ?? report)
        void this.outbox.drain().catch(() => options.publicationChanged?.())
        options.startupMark?.('reconcile:report:end')
        this.startupReportComplete = true
        if (this.engine.status.state === 'idle') this.scheduleStartupIdle()
      },
      onFail: (error) => {
        this.publishScanSummary()
        this.notSyncedState.invalidate()
        this.incomingQuietConflicts.clear()
        this.wholeReadUploads.clear()
        this.uploadEntitlements.clear()
        this.trace.finishPull(false)
        // Deliberate unload revokes the runtime before aborting requests. Its durable
        // intent remains for restart; the cancellation is not an actionable failure.
        if (!this.active || error instanceof SyncCancelled) {
          this.trace.log('sync: stopped with recoverable work')
          return
        }
        this.runFailure = error
        this.pendingFolders.clear()
        this.folderProgress.clear()
        if (!this.yieldedForReview(error)) options.event?.('Error: ' + connectionError(error))
        this.progress.clear()
        this.uploadProgress.clear()
        this.pulling = false
        options.pulling?.()
        const rootFailure = vaultRootFailure(error)
        if (rootFailure) {
          this.pauseEngine()
          comparing()
          options.failed(rootFailure)
          return
        }
        if (error instanceof LocalPlacementError || error instanceof ExternalRecoveryRequired) {
          this.fatalFailure = error
          this.pauseEngine()
        }
        if (
          [
            'scope_unavailable',
            'forbidden',
            'unauthorized',
            'vault-root-changed',
            'protocol',
          ].includes((error as { code?: string }).code ?? '')
        ) {
          // Access and scope failures retain their dedicated recovery controls.
          if ((error as { code?: string }).code === 'protocol') this.fatalFailure = error
          this.pauseEngine()
        }
        if (this.fatalFailure !== undefined) options.changed(this.statusWithQuiet())
        comparing()
        if (!this.yieldedForReview(error)) options.failed(error)
      },
      log: (line) => {
        this.trace.log(line)
        if (UploadQuietPeriod.isQuiet({ code: 'rate_limited', message: line })) return
        if (!isSyncTriggerLine(line)) options.event?.(line)
      },
    })
    let running = false
    this.unstatus = this.engine.onStatus((status) => {
      this.updateDiscoveryPriority()
      if (status.state === 'idle') this.scheduleLocalContent()
      else {
        window.clearTimeout(this.localContentTimer)
        this.localContentTimer = undefined
      }
      if (this.startupReconciliationStarted && status.state === 'syncing') {
        this.startupReportComplete = false
        this.cancelStartupIdle(!running)
        options.startupMark?.('reconcile:cycle:begin')
      }
      if (this.startupReconciliationStarted && status.state === 'idle') this.scheduleStartupIdle()
      this.quiet.pause(status.state === 'paused')
      const retention = Reflect.get(options.fs, Symbol.for('abele.sync.retention-idle-v1'))
      if (typeof retention === 'function')
        void retention.call(options.fs, this.active && status.state === 'idle')
      if (status.state === 'syncing') running = true
      else if (status.state === 'paused' || running) {
        running = false
        this.clearActivity()
      }
      if (status.state === 'syncing') this.trace.beginPullCycle()
      options.changed(status)
    })
    this.actions = new TokenActions(this.engine, options.state, this.client)
    this.outbox = new TokenAssetOutbox({
      state: options.state,
      binding: () => sourceIdentity(options.expectedSource ?? this.source()),
      assertOwned: () => this.assertHeld(),
      serial: (work) => this.engine.runExclusive(work),
      approved: async (id) => {
        if (!this.readyToPublish) return false
        const reconciliation = await readReconciliation(options.state)
        if (reconciliation && reconciliation.phase !== 'complete') return false
        const target = await this.resolve(id)
        return !!target && (await options.reviews.attachments.mayUpload(this.source(), target))
      },
      maxBytes: () => this.authority?.limits.max_file_bytes ?? 0,
      send: (one, bytes) =>
        bytes.length <= this.transferBudget.maxChunkBytes
          ? this.client.publishGroupAsset(normalisePath(one.path), bytes, one.mtime, one.key)
          : this.publishAssetSource(one, {
              size: bytes.length,
              read: async (offset, length) => bytes.slice(offset, offset + length),
              assertUnchanged: async () => {},
              close: async () => {},
            }),
      openSource: (id) => {
        if (!options.fs.openRead) throw new Error('Publication source is unavailable')
        return options.fs.openRead(id)
      },
      sendSource: (one, source) => this.publishAssetSource(one, source),
      discardSource: async (id) => {
        if (!options.fs.reopenStage) throw new Error('Publication stage cleanup is unavailable')
        await (await options.fs.reopenStage(id)).discard()
      },
      changed: () => options.publicationChanged?.(),
    })
    const commit = this.client.commitRaw.bind(this.client)
    this.client.commitRaw = async (ops, key) => {
      let outcome: Awaited<ReturnType<typeof commit>>
      this.uploadProgress.phase('Committing changes')
      await Reflect.get(options.fs, Symbol.for('abele.sync.verify-inventory-root-v1'))?.call(
        options.fs
      )
      const acknowledgedUploads = new Set<string>()
      const preparedTimes = new Map<string, number>()
      const accountingBudget = new SyncTaskBudget()
      for (const op of ops) {
        if ('sha' in op) {
          const at = await this.preparedUploads.preparedAt(op.sha)
          if (at !== undefined) {
            preparedTimes.set(op.sha, at)
            if (!this.sentUploadHashes.has(op.sha)) acknowledgedUploads.add(op.sha)
          }
        }
        await accountingBudget.account(4096)
      }
      await this.spendPreparedUploads(
        ops.flatMap((op) => ('sha' in op ? [op.sha] : [])),
        false
      )
      try {
        outcome = await commit(ops, key)
      } catch (error) {
        // The server may have spent the upload before the response was lost.
        for (const op of ops) if ('sha' in op) this.uploadEntitlements.delete(op.sha)
        throw error
      }
      const consumed = new Set<string>()
      for (const [index, op] of ops.entries()) {
        const result = outcome.body.results[index]
        if ('sha' in op && (result?.status !== 'rejected' || result.code === 'not_found')) {
          consumed.add(op.sha)
          this.uploadEntitlements.delete(op.sha)
        }
      }
      // Policy rejections leave the grant unspent; missing-blob rejections prove
      // it unusable. One accepted or missing operation invalidates it for all.
      for (const [sha, at] of preparedTimes)
        if (!consumed.has(sha)) await this.preparedUploads.acknowledge(sha, at)
      for (const [index, result] of outcome.body.results.entries()) {
        const op = ops[index]
        if (result.status !== 'rejected' && 'sha' in op && 'size' in op) {
          this.uploadProgress.add(op.sha, op.size)
          if (acknowledgedUploads.has(op.sha))
            this.uploadProgress.bytes('/v2/uploads/' + op.sha, 0, op.size)
          this.uploadProgress.done(op.sha)
        }
        const path =
          'path' in op ? op.path : 'to_path' in op ? op.to_path : await this.pathFor(op.file_id)
        if (path) {
          this.uploadProgress.current(path)
          if (result.status === 'rejected') options.event?.('Not sent ' + path + ': ' + result.code)
        }
      }
      this.actions.recordDeleteResults(this.client, ops, outcome.body.results)
      return outcome
    }
    this.userPaused = options.paused ?? false
    if (options.paused) this.pauseEngine()
    this.rootIssue = options.rootIssue
    if (this.rootIssue) this.pauseEngine()
    this.unroot = options.watchRoot?.((issue) => this.scopeRootGone(issue))
  }
  scopeRootGone(issue: ScopeRootIssue): void {
    if (!this.active || JSON.stringify(this.rootIssue) === JSON.stringify(issue)) return
    this.rootIssue = issue
    this.pauseEngine()
    this.options.rootChanged?.(issue)
    console.debug('[abele-sync] folder root unavailable; connection stopped', issue.kind)
  }
  async restoreRoot(): Promise<void> {
    if (!this.rootIssue || this.rootIssue.kind === 'server-renamed')
      throw new Error('The folder is not missing')
    await this.engine.runExclusive(async () => {
      const directories = JSON.parse((await this.options.state.getMeta('v2-directories')) ?? '{}')
      if (
        (await this.options.state.getMeta('plugin:scope-root-follow')) ||
        (await this.options.state.getJournal()) ||
        directories.pending
      )
        throw new Error('A previous server operation is unresolved; sync remains stopped')
      // Explicitly pull a new snapshot. Old absence must never become outgoing deletes.
      await this.options.state.transaction(async (tx) => {
        await tx.setCursor(0)
        await tx.setMeta('v2-directories', null)
        const entries = []
        for await (const entry of tx.all()) entries.push(entry.path)
        for (const path of entries) await tx.delete(path)
      })
      this.rootIssue = undefined
      this.options.rootChanged?.(undefined)
    })
    try {
      this.unroot?.()
      this.unroot = this.options.watchRoot?.((issue) => this.scopeRootGone(issue))
      const held = await this.engine.heldDeletes()
      if (held.length)
        await this.engine.decideDeletes(
          'restore',
          held.map((one) => one.fileId)
        )
      this.renewIndexWait()
      await this.engine.sync()
      this.engine.resume()
      this.engine.start()
    } catch (error) {
      this.scopeRootGone({ kind: 'deleted' })
      throw error
    }
  }
  async followServerRoot(): Promise<void> {
    const issue = this.rootIssue
    if (issue?.kind !== 'server-renamed' || !this.serverPaths)
      throw new Error('The server folder was not renamed')
    await this.engine.runExclusive(async () => {
      if (!this.active) throw new EngineError('lost', 'Connection stopped')
      this.options.assertHeld?.()
      if (this.options.rootExists && !(await this.options.rootExists()))
        throw new LocalPlacementError('The local folder is missing; sync remains stopped')
      const directories = JSON.parse((await this.options.state.getMeta('v2-directories')) ?? '{}')
      if (
        (await this.options.state.getJournal()) ||
        directories.pending ||
        (await this.options.state.getMeta('plugin:scope-root-follow'))
      )
        throw new LocalPlacementError(
          'A previous server operation is unresolved; sync remains stopped'
        )
      const response = await this.options.fetch(new URL('/v2/connection', this.token.address), {
        headers: {
          authorization: 'Bearer ' + this.token.key,
          ...(this.generation ? { [RESTORE_HEADER]: this.generation } : {}),
        },
        cache: 'no-store',
        signal: this.requests.signal,
      })
      if (!response.ok)
        throw new EngineError(
          'protocol',
          'Cannot confirm the renamed server folder; sync remains stopped'
        )
      assertResponseGeneration(response, this.generation)
      const authority = V2ConnectionSchema.parse(await response.json())
      if (
        authority.status !== 'active' ||
        authority.scope.kind !== this.token.scope.kind ||
        authority.scope.id !== this.token.scope.id
      )
        throw new EngineError(
          'protocol',
          'The shared folder identity changed; sync remains stopped'
        )
      if (!this.active) throw new EngineError('lost', 'Connection stopped')
      this.options.assertHeld?.()
      if (this.rootIssue !== issue)
        throw new LocalPlacementError(
          'The local folder changed; review its current state before continuing'
        )
      if (authority.scope.path !== issue.to) {
        if (!PathSchema.safeParse(authority.scope.path).success)
          throw new FolderScopeError(
            'The server returned an invalid shared-folder name; sync remains stopped'
          )
        this.scopeRootGone({ ...issue, to: authority.scope.path })
        throw new FolderScopeError(
          'The server folder was renamed again; review its current name before continuing'
        )
      }
      // Only the wire namespace changes. Existing baselines, stages and local paths remain intact.
      // A snapshot skips the historical move whose old path is outside the new server boundary.
      await this.options.state.setCursor(0)
      if (!this.active || this.rootIssue !== issue)
        throw new LocalPlacementError('The connection changed; sync remains stopped')
      this.options.assertHeld?.()
      this.options.serverRootChanged?.(issue.to)
      this.serverPaths.remote = issue.to
      this.rootIssue = undefined
      this.options.rootChanged?.(undefined)
      console.debug('[abele-sync] following renamed server folder at unchanged local placement')
    })
    this.renewIndexWait()
    await this.engine.sync()
    this.engine.resume()
    this.engine.start()
  }
  async followRoot(): Promise<void> {
    const issue = this.rootIssue
    if (issue?.kind !== 'moved' || !this.placement) throw new Error('The folder was not moved')
    await this.engine.runExclusive(async () => {
      this.options.assertHeld?.()
      if (
        (await this.options.state.getJournal()) ||
        (await this.options.state.getMeta('plugin:scope-root-follow'))
      )
        throw new Error('A previous server operation is unresolved; sync remains stopped')
      await verifyFolderSet(
        this.options.state,
        this.options.verifyRootFileSystem?.(issue.path) ?? this.localFs,
        this.placement.server,
        issue.path,
        this.options.inspectRoot?.bind(this.options)
      )
      if (this.rootIssue !== issue)
        throw new LocalPlacementError(
          'The folder moved again; check its current location before following'
        )
      await this.options.followRecoveredRoot?.(this.placement.local, issue.path)
      this.options.localRootChanged?.(issue.path)
      this.options.localRoot = issue.path
      this.placement.local = issue.path
      this.rootIssue = undefined
      this.options.rootChanged?.(undefined)
      this.unroot?.()
      this.unroot = this.options.watchRoot?.((issue) => this.scopeRootGone(issue))
      console.debug('[abele-sync] following folder at its new local placement')
    })
    this.renewIndexWait()
    await this.engine.rescan()
    this.engine.resume()
    this.engine.start()
  }
  async updateSelective(selective: SelectiveSettings): Promise<void> {
    await this.engine.runExclusive(async () => {
      this.assertHeld()
      Object.assign(this.selective, structuredClone(selective))
      this.selectiveExclusions.clear()
    })
    if (this.engine.status.state !== 'paused') await this.engine.rescan()
  }
  private nameCandidates(paths: readonly string[]): void {
    if (this.token.scope.kind !== 'group') return
    for (const path of paths) this.groupCandidates.add(path)
    this.options.discoveryCandidates?.(paths)
  }
  private async received<T>(value: T): Promise<T> {
    try {
      return this.serverPaths ? await this.serverPaths.mapAsync(value, true) : value
    } catch (error) {
      this.runFailure = error
      this.engine?.pause()
      throw error
    }
  }
  private namedCandidate(path: string): boolean {
    return (
      this.token.scope.kind !== 'group' ||
      this.groupCandidates.has(path) ||
      this.localCandidates.has(path)
    )
  }
  /** An observed local rename extends discovery only from already named members. */
  localRenamed(from: string, to: string): void {
    if (!this.active || this.token.scope.kind !== 'group') return
    const source = from,
      destination = to
    const paths = [...this.groupCandidates].filter(
      (path) => path === source || path.startsWith(source + '/')
    )
    this.nameCandidates(paths.map((path) => destination + path.slice(source.length)))
  }
  written(path: string): void {
    this.actions.written(this.placement?.toServer(path, 'TokenEngineRuntime') ?? path)
  }
  private uploadContext(): string {
    return JSON.stringify([this.token.address, this.authority?.token_id ?? null, this.generation])
  }
  private rememberUploadEntitlement(sha: string, at: number): void {
    this.uploadEntitlements.set(sha, { at, context: this.uploadContext() })
  }
  private hasUploadEntitlement(sha: string): boolean {
    const receipt = this.uploadEntitlements.get(sha)
    const age = receipt ? Date.now() - receipt.at : Infinity
    if (receipt?.context === this.uploadContext() && age >= 0 && age < PREPARED_UPLOAD_LIFETIME)
      return true
    this.uploadEntitlements.delete(sha)
    return false
  }
  private async spendPreparedUploads(
    shas: readonly string[],
    forgetEntitlements = true
  ): Promise<void> {
    await this.preparedUploads.spend(shas)
    for (const sha of shas) {
      this.uploadPayloadStarted.delete(sha)
      if (forgetEntitlements) this.uploadEntitlements.delete(sha)
    }
  }
  private publishAssetSource(
    one: { path: string; sha: string; mtime: number; key: string },
    source: ChunkSource
  ): Promise<unknown> {
    return this.transferBudget.run(async () => {
      const expected = { sha: one.sha, size: source.size }
      await this.client.putBlobSource(
        expected,
        source,
        this.requests.signal,
        this.transferBudget.maxChunkBytes
      )
      this.assertHeld()
      await this.spendPreparedUploads([one.sha])
      const response = await this.options.fetch(new URL('/v2/group-assets', this.token.address), {
        method: 'POST',
        signal: this.requests.signal,
        cache: 'no-store',
        headers: {
          authorization: 'Bearer ' + this.token.key,
          'content-type': 'application/json',
          'idempotency-key': one.key,
          ...(this.generation ? { [RESTORE_HEADER]: this.generation } : {}),
        },
        body: JSON.stringify({ path: normalisePath(one.path), ...expected, mtime: one.mtime }),
      })
      this.assertHeld()
      assertResponseGeneration(response, this.generation)
      if (!response.ok)
        throw new EngineError('protocol', 'File publication response is unavailable')
      const result: unknown = await response.json()
      this.assertScopedPayload(result)
      return result
    }, this.requests.signal)
  }
  private assertHeld(): void {
    if (!this.active) throw new EngineError('lost', 'Connection stopped')
    if (this.rootIssue?.kind === 'server-renamed' && !this.rootControl)
      throw new FolderScopeError(
        `Shared folder renamed on the server: ${this.rootIssue.from} → ${this.rootIssue.to}; sync stopped`
      )
    if (this.rootIssue && !this.rootControl)
      throw new AbeleError(
        'scope_unavailable',
        'The local folder is gone; restore it from the server or disconnect'
      )
    this.options.assertHeld?.()
  }
  private source(): ReviewSource {
    if (!this.authority) throw new EngineError('protocol', 'Connection authority is missing')
    return {
      id: this.options.id,
      address: this.token.address,
      spaceId: this.authority.space_id,
      tokenId: this.authority.token_id,
      scope: this.authority.scope,
    }
  }
  private outsideScope(path: string): boolean {
    return (
      !!this.placement &&
      path !== this.placement.server &&
      !path.startsWith(this.placement.server + '/')
    )
  }
  /** Host identity resolution and rooted inventory supply physical spelling, never a wire alias. */
  private assertPhysicalLocalPaths(paths: readonly string[]): void {
    const root = this.options.localRoot ?? this.token.scope.path
    for (const path of paths) {
      assertPhysicalPath(path)
      if (path !== root && !path.startsWith(root + '/'))
        throw new FolderScopeError(
          'The local file is outside this connection; sync stopped: ' + path
        )
    }
  }
  private assertLocalPaths(paths: readonly string[]): void {
    for (const path of paths) {
      try {
        assertPhysicalPath(path)
        // Compare the exact physical root bytes; Unicode normalization grants no access.
        const root = this.placement?.server ?? this.options.localRoot ?? this.token.scope.path
        if (
          this.token.scope.kind !== 'folder' ||
          root === '/' ||
          path === root ||
          path.startsWith(root + '/')
        )
          continue
      } catch {
        /* Malformed physical paths cannot reach filesystem operations. */
      }
      this.runFailure = new FolderScopeError(
        'The local file is outside this connection; sync stopped: ' + path
      )
      this.engine?.pause()
      throw this.runFailure
    }
  }
  private assertIncomingPaths(paths: readonly string[]): void {
    if (this.token.scope.kind !== 'folder' || this.token.scope.path === '/') return
    for (const path of paths) {
      try {
        validatePath(path)
        if (!this.outsideScope(path)) continue
      } catch {
        /* Refuse aliases and traversal. */
      }
      this.runFailure = new FolderScopeError(
        'The server returned a path outside this connection; sync stopped: ' + path
      )
      this.engine?.pause()
      throw this.runFailure
    }
  }
  private assertScopedPayload(value: unknown): void {
    if (!value || typeof value !== 'object') return
    for (const [key, item] of Object.entries(value)) {
      if (
        ['path', 'to_path', 'prev_path', 'conflict_path', 'previousPath'].includes(key) &&
        typeof item === 'string'
      )
        this.assertIncomingPaths([item])
      else this.assertScopedPayload(item)
    }
  }
  private blocked(path: string): boolean {
    // Core asks about directory prefixes as well as concrete paths.
    if (path.endsWith('/')) path = path.slice(0, -1)
    return (
      this.options.localOnly?.(path) === true ||
      this.outsideScope(path) ||
      this.ignoredByRules(this.placement?.toLocal(path) ?? path) ||
      (!this.isRoot() && configurationPath(path, this.options.paths)) ||
      [...this.held].some((held) => withinSyncPath(path, held))
    )
  }
  private isRoot(): boolean {
    const scope = this.authority?.scope ?? this.token.scope
    return scope.kind === 'folder' && scope.path === '/'
  }
  folderScope(): string | undefined {
    return (
      this.options.scopePlacement?.local ??
      (this.token.scope.kind === 'folder'
        ? (this.options.localRoot ?? this.token.scope.path)
        : undefined)
    )
  }
  private async refreshHolds(): Promise<void> {
    const latest = new Map<string, ExecutableCandidate>()
    for (const one of await this.options.reviews.executables.state())
      if (one.source.id === this.options.id) latest.set(one.fileId, one)
    this.held = new Set(
      [...latest.values()]
        .filter((one) => one.status !== 'approved')
        .flatMap((one) => [one.path, ...(one.previousPath ? [one.previousPath] : [])])
    )
  }
  private async reviewItem(
    item: V2ManifestItem,
    previous: string | null,
    cursor: number
  ): Promise<boolean> {
    this.assertIncomingPaths([item.path, ...(previous ? [previous] : [])])
    if (!this.isRoot() && configurationPath(item.path, this.options.paths)) return true
    const baseline = await this.options.state.byFileId(item.file_id)
    if (
      baseline?.versionId === item.version_id &&
      item.kind !== 'directory' &&
      baseline.sha === item.sha &&
      baseline.wirePath === item.path
    )
      return false
    const directory = item.kind === 'directory'
    const directories = directory
      ? (JSON.parse(
          (await this.options.state.getMeta('v2-directories')) ?? '{"directories":[]}'
        ) as { directories: { file_id: string; path: string }[] })
      : null
    const priorDirectory = directories?.directories.find(
      (one) => one.file_id === item.file_id
    )?.path
    const from =
      previous ??
      (directory
        ? priorDirectory !== item.path
          ? (priorDirectory ?? null)
          : null
        : (baseline?.wirePath ?? baseline?.path) !== item.path
          ? (baseline?.wirePath ?? baseline?.path ?? null)
          : null)
    // Creating a directory cannot activate code. Executable files are reviewed individually;
    // directory moves and departures still require review of their affected code paths.
    if (directory && from === null) return false
    if (
      item.kind !== 'script' &&
      ![item.path, from].some(
        (path) => path !== null && executablePath(path, directory, this.options.paths)
      )
    )
      return false
    const prior = (await this.options.reviews.executables.state()).find(
      (one) =>
        one.source.id === this.options.id &&
        one.fileId === item.file_id &&
        one.versionId === item.version_id &&
        one.path === item.path
    )
    if (
      prior &&
      (prior.mtime !== item.mtime ||
        prior.kind !== item.kind ||
        prior.sha !== (directory ? null : item.sha) ||
        (!directory && prior.bytes?.length !== item.size))
    )
      throw new EngineError('lost', 'Immutable executable delivery changed; recovery required')
    if (!prior) {
      const bytes = directory ? null : await this.client.versionBytes(item.file_id, item.version_id)
      this.assertHeld()
      await this.options.reviews.executables.stage({
        source: this.source(),
        fileId: item.file_id,
        versionId: item.version_id,
        path: item.path,
        previousPath: from,
        operation: directory
          ? from
            ? 'move_directory'
            : 'mkdir'
          : from
            ? 'move'
            : baseline
              ? 'modify'
              : 'create',
        directory,
        receivedAt: Date.now(),
        mtime: item.mtime,
        kind: item.kind,
        sha: directory ? null : item.sha,
        bytes,
      })
      await this.options.state.setMeta('token-review-sequence:' + item.version_id, String(cursor))
    }
    return true
  }
  private async reviewDeparture(event: Exclude<V2Change, { type: 'content' }>): Promise<boolean> {
    this.assertIncomingPaths([event.path])
    if (!this.isRoot() && configurationPath(event.path, this.options.paths)) return true
    let directory = false
    const directories = JSON.parse(
      (await this.options.state.getMeta('v2-directories')) ?? '{"directories":[]}'
    ) as { directories: { file_id: string }[] }
    directory = directories.directories.some((one) => one.file_id === event.file_id)
    directory ||= (await this.options.reviews.executables.state()).some(
      (one) => one.source.id === this.options.id && one.fileId === event.file_id && one.directory
    )
    if (!executablePath(event.path, directory, this.options.paths)) return false
    const version = event.type === 'removal' ? 'removal-' + event.cursor : event.version_id
    await this.options.reviews.executables.stage({
      source: this.source(),
      fileId: event.file_id,
      versionId: version,
      path: event.path,
      previousPath: null,
      operation: directory ? 'delete_directory' : event.type === 'removal' ? 'removal' : 'delete',
      directory,
      receivedAt: Date.now(),
      mtime: Date.parse(event.at),
      sha: null,
      bytes: null,
    })
    await this.options.state.setMeta('token-review-sequence:' + version, String(event.cursor))
    return true
  }
  /** A scope recheck walks the manifest at its current head, skipping older departures.
   * Review holds are temporary scope exclusions, so recover their real departure events
   * before core interprets an absent reviewed file as an edit to revive. Absence alone
   * is never deletion authority (including group loss and incomplete manifest pages). */
  private async reviewMissingExecutables(): Promise<void> {
    const latest = new Map<string, ExecutableCandidate>()
    for (const one of await this.options.reviews.executables.state())
      if (one.source.id === this.options.id) latest.set(one.fileId, one)
    const missing = [...latest.values()].filter(
      (one) =>
        !this.manifestIds.has(one.fileId) &&
        !['delete', 'delete_directory', 'removal'].includes(one.operation)
    )
    if (!missing.length) return
    let since = Infinity
    for (const one of missing) {
      const cursor = await this.options.state.getMeta('token-review-sequence:' + one.versionId)
      if (cursor === null) throw new EngineError('lost', 'Executable review cursor is missing')
      const value = Number(cursor)
      if (!Number.isSafeInteger(value) || value < 0)
        throw new EngineError('lost', 'Executable review cursor is invalid')
      since = Math.min(since, value)
    }
    const ids = new Set(missing.map((one) => one.fileId)),
      events = new Map<string, V2Change>()
    let next: string | null = null
    do {
      const url = new URL('/v2/changes', this.token.address)
      url.searchParams.set('since', String(since))
      if (next !== null) url.searchParams.set('next', next)
      const response = await this.trace.run('review departure recovery', () =>
        this.options.fetch(url, {
          headers: { authorization: 'Bearer ' + this.token.key },
          cache: 'no-store',
        })
      )
      this.assertHeld()
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          this.permitted = false
          throw new EngineError('unauthorized', 'Executable departure recovery access closed')
        }
        throw new EngineError('protocol', 'Executable departure recovery failed')
      }
      const page = V2ChangesSchema.parse(await this.received(await response.json()))
      this.assertIncomingPaths(
        page.items.flatMap((event) =>
          event.type === 'content'
            ? [event.path, event.item.path, ...(event.prev_path ? [event.prev_path] : [])]
            : [event.path]
        )
      )
      for (const event of page.items) {
        const id = event.type === 'content' ? event.item.file_id : event.file_id
        if (ids.has(id)) events.set(id, event)
      }
      next = page.next
      if (next !== null && (!Number.isSafeInteger(Number(next)) || Number(next) <= since))
        throw new EngineError('protocol', 'Executable departure recovery did not advance')
      since = page.cursor
    } while (next !== null)
    for (const event of events.values())
      if (event.type !== 'content') await this.reviewDeparture(event)
  }
  private async joinItem(item: V2ManifestItem): Promise<void> {
    this.assertIncomingPaths([item.path])
    if (this.localExcluded(item.path, item.kind === 'directory' ? 0 : item.size)) return
    const reconciliation = await readReconciliation(this.options.state)
    if (reconciliation && reconciliation.phase !== 'complete') return
    if (
      configurationPath(item.path, this.options.paths) &&
      item.path !== this.options.ownSettingsPath
    )
      return
    const identity = await this.options.state.byFileId(item.file_id)
    if (identity && (identity.wirePath ?? identity.path) === item.path) {
      this.assertLocalPaths([identity.path])
      // Core places through this retained physical identity, not the wire-spelled sibling.
      return
    }
    if (item.kind === 'directory' || (await this.options.state.get(item.path))) return
    const inventory = await LocalPaths.forFile(this.options.fs, item.path, this.options.state)
    if (inventory.blocked(item.path)) return
    try {
      item = { ...item, path: inventory.resolve(item.path, 'file') }
    } catch (error) {
      // The ordinary core scan reports aliases; first-contact preservation must not
      // select or overwrite one of them before that scan has run.
      if ((error as { code?: string }).code === 'path_taken') return
      throw error
    }
    const absent = Reflect.get(this.options.fs, Symbol.for('abele.sync.index-absent-v1'))
    if (identity === null && absent && (await absent.call(this.options.fs, item.path))) return
    const before = await this.options.fs.stat(item.path)
    if (!before) return
    if (
      this.options.fs.openRead &&
      this.options.fs.fingerprint &&
      this.options.fs.beginAtomicWrite
    ) {
      await this.joinStreamingItem(item, before)
      return
    }
    const local = await this.options.fs.read(item.path),
      hash = await sha256(local)
    if (hash === item.sha) return
    const incoming = await this.client.versionBytes(item.file_id, item.version_id)
    if (incoming.length !== item.size || (await sha256(incoming)) !== item.sha)
      throw new EngineError('protocol', 'Incoming content integrity mismatch')
    const dot = item.path.lastIndexOf('.'),
      slash = item.path.lastIndexOf('/')
    const stem = dot > slash ? item.path.slice(0, dot) : item.path,
      ext = dot > slash ? item.path.slice(dot) : ''
    const copyName =
      stem + ' (Conflicted copy local ' + before.mtime + ' ' + hash.slice(0, 12) + ')' + ext
    const copy = (await LocalPaths.forPath(this.options.fs, copyName, this.options.state)).resolve(
      copyName,
      'file'
    )
    const work = async () => {
      this.assertHeld()
      await this.assertJoinPlacement(item.path)
      await this.assertJoinPlacement(copy)
      if (await this.options.state.get(item.path)) return
      const current = await this.options.fs.stat(item.path)
      if (
        !current ||
        current.mtime !== before.mtime ||
        (await sha256(await this.options.fs.read(item.path))) !== hash
      )
        throw new EngineError('lost', 'Local file changed during first connection; retry required')
      await this.options.state.setMeta(
        'token-first-connection:' + item.file_id,
        JSON.stringify({
          path: item.path,
          copy,
          localSha: hash,
          remoteSha: item.sha,
          version: item.version_id,
        })
      )
      const exists = await this.options.fs.stat(copy)
      if (exists && (await sha256(await this.options.fs.read(copy))) !== hash)
        throw new EngineError('lost', 'Conflict copy path is occupied')
      if (!exists) await this.options.fs.writeAtomic(copy, local, before.mtime)
      this.assertHeld()
      if ((await sha256(await this.options.fs.read(item.path))) !== hash)
        throw new EngineError('lost', 'Local file changed; preserved conflict copy remains')
      await this.assertJoinPlacement(item.path)
      await this.options.fs.writeAtomic(item.path, incoming, item.mtime)
      this.trace.written(item.path)
    }
    const lease = (this.options.fs as FileSystem & { [key: symbol]: unknown })[
      Symbol.for('abele.sync.placement-v1')
    ] as ((paths: string[], work: () => Promise<void>) => Promise<void>) | undefined
    await (lease ? lease([item.path, copy], work) : work())
  }
  private async assertJoinPlacement(path: string): Promise<void> {
    const inventory = await LocalPaths.forPath(this.options.fs, path, this.options.state)
    if (inventory.blocked(path) || inventory.resolve(path, 'file') !== path)
      throw new EngineError('conflict', 'First-connection placement has a normalization collision')
  }
  private async joinStreamingItem(
    item: Exclude<V2ManifestItem, { kind: 'directory' }>,
    before: { mtime: number; size: number }
  ): Promise<void> {
    const fs = this.options.fs
    const local = await fs.fingerprint(item.path)
    if (local.sha === item.sha) return
    const dot = item.path.lastIndexOf('.'),
      slash = item.path.lastIndexOf('/')
    const stem = dot > slash ? item.path.slice(0, dot) : item.path,
      ext = dot > slash ? item.path.slice(dot) : ''
    const copyName =
      stem + ' (Conflicted copy local ' + before.mtime + ' ' + local.sha.slice(0, 12) + ')' + ext
    const copy = (await LocalPaths.forPath(fs, copyName, this.options.state)).resolve(
      copyName,
      'file'
    )
    const work = async () => {
      this.assertHeld()
      await this.assertJoinPlacement(item.path)
      await this.assertJoinPlacement(copy)
      if (await this.options.state.get(item.path)) return
      const actual = await fs.fingerprint(item.path)
      if (actual.sha !== local.sha || actual.generation !== local.generation)
        throw new EngineError('lost', 'Local file changed during first connection; retry required')
      const incoming = await this.client.openVersion(
        item.file_id,
        item.version_id,
        item,
        this.requests.signal
      )
      let incomingStage
      try {
        incomingStage = await fs.beginAtomicWrite(item.path, item.mtime, local)
      } catch (error) {
        await incoming.close()
        throw error
      }
      await receiveToStage(incoming, incomingStage, item, this.transferBudget, this.requests.signal)
      const afterDownload = await fs.fingerprint(item.path)
      if (afterDownload.sha !== local.sha || afterDownload.generation !== local.generation)
        throw new EngineError('lost', 'Local file changed during first connection; retry required')
      await this.options.state.setMeta(
        'token-first-connection:' + item.file_id,
        JSON.stringify({
          path: item.path,
          copy,
          localSha: local.sha,
          remoteSha: item.sha,
          version: item.version_id,
        })
      )
      if (await fs.stat(copy)) {
        if ((await fs.fingerprint(copy)).sha !== local.sha)
          throw new EngineError('lost', 'Conflict copy path is occupied')
      } else {
        const source = await fs.openRead(item.path, local)
        let stage
        try {
          stage = await fs.beginAtomicWrite(copy, before.mtime, null)
        } catch (error) {
          await source.close()
          throw error
        }
        await downloadToStage(source, stage, local, this.transferBudget, this.requests.signal)
      }
      this.assertHeld()
      if ((await fs.fingerprint(item.path)).sha !== local.sha)
        throw new EngineError('lost', 'Local file changed; preserved conflict copy remains')
      await this.assertJoinPlacement(item.path)
      await incomingStage.commit(this.requests.signal)
      this.trace.written(item.path)
    }
    const placement = Reflect.get(fs, PLACEMENT) as
      | ((paths: string[], work: () => Promise<void>) => Promise<void>)
      | undefined
    await (placement ? placement([item.path, copy], work) : work())
  }
  async pendingLocal(): Promise<number> {
    return (await this.pendingLocalDetails()).count
  }
  async pendingLocalDetails(): Promise<{ count: number; paths: string[] }> {
    this.assertHeld()
    const result = await scan(this.options.fs, this.options.state, {
      excluded: (path, size) =>
        (this.options.uploadAllowed && !this.options.uploadAllowed(path)) ||
        this.blocked(path) ||
        !this.client.includes(path) ||
        this.selectiveExcluded(path, size),
    })
    this.assertHeld()
    const paths = await Promise.all(
      result.ops.map(async (op) =>
        'path' in op ? op.path : 'to_path' in op ? op.to_path : await this.pathFor(op.file_id)
      )
    )
    return {
      count: result.ops.length,
      paths: [
        ...new Set(
          paths
            .filter((path): path is string => path !== null)
            .map((path) => this.placement?.toLocal(path) ?? path)
        ),
      ],
    }
  }
  async start(): Promise<void> {
    if (this.rootIssue) return
    await this.refreshHolds()
    this.assertHeld()
    await this.outbox.restore()
    this.startupReconciliationStarted = true
    this.options.startupMark?.('reconcile-start')
    this.engine.start()
  }
  /** Starting a retry does not prove reachability; only a completed exchange clears offline. */
  get available(): boolean {
    return this.serverAvailable
  }
  /** A completed discovery request is independent of the file engine's last run. */
  discoveryReachable(reachable: boolean): void {
    this.serverAvailable = reachable
  }
  private async checkRoot(): Promise<void> {
    if (
      !this.rootIssue &&
      this.options.rootExists &&
      (await this.options.state.getCursor()) > 0 &&
      !(await this.options.rootExists())
    )
      this.scopeRootGone({ kind: 'deleted' })
    this.assertHeld()
  }
  private fatalFailure: unknown
  private userPaused = false
  private pausePending = false
  private pauseFailure: unknown
  private pauseDrain: Promise<void> | undefined
  private pauseRequest?: { paused: boolean }
  private runFailure: unknown
  /** Inspect on host resume without retrying held decisions or bypassing upload pacing. */
  async inspect(watchGap = true): Promise<void> {
    const fresh = Reflect.get(this.engine, Symbol.for('abele.sync.fresh-inspection-v1'))
    if (!watchGap && typeof fresh === 'function' && (await fresh.call(this.engine))) {
      this.trace.log('sync: inspection reuses settled watcher proof')
      return
    }
    const invalidate = Reflect.get(
      this.options.fs,
      Symbol.for('abele.sync.invalidate-local-scan-v1')
    )
    if (typeof invalidate === 'function') invalidate.call(this.options.fs, watchGap)
    await this.sync(false)
  }
  async sync(retryHeld = true): Promise<void> {
    // Item-set refresh may retire a runtime already captured by its parent's sync.
    // Joining that cancellation must not turn a surviving item into a failed connection.
    if (!this.active) return
    try {
      this.renewIndexWait()
      await this.checkRoot()
      if (retryHeld && this.fatalFailure !== undefined && !this.userPaused) this.quiet.pause(false)
      if (retryHeld) await this.quiet.flush(() => this.syncUnpaced(retryHeld))
      else await this.syncUnpaced(false)
    } catch (error) {
      if (
        !this.active &&
        (error instanceof SyncCancelled ||
          (error instanceof EngineError && error.code === 'lost') ||
          (error instanceof Error && error.name === 'AbortError'))
      )
        return
      throw error
    }
  }
  private async syncUnpaced(retryHeld: boolean): Promise<void> {
    this.runFailure = undefined
    await this.checkRoot()
    await this.refreshHolds()
    this.assertHeld()
    try {
      if (this.fatalFailure !== undefined && !this.userPaused) {
        // Background continuations cannot turn a durable safety stop into a retry loop.
        if (!retryHeld) throw this.fatalFailure
        this.fatalFailure = undefined
        this.engine.resume()
      }
      // Continuation must retain file backoff after the user's first retry.
      let explicitRetry = retryHeld
      do {
        await this.syncThroughReviews(explicitRetry)
        explicitRetry = false
        if (this.runFailure !== undefined) break
        // A bounded discovery pass is not a completed first upload. Join its
        // continuation while this connection can read, retaining the per-pass
        // cancellation, checkpoints and incoming-transfer priority.
      } while (
        this.active &&
        !this.userPaused &&
        this.engine.status.state === 'idle' &&
        this.localContentScan.pending &&
        this.discoveryPriority.available
      )
      if (this.runFailure !== undefined && !this.yieldedForReview(this.runFailure))
        throw this.runFailure
      await this.options.exchanged?.()
      await this.outbox.drain(retryHeld)
    } catch (error) {
      if (this.rootIssue) this.assertHeld()
      if (this.runFailure !== undefined && !this.yieldedForReview(this.runFailure))
        throw this.runFailure
      if (!(error instanceof SyncCancelled)) throw error
      console.debug('[abele-sync] sync intentionally interrupted')
    }
  }
  private async publishRetainedCopies(): Promise<void> {
    if (!this.options.retainedChanged) return
    const items: ConnectionItem[] = []
    for (const entry of await new RetainedShareCopies(this.options.state).read()) {
      if (this.client.includes(entry.wirePath)) continue
      const stat = await this.options.fs.stat(entry.path)
      if (!stat) continue
      const fingerprint = await fingerprintFile(this.options.fs, entry.path, sha256)
      const edited = fingerprint.sha === entry.sha && fingerprint.size === entry.size ? 0 : 1
      const physical = this.placement?.toLocal(entry.path) ?? entry.path
      items.push({
        id: 'retained:' + this.options.id + ':' + entry.fileId,
        kind: 'file',
        path: physical,
        state: { kind: 'detached' },
        files: 1,
        edited,
        kept: !edited && (await this.options.covers(physical)) ? 1 : 0,
      })
    }
    this.options.retainedChanged(items)
  }
  async removeRetainedCopy(id: string): Promise<void> {
    await this.engine.runExclusive(async () => {
      this.assertHeld()
      const retained = new RetainedShareCopies(this.options.state)
      const entry = (await retained.read()).find(
        (one) => 'retained:' + this.options.id + ':' + one.fileId === id
      )
      if (!entry || this.client.includes(entry.wirePath))
        throw new Error('This file is shared again; its copy is kept')
      const work = async () => {
        this.assertHeld()
        const physical = this.placement?.toLocal(entry.path) ?? entry.path
        if (await this.options.covers(physical))
          throw new Error('Another connection still shares this file; its copy is kept')
        const before = await this.options.fs.stat(entry.path)
        if (!before) {
          await retained.forget(entry.fileId)
          return
        }
        const fingerprint = await fingerprintFile(this.options.fs, entry.path, sha256)
        const latest = await this.options.fs.stat(entry.path)
        if (
          fingerprint.sha !== entry.sha ||
          fingerprint.size !== entry.size ||
          !latest ||
          latest.mtime !== before.mtime ||
          latest.size !== before.size
        )
          throw new Error('This file was edited here; its copy is kept')
        await this.options.fs.remove(entry.path)
        await retained.forget(entry.fileId)
      }
      const placement = Reflect.get(this.options.fs, PLACEMENT) as
        | ((paths: string[], work: () => Promise<void>, preserve: boolean) => Promise<void>)
        | undefined
      await (placement ? placement([entry.path], work, false) : work())
      await this.publishRetainedCopies()
    })
  }
  /** A run an approved installation stopped on purpose is not the caller's failure: an
   * offline error while installing (the engine's own `sync stopped` included) waits for the
   * installation and its restarted engine, then asks again and returns that run's result. */
  private yieldedForReview(error: unknown, since = this.reviewInterruptions): boolean {
    return (
      error === this.reviewYielded ||
      (error instanceof EngineError &&
        error.code === 'offline' &&
        (this.reviewYield > 0 || this.reviewInterruptions !== since))
    )
  }
  private async syncThroughReviews(explicitRetry = false): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      const since = this.reviewInterruptions
      try {
        if (
          explicitRetry &&
          attempt === 0 &&
          this.engine.status.waitingFiles?.some((one) => one.local || one.phase === 'recovery')
        )
          await this.engine.retryNow()
        else await this.engine.sync()
        return
      } catch (error) {
        if (attempt >= 3 || !this.active || !this.yieldedForReview(error, since)) throw error
        console.debug('[abele-sync] sync yielded to an approved installation; syncing again')
        await this.reviewApplications
        this.assertHeld()
      }
    }
  }
  private async fingerprintForUpload(
    fs: FileSystem,
    path: string,
    signal = this.comparisonCancellation.signal
  ) {
    const run = this.comparisonRun
    const current = () => {
      if (signal.aborted || !this.active || run !== this.comparisonRun) throw new SyncCancelled()
    }
    const fingerprint = Reflect.get(fs, FINGERPRINT_UPLOAD) as
      | undefined
      | ((
          path: string,
          consume: (identity: { size: number; sha: string }, source: ChunkSource) => Promise<void>,
          signal: AbortSignal,
          acknowledged: (identity: { size: number; sha: string }) => boolean
        ) => Promise<unknown>)
    if (!fingerprint) return undefined
    current()
    const pending = this.uploadFingerprints.get(path)
    // Scan and publication can supply distinct cancellation signals for the same
    // active cycle. They share one pinned source; its owning call still cancels it.
    if (pending?.run === run) return pending.work
    const work = this.transferBudget.run(() => {
      current()
      return fingerprint.call(
        fs,
        path,
        async (identity: { size: number; sha: string }, source: ChunkSource) => {
          current()
          this.assertHeld()
          try {
            const present = await this.client.hasBlob(identity.sha, signal)
            current()
            if (present) return
            this.assertHeld()
            await this.client.putBlobSource(
              identity,
              source,
              signal,
              this.transferBudget.maxChunkBytes
            )
          } catch (error) {
            if (!earlyUploadRefusal(error)) throw error
            console.debug(
              '[abele-sync] early blob refused; retaining ordinary push verdict',
              error.code
            )
            return
          }
          this.wholeReadUploads.add(identity.sha)
          const preparedAt = await this.preparedUploads.preparedAt(identity.sha)
          if (preparedAt !== undefined) this.rememberUploadEntitlement(identity.sha, preparedAt)
        },
        signal,
        (identity: { sha: string }) => this.wholeReadUploads.has(identity.sha)
      )
    })
    const owned = { signal, run, work }
    const retire = () => {
      if (this.uploadFingerprints.get(path) === owned) this.uploadFingerprints.delete(path)
    }
    this.uploadFingerprints.set(path, owned)
    signal.addEventListener('abort', retire, { once: true })
    try {
      const result = await work
      current()
      return result
    } finally {
      signal.removeEventListener('abort', retire)
      retire()
    }
  }
  async reconcile(): Promise<void> {
    this.assertHeld()
    await this.engine.reconcile()
  }
  invalidate(): void {
    window.clearTimeout(this.localContentTimer)
    this.localContentTimer = undefined
    this.cancelStartupIdle()
    this.indexWaitCancellation.abort()
    this.check?.stop()
    this.quiet.stop()
    this.active = false
    this.updateDiscoveryPriority()
    const retention = Reflect.get(this.options.fs, Symbol.for('abele.sync.retention-idle-v1'))
    if (typeof retention === 'function') void retention.call(this.options.fs, false)
    // Revoke transport before optional host cleanup: unload cannot await a drain.
    this.requests.abort()
    this.clearActivity()
    const unroot = this.unroot
    this.unroot = undefined
    unroot?.()
  }
  async close(): Promise<void> {
    const failures: unknown[] = []
    try {
      this.invalidate()
      const retention = Reflect.get(this.options.fs, Symbol.for('abele.sync.retention-idle-v1'))
      if (typeof retention === 'function') await retention.call(this.options.fs, false)
    } catch (error) {
      failures.push(error)
    }
    try {
      await this.engine.stop()
    } catch (error) {
      failures.push(error)
    }
    try {
      await this.outbox.close()
    } catch (error) {
      failures.push(error)
    }
    try {
      this.unstatus()
    } catch (error) {
      failures.push(error)
    }
    this.transportObservers.clear()
    this.compared.clear()
    this.held.clear()
    this.manifestIds.clear()
    this.manifestDeliveries.clear()
    this.manifestDeliveryPage = undefined
    this.assetPaths.clear()
    this.incomingNames.clear()
    this.receivedPaths.clear()
    this.uploadNames.clear()
    this.authority = null
    this.ignore = null
    if (failures.length === 1) throw failures[0]
    if (failures.length) throw new AggregateError(failures, 'Sync runtime cleanup failed')
  }
  /** Root cleanup only: a departed connection may retain no runnable installation
   * while still owning a committed cleanup chain. Drain it before authority leaves.
   */
  async prepareConnectionChange(leaving = false): Promise<void> {
    if (!this.active) this.assertHeld()
    this.options.assertHeld?.()
    // A stopped/renamed public root does not prevent leaving when no private
    // cleanup owner exists. No filesystem access is needed for this check.
    const state = this.options.engineState ?? this.options.state
    const pending = async () =>
      !!(await state.getMeta?.('pull-cleanup-head')) ||
      !!(await state.metadataKeys?.('removal-'))?.some((key) => removalRecoveryKey('plugin:' + key))
    if (!(await pending())) return this.settleAbandonedReceipts()
    const assertCurrent = () => {
      if (!leaving || !this.active) this.assertHeld()
      else this.options.assertHeld?.()
    }
    assertCurrent()
    await this.engine.runExclusive(async () => {
      const peers = this.options.peerPublications?.()
      const recover = async () => {
        assertCurrent()
        await recoverPendingPullWrites(this.options.fs, state, [])
        await recoverRemovals(this.options.fs, state, { peerPublications: peers })
        if (await pending()) throw new EngineError('io', 'Connection cleanup requires recovery')
        assertCurrent()
      }
      if (peers) await peers.withEffectTurn(recover)
      else await recover()
    })
    await this.settleAbandonedReceipts()
  }
  /** The safety check that follows names whatever this could not settle. */
  private async settleAbandonedReceipts(): Promise<void> {
    const receipts = this.options.abandonedReceipts
    try {
      if (await receipts?.any()) await this.engine.runExclusive(() => receipts.settle())
    } catch (error) {
      console.debug('[abele-sync] what interrupted downloads left is kept', error)
    }
  }
  async disconnect(): Promise<void> {
    this.invalidate()
    await this.close()
  }
  async pauseForDisconnect(): Promise<void> {
    // A missing or renamed root already stopped its producers. Ordinary Pause
    // rejects that root, but leaving must still drain and check its private state.
    if (this.rootIssue) this.pauseEngine()
    else await this.pause(true)
    // Existing reads must release the engine queue before disconnect hydration
    // can enter it. Keep the transport owner alive for new authenticated reads.
    for (const request of this.readRequests) request.abort()
  }
  private pauseEngine(): void {
    this.indexWaitCancellation.abort()
    this.quiet.pause(true)
    this.comparisonCancellation.abort()
    this.engine.pause()
  }
  async pause(paused: boolean, { waitForExchange = true } = {}): Promise<void> {
    this.assertHeld()
    const request = { paused }
    this.pauseRequest = request
    if (this.pauseDrain !== undefined) {
      if (paused) return this.pauseDrain
      await this.pauseDrain.catch(() => {})
      if (this.pauseRequest !== request) return
    }
    this.userPaused = paused
    this.pauseFailure = undefined
    if (paused) {
      this.pausePending = true
      this.pauseEngine()
      // Cancellation stops producers. Join issued mutations and their barriers;
      // an abandoned read or network probe must not hold up a durable pause.
      const work = Promise.resolve().then(() => this.options.settleDurability?.())
      const drain = boundedNativeRead(work, 'pause durability', undefined, undefined, false, 1500)
      this.pauseDrain = drain
      try {
        await drain
      } catch (error) {
        this.pauseFailure = error
        throw error
      } finally {
        this.pausePending = false
        this.pauseDrain = undefined
        if (this.pauseRequest.paused) this.options.changed(this.engine.status)
      }
    } else {
      this.renewIndexWait()
      this.fatalFailure = undefined
      this.runFailure = undefined
      this.quiet.pause(false)
      this.engine.resume()
      // Resume starts a run asynchronously. Join it before exposing a fresh host
      // comparison, so its preparation cannot revoke work begun after this call.
      if (waitForExchange) await this.engine.runExclusive(async () => {})
    }
  }
  async resolve(fileId: string): Promise<ConsentTarget | null> {
    return this.options.localFiles?.resolve(fileId) ?? null
  }
  /** A stopped or unavailable runtime cannot prove non-membership for copy removal. */
  get coverageAvailable(): boolean {
    return (
      this.active &&
      this.permitted &&
      this.engine.status.lastSyncAt != null &&
      !['offline', 'error', 'starting', 'joining', 'scope_unavailable', 'scope_updating'].includes(
        this.engine.status.state
      )
    )
  }
  covers(path: string): boolean {
    return (
      this.active &&
      this.permitted &&
      (!this.placement ||
        path === this.placement.local ||
        path.startsWith(this.placement.local + '/')) &&
      this.client.includes(this.placement?.toServer(path, 'TokenEngineRuntime') ?? path) &&
      !(!this.isRoot() && configurationPath(path, this.options.paths))
    )
  }
  acceptsLocal(path: string, size: number): boolean {
    return (
      this.covers(path) &&
      !this.localExcluded(this.placement?.toServer(path, 'TokenEngineRuntime') ?? path, size)
    )
  }
  private async takeOver(items: (readonly [string, V2ManifestItem | null])[]): Promise<void> {
    await this.options.takeOver?.(
      new Map(
        items.map(([id, item]) => [
          id,
          item && item.kind !== 'directory'
            ? {
                path: item.path,
                versionId: item.version_id,
                sha: item.sha,
                size: item.size,
                mtime: item.mtime,
              }
            : null,
        ])
      ),
      (path, size) => this.localExcluded(path, size)
    )
  }
  private localExcluded(path: string, size: number): boolean {
    if (this.options.localOnly?.(path) || this.outsideScope(path)) return true
    path = this.placement?.toLocal(path) ?? path
    return (
      this.ignoredByRules(path) ||
      (!this.isRoot() && configurationPath(path, this.options.paths)) ||
      this.selectiveExcluded(path, size)
    )
  }
  private ignoredByRules(path: string): boolean {
    if (this.ignoreMemoRules !== this.ignore) {
      this.ignoreMemoRules = this.ignore
      this.ignoreResults.clear()
    }
    if (!this.ignore) return false
    const known = this.ignoreResults.get(path)
    if (known !== undefined) return known
    const result = this.ignore.ignores(path)
    if (this.ignoreResults.size >= 131_072) this.ignoreResults.clear()
    this.ignoreResults.set(path, result)
    return result
  }
  private readonly selectiveExclusions = new Map<string, Map<number, boolean>>()
  private selectiveExcluded(path: string, size: number): boolean {
    const known = this.selectiveExclusions.get(path)?.get(size)
    if (known !== undefined) return known
    const result = isExcluded(
      path,
      size,
      this.selective,
      this.options.paths?.scriptsFolder ?? 'Scripts'
    )
    if (this.selectiveExclusions.size >= 131_072) this.selectiveExclusions.clear()
    let sizes = this.selectiveExclusions.get(path)
    if (!sizes) this.selectiveExclusions.set(path, (sizes = new Map()))
    sizes.set(size, result)
    return result
  }
  async pathFor(fileId: string): Promise<string | null> {
    const path = (await this.options.state.byFileId(fileId))?.path
    return path ? (this.placement?.toLocal(path) ?? path) : null
  }
  async entryFor(path: string) {
    path = this.placement?.toServer(path, 'TokenEngineRuntime') ?? path
    const exact = await this.options.state.get(path)
    if (exact) return this.placement?.localMetadata(exact) ?? exact
    const key = path.normalize('NFC')
    let match = null
    for await (const entry of this.options.state.all()) {
      if (entry.wirePath === key) {
        if (match) return null
        match = entry
      }
    }
    return match ? (this.placement?.localMetadata(match) ?? match) : null
  }
  historyClient(): V2EngineClient {
    if (!this.placement) return this.client
    const placement = this.placement
    return new Proxy(this.client, {
      get(target, key) {
        const value = Reflect.get(target, key)
        if (['versions', 'trash', 'restore', 'restoreDeleted'].includes(String(key)))
          return async (...args: unknown[]) =>
            placement.localMetadata(await value.apply(target, args))
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  }
  localPath(path: string): string {
    return this.placement?.toLocal(path) ?? path
  }
  async heldDeletes() {
    const held = await this.engine.heldDeletes()
    return this.placement?.localMetadata(held) ?? held
  }
  decideDeletes(kind: 'confirm' | 'restore', ids: readonly string[]) {
    return this.actions.decideDeletes(kind, ids)
  }
  async deferred() {
    const deferred = await this.engine.deferred()
    return this.placement?.localMetadata(deferred) ?? deferred
  }
  applyDeferred(ids: readonly string[]) {
    return this.actions.applyDeferred(ids)
  }
  keepLocal(paths: string[] | undefined, ids: readonly string[]) {
    return this.engine.keepLocal(
      paths?.map((path) => this.placement?.toServer(path, 'TokenEngineRuntime') ?? path),
      ids
    )
  }
  async opened(path: string): Promise<{ source: ReviewSource; noteId: string }[]> {
    if (!path.endsWith('.md') || this.token.scope.kind !== 'group' || !this.covers(path)) return []
    this.assertHeld()
    const entry = await this.options.state.get(path)
    if (!entry) return []
    const note = await this.options.localFiles?.note(path)
    if (!note) return []
    const source = this.source()
    for (const target of note.targets) {
      const received = await this.options.state.get(target.path)
      if (
        received &&
        received.sha === (await fingerprintFile(this.options.fs, target.path, sha256)).sha
      )
        await this.options.reviews.attachments.recordReceived(source, target.id)
    }
    await this.options.reviews.attachments.observeNote(
      source,
      note.id,
      note.targets.map((one) => one.id)
    )
    return [{ source, noteId: note.id }]
  }
  async publishAttachment(id: string): Promise<void> {
    this.assertHeld()
    const target = await this.resolve(id)
    if (!target || !(await this.options.reviews.attachments.mayUpload(this.source(), target)))
      throw new Error('File publication is not approved')
    this.assertLocalPaths([target.path])
    await this.options.preparePlacement?.([target.path])
    const capture = async () => {
      this.assertHeld()
      const current = await this.resolve(id),
        before = await this.options.fs.stat(target.path)
      if (!current || current.path !== target.path || !before)
        throw new Error('File is no longer available')
      if (this.options.fs.openRead && this.options.fs.beginAtomicWrite) {
        const identity = await fingerprintFile(this.options.fs, target.path, sha256)
        const source = await this.options.fs.openRead(target.path)
        let stage
        try {
          stage = await this.options.fs.beginAtomicWrite(target.path, before.mtime, identity)
        } catch (error) {
          await source.close()
          throw error
        }
        await receiveToStage(source, stage, identity, this.transferBudget, this.requests.signal)
        const after = await this.options.fs.stat(target.path)
        if (
          !after ||
          before.size !== after.size ||
          before.mtime !== after.mtime ||
          (await fingerprintFile(this.options.fs, target.path, sha256)).sha !== identity.sha ||
          (await this.resolve(id))?.path !== target.path
        )
          throw new Error('File changed during publication capture; retry from the current file')
        return {
          id,
          path: target.path,
          bytes: new Uint8Array(),
          source: { id: stage.id, size: identity.size },
          sha: identity.sha,
          mtime: before.mtime,
        }
      }
      const bytes = await this.options.fs.read(target.path),
        hash = await sha256(bytes),
        after = await this.options.fs.stat(target.path)
      if (
        !after ||
        before.size !== after.size ||
        before.mtime !== after.mtime ||
        bytes.length !== after.size ||
        (await sha256(await this.options.fs.read(target.path))) !== hash ||
        (await this.resolve(id))?.path !== target.path
      )
        throw new Error('File changed during publication capture; retry from the current file')
      this.assertHeld()
      return { id, path: target.path, bytes: bytes.slice(), sha: hash, mtime: before.mtime }
    }
    const placement = Reflect.get(this.options.fs, PLACEMENT) as
      | (<T>(paths: string[], work: () => Promise<T>) => Promise<T>)
      | undefined
    const copy = placement ? await placement([target.path], capture) : await capture()
    // Enqueue after releasing the path lease: core may itself be waiting for that lease.
    const key = await this.outbox.enqueue(copy)
    await this.outbox.drain(false, key)
    await this.syncThroughReviews()
  }
  publications() {
    return this.outbox.state()
  }
  private applyReviewed(work: () => Promise<void>): Promise<void> {
    const next = this.reviewApplications.then(() => this.applyReviewedNow(work))
    this.reviewApplications = next.catch(() => {})
    return next
  }
  private async applyReviewedNow(work: () => Promise<void>): Promise<void> {
    // Yield blocked reads through the engine scheduler; issued writes still settle.
    // Restarting preserves the engine's pause state and resumes the retained pull.
    const interrupted = this.engine.status.state === 'syncing'
    if (interrupted) {
      this.reviewYield++
      this.reviewInterruptions++
    }
    try {
      if (interrupted) {
        this.indexWaitCancellation.abort()
        // Manifest reads stage review metadata in the host, so core waits for them
        // like writes. Cancel only their network wait, before response processing.
        for (const request of this.readRequests) request.abort()
        await this.engine.stop()
      }
      await this.engine.runExclusive(work)
      await this.refreshHolds()
    } finally {
      if (interrupted) this.reviewYield--
      if (interrupted && this.active && !this.rootIssue) {
        this.renewIndexWait()
        this.engine.start()
      }
    }
  }

  async apply(candidate: ExecutableCandidate, assertAllowed: () => void = () => {}): Promise<void> {
    this.assertHeld()
    if (candidate.source.id !== this.options.id) throw new Error('Review connection changed')
    if (
      this.options.expectedSource &&
      sourceIdentity(candidate.source) !== sourceIdentity(this.options.expectedSource)
    )
      throw new Error('Review source binding changed')
    this.assertIncomingPaths([
      candidate.path,
      ...(candidate.previousPath ? [candidate.previousPath] : []),
    ])
    await this.applyReviewed(async () => {
      this.assertHeld()
      const key = 'token-reviewed-apply:' + candidate.id
      if (await this.options.state.getMeta(key)) return
      if (!(await this.options.reviews.executables.state()).some((one) => one.id === candidate.id))
        throw new EngineError('lost', 'Review belongs to a retired server generation')
      assertAllowed()
      const fs = reviewFileSystem(this.options.fs, assertAllowed)
      if (candidate.directory) {
        await this.applyDirectory(candidate, fs)
      } else {
        const prior = await this.options.state.byFileId(candidate.fileId)
        if (prior?.versionId !== candidate.versionId) {
          const bytes = candidate.bytes === null ? null : Uint8Array.from(candidate.bytes)
          if (bytes && (await sha256(bytes)) !== candidate.sha)
            throw new Error('Reviewed content changed')
          const localClient = new Proxy(this.client, {
            get(target, name) {
              if (name === 'versionBytes')
                return async (fileId: string, versionId: string) => {
                  if (fileId !== candidate.fileId || versionId !== candidate.versionId || !bytes)
                    throw new Error('Unreviewed content requested')
                  return bytes.slice()
                }
              if (name === 'openVersion')
                return async (
                  fileId: string,
                  versionId: string,
                  expected: { size: number; sha: string }
                ) => {
                  if (
                    fileId !== candidate.fileId ||
                    versionId !== candidate.versionId ||
                    expected.sha !== candidate.sha ||
                    expected.size !== bytes?.length
                  )
                    throw new Error('Unreviewed content requested')
                  return {
                    size: bytes.length,
                    read: async (offset: number, length: number) =>
                      bytes.slice(offset, offset + length),
                    assertUnchanged: async () => {},
                    close: async () => {},
                  }
                }
              if (name === 'getBlob')
                return async (sha: string) => {
                  if (sha !== candidate.sha || !bytes)
                    throw new Error('Unreviewed content requested')
                  return bytes.slice()
                }
              const value = Reflect.get(target, name)
              return typeof value === 'function' ? value.bind(target) : value
            },
          }) as EngineClient
          const change: ChangeItem = {
            seq:
              Number(
                await this.options.state.getMeta('token-review-sequence:' + candidate.versionId)
              ) || 0,
            file_id: candidate.fileId,
            version_id: candidate.versionId,
            path: candidate.path,
            prev_path: candidate.previousPath,
            op:
              candidate.operation === 'delete' || candidate.operation === 'removal'
                ? 'delete'
                : candidate.previousPath
                  ? 'move'
                  : 'modify',
            kind: candidate.kind === 'directory' ? 'script' : (candidate.kind ?? 'script'),
            sha: candidate.sha,
            size: bytes?.length ?? null,
            mtime: bytes ? candidate.mtime : null,
            actor: { kind: 'key', id: candidate.source.tokenId, name: 'token connection' },
            at: new Date(candidate.receivedAt).toISOString(),
          }
          if (candidate.operation === 'removal' && (await this.options.covers(candidate.path))) {
            assertAllowed()
            if (prior) await this.options.state.delete(prior.path)
          } else {
            assertAllowed()
            const result = await applyStaged(localClient, fs, this.options.state, [change], {
              filter: { excluded: () => false },
              dirty: new Set(),
              expected: new ExpectedWrites(),
              preserveMissing: new Set(prior ? [prior.fileId] : []),
            })
            if (result.held.length)
              throw new Error('The local file changed; this version remains pending')
          }
        }
      }
      await this.options.state.setMeta(key, candidate.versionId)
    })
  }
  private async applyDirectory(candidate: ExecutableCandidate, fs: FileSystem): Promise<void> {
    const work = async () => {
      const local = new V2EngineClient(this.options.encoded, {
        item: this.options.item,
        fetch: async (input) => {
          const path = new URL(
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          ).pathname
          if (path === '/v2/connection')
            return Response.json({
              protocol: 2,
              token_id: candidate.source.tokenId,
              space_id: candidate.source.spaceId,
              scope: candidate.source.scope,
              status: 'active',
              limits: { max_file_bytes: Number.MAX_SAFE_INTEGER, quota_bytes: null },
            })
          if (path === '/v2/manifest')
            return Response.json({
              cursor: 0,
              next: null,
              items: [
                {
                  file_id: candidate.fileId,
                  version_id: candidate.versionId,
                  kind: 'directory',
                  path: candidate.path,
                  mtime: candidate.mtime,
                },
              ],
            })
          if (path === '/v2/changes')
            return Response.json({
              cursor: 0,
              next: null,
              items: [
                {
                  type: 'delete',
                  cursor: 0,
                  file_id: candidate.fileId,
                  version_id: candidate.versionId,
                  path: candidate.path,
                  at: new Date(candidate.mtime).toISOString(),
                },
              ],
            })
          throw new Error('Approval cannot make a network request')
        },
      })
      await local.prepare(fs, this.options.state)
      if (candidate.operation === 'delete_directory') await local.changes(0)
      else await local.manifest(null)
      await local.finishPull()
    }
    await work()
  }
}
