import { responseSchema } from '@abele/channel-protocol'
import { DebuggerReceiptSchema } from '@abele/node-protocol'
import { z } from 'zod'
import type { DebugVariable } from '@/components/debugger/types'
import { formatTimestamp } from '@/helpers/displayFormat'
import { t } from '@/i18n'
import {
  receiptMessage,
  type DebuggerReceipt,
  type HistoryEntry,
  type Invocation,
  type SessionControl,
} from './sessionControl'

/** What is read of a paused program: its frames, the values of the selected one and the watches.
 * Which stop each was read at stays here, so a later stop never passes for the one shown. */
export class StopInspection {
  loadedStackEpoch?: number
  /** The node names the file of each frame inside the session's folder. */
  frameSourcePaths = false
  private watchesEpoch?: number
  private inspections = new Map<string, { expression?: string; handle?: string }>()
  private scopeHandles = new Map<string, string | null>()
  private scopeStateRevision?: number
  constructor(private readonly control: SessionControl) {}
  /** The program moved on or was lost: what was read has to be read again. */
  expire() {
    this.loadedStackEpoch = undefined
    this.watchesEpoch = undefined
  }
  /** Another target: answers still on their way belonged to the one before. */
  reset() {
    this.expire()
    this.inspections.clear()
  }
  /** The value a history entry brings for something asked here. */
  recordHistory(entry: HistoryEntry, data: Record<string, unknown> | undefined) {
    const inspection = entry.operation_id ? this.inspections.get(entry.operation_id) : undefined
    if (
      inspection?.expression &&
      ['failed', 'rejected', 'timed_out', 'outcome_unknown'].includes(entry.outcome)
    ) {
      const watch = this.control.session.watches.find((w) => w.expression === inspection.expression)
      if (watch) {
        watch.error =
          typeof data?.message === 'string' && data.message
            ? data.message
            : receiptMessage(
                typeof data?.code === 'string' ? data.code : watch.error || entry.outcome
              )
        watch.stale =
          this.control.session.status !== 'paused' ||
          entry.stop_epoch !== this.control.snapshot?.stop_epoch
      }
      this.inspections.delete(entry.operation_id)
    }
    if (inspection && entry.outcome === 'completed' && data) {
      if (inspection.expression) {
        const watch = this.control.session.watches.find(
          (w) => w.expression === inspection.expression
        )
        if (watch) {
          watch.error = undefined
          watch.value = typeof data.value === 'string' ? data.value : JSON.stringify(data)
          watch.stale =
            this.control.session.status !== 'paused' ||
            (data.observation_stop_epoch ?? entry.stop_epoch) !== this.control.snapshot?.stop_epoch
        }
      } else if (inspection.handle && Array.isArray(data.items)) {
        const page = z
          .array(
            z.object({
              name: z.string(),
              value: z.string(),
              handle: z.string().nullish(),
            })
          )
          .parse(data.items)
        const children = page.map((v) => ({
          ...v,
          handle: v.handle ?? undefined,
          type: t('streamC.b80a82ba3f216c8d', {
            v1: formatTimestamp(entry.observed_at, { diagnostic: true }).label,
          }),
        }))
        this.updateVariable(inspection.handle, (value) => ({
          ...value,
          children,
          handle: undefined,
          value: t('streamC.bde728921e9f7497', { v1: String(children.length) }),
        }))
      }
      this.inspections.delete(entry.operation_id)
    }
  }
  /** Plain controller data crosses Vue props by identity, including every nested branch. */
  private updateVariable(handle: string, update: (value: DebugVariable) => DebugVariable) {
    const visit = (values: DebugVariable[]): DebugVariable[] =>
      values.map((value) =>
        value.handle === handle
          ? update(value)
          : value.children
            ? { ...value, children: visit(value.children) }
            : value
      )
    this.control.session.variables = visit(this.control.session.variables)
  }
  inspect(handle: string) {
    return this.control.human(async (invocation) => {
      const operation_id = crypto.randomUUID(),
        generation = this.control.serial
      this.inspections.set(operation_id, { handle })
      const result = responseSchema(DebuggerReceiptSchema).parse(
        await this.control.ownerCommand('variables', {
          ...this.control.precondition(invocation),
          operation_id,
          handle,
          start: 0,
          count: 50,
          // Retain handles for the next explicit expansion; the node does not recurse.
          depth: 1,
          max_bytes: 8192,
        })
      )
      if (!this.control.current || generation !== this.control.serial) return
      this.control.observe({ observation: 'current', snapshot: result.snapshot })
      this.updateVariable(handle, (value) => ({
        ...value,
        value:
          result.outcome === 'pending'
            ? t('node.error.unknownOutcome')
            : result.outcome === 'completed'
              ? t('streamC.ce9dc7a8bc7d98f2')
              : receiptMessage(result.code ?? result.outcome),
      }))
      this.control.notify()
      await this.control.refreshApprovals()
      await this.control.refreshHistory()
    })
  }
  async loadStack(refreshWatches = true, selectedFrame?: number) {
    if (
      !this.control.current ||
      this.control.session.status !== 'paused' ||
      !this.control.snapshot?.selected_thread_id
    )
      return
    const s = this.control.snapshot,
      epoch = s.stop_epoch,
      generation = this.control.serial
    const raw = await this.control.rpc('stack', {
      ...this.control.precondition(),
      thread_id: s.selected_thread_id,
    })
    if (
      !this.control.current ||
      generation !== this.control.serial ||
      this.control.snapshot?.stop_epoch !== epoch ||
      this.control.session.status !== 'paused'
    )
      return
    const result = z
      .object({
        data: z
          .object({
            items: z.array(
              z
                .object({
                  handle: z.string(),
                  name: z.string(),
                  source_id: z.string().nullable(),
                  path: z.string().optional(),
                  relative_path: z.string().optional(),
                  line: z.number(),
                })
                .loose()
            ),
          })
          .loose(),
      })
      .loose()
      .parse(raw)
    if (
      !this.control.current ||
      generation !== this.control.serial ||
      this.control.snapshot?.stop_epoch !== epoch
    )
      return
    this.control.frameHandles = result.data.items.map((f) => f.handle)
    for (const frame of result.data.items) {
      const admitted = this.frameSourcePaths ? frame.relative_path : frame.path
      if (
        frame.source_id &&
        admitted &&
        (this.frameSourcePaths || !this.control.sources.has(frame.source_id))
      )
        this.control.sources.set(frame.source_id, admitted)
    }
    this.control.session.frames = result.data.items.map((f) => ({
      name: f.name,
      file: this.frameSourcePaths
        ? f.source_id && f.relative_path
          ? f.relative_path
          : ''
        : f.source_id
          ? (this.control.path(f.source_id) ?? f.path ?? f.source_id)
          : '',
      line: f.line,
    }))
    if (
      this.frameSourcePaths &&
      this.control.session.frames.length &&
      !this.control.session.frames.some((f) => f.file)
    )
      this.control.error = t('debug.frameSourceUnavailable')
    else if (this.control.error === t('debug.frameSourceUnavailable')) this.control.error = ''
    // Held in Node's own code (js-debug's statement, the loader): the program's frame is the one
    // that matters, so it is the one selected; the Node row stays folded above it.
    this.control.session.frame =
      selectedFrame !== undefined && selectedFrame < this.control.session.frames.length
        ? selectedFrame
        : Math.max(
            0,
            this.control.session.frames.findIndex((frame) => frame.file)
          )
    this.control.notify()
    await this.loadScopes(this.control.session.frame, this.control.invocation())
    if (
      this.control.current &&
      this.control.snapshot?.stop_epoch === epoch &&
      this.control.session.status === 'paused'
    )
      this.loadedStackEpoch = epoch
    if (refreshWatches) await this.refreshWatches()
  }
  selectFrame(index: number) {
    return this.control
      .human((invocation) => this.loadScopes(index, invocation))
      .then(() => this.refreshWatches(true))
  }
  private async refreshWatches(force = false) {
    let epoch = this.control.snapshot?.stop_epoch
    if (!force && this.watchesEpoch === epoch) return
    for (const { expression } of [...this.control.session.watches]) {
      if (
        !this.control.current ||
        this.control.session.status !== 'paused' ||
        this.control.snapshot?.stop_epoch !== epoch
      )
        return
      if (!this.control.session.watches.some((watch) => watch.expression === expression)) continue
      const refreshedEpoch = await this.watch(expression, true)
      if (refreshedEpoch === undefined) {
        if (!this.control.session.watches.some((watch) => watch.expression === expression)) continue
        return
      }
      epoch = refreshedEpoch
    }
  }
  private async loadScopes(index: number, invocation: Invocation) {
    const frame_handle = invocation.frameHandles[index]
    if (!frame_handle) return
    const generation = this.control.serial,
      epoch = this.control.snapshot.stop_epoch
    const raw = await this.control.rpc('scopes', {
      ...this.control.precondition(invocation),
      frame_handle,
    })
    if (
      !this.control.current ||
      generation !== this.control.serial ||
      this.control.snapshot?.stop_epoch !== epoch ||
      this.control.session.status !== 'paused'
    )
      return
    const result = z
      .object({
        data: z
          .object({
            items: z.array(z.object({ name: z.string(), handle: z.string().nullable() }).loose()),
          })
          .loose(),
      })
      .loose()
      .parse(raw)
    if (
      !this.control.current ||
      generation !== this.control.serial ||
      this.control.snapshot.stop_epoch !== epoch
    )
      return
    const retained =
      this.loadedStackEpoch === epoch &&
      this.scopeStateRevision === this.control.snapshot.state_revision &&
      this.control.session.frame === index
        ? this.control.session.variables
        : []
    this.control.session.frame = index
    // No implicit getters, formatters or recursion. Scope handles need explicit inspection.
    this.control.session.variables = result.data.items.map(
      (s) =>
        (s.handle &&
          this.scopeHandles.get(s.name) === s.handle &&
          retained.find((value) => value.name === s.name)) || {
          name: s.name,
          value: s.handle ? t('streamC.76eedf5e0f835b5e') : t('streamC.ca184496974204a0'),
          handle: s.handle ?? undefined,
        }
    )
    this.scopeHandles = new Map(result.data.items.map((scope) => [scope.name, scope.handle]))
    this.scopeStateRevision = this.control.snapshot.state_revision
    this.control.notify()
  }
  watch(expression: string, retained = false) {
    return this.control.human(async (invocation) => {
      if (retained && !this.control.session.watches.some((w) => w.expression === expression)) return
      if (!this.control.session.watches.some((w) => w.expression === expression))
        this.control.session.watches.push({ expression })
      // A stop is observable before its stack RPC finishes, including after attach/reconnect.
      // Resolve the first frame from that stop rather than leaving the watch unevaluated.
      const awaitingFrame = !invocation.frameHandles[invocation.frame]
      if (
        awaitingFrame &&
        !this.control.frameHandles[this.control.session.frame] &&
        this.control.session.status === 'paused' &&
        this.control.snapshot?.stop_epoch === invocation.snapshot.stop_epoch
      ) {
        await this.loadStack(false)
        if (!this.control.matches(invocation)) return
      }
      const current = this.control.invocation()
      if (current.snapshot.stop_epoch !== invocation.snapshot.stop_epoch) return
      const frame_handle = current.frameHandles[current.frame]
      // Stack reads can renew handles without changing the selected frame at this stop.
      if (!awaitingFrame && current.frame !== invocation.frame) return
      if (!frame_handle) {
        this.control.error = t('streamC.8f55c062960e8261')
        this.control.notify()
        return
      }
      const generation = this.control.serial,
        operation_id = crypto.randomUUID()
      this.inspections.set(operation_id, { expression })
      let result: DebuggerReceipt
      try {
        result = responseSchema(DebuggerReceiptSchema).parse(
          await this.control.ownerCommand('evaluate', {
            ...this.control.precondition(current),
            operation_id,
            frame_handle,
            expression,
          })
        )
      } catch (error) {
        this.inspections.delete(operation_id)
        if (!this.control.current || generation !== this.control.serial) return
        const watch = this.control.session.watches.find((w) => w.expression === expression)
        if (watch) {
          watch.error = error instanceof Error ? error.message : t('node.error.generic')
          watch.stale = this.control.session.status !== 'paused'
        }
        console.debug('[debugger] Watch evaluation unavailable', expression, error)
        this.control.notify()
        return
      }
      if (!this.control.current || generation !== this.control.serial) return
      this.control.observe({ observation: 'current', snapshot: result.snapshot })
      // Outcome uncertainty concerns effects, not the authoritative execution snapshot.
      // A real stop still has readable frames; refreshing them never repeats evaluation.
      const settled = result.outcome !== 'pending'
      if (['failed', 'rejected', 'timed_out', 'outcome_unknown'].includes(result.outcome)) {
        const watch = this.control.session.watches.find((value) => value.expression === expression)
        if (watch) {
          watch.error = receiptMessage(result.code ?? result.outcome)
          watch.stale = false
        }
      }
      if (settled && this.control.session.status === 'paused') {
        await this.loadStack(false, current.frame)
        if (
          /\bstale_state\b/.test(this.control.error) ||
          this.control.error === t('streamC.8f55c062960e8261')
        )
          this.control.error = ''
      }
      await this.control.refreshApprovals()
      await this.control.refreshHistory()
      if (settled && this.control.session.status === 'paused') {
        if (this.loadedStackEpoch === this.control.snapshot?.stop_epoch) {
          const watch = this.control.session.watches.find(
            (value) => value.expression === expression
          )
          if (watch) watch.stale = false
        }
        this.watchesEpoch = this.control.snapshot?.stop_epoch
        this.control.notify()
        return this.watchesEpoch
      }
      this.control.notify()
    })
  }
  unwatch(expression: string) {
    // Removing local intent needs no live frame or remote approval, and must take effect
    // before an in-flight refresh advances to its next retained expression.
    this.control.session.watches = this.control.session.watches.filter(
      (w) => w.expression !== expression
    )
    this.control.notify()
    return Promise.resolve()
  }
}
