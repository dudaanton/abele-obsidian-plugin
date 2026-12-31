import { Notice } from 'obsidian'
import { DirectoryScopeError } from './vaultDirectories'
import {
  DeviceScopedConnections,
  SCOPE_OWNED_BY,
  SCOPE_SOURCE,
  SCOPE_STOPPED,
} from './deviceScopedConnections'
import { checkedDeviceScope, readDeviceScope, writeDeviceScope } from './deviceScope'
import type { ShareItem, SyncPauseOptions } from './shareSets'
import { scopeInventory } from './deviceScopeInventory'
import { SyncTaskBudget } from './syncTaskBudget'
import { publishVaultCheck } from './vaultCheck'
import { SyncCancelled } from '@abele/sync-sdk/core'
import { settingsSyncText } from '@/i18n/settingsSync'
import { STARTUP_STOP } from './startupSafety'
import { ActivityHistory, type ConnectionEvents } from './activityHistory'
import { ServerDeleteWait, type DeletionSafetyPhase } from '@/components/sync/serverDelete'
import { OnlyOnServer, type OffloadedFile } from './external/onlyOnServer'
import {
  ACCESS_OVER,
  SERVER_DELETE,
  mayHaveBeenSent,
  savedDeletion,
  type ServerDeletion,
  declined,
  type DeletionEnding,
} from './serverDeletion'
import { DeletionFences, LOCAL_ONLY_PENDING } from './deletionFences'
import { t } from '@/i18n'
import { englishSyncText, type SyncText } from './presentation'
import { MobileWholeReadLimitError } from './mobileWholeRead'
import { FolderScopeError } from './scopedFileSystem'
import { nativeSyncFailure } from './mobileTransport'
import { LocalPlacementError } from './localFolderPlacement'
import { markRaw, shallowRef } from 'vue'
import {
  TokenConnectionRegistry,
  type DeviceTokenSecrets,
  type TokenConnectionRecord,
} from './tokenConnectionRegistry'
import { V2Client, decodeAccessToken, V2ClientError } from './v2/client'
import type { V2Manifest, V2Scope, V2TokenInfo } from './v2/contract'
import type { ExecutableCandidate, ExecutableApplyPort } from './executableReview'
import type { ConsentResolvePort, AttachmentQuestion } from './attachmentConsent'
import type { openDeviceReviews } from './openDeviceReviews'
import { reviewSourceOf, sourceIdentity, type ReviewSource } from './reviewState'
import { transferText } from './transferProgress'
import { TokenItemSets } from './tokenItemSets'
import { yieldSyncTask } from './syncTaskBudget'

/** Its owner deleted what this connection opens; the device stops and keeps every file. */
export const SCOPE_DELETED = 'Deleted on the server. Every file stays on this device.'
export function connectionError(
  error: unknown,
  startup = false,
  text: SyncText = englishSyncText
): string {
  if (error instanceof DirectoryScopeError) return text(error.message)
  if (error instanceof MobileWholeReadLimitError) return text(error.message)
  if (error instanceof LocalPlacementError || error instanceof FolderScopeError)
    return text(error.message)
  const native = nativeSyncFailure(error)
  if (native) return text(native.message)
  if (error instanceof ConnectStageError) return text(error.message)
  if (error instanceof Error && /External files:|Sync recovery required/.test(error.message))
    return startup
      ? text(error.message)
      : text('Sync recovery required. Files and connection have been kept.')
  const code = (error as { code?: string } | null)?.code
  if (
    code === 'offline' &&
    error instanceof Error &&
    /was cut off before its body arrived/.test(error.message)
  )
    return text('The server response was cut off before it finished. Try syncing again.')
  if (error instanceof FolderScopeError) return text(error.message)
  if (code === 'startup-stage' && error instanceof Error) return text(error.message)
  return text(
    (
      {
        'bad-token': 'This token is damaged or incomplete. Paste the whole token again.',
        unreachable: 'The server is not reachable. Check your connection and try again.',
        revoked: 'Access is closed. Ask for a new token.',
        unauthorized: 'Access is closed. Ask for a new token.',
        offline: 'The server is not reachable. Check your connection and try again.',
        scope_updating: 'The group is still being prepared. File exchange has not started.',
        quota_exceeded: 'The server is full. Your unsent files stay on this device.',
        too_large: 'This file is too large for the server. It stays on this device.',
        quota_waiting:
          'The server is full. The file stays here and can be sent after space is available.',
        forbidden: 'This connection does not allow that action.',
        protocol: 'The server response could not be trusted; sync stopped. Local files were kept.',
        scope_unavailable: 'This folder or group is no longer available.',
        scope_deleted: SCOPE_DELETED,
      } as Record<string, string>
    )[code ?? ''] ??
      (startup && error instanceof Error && error.message
        ? error.message
        : 'The action could not finish. Your files have been kept. Try again.')
  )
}
class ConnectStageError extends Error {}
export function failureDetails(error: unknown): {
  reason: string
  code?: string
  kind?: string
  substep?: string
  stack?: string[]
  causes?: { kind?: string; message: string; code?: string }[]
  recoveryRecord?: { kind: string; id: string; path: string }
} {
  const seen = new Set<unknown>()
  const causes: { kind?: string; message: string; code?: string }[] = []
  let substep: string | undefined
  let recoveryRecord: { kind: string; id: string; path: string } | undefined
  while (error && typeof error === 'object' && !seen.has(error)) {
    seen.add(error)
    const kind = error instanceof Error ? error.name : undefined
    const message = Reflect.get(error, 'message')
    const code = Reflect.get(error, 'code')
    const currentSubstep = Reflect.get(error, 'recoverySubstep')
    if (typeof currentSubstep === 'string') substep = currentSubstep
    const currentRecord = Reflect.get(error, 'recoveryRecord')
    if (
      currentRecord &&
      typeof currentRecord === 'object' &&
      typeof Reflect.get(currentRecord, 'kind') === 'string' &&
      typeof Reflect.get(currentRecord, 'id') === 'string' &&
      typeof Reflect.get(currentRecord, 'path') === 'string'
    )
      recoveryRecord = currentRecord as { kind: string; id: string; path: string }
    causes.push({
      ...(typeof kind === 'string' ? { kind } : {}),
      message: typeof message === 'string' ? message : String(error),
      ...(typeof code === 'string' ? { code } : {}),
    })
    if (causes.length >= 6) break
    const cause = Reflect.get(error, 'cause')
    if (!cause || seen.has(cause)) break
    error = cause
  }
  const code = error && typeof error === 'object' ? Reflect.get(error, 'code') : undefined
  const kind = error instanceof Error ? error.name : undefined
  const stack = error instanceof Error ? error.stack?.split('\n').slice(0, 8) : undefined
  const message = error && typeof error === 'object' ? Reflect.get(error, 'message') : error
  return {
    reason: typeof message === 'string' ? message : 'Unknown sync failure',
    ...(typeof code === 'string' ? { code } : {}),
    ...(typeof kind === 'string' ? { kind } : {}),
    ...(typeof substep === 'string' ? { substep } : {}),
    ...(stack ? { stack } : {}),
    ...(causes.length ? { causes } : {}),
    ...(recoveryRecord ? { recoveryRecord } : {}),
  }
}
/** Bound an individual stage and revoke its permission to perform later effects. */
export async function connectStage<T>(
  name: string,
  message: string,
  work: (assertCurrent: () => void, signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
  clock: Pick<Window, 'setTimeout' | 'clearTimeout'> = window
): Promise<T> {
  const controller = new AbortController()
  const failure = new ConnectStageError(message)
  const assertCurrent = () => {
    if (Date.now() - started >= 10000) controller.abort()
    if (controller.signal.aborted) throw failure
  }
  const started = Date.now()
  let timer: ReturnType<typeof clock.setTimeout> | undefined
  const cancel = () => controller.abort()
  signal?.addEventListener('abort', cancel, { once: true })
  if (signal?.aborted) cancel()
  try {
    return await Promise.race([
      Promise.resolve().then(() => {
        assertCurrent()
        return work(assertCurrent, controller.signal)
      }),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(failure), { once: true })
        if (controller.signal.aborted) reject(failure)
        timer = clock.setTimeout(cancel, 10000)
      }),
    ])
  } catch (error) {
    controller.abort()
    if (signal?.aborted) throw error instanceof SyncCancelled ? error : new SyncCancelled()
    if (
      error instanceof SyncCancelled ||
      error instanceof V2ClientError ||
      error instanceof ConnectStageError ||
      /Sync recovery required|External files:/.test(String(error))
    )
      throw error
    failure.cause = error
    throw failure
  } finally {
    clock.clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    console.debug(
      '[Abele Connect]',
      name,
      Date.now() - started,
      'ms',
      controller.signal.aborted ? 'failed' : 'complete'
    )
  }
}
/** The server's stand-in path for a grant whose folder or group has left the caller's scope. */
const UNAVAILABLE_SCOPE_PATH = '(unavailable)'
export const scopeName = (scope: V2Scope | null, text: SyncText = englishSyncText) =>
  !scope
    ? text('Not connected')
    : scope.path === UNAVAILABLE_SCOPE_PATH
      ? text(
          scope.kind === 'group'
            ? 'Group outside this connection'
            : 'Folder outside this connection'
        )
      : scope.kind === 'group'
        ? text('Group: {name}', { name: scope.path.split('/').pop().replace(/\.md$/i, '') })
        : scope.kind === 'file'
          ? text('File: {path}', { path: scope.path })
          : scope.path === '/'
            ? text('Whole vault')
            : text('Folder: {path}', { path: scope.path })
/** A connection's name without its server: the group, the folder's own name, or the vault. */
export const scopeShortName = (scope: V2Scope | null, text: SyncText = englishSyncText) =>
  !scope || scope.path === UNAVAILABLE_SCOPE_PATH
    ? scopeName(scope, text)
    : scope.kind === 'group'
      ? scope.path.split('/').pop().replace(/\.md$/i, '')
      : scope.path === '/'
        ? text('Whole vault')
        : scope.path.split('/').pop()
export const connectionName = (
  record: Pick<TokenConnectionRecord, 'scope' | 'address'>,
  text: SyncText = englishSyncText
) => scopeName(record.scope, text) + ' · ' + new URL(record.address).host
export const statusName = (status: string, text: SyncText = englishSyncText) =>
  text(
    (
      {
        idle: 'Ready',
        syncing: 'Syncing',
        paused: 'Paused',
        offline: 'Server unavailable',
        error: 'Needs attention',
        disconnected: 'Not connected',
        'needs-token': 'Needs a token',
        joining: 'Connecting',
        scope_unavailable: 'Access unavailable',
        scope_updating: 'Updating access',
      } as Record<string, string>
    )[status] ?? 'Needs attention'
  )
/** Several items' lists as one: a file two items hold is listed by the first of them. */
function joinedByPath<T extends { path: string }>(lists: (T[] | undefined)[]): T[] | undefined {
  const filled = lists.filter((one) => one?.length)
  if (filled.length < 2) return filled[0] ?? lists.find((one) => one !== undefined)
  const rows: T[] = []
  const listed = new Set<string>()
  for (const list of filled) {
    const fresh = list.filter((row) => !listed.has(row.path))
    for (const row of fresh) {
      listed.add(row.path)
      rows.push(row)
    }
  }
  return rows
}
export interface ConnectionActivity {
  safetyStop?: string
  backgroundAttention?: string
  /** Derived from child records; never replaces the parent's own recovery evidence. */
  sharedAttention?: string
  sharedSafetyStop?: string
  indexWaiting?: boolean
  waiting?: number
  waitingFiles?: import('@abele/sync-sdk/core').EngineStatus['waitingFiles']
  missingKeptCopies?: string[]
  /** Diagnostics only: the code and original message behind `error`'s friendly text. */
  failure?: {
    code?: string
    message: string
    reason?: string
    stage?: string
    kind?: string
    substep?: string
    stack?: string[]
    causes?: { kind?: string; message: string; code?: string }[]
    recoveryRecord?: { kind: string; id: string; path: string }
  }
  transfer?: import('./transferProgress').TransferSnapshot
  unexpectedStartupResponse?: boolean
  reconciliation?: import('@abele/sync-sdk/core').ReconciliationState | null
  pull?: { stage: string; completed: number; total: number }
  comparison?: { completed: number; total: number }
  startup?: {
    stage: string
    completed: number
    total: number
    startedAt: number
    progressAt: number
    outcome?: 'failed'
  }
  startupTimings?: {
    stage: string
    startedAt: number
    durationMs: number
    outcome: 'complete' | 'failed' | 'cancelled'
  }[]
  inspection?: { completed: number; total: number }
  /** Diagnostics only: classification cache hits and the reason for each content read. */
  classification?: import('./external/representation').ClassificationStats
  heldDeletes?: number
  deferred?: number
  pending?: number
  lastSync?: number
  completed?: number
  total?: number
  /** Files the last exchanges did not send; `waiting` marks one that goes by itself later. */
  refused?: { path: string; reason: string; waiting?: boolean }[]
  /** Every file sync deliberately does not move, by reason; see `notSynced.ts`. */
  notSynced?: import('./notSynced').NotSyncedItem[]
  /** The list could not be read; the window says so in one line. */
  notSyncedError?: boolean
  notSyncedLoading?: boolean
  conflicts?: string[]
  error?: string
  /** The last few things that happened to the connection, oldest first, in the person's words. */
  events?: ConnectionEvents
  eventsRevision?: number
}
/** Progress a record that stopped for good can leave behind; nothing will ever finish it. */
const STOPPED_WORK: ConnectionActivity = {
  startup: undefined,
  indexWaiting: undefined,
  inspection: undefined,
  comparison: undefined,
  transfer: undefined,
  pull: undefined,
  completed: undefined,
  total: undefined,
  notSyncedLoading: undefined,
}
export function safetyStopReason(activity?: ConnectionActivity): string | undefined {
  return activity?.safetyStop ?? activity?.sharedSafetyStop
}
export function connectionStatusText(
  row: Pick<TokenConnectionRecord, 'status' | 'paused' | 'rootIssue'>,
  activity?: ConnectionActivity,
  text: SyncText = englishSyncText
): string {
  const stopped = safetyStopReason(activity)
  if (stopped) return text(stopped)
  if (activity?.error === SCOPE_DELETED) return text('Deleted on the server')
  if (activity?.reconciliation && activity.reconciliation.phase !== 'complete')
    return activity.reconciliation.reason.startsWith('server generation changed')
      ? text('The server was restored from a backup — checking files')
      : text('Checking restored files')
  if (row.rootIssue?.kind === 'server-renamed')
    return text('Shared folder renamed on the server: {from} → {to}; sync stopped', {
      from: row.rootIssue.from,
      to: row.rootIssue.to,
    })
  if (row.rootIssue)
    return row.rootIssue.kind === 'moved'
      ? text('Folder moved to {path}; sync stopped', { path: row.rootIssue.path })
      : text('Folder is gone; sync stopped')
  if (row.status === 'scope_unavailable')
    return text('Server folder or group unavailable; local files kept')
  if (row.status === 'needs-token' && activity?.error)
    return text('Access closed; local files kept')
  if (row.status === 'paused') return statusName('paused', text)
  if (activity?.startup) {
    const one = activity.startup
    return text('{stage}… {completed}/{total}{attention}', {
      stage: text(one.stage),
      completed: one.completed,
      total: one.total,
      attention: one.outcome === 'failed' ? text(' · Needs attention') : '',
    })
  }
  if (activity?.inspection)
    return text('Checking the vault… {completed}/{total}', activity.inspection)
  if (row.status === 'syncing' && activity?.transfer) return transferText(activity.transfer, text)
  if (activity?.comparison) return text('Comparing files {completed}/{total}', activity.comparison)
  if (
    row.status === 'offline' &&
    activity?.error === 'The server response was cut off before it finished. Try syncing again.'
  )
    return text('Server response interrupted')
  return statusName(row.status, text)
}
export interface TokenUiRuntime extends ExecutableApplyPort, ConsentResolvePort {
  vaultCheck?: import('./vaultCheck').VaultCheckSource
  localPath?(path: string): string
  scanSnapshot?(): ReturnType<import('./exchangeTrace').ExchangeTrace['snapshot']>
  assertCurrent?(): void
  sync(): Promise<void>
  retryNotSynced?(paths: readonly string[]): Promise<void>
  reconcile?(): Promise<void>
  restoreRoot?(): Promise<void>
  followRoot?(): Promise<void>
  followServerRoot?(): Promise<void>
  removeRetainedCopy?(id: string): Promise<void>
  pause(paused: boolean, options?: SyncPauseOptions): Promise<void>
  disconnect(): Promise<void>
  /** Stable local identities already recorded by the engine, never derived from a path. */
  opened(path: string): Promise<{ source: ReviewSource; noteId: string }[]>
  publishAttachment?(fileId: string): Promise<void>
  updateSelective?(selective: import('@abele/sync-sdk/core').SelectiveSettings): Promise<void>
  historyClient?: import('@abele/sync-sdk/core').V2EngineClient
  /** Whether this connection syncs the vault file: in its scope and not kept out by its rules. */
  acceptsLocal?(path: string, size: number): boolean
  entryFor?(path: string): Promise<import('@abele/sync-sdk/core').StateEntry | null>
  heldDeletes?(): Promise<import('@abele/sync-sdk/core').HeldDelete[]>
  decideDeletes?(
    kind: 'confirm' | 'restore',
    ids: readonly string[]
  ): Promise<{ decided: number; applied: boolean; completed?: number } | null>
  deferred?(): Promise<import('@abele/sync-sdk/protocol').ChangeItem[]>
  applyDeferred?(
    ids: readonly string[]
  ): Promise<import('./stagedSettings').DeferredSettingsBatch | null>
  keepLocal?(
    paths: string[] | undefined,
    ids: readonly string[]
  ): Promise<import('@abele/sync-sdk/core').DeferredKept | null>
}
export type DeviceReviews = Awaited<ReturnType<typeof openDeviceReviews>>
const noConnectionHost = async () => {}
export type ServerFile = { file_id: string; path: string }
export const withinServerRoot = (path: string, root: string) =>
  root === '/' || path === root || path.startsWith(root + '/')
export class TokenUi {
  /** Explicit resume is consumed by this session's next start, never by a later restart. */
  readonly startupApprovals = new Set<string>()
  hasStartupRetry: (id: string) => boolean = () => false
  /** Discovery can fail before any file engine issues a request. */
  discoveryReachabilityChanged: (ids: readonly string[], reachable: boolean) => void = () => {}
  connectFailure?: { reason: string; code?: string }
  connectionChangeGuard: (
    id?: string,
    assertCurrent?: () => void,
    scope?: V2Scope,
    phase?: (phase: DeletionSafetyPhase) => void,
    /** The connection only pauses, so its offloaded files stay on the server. */
    staying?: boolean
  ) => Promise<void> = async () => {}
  localOnlyChanged: () => void = () => {}
  forgetMissingKeptCopy: (path: string) => Promise<void> = async () => {}
  releaseLocalOnly: (id: string, paths: string[]) => Promise<void> = async () => {}
  fencePublicationJournal: (id: string, paths: string[]) => Promise<void> = async () => {}
  existingLocalCopies: (id: string, paths: string[]) => Promise<string[]> = async (_id, paths) =>
    paths
  /** Where a connection's own records place these files, which may be a name they had before. */
  recordedFiles: (id: string, fileIds: ReadonlySet<string>) => Promise<ServerFile[]> =
    async () => []
  /** Files a connection keeps on the server without an original on this device. */
  offloadedFiles: (id: string) => Promise<OffloadedFile[]> = async () => []
  /** The same for every ledger on this device, one without a connection any more included. */
  offloadLedgers: () => Promise<{ id?: string; files: OffloadedFile[] }[]> = () =>
    Promise.all(
      this.registry.records().map(async ({ id }) => ({ id, files: await this.offloadedFiles(id) }))
    )
  /** Download these files, or fail with `OnlyOnServer` naming one that cannot come back. */
  bringBack: (id: string, files: OffloadedFile[]) => Promise<void> = async () => {}
  connectionsChanged: (assertCurrent?: () => void) => Promise<void> = noConnectionHost
  disconnectRuntime: (id: string) => Promise<void> = async (id) => {
    await this.runtimes.get(id)?.disconnect()
  }
  prepareDisconnect: (id: string, refreshOffloadedHead?: boolean) => Promise<void> = async () => {}
  /** Stop a connection's sync: abort its requests and wait for its effects to drain. One that
   * is leaving brings its offloaded files back first; any other keeps them where they are. */
  stopRuntime: (id: string, leaving?: boolean, refreshOffloadedHead?: boolean) => Promise<void> =
    async (id) => {
      await this.runtimes.get(id)?.disconnect()
    }
  private readonly fences: DeletionFences
  /** How long after it was sent a request without an answer may still be applied. */
  deletionArrivalLimitMs = 600000
  /** Attempts of this session that are still under way. */
  private readonly protecting = new Set<string>()
  private readonly deletionStops = new Map<string, Promise<void>>()
  private readonly deletionGuards = new Map<string, Promise<void>>()
  private readonly deletionSafetyPhases = new Map<string, DeletionSafetyPhase>()
  private readonly deletionDisconnects = new Map<string, Promise<void>>()
  /** How long a deletion waits before returning a retryable failure. */
  runtimeStopLimitMs = 15000
  connectionForgotten: (id: string) => Promise<void> = async () => {}
  retryConnection: (
    id: string,
    assertCurrent: () => void,
    prepareStart?: () => void
  ) => Promise<void> = async (_, assertCurrent, prepareStart) =>
    this.connectionsChanged(() => {
      assertCurrent()
      prepareStart?.()
    })
  openFile: (path: string) => Promise<void> = async () => {}
  readonly rows = shallowRef<TokenConnectionRecord[]>([])
  readonly activity = shallowRef<Record<string, ConnectionActivity>>({})
  readonly candidates = shallowRef<ExecutableCandidate[]>([])
  readonly questions = shallowRef<AttachmentQuestion[]>([])
  readonly available = shallowRef(false)
  readonly runtimes = new Map<string, TokenUiRuntime>()
  readonly startingRuntimes = new Map<string, Pick<TokenUiRuntime, 'pause'>>()
  pausableRuntime(id: string): Pick<TokenUiRuntime, 'pause'> | undefined {
    return this.runtimes.get(id) ?? this.startingRuntimes.get(id)
  }
  effectiveRuntimePause(id: string): boolean | undefined {
    const record = this.registry.records().find((one) => one.id === id)
    const binding = this.itemSets.store.forRecord(id)
    return (
      record &&
      (record.paused ||
        (!!binding && this.itemSets.itemPaused(binding.connection.id, binding.item)))
    )
  }
  readonly itemSets: TokenItemSets
  readonly deviceScopes: DeviceScopedConnections
  scopeInventory = () => scopeInventory([])
  readonly approvalStatus = shallowRef<Record<string, string>>({})
  private readonly installing = new Map<string, Promise<void>>()
  private readonly deletionFacts = new Map<
    string,
    import('@/components/sync/serverDelete').ServerDeleteFacts
  >()
  private readonly deletions = new Map<string, Promise<void>>()
  private readonly disconnects = new Map<string, Promise<void>>()

  startupRetryBlocked(id: string): boolean {
    const parent = this.itemSets.store.forRecord(id)?.connection.id ?? id
    return (
      this.disconnects.has(id) ||
      this.disconnects.has(parent) ||
      this.deletions.has(id) ||
      this.deletions.has(parent)
    )
  }
  private readonly progress = new Map<string, () => void>()
  private progressTimer: number | undefined
  private publishingProgress = false
  private reviewGeneration = 0
  /** Replace status/transfer snapshots before doing registry or whole-window work.
   * Reports and control/safety changes use publish directly: they are events, not ticks. */
  queueProgress(id: string, work: () => void, kind: 'engine' | 'transfer' = 'engine'): void {
    this.queueUi(`${kind}:${id}`, work)
  }
  publishTransfer(id: string, transfer: ConnectionActivity['transfer']): void {
    if (transfer === undefined) {
      // Finishing a transfer is a transition, not a replaceable progress tick.
      this.cancelProgress(id, 'transfer')
      this.publish(id, { transfer, comparison: undefined })
    } else
      this.queueProgress(
        id,
        () => this.publish(id, { transfer, comparison: undefined }),
        'transfer'
      )
  }
  cancelProgress(id?: string, kind?: 'engine' | 'transfer'): void {
    if (id !== undefined) {
      if (kind !== 'transfer') this.progress.delete(`engine:${id}`)
      if (kind !== 'engine') this.progress.delete(`transfer:${id}`)
    } else {
      this.progress.clear()
      this.reviewGeneration++
      this.queuedReviewRefresh = undefined
    }
    if (!this.progress.size && this.progressTimer !== undefined) {
      window.clearTimeout(this.progressTimer)
      this.progressTimer = undefined
    }
  }
  private queueUi(key: string, work: () => void): void {
    this.progress.set(key, work)
    this.scheduleUi()
  }
  private scheduleUi(): void {
    if (this.progressTimer !== undefined || !this.progress.size) return
    this.progressTimer = window.setTimeout(() => {
      this.progressTimer = undefined
      const first = this.progress.entries().next().value
      if (!first) return
      const [key, work] = first
      this.progress.delete(key)
      // One publication per task; a burst across connections cannot accumulate
      // all their registry reads and Vue updates in a single browser task.
      try {
        this.publishingProgress = key !== 'refresh'
        work()
      } finally {
        this.publishingProgress = false
        this.scheduleUi()
      }
    }, 16)
  }
  constructor(
    readonly registry: TokenConnectionRegistry,
    private readonly secrets: DeviceTokenSecrets & { remove(reference: string): void },
    private readonly transport: typeof fetch,
    readonly reviews?: DeviceReviews
  ) {
    // Vue must observe the exposed refs, never proxy IndexedDB/state/runtime host objects.
    markRaw(this)
    this.fences = new DeletionFences(this.registry)
    this.deviceScopes = new DeviceScopedConnections(this, this.secrets, this.transport)
    this.itemSets = new TokenItemSets(this, this.secrets, this.transport)
    this.registry.finishForgotten(this.secrets)
    this.refresh()
    const activity: Record<string, ConnectionActivity> = {}
    for (const row of this.registry.records()) {
      const safetyStop = row.state[STARTUP_STOP]
      if (typeof safetyStop === 'string') {
        // A crash before the guarded retry leaves the approval owed and the Resume action available.
        if (!row.paused) this.registry.setPaused(row.id, true)
        const binding = this.itemSets.store.forRecord(row.id)
        if (binding && !binding.item.detached && !binding.item.paused)
          this.itemSets.store.pause(binding.connection.id, binding.item.id, true)
        activity[row.id] = { safetyStop, error: safetyStop }
        continue
      }
      if (row.state['abele-sync-token-state:scope-deleted']) {
        activity[row.id] = { error: SCOPE_DELETED }
        continue
      }
      const deletion = savedDeletion(this.registry.storage(row.id))
      if (deletion && (deletion.itemDeletion || mayHaveBeenSent(deletion))) {
        activity[row.id] = {
          error: deletion.itemDeletion
            ? 'Local files are protected for a server item deletion. Disconnect this connection before starting it again.'
            : 'Server deletion is awaiting confirmation. Retry Delete from the server.',
        }
        continue
      }
      const lastSync = this.registry
        .storage(row.id)
        .loadLocalStorage('abele-sync-token-state:last-sync')
      if (typeof lastSync === 'number' && Number.isSafeInteger(lastSync) && lastSync >= 0)
        activity[row.id] = { lastSync }
    }
    this.activity.value = activity
    for (const [id, one] of Object.entries(activity))
      if (one.safetyStop) this.recordEvent(id, one.safetyStop)
    this.refresh()
  }
  /**
   * The records behind one visible connection: its own, then every item still shared. A set's
   * other items, and all of a device-limited connection's, sync in records that have no row.
   */
  connectionRecords(id: string): string[] {
    const ids = new Set([id])
    for (const item of this.itemSets.store.get(id)?.items ?? [])
      if (!item.detached && item.recordId) ids.add(item.recordId)
    return [...ids]
  }
  /**
   * The items that sync for a connection. The visible record is not one of them once this device
   * is limited to some folders: it stops for good, and what it last listed is no longer true.
   */
  private syncedItems(id: string): { id: string; paused: boolean }[] {
    const items = (this.itemSets.store.get(id)?.items ?? []).flatMap((item) =>
      item.recordId && !item.detached
        ? [{ id: item.recordId, paused: this.itemSets.itemPaused(id, item) }]
        : []
    )
    return items.length ? items : [{ id, paused: false }]
  }
  /** The records whose lists the row and the window show, and which can retry what is on them. */
  syncedRecords(id: string): string[] {
    return this.syncedItems(id).map((item) => item.id)
  }
  /** A visible set can fail in a member while its leader's engine is idle. */
  connectionActivities(id: string): ConnectionActivity[] {
    return this.syncedRecords(id).flatMap((key) =>
      this.activity.value[key] ? [this.activity.value[key]] : []
    )
  }
  /** What the row and the window show: the record's own work and what its items report. */
  connectionActivity(id: string): ConnectionActivity | undefined {
    const items = this.syncedItems(id)
    const activity = this.failedActivity(id, items)
    if (items.every((item) => item.id === id)) return activity
    const work = items.map((item) => this.activity.value[item.id])
    // A paused item stands still on purpose; it dates the connection only when all of them do.
    const running = items.filter((item) => !item.paused)
    const stamps = (running.length ? running : items).map(
      (item) => this.activity.value[item.id]?.lastSync
    )
    const synced = stamps.filter((one) => one !== undefined)
    return {
      ...activity,
      ...(items.some((item) => item.id === id) ? {} : STOPPED_WORK),
      unexpectedStartupResponse: running.some(
        (item) => this.activity.value[item.id]?.unexpectedStartupResponse
      ),
      // The oldest, and none before every item has synced once.
      lastSync: synced.length === stamps.length ? Math.min(...synced) : undefined,
      conflicts: this.joined(
        `conflicts:${id}`,
        work.map((one) => one?.conflicts),
        (lists) => [...new Set(lists.flatMap((one) => one ?? []))]
      ),
      refused: this.joined(
        `refused:${id}`,
        work.map((one) => one?.refused),
        joinedByPath
      ),
      notSynced: this.joined(
        `notSynced:${id}`,
        work.map((one) => one?.notSynced),
        joinedByPath
      ),
      notSyncedError: work.some((one) => one?.notSyncedError),
    }
  }
  private readonly joinedLists = new Map<string, { parts: unknown[]; list: unknown }>()
  /**
   * The items' lists as one, joined again only when one of them was replaced. Every progress
   * tick asks for them several times, and they can hold thousands of files.
   */
  private joined<T>(
    key: string,
    parts: (T[] | undefined)[],
    join: (lists: (T[] | undefined)[]) => T[] | undefined
  ): T[] | undefined {
    const last = this.joinedLists.get(key)
    if (last?.parts.length === parts.length && last.parts.every((one, at) => one === parts[at]))
      return last.list as T[] | undefined
    const list = join(parts)
    this.joinedLists.set(key, { parts, list })
    return list
  }
  private failedActivity(
    id: string,
    items: { id: string; paused: boolean }[]
  ): ConnectionActivity | undefined {
    const own = this.activity.value[id]
    if (own?.error) return own
    const records = this.registry.records()
    let missingReason = false
    for (const item of items) {
      if (item.paused && item.id !== id) continue
      const member = this.activity.value[item.id]
      if (member?.error) return { ...own, error: member.error, failure: member.failure }
      missingReason ||= records.some((one) => one.id === item.id && one.status === 'error')
    }
    return missingReason ? { ...own, error: connectionError({}) } : own
  }
  refresh(): void {
    this.itemSets.prune()
    const records = this.registry.records()
    this.rows.value = records
      .filter((row) => {
        if (!this.deviceScopes.visible(row.id)) return false
        const binding = this.itemSets.store.forRecord(row.id)
        return !binding || binding.connection.id === row.id
      })
      .map((row) => {
        const set = this.itemSets.store.get(row.id)
        if (!set) return row
        const active = set.items.filter((item) => !item.detached)
        const running = active.filter((item) => !this.itemSets.itemPaused(row.id, item))
        const statuses = (running.length ? running : active).flatMap(
          (item): TokenConnectionRecord['status'][] => {
            const status = records.find((record) => record.id === item.recordId)?.status
            return status ? [status] : []
          }
        )
        const rank: TokenConnectionRecord['status'][] = [
          'error',
          'needs-token',
          'scope_unavailable',
          'scope_updating',
          'offline',
          'joining',
          'syncing',
          'idle',
          'paused',
        ]
        const status = rank.find((status) => statuses.includes(status)) ?? 'paused'
        return {
          ...row,
          status,
          paused:
            active.length > 0 && active.every((item) => this.itemSets.itemPaused(row.id, item)),
        }
      })
    for (const connection of this.itemSets.store.all()) {
      const children = connection.items
        .filter((item) => !item.detached && item.recordId && item.recordId !== connection.id)
        .map((item) => (item.recordId ? this.activity.value[item.recordId] : undefined))
      const sharedAttention = children
        .map((activity) => activity?.backgroundAttention)
        .find(Boolean)
      const sharedSafetyStop = children.map((activity) => activity?.safetyStop).find(Boolean)
      const previous = this.activity.value[connection.id]
      if (
        previous?.sharedAttention !== sharedAttention ||
        previous?.sharedSafetyStop !== sharedSafetyStop
      )
        this.activity.value = {
          ...this.activity.value,
          [connection.id]: { ...previous, sharedAttention, sharedSafetyStop },
        }
    }
  }
  setTrusted(id: string, trusted: boolean): void {
    if (this.deviceScopes.state(id)) this.registry.setTrusted(id, trusted)
    const items = this.itemSets.store.get(id)?.items
    if (items) {
      for (const item of items) if (item.recordId) this.registry.setTrusted(item.recordId, trusted)
    } else this.registry.setTrusted(id, trusted)
    this.refresh()
  }
  private trusted(source: ReviewSource): boolean {
    const row = this.registry.records().find((one) => one.id === source.id)
    return (
      !!row?.trusted &&
      !!row.scope &&
      sourceIdentity(reviewSourceOf(row)) === sourceIdentity(source)
    )
  }
  private reviewRefresh: Promise<void> = Promise.resolve()
  private queuedReviewRefresh?: Promise<void>
  async refreshReviews(): Promise<void> {
    if (this.queuedReviewRefresh) return this.queuedReviewRefresh
    const generation = this.reviewGeneration
    const next = this.reviewRefresh.then(async () => {
      // Promise callbacks alone do not leave the SDK progress task. Keep review
      // validation/automatic approvals out of the status publication's task.
      await yieldSyncTask()
      if (this.queuedReviewRefresh === next) this.queuedReviewRefresh = undefined
      if (generation !== this.reviewGeneration) return
      await this.refreshReviewsNow()
    })
    this.queuedReviewRefresh = next
    this.reviewRefresh = next.catch(() => {})
    return next
  }
  private async refreshReviewsNow(): Promise<void> {
    if (!this.reviews) return
    const reviews = this.reviews
    const local = (id: string, path: string) => this.runtimes.get(id)?.localPath?.(path) ?? path
    // Reviews keep their canonical server paths; only what the panel shows is local.
    const publish = async () => {
      const candidates = await reviews.executables.pending()
      const questions = await reviews.attachments.pending()
      this.candidates.value = candidates.map((one) => ({
        ...one,
        path: local(one.source.id, one.path),
        previousPath: one.previousPath ? local(one.source.id, one.previousPath) : one.previousPath,
      }))
      this.questions.value = questions.map((one) => ({
        ...one,
        path: local(one.source.id, one.path),
      }))
      return { candidates, questions }
    }
    // Also retire reviews left by older builds. Snapshot only orphan IDs: a new
    // connection may stage its own deliveries while these durable writes wait.
    const stored = await reviews.executables.state()
    const connected = new Set(this.registry.records().map((one) => one.id))
    for (const id of new Set(stored.map((one) => one.source.id)))
      if (!connected.has(id) && !this.runtimes.has(id)) await reviews.executables.forgetSource(id)
    const { candidates, questions } = await publish()
    for (const candidate of candidates) {
      const runtime = this.runtimes.get(candidate.source.id)
      if (candidate.status === 'queued') {
        void this.installApproval(candidate)
        continue
      }
      if (!runtime || !this.trusted(candidate.source) || this.installing.has(candidate.id)) continue
      const revoked = new Error('Connection trust changed')
      const assertAllowed = () => {
        if (!this.trusted(candidate.source)) throw revoked
      }
      const installation = reviews.executables.approve([candidate.id], {
        apply: async (one) => {
          assertAllowed()
          await runtime.apply(one, assertAllowed)
        },
      })
      this.installing.set(candidate.id, installation)
      try {
        await installation
        this.recordEvent(
          candidate.source.id,
          `Installed code from ${scopeName(candidate.source.scope)}: ${local(candidate.source.id, candidate.path)}`
        )
        if (this.approvalStatus.value[candidate.id])
          this.setApprovalStatus(candidate.id, 'Approved and installed.')
      } catch (error) {
        if (error instanceof SyncCancelled) continue
        if (this.approvalStatus.value[candidate.id])
          this.setApprovalStatus(
            candidate.id,
            'Approved — installation could not finish. ' + connectionError(error)
          )
        if (error !== revoked)
          this.reviewFailure(candidate.source.id, local(candidate.source.id, candidate.path), error)
      } finally {
        this.installing.delete(candidate.id)
      }
    }
    for (const question of questions) {
      const runtime = this.runtimes.get(question.source.id)
      if (!runtime || !this.trusted(question.source)) continue
      try {
        if (
          await reviews.attachments.decide(question.id, true, runtime, () =>
            this.trusted(question.source)
          )
        ) {
          await runtime.publishAttachment?.(question.fileId)
          this.recordEvent(question.source.id, `Shared ${local(question.source.id, question.path)}`)
        }
      } catch (error) {
        this.reviewFailure(question.source.id, local(question.source.id, question.path), error)
      }
    }
    await publish()
  }
  private reviewFailure(id: string, path: string, error: unknown): void {
    if (error instanceof SyncCancelled) return
    const reason =
      error instanceof Error &&
      error.message === 'The local file changed; this version remains pending'
        ? error.message
        : connectionError(error)
    this.activity.value = {
      ...this.activity.value,
      [id]: { ...this.activity.value[id], error: `${path}: ${reason}` },
    }
    console.debug('[Abele Sync] Automatic approval failed', path, error)
  }
  recordEvent(id: string, text: string, at = Date.now()): void {
    const parent = this.itemSets.store.activityParent(id)
    if (parent && parent !== id) this.recordEvent(parent, text, at)
    const previous = this.activity.value[id]?.events
    const events = previous instanceof ActivityHistory ? previous : new ActivityHistory(previous)
    events.append({ at, text })
    this.activity.value = {
      ...this.activity.value,
      [id]: {
        ...this.activity.value[id],
        events,
        eventsRevision: events.revision,
      },
    }
  }
  bind(id: string, runtime: TokenUiRuntime): () => void {
    const retireCheck = runtime.vaultCheck ? publishVaultCheck(id, runtime.vaultCheck) : () => {}
    this.runtimes.set(id, runtime)
    this.available.value = true
    this.refresh()
    void this.refreshReviews().catch((error) => this.reviewFailure(id, '', error))
    return () => {
      retireCheck()
      this.cancelProgress(id)
      if (this.runtimes.get(id) === runtime) this.runtimes.delete(id)
      this.available.value = this.runtimes.size > 0
      this.refresh()
    }
  }
  publish(id: string, activity: ConnectionActivity, immediate = !this.publishingProgress): void {
    if (!this.registry.records().some((one) => one.id === id)) return
    if (activity.lastSync !== undefined) {
      if (!Number.isSafeInteger(activity.lastSync) || activity.lastSync < 0)
        throw new Error('Invalid sync time')
      this.registry
        .storage(id)
        .saveLocalStorage('abele-sync-token-state:last-sync', activity.lastSync)
    }
    this.activity.value = {
      ...this.activity.value,
      [id]: { ...this.activity.value[id], ...structuredClone(activity) },
    }
    const urgent = [
      'safetyStop',
      'sharedSafetyStop',
      'backgroundAttention',
      'sharedAttention',
      'error',
      'failure',
    ].some((key) => Object.hasOwn(activity, key))
    if (urgent || immediate) {
      if (urgent) this.cancelProgress(id, 'engine')
      this.progress.delete('refresh')
      this.refresh()
    } else this.queueUi('refresh', () => this.refresh())
    void this.refreshReviews().catch(() => {
      if (!this.registry.records().some((one) => one.id === id)) return
      this.activity.value = {
        ...this.activity.value,
        [id]: {
          ...this.activity.value[id],
          error: 'Incoming changes could not be opened. Restart Obsidian and try again.',
        },
      }
    })
  }
  inspectionProgress(id: string, completed: number, total: number): void {
    this.startupProgress(id, completed, total)
    this.activity.value = {
      ...this.activity.value,
      [id]: {
        ...this.activity.value[id],
        inspection: { completed, total },
        error: undefined,
        failure: undefined,
      },
    }
  }
  startupStage(id: string, stage: string): void {
    if (this.activity.value[id]?.startup?.stage === stage) return
    this.finishStartup(id, 'complete')
    const now = Date.now()
    this.activity.value = {
      ...this.activity.value,
      [id]: {
        ...this.activity.value[id],
        startup: { stage, completed: 0, total: 1, startedAt: now, progressAt: now },
      },
    }
    console.debug('[Abele Sync startup]', id, stage, 'started')
  }
  startupProgress(id: string, completed: number, total: number): void {
    const old = this.activity.value[id]?.startup
    if (!old) return
    this.activity.value = {
      ...this.activity.value,
      [id]: {
        ...this.activity.value[id],
        startup: {
          ...old,
          completed,
          total,
          progressAt: completed > old.completed || total > old.total ? Date.now() : old.progressAt,
        },
      },
    }
  }
  finishStartup(id: string, outcome: 'complete' | 'failed' | 'cancelled'): void {
    const activity = this.activity.value[id]
    if (!activity?.startup || activity.startup.outcome) return
    const { stage, startedAt } = activity.startup
    const timing = { stage, startedAt, durationMs: Date.now() - startedAt, outcome }
    this.activity.value = {
      ...this.activity.value,
      [id]: {
        ...activity,
        startup: outcome === 'failed' ? { ...activity.startup, outcome } : undefined,
        startupTimings: [...(activity.startupTimings ?? []), timing].slice(-64),
      },
    }
    console.debug('[Abele Sync startup]', id, stage, timing.durationMs, 'ms', outcome)
  }
  startupSnapshot() {
    return this.rows.value.map((row) => ({
      id: row.id,
      statusText: connectionStatusText(row, this.activity.value[row.id]),
      startup: this.activity.value[row.id]?.startup ?? null,
      inspection: this.activity.value[row.id]?.inspection ?? null,
      startupTimings: this.activity.value[row.id]?.startupTimings ?? [],
    }))
  }
  async connect(text: string, signal?: AbortSignal, only?: ShareItem[]): Promise<void> {
    this.connectFailure = undefined
    try {
      await this.connectToken(
        text,
        signal,
        only === undefined ? undefined : checkedDeviceScope(only)
      )
    } catch (error) {
      this.connectFailure = failureDetails(error)
      throw error
    }
  }
  private async connectToken(
    text: string,
    signal?: AbortSignal,
    only?: ShareItem[]
  ): Promise<void> {
    // Validate with the server before adding a row. Failed paste leaves all existing rows intact.
    const token = decodeAccessToken(text)
    const beforeAttach =
      only && !only.some((item) => item.kind === 'vault')
        ? async (id: string, leader: string) => {
            this.registry.storage(id).saveLocalStorage(SCOPE_SOURCE, leader)
            writeDeviceScope(this.registry.storage(id), only)
            this.deviceScopes.initialize(leader, only)
            await this.deviceScopes.halt(leader)
          }
        : undefined
    if (token.v === 2) {
      const id = await this.itemSets.enroll(token, signal, beforeAttach)
      if (beforeAttach) this.deviceScopes.captureSourceSet(id)
      if (only) {
        await this.deviceScopes.change(id, only, signal)
        return
      }
      this.refresh()
      if (this.connectionsChanged !== noConnectionHost)
        void connectStage(
          'starting sync',
          'Could not finish starting sync. Try Sync now again.',
          (assertCurrent) => this.connectionsChanged(assertCurrent)
        ).catch((error) => {
          if (this.registry.records().some((one) => one.id === id))
            this.publish(id, { error: connectionError(error) })
        })
      return
    }
    const client = new V2Client(token, this.transport)
    if (typeof token.address !== 'string') throw new V2ClientError('bad-token')
    const guard = () =>
      connectStage(
        'checking vault',
        'Checking the vault could not finish. Try again.',
        async (assertCurrent) => {
          await this.connectionChangeGuard(undefined, assertCurrent, token.scope)
          assertCurrent()
        },
        signal
      )
    await guard()
    let authority: Awaited<ReturnType<V2Client['connection']>>
    try {
      authority = await connectStage(
        'checking server',
        'The server is not reachable. Check your connection and try again.',
        (_, stageSignal) => client.connection(stageSignal),
        signal
      )
    } catch (error) {
      if (!(error instanceof V2ClientError) || error.code !== 'forbidden') throw error
      const id = await this.itemSets.enroll(token, signal, beforeAttach)
      if (beforeAttach) this.deviceScopes.captureSourceSet(id)
      if (only) {
        await this.deviceScopes.change(id, only, signal)
        return
      }
      this.refresh()
      if (this.connectionsChanged !== noConnectionHost)
        void this.connectionsChanged(() => {
          if (signal?.aborted) throw new Error('Connection cancelled')
        }).catch((error) => this.publish(id, { error: connectionError(error) }))
      return
    }
    await guard()
    if (signal?.aborted) throw new ConnectStageError('Connection cancelled.')
    if (token.scope.kind !== authority.scope.kind || token.scope.id !== authority.scope.id)
      throw new V2ClientError('bad-token')
    const pending = this.registry
      .records()
      .find(
        (one) =>
          (one.pending ?? one).address === token.address &&
          (one.pending ?? one).spaceId === authority.space_id &&
          (one.pending ?? one).tokenId === authority.token_id &&
          (one.pending ?? one).scope?.kind === authority.scope.kind &&
          (one.pending ?? one).scope?.id === authority.scope.id
      )
    const id = await connectStage(
      'saving connection',
      'Saving the connection failed. Try again.',
      async (assertCurrent, stageSignal) => {
        let savedId = pending?.id
        try {
          assertCurrent()
          savedId ??= this.registry.add()
          assertCurrent()
          if (only) {
            writeDeviceScope(this.registry.storage(savedId), only)
            if (!only.some((item) => item.kind === 'vault'))
              this.deviceScopes.initialize(savedId, only)
            if (!only.some((item) => item.kind === 'vault')) await this.deviceScopes.halt(savedId)
            await this.registry.flush()
          }
          await this.registry.attachDurably(
            savedId,
            { ...token, address: token.address },
            authority,
            this.secrets
          )
          return savedId
        } catch (error) {
          if (stageSignal.aborted && savedId && !pending) {
            this.registry.beginForget(savedId)
            await this.registry.finishForgottenDurably(this.secrets, savedId)
          }
          throw new ConnectStageError(
            `Saving the connection failed. Try again. ${error instanceof Error ? error.message : ''}`
          )
        } finally {
          this.refresh()
        }
      },
      signal
    )
    if (only) {
      await this.deviceScopes.change(id, only, signal)
      return
    }
    if (this.connectionsChanged === noConnectionHost) return
    if (!this.runtimes.has(id)) this.registry.setStatus(id, 'joining')
    this.refresh()
    void connectStage(
      'starting sync',
      'Could not finish starting sync. Try Sync now again.',
      (assertCurrent) => this.connectionsChanged(assertCurrent)
    )
      .then(() => {
        if (
          !this.runtimes.has(id) &&
          !this.activity.value[id]?.inspection &&
          this.registry.records().find((one) => one.id === id)?.status === 'joining'
        ) {
          this.registry.setStatus(id, 'error')
          this.publish(id, { error: 'Could not finish starting sync. Try Sync now again.' })
        }
      })
      .catch((error) => {
        if (!this.registry.records().some((one) => one.id === id)) return
        this.registry.setStatus(id, 'error')
        this.publish(id, { error: connectionError(error) })
      })
  }
  async updateConnection(
    id: string,
    patch: {
      address?: string
      paused?: boolean
      selective?: import('@abele/sync-sdk/core').SelectiveSettings
    }
  ): Promise<void> {
    const ids = this.itemSets.store
      .get(id)
      ?.items.flatMap((item): string[] => (item.recordId ? [item.recordId] : [])) ?? [id]
    if (patch.address !== undefined) {
      await this.connectionChangeGuard(
        undefined,
        undefined,
        this.registry.records().find((one) => one.id === id)?.scope ?? undefined
      )
      for (const recordId of ids) this.registry.setAddress(recordId, patch.address)
    }
    if (patch.paused !== undefined) await this.pause(id, patch.paused, { waitForExchange: false })
    if (patch.selective !== undefined) {
      if (this.deviceScopes.state(id)) this.registry.setSelective(id, patch.selective)
      for (const recordId of ids) this.registry.setSelective(recordId, patch.selective)
    }
    this.refresh()
    try {
      if (patch.selective !== undefined)
        for (const recordId of ids)
          await this.runtimes.get(recordId)?.updateSelective?.(patch.selective)
      await this.connectionsChanged()
    } catch (error) {
      this.registry.setStatus(id, 'error')
      this.publish(id, { error: connectionError(error) })
    }
  }
  client(id: string): V2Client {
    return this.itemSets.client(id)
  }
  async serverDeleteFacts(
    id: string
  ): Promise<import('@/components/sync/serverDelete').ServerDeleteFacts> {
    const pending = savedDeletion(this.registry.storage(id))
    if (pending?.facts && mayHaveBeenSent(pending)) return pending.facts
    const client = this.client(id)
    const authority = await client.connection()
    const tokens = await client.tokens()
    let files = 0,
      bytes = 0,
      next: string | null = null
    const members = new Set<string>([authority.scope.id])
    do {
      const page = await client.manifest(next)
      for (const item of page.items) {
        members.add(item.file_id)
        if (item.kind !== 'directory') {
          files++
          bytes += item.size
        }
      }
      next = page.next
    } while (next !== null)
    const facts = {
      files,
      bytes,
      canWrite: authority.read_only === false,
      unavailableReason:
        authority.read_only === undefined ? t('screens.serverDelete.oldServer') : undefined,
      access: tokens.items
        .filter(
          (one) =>
            !one.revoked_at &&
            (authority.scope.path === '/' ||
              members.has(one.scope.id) ||
              (authority.scope.kind === 'folder' &&
                one.scope.path.startsWith(authority.scope.path + '/')))
        )
        .map((one) => ({ label: one.label, scope: scopeName(one.scope, settingsSyncText) })),
    }
    if (authority.token_id && !tokens.items.some((one) => one.id === authority.token_id))
      facts.access.unshift({
        label: t('streamC.8cc283e26ae77aa1'),
        scope: scopeName(authority.scope, settingsSyncText),
      })
    this.deletionFacts.set(id, facts)
    return facts
  }
  deleteFromServer(id: string): Promise<void> {
    const running = this.deletions.get(id)
    if (running !== undefined) return running
    // An earlier attempt may already have committed, even if this retry fails before sending.
    const earlier = this.registry.records().find((one) => one.id === id)?.state[SERVER_DELETE] as
      | ServerDeletion
      | undefined
    let requested = this.deletionDisconnects.has(id) || (!!earlier && mayHaveBeenSent(earlier))
    const work = this.performServerDeletion(id, (sent) => {
      requested = sent
    })
      .catch((error: unknown) => {
        throw Object.assign(error instanceof Error ? error : new Error('Server deletion failed'), {
          deletionOutcome: requested ? 'unknown' : 'not-deleted',
        })
      })
      .finally(() => this.deletions.delete(id))
    this.deletions.set(id, work)
    return work
  }
  /** Drain writers, then durably fence candidates before any destructive request. */
  async protectLocalFilesForItemDeletion(
    id: string,
    excluded: string[] = [],
    /** What the server says the deletion takes, or the folders it takes of what this connection
     * reaches. Asked again whenever it matters: another device may change it at any time. */
    affected?: string[] | (() => Promise<ServerFile[]>),
    /** The deletion this is for, and whether its request may have been sent before. */
    key: string = crypto.randomUUID(),
    sent = false
  ): Promise<(ending: DeletionEnding | boolean) => Promise<void>> {
    const issuer = this.registry.records().find((one) => one.id === id)
    if (!issuer) throw new Error('Connection is unavailable')
    const records = this.registry.records().filter(
      (one) =>
        one.address === issuer.address &&
        one.spaceId === issuer.spaceId &&
        !excluded.includes(one.id) &&
        // Its own scope is already deleted: it never syncs again, and nothing is left to take.
        !one.state['abele-sync-token-state:scope-deleted']
    )
    // Even the last connection may take a file that one which has left keeps only on the server.
    if (!records.length && !(await this.offloadLedgers()).some((one) => one.files.length))
      return async () => {}
    const ids = records.map((one) => one.id)
    const identities = new Map(
      records.map((record) => [
        record.id,
        JSON.stringify([
          record.address,
          record.spaceId,
          record.tokenId,
          record.ledgerId,
          record.scope,
          record.secretReference,
        ]),
      ])
    )
    const assertCurrent = (recordId: string) => {
      const record = this.registry.records().find((one) => one.id === recordId)
      if (
        !record ||
        JSON.stringify([
          record.address,
          record.spaceId,
          record.tokenId,
          record.ledgerId,
          record.scope,
          record.secretReference,
        ]) !== identities.get(recordId)
      )
        throw new Error('Connection changed during deletion')
    }
    const slot = SERVER_DELETE
    let lost = new Map<string, string>(),
      lostPaths = new Set<string>()
    /** Files are known by their server identity: another connection may still hold one under a
     * name, or in a folder, that it has left since. */
    const readLost = async () => {
      const files =
        typeof affected === 'function'
          ? await affected()
          : (await this.serverInventory(id)).filter(
              ({ path }) => !affected || affected.some((root) => withinServerRoot(path, root))
            )
      lost = new Map(files.map((one) => [one.file_id, one.path]))
      lostPaths = new Set(files.map((one) => one.path))
    }
    await readLost()
    const taken = (file: ServerFile) => lost.has(file.file_id) || lostPaths.has(file.path)
    /** A connection whose access has ended cannot list its files, but they may still be there. */
    const inventory = async (recordId: string) => {
      try {
        return (await this.serverInventory(recordId)).filter(taken)
      } catch (error) {
        if (!ACCESS_OVER.includes((error as { code?: string })?.code ?? '')) throw error
        const scope = this.registry.records().find((one) => one.id === recordId)?.scope
        return [...lost]
          .map(([file_id, path]) => ({ file_id, path }))
          .filter((one) => scope?.kind !== 'folder' || withinServerRoot(one.path, scope.path))
      }
    }
    /** Of the files only the server has, those this deletion would take, whoever offloaded them
     * and whatever that connection reaches now. */
    const endangered = async () =>
      (await this.offloadLedgers())
        .filter((one) => !one.id || !excluded.includes(one.id))
        .map((one) => ({ ...one, files: one.files.filter((file) => lost.has(file.fileId)) }))
        .filter((one) => one.files.length)
    // While every connection still runs: a refusal here leaves all of them as they were.
    for (const { id: owner, files } of await endangered()) {
      if (!owner) throw new OnlyOnServer(files[0].path)
      await this.bringBack(owner, files)
    }
    for (const record of records) assertCurrent(record.id)
    const outer = this.protecting.has(key)
    this.protecting.add(key)
    try {
      for (const record of records) {
        const previous = savedDeletion(this.registry.storage(record.id))
        if (
          previous &&
          (!previous.itemDeletion || (previous.key !== key && this.protecting.has(previous.key)))
        )
          throw new Error('An earlier server deletion is unresolved')
      }
      for (const record of records) {
        const storage = this.registry.storage(record.id)
        storage.saveLocalStorage(slot, { key, itemDeletion: true })
        if (!savedDeletion(storage)?.itemDeletion)
          throw new Error('Could not retain local-copy protection')
      }
      for (const record of records) {
        await this.stopForDeletion(record.id)
        await this.waitForDeletion(
          this.connectionChangeGuard(record.id, undefined, undefined, undefined, true),
          'safety'
        )
        assertCurrent(record.id)
        await readLost()
        const candidates = [
          ...(await inventory(record.id)),
          ...(await this.recordedFiles(record.id, new Set(lost.keys()))),
        ]
        // The server manifest includes payloads a partial download never installed.
        // Only copies observed after the writer drain become new kept-copy obligations.
        // Earlier pending obligations remain fenced independently below.
        const paths = new Set(
          await this.existingLocalCopies(
            record.id,
            candidates.map((one) => one.path)
          )
        )
        assertCurrent(record.id)
        const pending = (this.registry.storage(record.id).loadLocalStorage(LOCAL_ONLY_PENDING) ??
          []) as string[]
        await this.fencePublicationJournal(record.id, [...new Set([...pending, ...paths])])
        assertCurrent(record.id)
        this.fences.put(
          record.id,
          key,
          Object.fromEntries(
            candidates.flatMap((one) =>
              paths.has(one.path) ? [[one.path, one.file_id ?? '']] : []
            )
          ),
          sent ? Date.now() : undefined
        )
      }
      this.localOnlyChanged()
      // Nothing on this device can offload any more, but another device may just have moved a
      // file into what is deleted. The server cannot tie a deletion to what was seen here, so
      // this is the last thing asked before the request.
      if ((await this.offloadLedgers()).some((one) => one.files.length)) {
        await readLost()
        const [left] = await endangered()
        if (left) throw new OnlyOnServer(left.files[0].path)
        for (const record of records) assertCurrent(record.id)
      }
      // Once every path fence is durable, restart is safe even if the HTTP result is lost.
      for (const record of records) this.registry.storage(record.id).saveLocalStorage(slot, null)
    } catch (error) {
      await this.settleDeletion(key, sent ? 'unknown' : 'abandoned', ids)
      throw error
    } finally {
      if (!outer) this.protecting.delete(key)
    }
    return (ending) =>
      this.settleDeletion(
        key,
        typeof ending === 'string' ? ending : ending ? 'confirmed' : 'unknown',
        ids,
        assertCurrent
      )
  }
  /** The server is about to be asked for this deletion. */
  sendingDeletion(key: string): void {
    this.fences.sending(key)
  }
  /** The only place that ends a deletion for what was saved and stopped for it; the table at
   * `DeletionEnding` says how. Interrupted at any point, the next start finishes it. */
  private async settleDeletion(
    key: string,
    ending: DeletionEnding,
    ids: string[],
    assertCurrent?: (id: string) => void
  ): Promise<void> {
    const present = () => ids.filter((id) => this.registry.records().some((one) => one.id === id))
    const nothingDone = ending === 'refused' || ending === 'abandoned'
    let failure: unknown
    if (nothingDone) this.fences.withdraw(key)
    if (ending === 'confirmed')
      for (const id of present()) {
        assertCurrent?.(id)
        try {
          const listed = await this.serverInventory(id, ['scope_deleted'])
          assertCurrent?.(id)
          this.fences.settle(id, listed, (one) => one.key !== key && this.unresolved(one))
        } catch (error) {
          console.debug('[Abele Sync] Keeping pending local-only paths after deletion', id, error)
          // Its key ended with the deletion. The copies stay fenced, and nothing has failed.
          if (!ACCESS_OVER.includes((error as { code?: string })?.code ?? '')) failure ??= error
        }
      }
    const restart = async () => {
      for (const id of present()) {
        const mark = savedDeletion(this.registry.storage(id))
        // Its own attempt holds it, or one that another deletion has put up meanwhile.
        if (mark && (mark.key !== key || (!nothingDone && !mark.itemDeletion))) continue
        // A stop that outlived its deletion would otherwise stop the successor instead.
        await this.deletionStops.get(id)?.catch(() => {})
        this.clearAttempt(id)
        // A writer that is still draining finishes before its successor may start.
        await this.disconnectRuntime(id)
        this.deletionStops.delete(id)
      }
      this.localOnlyChanged()
      await this.connectionsChanged()
    }
    if (nothingDone)
      await this.waitForDeletion(restart(), 'stop').catch((error: unknown) =>
        console.debug('[Abele Sync] Connections resume after an abandoned deletion later', error)
      )
    else await restart()
    if (failure) throw failure
  }
  private clearAttempt(id: string): void {
    this.registry.storage(id).saveLocalStorage(SERVER_DELETE, null)
    if (this.registry.records().find((one) => one.id === id)?.status !== 'needs-token')
      this.registry.setStatus(id, 'idle')
    this.publish(id, { error: undefined })
  }
  /** A deletion whose end is still open here: it is under way, its connection waits for an
   * answer, or a request sent just now may yet reach the server. */
  private unresolved(fence: { key: string; sent?: number }): boolean {
    return (
      this.protecting.has(fence.key) ||
      (fence.sent ?? 0) > Date.now() - this.deletionArrivalLimitMs ||
      this.registry.records().some((one) => {
        const attempt = one.state[SERVER_DELETE] as ServerDeletion | undefined
        return attempt?.key === fence.key && !attempt.itemDeletion
      })
    )
  }
  /** Everything the keys behind a connection reach, each of its items included. */
  async reachable(id: string): Promise<ServerFile[]> {
    const sources = this.deviceScopes.sourceRecords(id)
    if (sources.length < 2) return this.serverInventory(id)
    const pages: ServerFile[][] = []
    for (const source of sources)
      pages.push(await this.serverInventory(source, [], this.deviceScopes.sourceClient(id, source)))
    return pages.flat()
  }
  /** Everything a connection reaches on the server now. The given refusals mean nothing is left. */
  private async serverInventory(
    id: string,
    gone: readonly string[] = [],
    client = this.client(id)
  ): Promise<ServerFile[]> {
    const items: ServerFile[] = []
    let next: string | null = null
    do {
      let page: V2Manifest
      try {
        page = await client.manifest(next)
      } catch (error) {
        if (gone.includes((error as { code?: string })?.code ?? '')) break
        throw error
      }
      items.push(...page.items)
      next = page.next
    } while (next !== null)
    return items
  }
  /** An attempt that sent nothing and outlived the session or the call that made it belongs to
   * a deletion that never happened, and must not keep sync stopped. */
  clearInterruptedProtection(): void {
    const live = (key?: string) => !!key && this.protecting.has(key)
    const attempts = this.registry
      .records()
      .flatMap(({ id }) => ({ id, attempt: savedDeletion(this.registry.storage(id)) }))
      .filter(({ attempt }) => attempt && !mayHaveBeenSent(attempt) && !live(attempt.key))
    const unsent = attempts.flatMap(({ attempt }) => (attempt.itemDeletion ? [] : [attempt.key]))
    const over = [...new Set([...this.fences.unsent(), ...unsent])].filter((key) => !live(key))
    for (const key of over) this.fences.withdraw(key)
    for (const { id } of attempts) this.clearAttempt(id)
    if (over.length) this.localOnlyChanged()
  }
  /** Copies fenced for a deletion that nobody will hear about any more: an answer was lost, or
   * the app was closed before it could act on one. The server's own list says what happened. */
  settleLateDeletions(): Promise<void> {
    return (this.settlingLate ??= this.settleLate().finally(() => {
      this.settlingLate = undefined
    }))
  }
  private settlingLate?: Promise<void>
  private async settleLate(): Promise<void> {
    const keep = (one: { key: string; sent?: number }) => this.unresolved(one)
    const known = new Set(this.fences.keys())
    // An unanswered attempt of an earlier version may be what fenced copies without a name.
    const nameless = this.registry.records().some((one) => {
      const attempt = one.state[SERVER_DELETE] as ServerDeletion | undefined
      return !!attempt && !attempt.itemDeletion && !known.has(attempt.key)
    })
    const affected = new Set<string>()
    for (const record of this.registry.records()) {
      const { id, ledgerId, state } = record
      // What one connection keeps out of sync no other one syncs either, so one that does not
      // run gives it back too, unless it is only starting. Reading a list does not start it.
      const idle = record.paused || !this.deviceScopes.runnable(id) || this.accessHasEnded(record)
      if (state[SERVER_DELETE] || (!idle && !this.runtimes.has(id))) continue
      if (!this.fences.late(id, keep) || (nameless && this.fences.nameless(id))) continue
      try {
        const lists = await this.listsFor(id)
        const now = this.registry.records().find((one) => one.id === id)
        if (now?.ledgerId !== ledgerId || now.state[SERVER_DELETE]) continue
        for (const { listed, covers } of lists)
          for (const peer of this.fences.settle(id, listed, keep, covers)) affected.add(peer)
        this.localOnlyChanged()
      } catch (error) {
        console.debug('[Abele Sync] Fenced copies are settled later', id, error)
      }
    }
    for (const { id, paused, state } of this.registry.records()) {
      if (!affected.has(id) || paused || state[SERVER_DELETE]) continue
      try {
        await this.runtimes.get(id)?.sync()
      } catch (error) {
        console.debug('[Abele Sync] Released copies sync later', id, error)
      }
    }
  }
  private accessHasEnded(record: ReturnType<TokenConnectionRegistry['records']>[number]): boolean {
    return record.status === 'needs-token' || !!record.state['abele-sync-token-state:scope-deleted']
  }
  /** What the server has of the files this connection reaches. Once its own access has ended,
   * other connections to the same space can say it about their folders. */
  private async listsFor(
    id: string
  ): Promise<{ listed: ServerFile[]; covers?: (path: string) => boolean }[]> {
    const record = this.registry.records().find((one) => one.id === id)
    try {
      return [{ listed: await this.serverInventory(id) }]
    } catch (error) {
      if (!ACCESS_OVER.includes((error as { code?: string })?.code ?? '')) throw error
    }
    const lists = []
    for (const { id: other, address, spaceId, scope } of this.registry.records()) {
      if (other === id || address !== record.address || spaceId !== record.spaceId) continue
      if (scope?.kind !== 'folder' || !this.runtimes.has(other)) continue
      lists.push({
        listed: await this.serverInventory(other),
        covers: (path: string) => withinServerRoot(path, scope.path),
      })
    }
    return lists
  }
  /** An earlier version saved this attempt, and it is now known that it sent nothing. */
  dropUnsentDeletion(id: string): void {
    const storage = this.registry.storage(id)
    const attempt = savedDeletion(storage)
    if (!attempt) return
    this.fences.withdraw(attempt.key)
    this.clearAttempt(id)
  }
  /** The person moved on from a deletion that is still being prepared: the connection goes on. */
  private async cancelServerDeletion(id: string): Promise<void> {
    if (this.deletions.has(id) || !this.registry.records().some((one) => one.id === id)) return
    const attempt = savedDeletion(this.registry.storage(id))
    if (!attempt || attempt.itemDeletion || mayHaveBeenSent(attempt)) return
    this.protecting.delete(attempt.key)
    await this.settleDeletion(attempt.key, 'abandoned', [id])
  }
  private async performServerDeletion(
    id: string,
    requesting: (sent: boolean) => void
  ): Promise<void> {
    const disconnecting = this.deletionDisconnects.get(id)
    if (disconnecting !== undefined) return this.waitForDeletion(disconnecting, 'disconnect')
    const identity = () => {
      const row = this.registry.records().find((one) => one.id === id)
      return (
        row &&
        JSON.stringify({
          address: row.address,
          spaceId: row.spaceId,
          tokenId: row.tokenId,
          scope: row.scope,
          secretReference: row.secretReference,
        })
      )
    }
    const confirmed = identity()
    const assertCurrent = () => {
      if (!confirmed || identity() !== confirmed)
        throw new Error('Connection changed; open its deletion confirmation again.')
    }
    const storage = this.registry.storage(id)
    const previous = savedDeletion(storage)
    if (previous?.itemDeletion)
      throw new Error(
        'Local-copy protection is active for an item deletion; disconnect this connection to finish.'
      )
    const resuming = previous && mayHaveBeenSent(previous) ? previous : null
    if (resuming?.identity && resuming.identity !== confirmed)
      throw new Error('Connection changed; the earlier server deletion remains unresolved.')
    // Only a running connection can bring its own files back, and once the attempt is saved it
    // may not start any more.
    if (!previous && !this.runtimes.has(id) && (await this.offloadedFiles(id)).length)
      await this.waitForDeletion(this.connectionsChanged(), 'stop')
    const attempt: ServerDeletion = resuming
      ? { ...resuming, phase: 'sent' }
      : {
          key: previous?.key ?? crypto.randomUUID(),
          identity: confirmed,
          facts: this.deletionFacts.get(id),
          phase: 'preparing',
        }
    assertCurrent()
    const client = this.client(id)
    let sent = !!resuming
    let ending: DeletionEnding = sent ? 'unknown' : 'abandoned'
    this.protecting.add(attempt.key)
    storage.saveLocalStorage(SERVER_DELETE, attempt)
    this.registry.setStatus(id, 'error')
    this.publish(id, {
      error: 'Server deletion is awaiting confirmation. Retry Delete from the server.',
    })
    try {
      await this.stopForDeletion(id, true)
      assertCurrent()
      const [left] = sent ? [] : await this.offloadedFiles(id)
      if (left) throw new OnlyOnServer(left.path)
      let checking = this.deletionGuards.get(id)
      if (checking === undefined) {
        checking = Promise.resolve()
          .then(() =>
            this.connectionChangeGuard(id, assertCurrent, undefined, (phase) =>
              this.deletionSafetyPhases.set(id, phase)
            )
          )
          .finally(() => {
            this.deletionGuards.delete(id)
            this.deletionSafetyPhases.delete(id)
          })
        this.deletionGuards.set(id, checking)
      }
      await this.waitForDeletion(checking, 'safety', () => this.deletionSafetyPhases.get(id))
      assertCurrent()
      const resumeOthers = await this.protectLocalFilesForItemDeletion(
        id,
        [id],
        // Deleting a scope ends its key in the same step. A key that is over after a request was
        // sent therefore leaves nothing to take, and the receipt is all that is missing.
        async () =>
          attempt.result ? [] : this.serverInventory(id, sent ? ACCESS_OVER : ['scope_deleted']),
        attempt.key,
        sent
      )
      ending = attempt.result ? 'confirmed' : sent ? 'unknown' : 'abandoned'
      try {
        assertCurrent()
        if (!attempt.result) {
          this.sendingDeletion(attempt.key)
          attempt.phase = 'sent'
          storage.saveLocalStorage(SERVER_DELETE, attempt)
          await this.registry.flush()
          assertCurrent()
          const first = !sent
          sent = true
          ending = 'unknown'
          requesting(true)
          attempt.result = await client
            .deleteScope(attempt.key, this.registry.records().find((one) => one.id === id)?.tokenId)
            .catch((error: unknown) => {
              // Someone else deleted the same scope, so there is no receipt and nothing left.
              if ((error as { code?: string }).code === 'scope_deleted') return { deleted: true }
              // The server read this very request and declined it.
              if (first && declined(error)) {
                sent = false
                ending = 'refused'
                requesting(false)
                // Whatever is interrupted from here on, nobody has to ask the server again.
                attempt.phase = 'preparing'
                storage.saveLocalStorage(SERVER_DELETE, attempt)
              }
              throw error
            })
          ending = 'confirmed'
          assertCurrent()
          storage.saveLocalStorage(SERVER_DELETE, attempt)
        }
        this.recordEvent(id, t('streamC.eb5f15550a0803de'))
        assertCurrent()
        const finishing = Promise.resolve()
          .then(() => this.disconnect(id))
          .finally(() => this.deletionDisconnects.delete(id))
        this.deletionDisconnects.set(id, finishing)
        await this.waitForDeletion(finishing, 'disconnect')
      } finally {
        await resumeOthers(ending)
      }
    } catch (error) {
      // A step that is only slow goes on by itself, and trying again joins it. After anything
      // else nothing was sent and nothing is under way, so the connection simply goes on.
      if (!sent && !(error instanceof ServerDeleteWait)) {
        this.protecting.delete(attempt.key)
        await this.settleDeletion(attempt.key, ending, [id])
      } else if (sent) this.protecting.delete(attempt.key)
      throw error
    }
    this.protecting.delete(attempt.key)
  }
  /**
   * Stop and await settlement before server deletion. The saved
   * deletion attempt keeps it from starting again until the deletion settles or it is
   * disconnected. A timeout releases the UI attempt, but retains the actual drain and its
   * ownership barrier. Retry joins that same drain; deletion never races an overdue writer.
   */
  private async stopForDeletion(id: string, leaving = false): Promise<void> {
    let stopping = this.deletionStops.get(id)
    if (stopping === undefined) {
      stopping = Promise.resolve()
        .then(() => (leaving ? this.stopRuntime(id, true) : this.stopRuntime(id)))
        .catch((error: unknown) => {
          this.deletionStops.delete(id)
          console.debug('[Abele Sync] Connection stop before server deletion failed', id, error)
          throw error
        })
      this.deletionStops.set(id, stopping)
    }
    await this.waitForDeletion(stopping, 'stop')
  }
  private async waitForDeletion(
    work: Promise<void>,
    stage: 'stop' | 'safety' | 'disconnect',
    phase?: () => DeletionSafetyPhase | undefined
  ): Promise<void> {
    let timer: number | undefined
    try {
      await Promise.race([
        work,
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => {
            console.debug('[Abele Sync] Server deletion is waiting', stage)
            reject(new ServerDeleteWait(stage, phase?.()))
          }, this.runtimeStopLimitMs)
        }),
      ])
    } catch (error) {
      throw Object.assign(
        error instanceof Error ? error : new Error('Local deletion step failed'),
        {
          deletionStage: stage,
        }
      )
    } finally {
      window.clearTimeout(timer)
    }
  }
  /** Stop a connection whose access is over. Its offloaded files are brought back while that is
   * still possible; one that cannot be never keeps the connection, or another one, running. */
  async stopForGood(id: string): Promise<void> {
    try {
      await this.stopRuntime(id, true)
    } catch (error) {
      console.debug('[Abele Sync] Offloaded files stay on the server', id, error)
      await this.stopRuntime(id)
    }
  }
  async scopeDeleted(id: string): Promise<void> {
    const ids = this.itemSets.store
      .get(id)
      ?.items.flatMap((item) => (item.recordId ? [item.recordId] : [])) ?? [id]
    for (const recordId of ids) {
      this.registry.storage(recordId).saveLocalStorage('abele-sync-token-state:scope-deleted', true)
    }
    await this.registry.flush()
    for (const recordId of ids) {
      await this.stopForGood(recordId)
      this.registry.setStatus(recordId, 'scope_unavailable')
      this.publish(recordId, { error: SCOPE_DELETED })
    }
  }
  async sync(id: string): Promise<void> {
    const record = this.registry.records().find((one) => one.id === id)
    const scope = record ? this.deviceScopes.state(id) : null
    const desired = record ? (readDeviceScope(this.registry.storage(id)) ?? scope?.selection) : null
    if (
      desired &&
      (record?.state[SCOPE_STOPPED] ||
        (!scope && record?.state[SCOPE_SOURCE]) ||
        (scope &&
          (!scope.current ||
            scope.activating ||
            scope.pending ||
            scope.cleanup.length ||
            JSON.stringify(desired) !== JSON.stringify(scope.selection))))
    )
      await this.deviceScopes.change(id, desired)
    if (
      this.registry.records().find((one) => one.id === id)?.state[
        'abele-sync-token-state:scope-deleted'
      ]
    )
      throw new Error(SCOPE_DELETED)
    if (this.itemSets.store.get(id)) {
      const selected = this.itemSets.store
        .get(id)
        .items.filter((item) => item.recordId && !item.detached)
      const paused = new Set(
        this.registry
          .records()
          .filter((record) => record.paused)
          .map((record) => record.id)
      )
      if (
        selected.length &&
        selected.every(
          (item) => this.itemSets.itemPaused(id, item) || paused.has(item.recordId ?? '')
        )
      )
        throw new Error('Sync connection is paused')
      const affected = new Set([
        id,
        ...(this.itemSets.store
          .get(id)
          ?.items.flatMap((item) => (item.recordId && !item.detached ? [item.recordId] : [])) ??
          []),
      ])
      let changed: boolean
      try {
        changed = await this.itemSets.refresh(id)
        this.discoveryReachabilityChanged([...affected], true)
      } catch (error) {
        const code = (error as { code?: string })?.code
        // Discovery can fail before an engine has a chance to report offline.
        if (code === 'offline' || code === 'unreachable') {
          this.discoveryReachabilityChanged([...affected], false)
          for (const record of this.registry.records()) {
            if (!affected.has(record.id) || record.paused || record.status === 'needs-token')
              continue
            if (
              record.status === 'error' &&
              !this.runtimes.has(record.id) &&
              !this.hasStartupRetry(record.id)
            )
              continue
            this.registry.setStatus(record.id, 'offline')
            this.publish(record.id, { error: connectionError(error) })
          }
        }
        throw error
      }
      if (changed) await this.connectionsChanged()
      const failures: unknown[] = []
      for (const item of this.itemSets.store.get(id).items) {
        if (!item.recordId || item.detached || this.itemSets.itemPaused(id, item)) continue
        try {
          await this.syncRecord(item.recordId)
        } catch (error) {
          failures.push(error)
        }
      }
      if (failures.length)
        throw new AggregateError(
          failures,
          failures.map((error) => connectionError(error, true)).join('; ')
        )
      return
    }
    await this.syncRecord(id)
  }
  private async syncRecord(id: string): Promise<void> {
    const record = this.registry.records().find((one) => one.id === id)
    if (record?.state['abele-sync-token-state:scope-deleted']) throw new Error(SCOPE_DELETED)
    if (record?.state[SERVER_DELETE]) throw new Error('Server deletion is awaiting confirmation')
    if (!record) throw new Error('Sync connection is unavailable')
    if (record.paused) throw new Error('Sync connection is paused')
    let runtime = this.runtimes.get(id)
    if (!runtime) {
      await this.retryConnection(id, () => {
        if (!this.registry.records().some((one) => one.id === id))
          throw new ConnectStageError('Connection cancelled.')
      })
      runtime = this.runtimes.get(id)
      if (!runtime)
        throw new ConnectStageError('Could not finish starting sync. Try Sync now again.')
    }
    // Startup may have awaited a pause request; never turn that wait into a fresh run.
    if (this.registry.records().find((one) => one.id === id)?.paused)
      throw new Error('Sync connection is paused')
    await runtime.sync()
    this.refresh()
  }
  togglePauseFromCommand(): Promise<PromiseSettledResult<void>[]> {
    const rows = this.rows.value
    const paused = !rows.every((row) => row.paused)
    return Promise.allSettled(
      rows.map((row) => this.pause(row.id, paused, { waitForExchange: false }))
    )
  }
  pause(id: string, paused: boolean, options?: SyncPauseOptions): Promise<void> {
    return this.itemSets.queuePause(id, () => this.pauseUnlocked(id, paused, options))
  }
  private readonly pauseIntents = new Map<string, symbol>()
  startupPauseChanged: (id: string) => void = () => {}
  recordPauseIntent(id: string, paused: boolean, options?: SyncPauseOptions, reconcile = false) {
    const intent = Symbol()
    const enrolled = !!this.registry.records().find((record) => record.id === id)?.secretReference
    this.registry.setPaused(id, paused, {
      settling: paused && enrolled && !!this.pausableRuntime(id),
    })
    this.pauseIntents.set(id, intent)
    const current = () => this.pauseIntents.get(id) === intent
    return () => {
      const done = (async () => {
        try {
          this.startupPauseChanged(id)
          const runtime = this.pausableRuntime(id)
          await runtime?.pause(paused, options)
          if (!current()) return
          const record = this.registry.records().find((row) => row.id === id)
          if (!record) return
          if (
            paused &&
            enrolled &&
            (runtime ||
              (!record.rootIssue &&
                (record.status === 'syncing' ||
                  (record.status === 'joining' && record.state[SCOPE_OWNED_BY]))))
          ) {
            this.registry.setStatus(id, 'paused')
            await this.registry.flush()
            this.refresh()
          } else if (!paused) {
            await this.resumeStartupStop(id, options)
            if (current() && reconcile && !runtime && !this.runtimes.has(id))
              await this.reconcileResume(options)
          }
        } finally {
          if (current()) this.pauseIntents.delete(id)
        }
      })()
      // The decision queue hands this promise to the caller after issuing its signals.
      void done.catch(() => {})
      return done
    }
  }
  private async pauseUnlocked(
    id: string,
    paused: boolean,
    options?: SyncPauseOptions
  ): Promise<{ done: Promise<void> }> {
    if (!paused) await this.cancelServerDeletion(id)
    const state = this.registry.records().find((one) => one.id === id)?.state
    if (state?.['abele-sync-token-state:scope-deleted'] || state?.[SERVER_DELETE])
      throw new Error('This connection is stopped. Disconnect or finish the server deletion.')
    if (this.deviceScopes.state(id)) {
      return this.deviceScopes.pauseAuxiliary(id, paused, options)
    }
    const set = this.itemSets.store.get(id)
    if (set) {
      const decisions = await Promise.allSettled(
        set.items
          .filter((item) => !item.detached)
          .map((item) => this.itemSets.pauseItemUnlocked(id, item.id, paused, options))
      )
      return {
        done: this.finishPauseActions(
          decisions.map(async (decision) => {
            if (decision.status === 'fulfilled') return decision.value.done
            const reason: unknown = decision.reason
            throw reason instanceof Error ? reason : new Error(String(reason))
          })
        ),
      }
    }
    // Save intent before affecting the engine; status acknowledges durability.
    const signal = this.recordPauseIntent(id, paused, options)
    await this.registry.flush()
    this.refresh()
    return { done: signal() }
  }
  async finishPauseActions(actions: Promise<void>[], after?: () => Promise<void>): Promise<void> {
    const outcomes = await Promise.allSettled(actions)
    if (after) outcomes.push(...(await Promise.allSettled([after()])))
    const failures = outcomes.flatMap((outcome) =>
      outcome.status === 'rejected' ? [String(outcome.reason)] : []
    )
    if (failures.length) throw new Error(failures.join('\n'))
  }
  async reconcileResume(options?: SyncPauseOptions): Promise<void> {
    // The host schedules startup when a caller supplies a check, then returns before exchange.
    if (options?.waitForExchange === false) await this.connectionsChanged(() => {})
    else await this.connectionsChanged()
  }
  async resumeStartupStop(id: string, options?: SyncPauseOptions): Promise<void> {
    const storage = this.registry.storage(id)
    const stop = storage.loadLocalStorage(STARTUP_STOP)
    await this.registry.flush()
    this.refresh()
    if (typeof stop === 'string' && !this.runtimes.has(id)) {
      const assertCurrent = () => {
        if (this.effectiveRuntimePause(id) !== false) throw new Error('Sync is paused')
      }
      const retry = this.retryConnection(id, assertCurrent, () => {
        if (storage.loadLocalStorage(STARTUP_STOP) !== stop) return
        storage.saveLocalStorage(STARTUP_STOP, null)
        this.startupApprovals.add(id)
        this.publish(id, { safetyStop: undefined, error: undefined })
      })
      if (options?.waitForExchange === false)
        void retry.catch((error: unknown) => {
          if (this.effectiveRuntimePause(id) === false)
            this.publish(id, { error: connectionError(error, true) })
        })
      else await retry
    }
  }
  async disconnect(id: string): Promise<void> {
    const pending = this.disconnects.get(id)
    if (pending !== undefined) return pending
    const work = Promise.resolve()
      .then(() => this.disconnectNow(id))
      .finally(() => this.disconnects.delete(id))
    this.disconnects.set(id, work)
    await work
  }
  private async disconnectNow(id: string): Promise<void> {
    await this.cancelServerDeletion(id)
    const attempt = this.registry.records().find((one) => one.id === id)?.state[SERVER_DELETE]
    const before = await this.leftBehind()
    await this.leave(id)
    // It has left already, so a slow answer from another server holds nobody up.
    if (before) void this.sayWhatStayedAway(before)
    // Nobody is left to ask how that deletion ended, so the server's own list has to tell.
    if (attempt) void this.settleLateDeletions()
  }
  /** Files only on the server whose own connection is gone, or nothing when that is unknown. */
  private async leftBehind(): Promise<Map<string, string> | null> {
    try {
      return new Map(
        (await this.offloadLedgers())
          .filter((one) => !one.id)
          .flatMap((one) => one.files.map((file) => [file.fileId, file.path] as const))
      )
    } catch (error) {
      console.debug('[Abele Sync] Offloaded files of earlier connections are unknown', error)
      return null
    }
  }
  /** A connection whose access was over left without some of its files. Name those that no other
   * connection here is known to reach; one that does brings its file back by itself. */
  private async sayWhatStayedAway(before: ReadonlyMap<string, string>): Promise<void> {
    const away = new Map([...((await this.leftBehind()) ?? [])].filter(([id]) => !before.has(id)))
    for (const { id, state } of away.size ? this.registry.records() : []) {
      if (state['abele-sync-token-state:scope-deleted']) continue
      try {
        for (const one of await this.serverInventory(id)) if (one.file_id) away.delete(one.file_id)
      } catch (error) {
        console.debug('[Abele Sync] What another connection reaches is unknown', id, error)
      }
    }
    if (!away.size) return
    const paths = [...away.values()].sort()
    const more = paths.length > 5 ? ` … +${paths.length - 5}` : ''
    new Notice(t('sync.disconnectOnlyOnServer', { v1: paths.slice(0, 5).join(', ') + more }), 0)
  }
  private async leave(id: string): Promise<void> {
    await this.deviceScopes.remove(id)
    const set = this.itemSets.store.get(id)
    if (set) {
      for (const item of [...set.items].sort(
        (a, b) => Number(a.recordId === id) - Number(b.recordId === id)
      ))
        if (item.recordId) await this.disconnectRecord(item.recordId)
      this.itemSets.store.forget(id)
      this.refresh()
      return
    }
    await this.disconnectRecord(id)
  }
  private async disconnectRecord(id: string): Promise<void> {
    const record = this.registry.records().find((one) => one.id === id)
    if (!record) return
    // Snapshot authority and policy before waiting; successful exchanges persist
    // progress independently of materialization. Credentials must be captured too.
    const identity = (one: TokenConnectionRecord | undefined) =>
      one && {
        id: one.id,
        kind: one.kind,
        address: one.address,
        spaceId: one.spaceId,
        tokenId: one.tokenId,
        scope: one.scope,
        ledgerId: one.ledgerId,
        secretReference: one.secretReference,
        credential: this.secrets.get(one.secretReference),
        pending: one.pending,
        pendingCredential: one.pending && this.secrets.get(one.pending.secretReference),
        paused: one.paused,
        selective: one.selective,
      }
    const before = JSON.stringify(identity(record))
    const runtime = this.runtimes.get(id)
    // Keep the departure attempt's original claim across drain/inspection.
    // Looking it up again can validate a successor and forget its connection.
    const assertCurrent = () => runtime?.assertCurrent?.()
    assertCurrent()
    await this.prepareDisconnect(id)
    await this.connectionChangeGuard(id)
    // Drain/inspection may commit progress while the synchronous registry preview
    // is still old. Retire from committed rows, then recheck authority and policy;
    // never turn a stale deletion into permission to erase a changed connection.
    const changed = () => {
      throw new Error('Connection changed while disconnecting')
    }
    await this.registry.beginForgetDurably(
      id,
      (current) => {
        assertCurrent()
        if (JSON.stringify(identity(current)) !== before) changed()
      },
      changed
    )
    this.refresh()
    await this.disconnectRuntime(id)
    await this.reviews?.executables.forgetSource(id)
    // Local disconnect is not revocation: other tokens and all local files remain untouched.
    await this.registry.finishForgottenDurably(this.secrets, id)
    this.deletionStops.delete(id)
    this.runtimes.delete(id)
    const activity = { ...this.activity.value }
    delete activity[id]
    this.activity.value = activity
    for (const list of ['conflicts', 'refused', 'notSynced'])
      this.joinedLists.delete(`${list}:${id}`)
    await this.connectionForgotten(id)
    this.available.value = this.runtimes.size > 0
    this.refresh()
    await this.refreshReviews()
  }
  async choices(id: string, client = this.client(id)): Promise<V2Scope[]> {
    const record = this.registry.records().find((one) => one.id === id)
    const scopes: V2Scope[] = record.scope ? [record.scope] : []
    const budget = new SyncTaskBudget()
    let next: string | null = null
    do {
      const page = await client.manifest(next)
      for (const item of page.items) {
        const checkpoint = budget.metadataRow()
        if (checkpoint !== undefined) await checkpoint
        if (item.kind === 'directory' || item.kind === 'note')
          scopes.push({
            kind: item.kind === 'directory' ? 'folder' : 'group',
            id: item.file_id,
            path: item.path,
          })
        if (item.kind !== 'directory')
          scopes.push({ kind: 'file', id: item.file_id, path: item.path })
      }
      next = page.next
    } while (next !== null)
    const seen = new Set<string>()
    return scopes.filter((one) => {
      const key = one.kind + ':' + one.id
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  async issued(id: string): Promise<V2TokenInfo[]> {
    // The server lists exactly the tokens this caller may revoke, including root-owner access.
    return (await this.client(id).tokens()).items
  }
  /** Background callers acknowledge durable consent without waiting for installation. */
  async approve(
    candidate: ExecutableCandidate,
    options: { background?: boolean } = {}
  ): Promise<void> {
    if (!this.reviews) throw new Error('File exchange is not available in this build')
    const record = this.registry.records().find((one) => one.id === candidate.source.id)
    if (!record || sourceIdentity(reviewSourceOf(record)) !== sourceIdentity(candidate.source))
      throw new Error('This connection is no longer available')
    await this.reviews.executables.recordApproval(candidate.id)
    this.setApprovalStatus(
      candidate.id,
      'Approved — will be installed as soon as the connection is available.'
    )
    const currentState = this.registry.records().find((one) => one.id === record.id)?.state
    if (currentState?.[SERVER_DELETE] || currentState?.['abele-sync-token-state:scope-deleted'])
      return
    const installation = this.installApproval(candidate)
    if (!this.runtimes.has(candidate.source.id) && !record.paused)
      void this.retryConnection(record.id, () => {
        if (!this.registry.records().some((one) => one.id === record.id))
          throw new Error('Connection cancelled')
      })
        .then(() => {
          void this.installApproval(candidate)
        })
        .catch((error) => {
          this.setApprovalStatus(
            candidate.id,
            'Approved — waiting for the connection. ' + connectionError(error)
          )
        })
    if (installation !== undefined && !options.background) {
      await installation
      await this.refreshReviews()
    }
  }
  private setApprovalStatus(id: string, text: string): void {
    this.approvalStatus.value = { ...this.approvalStatus.value, [id]: text }
  }
  private installApproval(candidate: ExecutableCandidate): Promise<void> | undefined {
    const state = this.registry.records().find((one) => one.id === candidate.source.id)?.state
    if (state?.[SERVER_DELETE] || state?.['abele-sync-token-state:scope-deleted']) return
    const existing = this.installing.get(candidate.id)
    if (existing !== undefined) return existing
    const runtime = this.runtimes.get(candidate.source.id)
    if (!runtime || !this.reviews) return
    const installation = this.reviews.executables.approve([candidate.id], runtime)
    this.installing.set(candidate.id, installation)
    void installation
      .then(() => {
        this.setApprovalStatus(candidate.id, 'Approved and installed.')
        void this.refreshReviews().catch((error) =>
          this.reviewFailure(candidate.source.id, candidate.path, error)
        )
      })
      .catch((error) => {
        this.setApprovalStatus(
          candidate.id,
          'Approved — installation could not finish. ' + connectionError(error)
        )
        this.reviewFailure(candidate.source.id, candidate.path, error)
      })
      .finally(() => {
        this.installing.delete(candidate.id)
      })
    return installation
  }
  async reject(candidate: ExecutableCandidate): Promise<void> {
    await this.reviews?.executables.reject([candidate.id])
    await this.refreshReviews()
  }
  async decide(question: AttachmentQuestion, allow: boolean): Promise<void> {
    const runtime = this.runtimes.get(question.source.id)
    if (!runtime || !this.reviews) throw new Error('File exchange is not available in this build')
    if (!(await this.reviews.attachments.decide(question.id, allow, runtime)))
      throw new Error('File changed; reopen the note')
    if (allow) await runtime.publishAttachment?.(question.fileId)
    await this.refreshReviews()
  }
  private notifiedQuestions = new Set<string>()
  async opened(path: string): Promise<boolean> {
    const connections = [...this.runtimes]
    const report = (error: unknown, affected: typeof connections) => {
      if (error instanceof SyncCancelled) return
      console.debug('[Abele Sync] Could not refresh file reviews', error)
      for (const [id, runtime] of affected) {
        if (this.runtimes.get(id) === runtime) this.recordEvent(id, connectionError(error))
      }
    }
    const processed = new Set<string>()
    const found = await Promise.all(
      connections.map(async ([id, runtime]) => {
        const found: AttachmentQuestion[] = []
        try {
          for (const note of await runtime.opened(path)) {
            const opened = await this.reviews?.attachments.noteOpened(
              note.source,
              note.noteId,
              runtime
            )
            processed.add(id)
            if (opened) found.push(...opened)
          }
        } catch (error) {
          report(error, [[id, runtime]])
        }
        return found
      })
    )
    const questions = found.flat()
    if (!processed.size) return false
    try {
      await this.refreshReviews()
      return false
    } catch (error) {
      report(
        error,
        connections.filter(([id]) => processed.has(id))
      )
      if (error instanceof SyncCancelled) return false
      let notify = false
      for (const { id } of questions) {
        if (this.notifiedQuestions.has(id) || this.questions.value.some((shown) => shown.id === id))
          continue
        this.notifiedQuestions.add(id)
        notify = true
      }
      return notify
    }
  }
}

// Installed by the plugin, shared by settings and the workspace's review dialogs.
export const tokenUi = shallowRef<TokenUi | null>(null)
