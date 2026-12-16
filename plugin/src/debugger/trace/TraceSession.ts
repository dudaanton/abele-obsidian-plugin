// One debugger session's recording: its record points, the run being written, the project's runs.
// No Obsidian here; the panel, the source margin and the run tab read it and call its moves.
import type { DebuggerReceiptSchema, DebuggerSnapshot } from '@abele/node-protocol'
import type { DebugBreakpoint } from '@/components/debugger/types'
import type { TraceRecording, TraceRunSummary } from '@/components/debugger/trace/types'
import { decorate, recording, runSummary, type KnownBreakpoint } from './mapping'
import type { TraceRpc, WirePoint, WireRunPoint, WireRunSummary, WireStatus } from './wire'
type DebuggerReceipt = ReturnType<typeof DebuggerReceiptSchema.parse>

/** The breakpoints a record point stands on: the debugger controller, as far as trace needs it. */
export interface TraceBreakpoints {
  readonly snapshot: DebuggerSnapshot | null
  readonly disconnectRequested?: boolean
  path?(sourceId: string): string | undefined
  knownBreakpoints(): (KnownBreakpoint & {
    sourceId: string
    requestedLine: number
    hit_condition?: string
  })[]
  setBreakpoint(
    id: string,
    sourceId: string,
    line: number,
    condition?: string,
    options?: { enabled?: boolean; hit_condition?: string }
  ): Promise<unknown>
  removeBreakpoint(id: string): Promise<unknown>
}

export interface PointEdit {
  take: string[]
  when?: string
  note?: string
  enabled?: boolean
  hitCondition?: string
}

const FOLLOW_MS = 2000
export class RecordPointSaveError extends Error {
  constructor(readonly code: string) {
    super('Record point save could not be confirmed')
  }
}

export class TraceSession {
  points: WirePoint[] = []
  status?: WireStatus
  runs: WireRunSummary[] = []
  /** The record points as the newest run saw them: how often each fired, what it took last. */
  latest?: WireRunPoint[]
  folder = ''
  private refreshing?: Promise<void>
  private pointsRevision = 0
  private readonly pointLocations = new Map<
    string,
    { session: string; sourceId: string; file?: string; line: number }
  >()
  private observedSession?: string
  private readonly completedRuns = new Set<string>()
  private readonly endedListeners = new Set<(runId: string) => void>()
  /** While a run is written its steps and time go on, and its end comes with no event of its own. */
  private following?: number
  private disposed = false
  constructor(
    readonly rpc: TraceRpc,
    private readonly debug: TraceBreakpoints,
    private readonly changed: () => void,
    private readonly forgetPoint?: (id: string) => void
  ) {}

  /** A run the node was writing is written no more: the program stopped or its points went. */
  onRunEnded(listener: (runId: string) => void) {
    this.endedListeners.add(listener)
    return () => {
      this.endedListeners.delete(listener)
    }
  }

  get sessionId() {
    return this.debug.snapshot?.debug_session_id
  }
  get projectId() {
    return this.debug.snapshot?.target.project_id
  }

  refresh(): Promise<void> {
    return (this.refreshing ??= (async () => {
      const session = this.sessionId,
        project = this.projectId
      const pointsRevision = this.pointsRevision
      if (!session || !project) return
      const [points, status, runs] = await Promise.all([
        this.rpc.points(session),
        this.rpc.status(session),
        this.rpc.runs(project),
      ])
      const ownRuns = runs.runs.filter((run) => run.debug_session_id === session)
      // Removing the last point discards an empty recording. A concurrent list can
      // still contain it, but there are no captures to read from that run.
      const newest = ownRuns[0]
      const latest =
        newest && newest.steps > 0
          ? (await this.rpc.run(project, newest.id, 0, 1)).points
          : undefined
      if (this.sessionId !== session) return
      const sameSession = this.observedSession === session
      if (!sameSession) {
        this.completedRuns.clear()
        for (const run of ownRuns) if (run.state !== 'recording') this.completedRuns.add(run.id)
      }
      const was = sameSession ? this.status?.recording?.run_id : undefined
      const ended = new Set<string>()
      if (
        was &&
        status.recording?.run_id !== was &&
        ownRuns.some((r) => r.id === was && r.steps > 0)
      )
        ended.add(was)
      // A short run can finish between status reads, including just after Restart.
      // The first read establishes history; only later completions open themselves.
      if (sameSession)
        for (const run of ownRuns)
          if (
            run.state !== 'recording' &&
            run.steps > 0 &&
            !this.runs.some((previous) => previous.id === run.id && previous.state !== 'recording')
          )
            ended.add(run.id)
      this.observedSession = session
      if (pointsRevision === this.pointsRevision) this.points = points
      this.status = status
      this.runs = ownRuns
      this.folder = runs.folder
      this.latest = latest
      this.changed()
      for (const runId of ended) {
        if (this.completedRuns.has(runId)) continue
        this.completedRuns.add(runId)
        for (const listener of [...this.endedListeners]) listener(runId)
      }
    })().finally(() => {
      this.refreshing = undefined
      this.follow()
    }))
  }

  private follow() {
    window.clearTimeout(this.following)
    this.following = undefined
    if (this.disposed || !this.status?.recording) return
    this.following = window.setTimeout(() => {
      this.following = undefined
      void this.refresh().catch((e) => console.debug('[trace] Run not read again', e))
    }, FOLLOW_MS)
  }
  dispose() {
    this.disposed = true
    window.clearTimeout(this.following)
  }

  /** A stop on record points only: the node takes the values and lets the program go on, so it
   * reads as running, and nothing is asked of a frame that is already gone. */
  isRecordStop(snapshot = this.debug.snapshot) {
    const stop = snapshot?.threads.find((t) => t.thread_id === snapshot.selected_thread_id)?.stop
    const hits = stop?.hit_breakpoint_ids ?? []
    return (
      (!stop?.reason || stop.reason === 'breakpoint') &&
      hits.length > 0 &&
      hits.every(
        (id) =>
          this.points.some((p) => p.breakpoint_id === id) &&
          snapshot?.breakpoints?.some(
            (b) => b.breakpoint_id === id && (b.status === 'verified' || b.status === 'relocated')
          )
      )
    )
  }

  /** The panel's and the margin's breakpoints, record points marked as such. */
  breakpoints(): DebugBreakpoint[] {
    return decorate(this.debug.knownBreakpoints(), this.points, this.latest)
  }
  pointAt(sourceId: string, line: number) {
    const b = this.debug.knownBreakpoints().find((k) => k.sourceId === sourceId && k.line === line)
    return b && this.points.some((p) => p.breakpoint_id === b.id) ? b : undefined
  }
  recording(now = Date.now()): TraceRecording | undefined {
    return this.status ? recording(this.status, now) : undefined
  }
  summaries(now = Date.now()): TraceRunSummary[] {
    return this.runs
      .filter((r) => r.steps > 0 && r.debug_session_id === this.sessionId)
      .map((r) => runSummary(r, now))
  }

  /** A completed edit wins over a point list requested before that edit. */
  private async setPoints(session: string, upsert: WirePoint[], remove: string[]) {
    const points = await this.rpc.setPoints(session, upsert, remove)
    ++this.pointsRevision
    this.points = points
    for (const id of remove)
      if (!points.some((point) => point.breakpoint_id === id)) this.pointLocations.delete(id)
  }

  /** A replaced adapter breakpoint can leave its trace registration outside the inventory. */
  registeredPointIds(sourceId: string, line: number, file?: string) {
    return this.points
      .filter((point) => {
        const location = this.pointLocations.get(point.breakpoint_id)
        return (
          location !== undefined &&
          location.session === this.sessionId &&
          (location.sourceId === sourceId || (file !== undefined && location.file === file)) &&
          location.line === line
        )
      })
      .map((point) => point.breakpoint_id)
  }

  /** Read the owning process before an edit; a cached list can omit a late registration. */
  async refreshPoints() {
    const session = this.sessionId
    const revision = this.pointsRevision
    if (!session) throw new RecordPointSaveError('no_session')
    const points = await this.rpc.points(session)
    if (this.sessionId !== session || this.pointsRevision !== revision)
      throw new RecordPointSaveError('session_changed')
    ++this.pointsRevision
    this.points = points
    this.changed()
  }

  /** Sets up a record point on a line: the point first, so a hit never comes before what to take,
   * then its breakpoint, kept when one is already there. */
  async savePoint(sourceId: string, line: number, edit: PointEdit, pointId?: string) {
    const session = this.sessionId
    if (!session) throw new Error('No debugger session')
    const known = this.debug.knownBreakpoints()
    // Resolved lines can collide with a different requested point. Its identity and captures
    // belong to that request, even when the adapter moves it onto this line.
    const existing = known.find((b) =>
      pointId ? b.id === pointId : b.sourceId === sourceId && b.requestedLine === line
    )
    // Pending intent already has an identity. Adapter source remapping must not mint another
    // registration when that same intent is retried before its breakpoint is confirmed.
    const id = pointId ?? existing?.id ?? crypto.randomUUID()
    this.pointLocations.set(id, {
      session,
      sourceId,
      file: this.debug.path?.(sourceId) ?? existing?.file,
      line,
    })
    await this.setPoints(
      session,
      [
        {
          breakpoint_id: id,
          take: edit.take,
          ...(edit.note?.trim() ? { note: edit.note.trim() } : {}),
        },
      ],
      []
    )
    let pending = false
    const options = {
      ...(edit.enabled !== undefined ? { enabled: edit.enabled } : {}),
      ...(edit.hitCondition !== undefined ? { hit_condition: edit.hitCondition } : {}),
    }
    const changedOptions =
      (options.enabled !== undefined && (existing?.state !== 'disabled') !== options.enabled) ||
      (options.hit_condition !== undefined && existing?.hit_condition !== options.hit_condition)
    if (
      !existing ||
      existing.kind === 'log' ||
      (existing.condition ?? '') !== (edit.when ?? '') ||
      changedOptions
    ) {
      const breakpointOptions = {
        ...(existing?.state === 'disabled' ? { enabled: false } : {}),
        ...options,
      }
      const result = Object.keys(breakpointOptions).length
        ? await this.debug.setBreakpoint(
            id,
            sourceId,
            existing?.requestedLine ?? line,
            edit.when,
            breakpointOptions
          )
        : await this.debug.setBreakpoint(id, sourceId, existing?.requestedLine ?? line, edit.when)
      if (
        result &&
        typeof result === 'object' &&
        'outcome' in result &&
        result.outcome !== 'completed' &&
        result.outcome !== 'pending'
      ) {
        // Keep the trace registration until removal is confirmed, so a late hit still records.
        if (!existing) {
          try {
            const removed = (await this.debug.removeBreakpoint(id)) as
              | { outcome?: string }
              | undefined
            if (removed?.outcome === 'completed') await this.setPoints(session, [], [id])
          } catch (error) {
            console.debug('[trace] Unconfirmed record point could not be removed', error)
          }
        }
        this.changed()
        throw new RecordPointSaveError(
          'code' in result && typeof result.code === 'string'
            ? result.code
            : typeof result.outcome === 'string'
              ? result.outcome
              : 'not_completed'
        )
      }
      pending =
        !!result &&
        typeof result === 'object' &&
        'outcome' in result &&
        result.outcome === 'pending'
    }
    this.changed()
    await this.refresh()
    return { pending }
  }

  /** It stops the program again rather than taking values. */
  async toBreakpoint(id: string) {
    const session = this.sessionId
    if (!session) return
    await this.setPoints(session, [], [id])
    this.changed()
    await this.refresh()
  }

  async removePoint(id: string) {
    const session = this.sessionId
    if (!session) throw new RecordPointSaveError('no_session')
    if (
      this.debug.disconnectRequested ||
      ['detached', 'terminated', 'failed'].includes(this.debug.snapshot?.lifecycle ?? '')
    ) {
      if (!this.forgetPoint) throw new RecordPointSaveError('not_completed')
      this.forgetPoint(id)
      this.points = this.points.filter((point) => point.breakpoint_id !== id)
      this.changed()
      return
    }
    let result: unknown
    for (let attempt = 0; ; ++attempt) {
      const before = this.debug.snapshot
      result = await this.debug.removeBreakpoint(id)
      const receipt = result as Partial<DebuggerReceipt> | undefined
      const after = this.debug.snapshot
      // Discarded capture registrations can still have resumes in flight after attach.
      // A newer authoritative fence with no dispatched effect permits the same removal;
      // uncertainty, target replacement or another breakpoint edit never permits replay.
      if (
        attempt >= 7 ||
        this.debug.disconnectRequested ||
        receipt?.outcome !== 'rejected' ||
        receipt.dispatch !== 'not_dispatched' ||
        receipt.code !== 'stale_state' ||
        !before ||
        !after ||
        !receipt.snapshot ||
        before.lifecycle !== 'active' ||
        after.lifecycle !== 'active' ||
        after.debug_session_id !== before.debug_session_id ||
        after.incarnation !== before.incarnation ||
        after.target.target_id !== before.target.target_id ||
        after.breakpoint_revision !== before.breakpoint_revision ||
        receipt.snapshot.debug_session_id !== after.debug_session_id ||
        receipt.snapshot.incarnation !== after.incarnation ||
        receipt.snapshot.breakpoint_revision !== after.breakpoint_revision ||
        !(receipt.snapshot.state_revision > before.state_revision) ||
        !(after.state_revision >= receipt.snapshot.state_revision)
      )
        break
      console.debug('[trace] Record point removal rebased on a newer undispatched state', id)
    }
    if (!result && this.debug.knownBreakpoints().some((point) => point.id === id))
      throw new RecordPointSaveError('not_completed')
    if (
      result &&
      typeof result === 'object' &&
      'outcome' in result &&
      result.outcome !== 'completed'
    )
      throw new RecordPointSaveError(
        typeof result.outcome === 'string' ? result.outcome : 'not_completed'
      )
    await this.setPoints(session, [], [id])
    this.changed()
    if (this.sessionId !== session || this.points.some((point) => point.breakpoint_id === id))
      throw new RecordPointSaveError('not_removed')
    await this.refresh()
    if (this.sessionId !== session || this.points.some((point) => point.breakpoint_id === id))
      throw new RecordPointSaveError('not_removed')
  }

  async chooseFolder(folder: string) {
    const project = this.projectId
    if (!project) return
    this.folder = (await this.rpc.setFolder(project, folder)).folder
    await this.refresh()
  }
}
