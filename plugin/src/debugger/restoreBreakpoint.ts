import type { DebuggerController } from './DebuggerController'
import type { DebuggerBinding } from './DebuggerService'
import { t } from '@/i18n'

export function forgottenBreakpointLocations(binding: DebuggerBinding | undefined) {
  if (!binding?.forgottenBreakpoints?.size) return []
  return binding.controller
    .knownBreakpoints()
    .filter((point) => binding.forgottenBreakpoints.has(point.id))
    .map(({ file, requestedLine }) => ({ file, requestedLine }))
}

/** The node can restore its retained points too; local removals must win over that history. */
export async function removeForgottenBreakpoints(
  previous: DebuggerBinding | undefined,
  next: DebuggerBinding,
  removed = forgottenBreakpointLocations(previous)
) {
  if (!removed.length) return
  const points = next.controller
    .knownBreakpoints()
    .filter((point) =>
      removed.some((old) => old.file === point.file && old.requestedLine === point.requestedLine)
    )
  console.debug(
    '[debugger] Discarded attach point reconciliation',
    JSON.stringify({
      sessionId: next.sessionId,
      removed,
      matched: points,
      snapshot: next.controller.snapshot,
      recordPoints: next.trace?.points,
    })
  )
  if (!points.length) return
  const controller = next.controller
  const target = controller.snapshot
  const current = () =>
    controller.current &&
    controller.snapshot?.debug_session_id === target?.debug_session_id &&
    controller.snapshot?.incarnation === target?.incarnation
  const isPaused = () => controller.session.status === 'paused'
  let heldEpoch: number | undefined
  let captureEpoch: number | undefined
  if (next.trace) {
    // A restored capture can consume every observed stop and resume before Pause reaches
    // the adapter. Remove only the discarded registrations first, so their next hit holds.
    await next.trace.refreshPoints()
    if (!current()) throw new Error(t('node.error.generic'))
    if (next.trace.isRecordStop()) captureEpoch = controller.snapshot?.stop_epoch
    for (const point of points) {
      if (!current()) throw new Error(t('node.error.generic'))
      await next.trace.toBreakpoint(point.id)
      if (next.trace.points.some((record) => record.breakpoint_id === point.id))
        throw new Error(t('node.error.generic'))
    }
    console.debug(
      '[debugger] Discarded attach recording removed',
      JSON.stringify({ sessionId: next.sessionId, captureEpoch, snapshot: controller.snapshot })
    )
  }
  const stopped = controller.snapshot
  const registeredBeforeRemoval = stopped?.breakpoints?.map((point) => point.breakpoint_id)
  const breakpointRevisionBeforeRemoval = stopped?.breakpoint_revision
  const initialStop = stopped?.threads.find(
    (thread) => thread.thread_id === stopped.selected_thread_id
  )?.stop
  const hits = initialStop?.hit_breakpoint_ids ?? []
  // The node can restore ordinary breakpoints before their record metadata. A stop
  // caused solely by the points explicitly discarded in the ended session is ours
  // to release after removing them; a mixed or unrelated stop stays paused.
  if (
    initialStop?.reason === 'breakpoint' &&
    hits.length &&
    isPaused() &&
    stopped.stop_epoch !== captureEpoch &&
    hits.every((id) => points.some((point) => point.id === id))
  )
    heldEpoch = stopped.stop_epoch
  // A capture already in flight may still resume. Do not mistake its cached stop for
  // a stable ordinary breakpoint merely because its recording registration is now gone.
  // Ordinary restored points need the same hold when recording is unavailable.
  if (
    controller.session?.status === 'running' ||
    next.trace?.isRecordStop() ||
    (captureEpoch !== undefined && controller.snapshot?.stop_epoch === captureEpoch)
  ) {
    let sent = 0
    let requestedPause = false
    for (let round = 0; round < 100; ++round) {
      if (!current()) throw new Error(t('node.error.generic'))
      if (
        isPaused() &&
        !next.trace?.isRecordStop() &&
        controller.snapshot?.stop_epoch !== captureEpoch
      ) {
        const snapshot = controller.snapshot
        const stop = snapshot?.threads.find(
          (thread) => thread.thread_id === snapshot.selected_thread_id
        )?.stop
        if (requestedPause && !stop) {
          await new Promise((resolve) => window.setTimeout(resolve, 20))
          continue
        }
        if (requestedPause && stop?.reason === 'pause') heldEpoch = snapshot?.stop_epoch
        if (
          stop?.reason === 'breakpoint' &&
          stop.hit_breakpoint_ids?.length &&
          stop.hit_breakpoint_ids.every((id) => points.some((point) => point.id === id))
        )
          heldEpoch = snapshot?.stop_epoch
        break
      }
      if (controller.session.status === 'running' && !requestedPause) {
        const beforePauseEpoch = controller.snapshot?.stop_epoch
        const result = await controller.command('pause')
        console.debug('[debugger] Attach point hold receipt', JSON.stringify(result))
        if (result && result.outcome === 'completed') requestedPause = true
        // A restored point can stop the target while Pause is in flight. Its uncertain
        // receipt must not be replayed, but a newer observed stop still permits the
        // requested point removals. The next round owns only discarded breakpoint hits;
        // it must not claim or release an unrelated pause as the effect of this command.
        else if (
          result &&
          result.outcome === 'outcome_unknown' &&
          result.code === 'stale_state' &&
          current() &&
          isPaused() &&
          !next.trace?.isRecordStop() &&
          beforePauseEpoch !== undefined &&
          controller.snapshot.stop_epoch > beforePauseEpoch &&
          controller.snapshot?.stop_epoch !== captureEpoch
        )
          continue
        // Retry only a proven non-dispatched state-fence rejection; never uncertain effects.
        else if (
          !result ||
          result.outcome !== 'rejected' ||
          result.dispatch !== 'not_dispatched' ||
          result.code !== 'stale_state' ||
          ++sent >= 8
        )
          throw new Error(t('node.error.generic'))
      }
      await new Promise((resolve) => window.setTimeout(resolve, 20))
    }
    if (
      controller.session.status !== 'paused' ||
      next.trace?.isRecordStop() ||
      controller.snapshot?.stop_epoch === captureEpoch
    )
      throw new Error(t('node.error.generic'))
  }
  for (const point of points) {
    if (controller.snapshot && !current()) throw new Error(t('node.error.generic'))
    if (next.trace) await next.trace.removePoint(point.id)
    else {
      const receipt = await next.controller.removeBreakpoint(point.id)
      if (receipt && receipt.outcome !== 'completed') throw new Error(t('node.error.generic'))
    }
  }
  // An in-flight capture can resume and hit another discarded point while the
  // removals settle. Re-read that stop: the earlier hold epoch no longer owns it,
  // but a stop caused exclusively by successfully removed points is ours too.
  const settled = controller.snapshot
  const settledStop = settled?.threads.find(
    (thread) => thread.thread_id === settled.selected_thread_id
  )?.stop
  // Some adapters clear hit IDs when a breakpoint is removed. An unidentified stop
  // belongs to the discarded points only if they were the entire registered set
  // before removal and the revision advanced solely for our removals. Comparing
  // the final set alone misses a user point added and removed while we awaited.
  const unidentifiedDiscardedStop =
    settledStop?.hit_breakpoint_ids?.length === 0 &&
    !!registeredBeforeRemoval?.length &&
    breakpointRevisionBeforeRemoval !== undefined &&
    settled?.breakpoint_revision === breakpointRevisionBeforeRemoval + points.length &&
    registeredBeforeRemoval.every((id) => points.some((point) => point.id === id)) &&
    !!settled?.breakpoints &&
    settled.breakpoints.every((point) =>
      points.some((removed) => removed.id === point.breakpoint_id)
    )
  if (
    current() &&
    isPaused() &&
    settled?.stop_epoch !== captureEpoch &&
    settledStop?.reason === 'breakpoint' &&
    (unidentifiedDiscardedStop ||
      (settledStop.hit_breakpoint_ids?.length &&
        settledStop.hit_breakpoint_ids.every((id) => points.some((point) => point.id === id))))
  )
    heldEpoch = settled?.stop_epoch
  if (
    heldEpoch !== undefined &&
    current() &&
    controller.snapshot?.stop_epoch === heldEpoch &&
    controller.session.status === 'paused'
  ) {
    const result = await controller.command('continue')
    console.debug('[debugger] Attach point release receipt', JSON.stringify(result))
  }
  console.debug(
    '[debugger] Discarded attach point reconciliation ended',
    JSON.stringify({
      sessionId: next.sessionId,
      heldEpoch,
      snapshot: controller.snapshot,
      remaining: controller.knownBreakpoints(),
      error: controller.error,
    })
  )
}

/** Re-attach carries intent, while an identical point already restored by the node stays one. */
export async function restoreBreakpoint(
  controller: DebuggerController,
  sourceId: string,
  point: {
    requestedLine: number
    condition?: string
    enabled?: boolean
    log_message?: string
    hit_condition?: string
  }
): Promise<void> {
  const known = controller.snapshot?.breakpoints.find(
    (b) =>
      b.source_id === sourceId &&
      b.line === point.requestedLine &&
      b.condition === point.condition &&
      b.log_message === point.log_message &&
      b.hit_condition === point.hit_condition
  )
  if (known && (known.enabled !== false) === (point.enabled !== false)) return
  if (point.enabled === undefined && !point.log_message && !point.hit_condition) {
    await controller.setBreakpoint(
      known?.breakpoint_id ?? crypto.randomUUID(),
      sourceId,
      point.requestedLine,
      point.condition
    )
    return
  }
  await controller.setBreakpoint(
    known?.breakpoint_id ?? crypto.randomUUID(),
    sourceId,
    point.requestedLine,
    point.condition,
    {
      enabled: point.enabled,
      log_message: point.log_message,
      hit_condition: point.hit_condition,
    }
  )
}

/** Every point is tried: one refused point neither hides the started process nor drops the
 * rest. Returns the first failure, naming its place, for the session to show. */
export async function restoreEach<T>(
  points: readonly T[],
  place: (point: T) => string,
  restore: (point: T) => Promise<unknown>
): Promise<Error | undefined> {
  let failure: Error | undefined
  for (const point of points) {
    try {
      await restore(point)
    } catch (error) {
      console.debug('[debugger] Point not restored', place(point), error)
      const reason = error instanceof Error ? error.message : String(error)
      failure ??= new Error(`${place(point)} · ${reason}`, { cause: error })
    }
  }
  return failure
}
