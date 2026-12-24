import { Platform } from 'obsidian'
import { shallowRef, watch, type WatchStopHandle } from 'vue'
import { DebuggerControlMethodSchemas } from '@abele/node-protocol'
import { t } from '@/i18n'
import { debuggerAcceptanceCapabilities } from '@/node/acceptanceCapabilities'
import type { NodeConnection } from '@/node/NodeService'
import { GlobalStore } from '@/stores/GlobalStore'
import { breakpointCapabilities } from './breakpointCapabilities'
import { DebuggerController } from './DebuggerController'
import type { DebuggerService } from './DebuggerService'
import { waitForDebuggerMetadata } from './metadataWait'
import { TraceSession } from './trace/TraceSession'
import { nodeTraceSupported, TraceRpc } from './trace/wire'

type BindingService = Pick<
  DebuggerService,
  'active' | 'syncSources' | 'observeFolder' | 'focusPause' | 'reveal'
>

/** The node channel gives a request five seconds before it gives up on the connection, so the
 * panel waits for what the program does in rounds well inside that. */
const WAIT_ROUND_MS = 4000

/** One session's UI lifetime. The owner client never supplies agent tool authority. */
export class DebuggerBinding {
  /** The service the bindings report to, set by its module: neither has to load the other first. */
  static service: BindingService
  readonly revision = shallowRef(0)
  readonly acceptanceCapabilities = shallowRef(debuggerAcceptanceCapabilities(undefined))
  readonly controller: DebuggerController
  attachmentKey?: string
  entryPath?: string
  restoringPoints = false
  retainedBreakpoints: ReturnType<DebuggerController['knownBreakpoints']> = []
  readonly forgottenBreakpoints = new Set<string>()
  /** Ended sessions cannot accept a patch. Forget the local point used by a later reattach. */
  forgetBreakpoint(id: string) {
    this.forgottenBreakpoints.add(id)
    const removed =
      this.retainedBreakpoints.find((point) => point.id === id) ??
      this.controller.knownBreakpoints().find((point) => point.id === id)
    this.retainedBreakpoints = this.retainedBreakpoints.filter((point) => point.id !== id)
    if (removed)
      this.controller.session.breakpoints = this.controller.session.breakpoints.filter(
        (point) => point.file !== removed.file || point.line !== removed.line
      )
    if (this.trace)
      this.trace.points = this.trace.points.filter((point) => point.breakpoint_id !== id)
    ++this.revision.value
    GlobalStore.getInstance().app?.workspace?.requestSaveLayout?.()
  }
  sessionMissing = false
  observationError = ''
  /** The session's recording, where the node records runs. */
  trace?: TraceSession
  /** Runs the program last started from this chat again, with the same files: Restart in the panel. */
  rerun?: () => Promise<unknown>
  reattach?: () => Promise<unknown>
  private abort?: AbortController
  private waitId?: string
  private stopConnection: WatchStopHandle
  private disposed = false
  private refreshing?: Promise<void>
  private reconnectTimer?: number
  private openingSessionId?: string
  private loadedEpoch?: number
  private stopExceptionText = false
  private grantGeneration = 0
  constructor(
    readonly connection: NodeConnection,
    readonly conversationId: string,
    readonly registrationId: string
  ) {
    this.controller = new DebuggerController(
      {
        rpc: (method, params) => connection.client.request(method, params),
        command: (method, params) => {
          const wireMethod = `debugger.v1.${method}` as keyof typeof DebuggerControlMethodSchemas
          const schema = DebuggerControlMethodSchemas[wireMethod]
          if (!schema) return Promise.reject(new Error('Unsupported debugger command'))
          // The controller already fences its snapshot and consumes receipts. The SDK helper
          // adds a status preflight that can delay dispatch until after a disconnect click.
          return connection.client.request(wireMethod, schema.parse(params))
        },
        cancelPending: () => {
          this.stopWatch()
          this.trace?.dispose()
        },
      },
      () => {
        if (
          this.controller?.current &&
          !['exited', 'lost'].includes(this.controller.session.status)
        )
          this.retainedBreakpoints = this.controller
            .knownBreakpoints()
            .filter((point) => !this.forgottenBreakpoints.has(point.id))
        ++this.revision.value
      }
    )
    this.stopConnection = watch(
      [connection.state, () => connection.healthEpoch?.value],
      ([state], [previous]) => {
        if (state !== 'connected') {
          this.stopWatch()
          this.controller.invalidate()
          this.scheduleReconnect()
        } else if (
          !this.disposed &&
          !this.controller.disconnectRequested &&
          this.observationId &&
          (previous !== 'connected' ||
            (!this.controller.current && !this.controller.session.unavailable)) &&
          !this.abort
        ) {
          // Recover observation only; never replay controls or restart the program.
          void this.open(this.observationId).catch((error) => this.fail(error))
        }
      },
      { flush: 'sync' }
    )
  }
  get sessionId() {
    return this.controller.snapshot?.debug_session_id
  }
  get observationId() {
    return this.controller.current ? this.sessionId : (this.openingSessionId ?? this.sessionId)
  }
  async open(sessionId: string) {
    console.debug(
      '[debugger] Opening observation',
      sessionId,
      this.disposed,
      this.connection.state.value
    )
    if (this.disposed) return
    this.openingSessionId = sessionId
    this.sessionMissing = false
    this.stopWatch()
    this.controller.invalidate()
    if (this.controller.disconnectRequested) this.trace = undefined
    this.controller.resumeObservation()
    this.controller.clearGrant('Live agent grant is being loaded')
    this.loadedEpoch = undefined
    const abort = (this.abort = new AbortController())
    try {
      const result = await this.connection.client.debugger.status(sessionId)
      console.debug('[debugger] Snapshot read', sessionId, result.snapshot.lifecycle)
      if (abort.signal.aborted || this.disposed) return
      // Publish the status before optional capability/recording reads can stall.
      this.controller.observe(this.connection.client.debugger.current(sessionId))
      DebuggerBinding.service.syncSources(this)
      const recordsRuns = await this.recordsRuns()
      if (!this.trace && recordsRuns) {
        this.trace = new TraceSession(
          new TraceRpc((method, params) => this.connection.client.request(method, params)),
          this.controller,
          () => {
            ++this.revision.value
          },
          (id) => this.forgetBreakpoint(id)
        )
        // A run that ends opens in its tab: what the points took is looked at there, and a note
        // about it is written only when someone asks for one.
        this.trace.onRunEnded((runId) => {
          if (!this.disposed) void import('./trace/panel').then((m) => m.openRun(this, runId))
        })
      }
      if (abort.signal.aborted || this.disposed) return
      this.controller.observe(this.connection.client.debugger.current(sessionId))
      this.controller.session.unavailable = ['terminated', 'detached', 'failed'].includes(
        result.snapshot.lifecycle
      )
      if (this.controller.session.unavailable) this.controller.session.status = 'exited'
      ++this.revision.value
      if (this.controller.current || this.controller.session.unavailable) this.controller.error = ''
      await this.loadGrant(abort)
      if (abort.signal.aborted || this.disposed) return
      // Opening retained observations loads their data without selecting an old paused peer.
      await this.refresh(false)
      if (abort.signal.aborted) return
      this.observationError = ''
      ++this.revision.value
      DebuggerBinding.service.observeFolder(this, sessionId)
      void this.loop(sessionId, result.snapshot.event_seq, result.snapshot.incarnation, abort)
        .catch((e) => {
          if (!abort.signal.aborted) this.observationFailed(e)
        })
        .finally(() => {
          if (this.abort === abort && !this.controller.current) this.abort = undefined
        })
    } catch (e) {
      if (!abort.signal.aborted) {
        if (e && typeof e === 'object' && 'code' in e && e.code === 'not_found') {
          this.sessionMissing = true
          this.controller.disconnected()
          this.controller.session.unavailable = true
          this.controller.session.status = 'exited'
          this.controller.error = ''
          ++this.revision.value
        } else this.observationFailed(e)
      }
    } finally {
      if (this.abort === abort && !this.controller.current) this.abort = undefined
      this.scheduleReconnect()
    }
  }
  /** Whether the node records runs. A node that cannot say is treated as one that does not: the
   * debugger itself works the same either way. */
  private async recordsRuns() {
    try {
      const client = this.connection.client as { describe?: () => Promise<unknown> }
      const description =
        typeof client.describe === 'function' ? await client.describe() : undefined
      this.acceptanceCapabilities.value = debuggerAcceptanceCapabilities(description)
      this.stopExceptionText = this.acceptanceCapabilities.value.stop_exception_text
      this.controller.setCapabilities({
        ...breakpointCapabilities(description),
        ...this.acceptanceCapabilities.value,
      })
      return nodeTraceSupported(description)
    } catch (e) {
      console.debug('[debugger] Run recording support unknown', e)
      this.controller.setCapabilities({})
      this.acceptanceCapabilities.value = debuggerAcceptanceCapabilities(undefined)
      this.stopExceptionText = false
      return false
    }
  }
  private async loadGrant(abort: AbortController) {
    const snapshot = this.controller.snapshot
    if (!snapshot || !this.controller.current || abort.signal.aborted) return
    // Optional typed client extension. The current SDK has no grant reader; never guess a wire RPC.
    const client = this.connection.client.debugger as typeof this.connection.client.debugger & {
      liveGrant?: (sessionId: string) => Promise<unknown>
    }
    if (typeof client.liveGrant !== 'function') {
      if (!this.controller.grantId)
        this.controller.clearGrant('This node does not expose a live-grant read API')
      return
    }
    const generation = ++this.grantGeneration
    const current = () =>
      !abort.signal.aborted &&
      !this.disposed &&
      generation === this.grantGeneration &&
      this.controller.current &&
      this.controller.snapshot?.debug_session_id === snapshot.debug_session_id &&
      this.controller.snapshot.incarnation === snapshot.incarnation
    try {
      const grant = await client.liveGrant(snapshot.debug_session_id)
      if (!current()) return
      if (grant === null || grant === undefined)
        this.controller.clearGrant('No live agent grant is available for this session')
      else this.controller.bindGrant(grant)
    } catch (error) {
      if (!current()) return
      console.debug('[debugger] Live grant unavailable', error)
      this.controller.clearGrant(
        error instanceof Error
          ? t('streamC.215acaee0308ca12', { v1: String(error.message) })
          : 'Live agent grant could not be verified'
      )
    }
  }
  private async loop(
    sessionId: string,
    eventSeq: number,
    incarnation: string,
    abort: AbortController
  ) {
    while (
      !abort.signal.aborted &&
      this.controller.current &&
      !['terminated', 'detached', 'failed'].includes(this.controller.snapshot.lifecycle)
    ) {
      const waitId = (this.waitId = crypto.randomUUID())
      const params = {
        debug_session_id: sessionId,
        incarnation,
        after_event_seq: eventSeq,
        wait_id: waitId,
        kinds: [
          'stopped',
          'continued',
          'thread',
          'threads',
          'invalidated',
          'lifecycle',
          'execution_intent',
          'target_replaced',
          'breakpoints_patch',
          'breakpoints_result',
          'capabilities',
          'control_pending',
          'output',
        ],
        timeout_ms: WAIT_ROUND_MS,
      }
      const result = this.stopExceptionText
        ? await waitForDebuggerMetadata(this.connection.client, params)
        : await this.connection.client.debugger.wait(params)
      if (this.waitId === waitId) this.waitId = undefined
      if (abort.signal.aborted || this.disposed) return
      if (result.reason !== 'event' && result.reason !== 'elapsed')
        console.debug('[debugger] Wait ended', result.reason, !!result.snapshot)
      this.controller.observe(
        this.stopExceptionText
          ? result.snapshot
            ? { observation: 'current', snapshot: result.snapshot }
            : { observation: 'unknown', snapshot: null }
          : this.connection.client.debugger.current(sessionId)
      )
      if (result.reason === 'connection_lost' || !result.snapshot) {
        this.controller.disconnected()
        if (this.abort === abort) this.abort = undefined
        this.scheduleReconnect()
        await this.lastRuns()
        return
      }
      if (result.reason === 'cancelled') {
        // A terminated target cancels its waits too. Read its retained final output before
        // ending the observer, including the exception that made the program exit.
        await this.refresh()
        return
      }
      // A quiet round: nothing happened, so nothing is read again; the next round asks on.
      if (result.reason === 'elapsed' && result.snapshot.event_seq === eventSeq) continue
      await this.loadGrant(abort)
      if (abort.signal.aborted) return
      await this.refresh()
      eventSeq = result.snapshot.event_seq
      incarnation = result.snapshot.incarnation
    }
    if (!abort.signal.aborted && !this.disposed) await this.lastRuns()
  }
  /** The session is over: its run, if it was writing one, is kept on the node; read it once more. */
  private async lastRuns() {
    // A read already under way may have started before the program ended: read after it.
    await this.trace?.refresh().catch(() => {})
    await this.trace?.refresh().catch((e) => console.debug('[debugger] Runs unavailable', e))
    // Native process exit evidence can follow adapter termination. These bounded reads
    // retrieve diagnostics only; they never infer ownership or send a control again.
    for (let attempt = 0; attempt < 3 && this.controller.awaitingExitCode; ++attempt) {
      if (attempt) await new Promise((resolve) => window.setTimeout(resolve, 150))
      if (this.disposed || this.abort?.signal.aborted) break
      await this.controller
        .refreshExitInfo()
        .catch((e) => console.debug('[debugger] Final exit metadata unavailable', e))
    }
  }
  refresh(focusPause = true): Promise<void> {
    return (this.refreshing ??= (async () => {
      if (!this.controller.current) return
      DebuggerBinding.service.syncSources(this)
      await this.controller.refreshApprovals()
      await this.controller.refreshHistory()
      await this.controller.refreshOutput()
      await this.controller
        .refreshExitInfo()
        .catch((e) => console.debug('[debugger] Exit metadata unavailable', e))
      await this.trace?.refresh().catch((e) => console.debug('[debugger] Runs unavailable', e))
      const epoch = this.controller.snapshot?.stop_epoch
      if (this.controller.loadedStackEpoch === epoch) this.loadedEpoch = epoch
      if (
        !this.restoringPoints &&
        this.controller.session.status === 'paused' &&
        epoch !== this.loadedEpoch &&
        !this.trace?.isRecordStop()
      ) {
        await this.controller.loadStack()
        this.loadedEpoch = this.controller.loadedStackEpoch ?? epoch
        if (focusPause) DebuggerBinding.service.focusPause(this)
        // The first frame with a file: a program held on its first line sits in Node's loader.
        const f = this.controller.session.frames.find((frame) => frame.file)
        if (f && DebuggerBinding.service.active.value === this) {
          if (Platform.isPhone) DebuggerBinding.service.reveal(this, f.file, f.line, true)
          else DebuggerBinding.service.reveal(this, f.file, f.line)
        }
      }
    })().finally(() => {
      this.refreshing = undefined
    }))
  }
  fail(error: unknown) {
    if (this.disposed || this.controller.disconnectRequested) return
    console.debug('[debugger] Request unavailable', error)
    this.controller.error = error instanceof Error ? error.message : t('streamC.e6d2c5631ed60d81')
    if (this.connection.state.value !== 'connected') this.controller.disconnected()
    else ++this.revision.value
  }
  private observationFailed(error: unknown) {
    this.observationError = error instanceof Error ? error.message : t('streamC.e6d2c5631ed60d81')
    this.fail(error)
    this.stopWatch()
    this.controller.disconnected()
    this.scheduleReconnect()
  }
  private scheduleReconnect() {
    if (
      this.disposed ||
      this.controller.disconnectRequested ||
      this.controller.current ||
      this.controller.session.unavailable ||
      this.abort ||
      !this.observationId ||
      this.reconnectTimer
    )
      return
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = undefined
      if (this.disposed || this.controller.disconnectRequested) return
      const id = this.observationId
      if (!id) return
      console.debug('[debugger] Retrying observation', id)
      void (async () => {
        await this.connection.connect()
        if (
          !this.disposed &&
          !this.controller.disconnectRequested &&
          !this.abort &&
          !this.controller.current
        )
          await this.open(id)
      })().catch((error) => {
        this.fail(error)
        this.scheduleReconnect()
      })
    }, 2000)
  }
  private stopWatch() {
    window.clearTimeout(this.reconnectTimer)
    this.reconnectTimer = undefined
    ++this.grantGeneration
    this.abort?.abort()
    this.abort = undefined
    if (this.waitId && this.sessionId)
      void this.connection.client.debugger
        .cancelWait({ debug_session_id: this.sessionId, wait_id: this.waitId })
        .catch(() => {})
    this.waitId = undefined
  }
  destroy() {
    this.disposed = true
    this.trace?.dispose()
    this.stopWatch()
    this.stopConnection()
    this.controller.invalidate()
  }
}
