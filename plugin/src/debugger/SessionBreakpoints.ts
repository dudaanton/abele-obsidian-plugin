import { responseSchema } from '@abele/channel-protocol'
import {
  DebuggerReceiptSchema,
  type DebuggerBreakpointRequest,
  type DebuggerSnapshot,
} from '@abele/node-protocol'
import { t } from '@/i18n'
import { receiptMessage, type DebuggerReceipt, type SessionControl } from './sessionControl'

function breakpointMessage(message?: string | null): string | undefined {
  return message && /^(?:unbound breakpoint|breakpoint\.provisionalBreakpoint)$/i.test(message)
    ? t('debug.breakpointUnbound')
    : (message ?? undefined)
}

/** The owner's breakpoints of the session: what the node holds, and the ones switched off here
 * because the node cannot keep a disabled one. */
export class SessionBreakpoints {
  private disabledBreakpoints = new Map<string, DebuggerBreakpointRequest>()
  breakpointCapabilities = { breakpoint_hit_condition: false, breakpoint_enabled: false }
  constructor(private readonly control: SessionControl) {}
  get supportsHitCondition() {
    return (
      this.breakpointCapabilities.breakpoint_hit_condition &&
      !!this.control.snapshot?.adapter_capabilities.includes('supportsHitConditionalBreakpoints')
    )
  }
  /** Current node state wins, including another window enabling the same point. */
  observed(s: DebuggerSnapshot) {
    for (const b of s.breakpoints) this.disabledBreakpoints.delete(b.breakpoint_id)
  }
  /** Another target: what was switched off belonged to the one before. */
  reset() {
    this.disabledBreakpoints.clear()
  }
  toggleBreakpoint(sourceId: string, line: number) {
    const disabled = [...this.disabledBreakpoints.values()].find(
      (b) => b.source_id === sourceId && b.line === line
    )
    if (disabled) return this.removeBreakpoint(disabled.breakpoint_id)
    return this.patchBreakpoints((s) => {
      const existing = s.breakpoints.filter(
        (b) => b.source_id === sourceId && (b.resolved_line ?? b.line) === line
      )
      return existing.length
        ? { upsert: [], remove: existing.map((b) => b.breakpoint_id) }
        : {
            upsert: [{ breakpoint_id: crypto.randomUUID(), source_id: sourceId, line }],
            remove: [],
          }
    })
  }
  /** A breakpoint by the identity a record point shares with it; a condition goes to the owner's
   * approval as any conditional breakpoint does. */
  setBreakpoint(
    breakpointId: string,
    sourceId: string,
    line: number,
    condition?: string,
    options?: { log_message?: string; enabled?: boolean; hit_condition?: string }
  ) {
    if (options?.hit_condition && !this.supportsHitCondition)
      return Promise.reject(new Error(t('debug.hitCountUnavailable')))
    if (options?.enabled === false && !this.breakpointCapabilities.breakpoint_enabled)
      return this.control.human(async () => {
        this.disabledBreakpoints.set(breakpointId, {
          breakpoint_id: breakpointId,
          source_id: sourceId,
          line,
          ...(condition ? { condition } : {}),
          ...(options.log_message ? { log_message: options.log_message } : {}),
          ...(options.hit_condition ? { hit_condition: options.hit_condition } : {}),
        })
        this.control.session.breakpoints = this.knownBreakpoints()
        this.control.notify()
      })
    return this.patchBreakpoints(() => ({
      upsert: [
        {
          breakpoint_id: breakpointId,
          source_id: sourceId,
          line,
          ...(condition ? { condition } : {}),
          ...(options?.log_message ? { log_message: options.log_message } : {}),
          ...(options?.hit_condition ? { hit_condition: options.hit_condition } : {}),
          ...(this.breakpointCapabilities.breakpoint_enabled && options?.enabled !== undefined
            ? { enabled: options.enabled }
            : {}),
        },
      ],
      remove: [],
    }))
  }
  removeBreakpoint(breakpointId: string) {
    if (this.disabledBreakpoints.has(breakpointId))
      return this.control.human(async () => {
        this.disabledBreakpoints.delete(breakpointId)
        this.control.session.breakpoints = this.knownBreakpoints()
        this.control.notify()
      })
    return this.patchBreakpoints(() => ({ upsert: [], remove: [breakpointId] }))
  }
  editBreakpoint(
    id: string,
    edit: { condition?: string; log_message?: string; hit_condition?: string }
  ) {
    if (edit.hit_condition !== undefined && !this.supportsHitCondition)
      return Promise.reject(new Error(t('debug.hitCountUnavailable')))
    return this.patchBreakpoints((s) => {
      const b = s.breakpoints.find((b) => b.breakpoint_id === id)
      if (!b) throw new Error('Breakpoint is unavailable')
      const request = { ...this.breakpointRequest(b), ...edit }
      for (const key of ['condition', 'log_message', 'hit_condition'] as const)
        if (!request[key]) delete request[key]
      return { upsert: [request], remove: [] }
    })
  }
  private breakpointRequest(b: DebuggerBreakpointRequest): DebuggerBreakpointRequest {
    return {
      breakpoint_id: b.breakpoint_id,
      source_id: b.source_id,
      line: b.line,
      ...(b.column !== undefined ? { column: b.column } : {}),
      ...(b.condition ? { condition: b.condition } : {}),
      ...(b.log_message ? { log_message: b.log_message } : {}),
      ...(this.breakpointCapabilities.breakpoint_hit_condition && b.hit_condition
        ? { hit_condition: b.hit_condition }
        : {}),
      ...(this.breakpointCapabilities.breakpoint_enabled && b.enabled !== undefined
        ? { enabled: b.enabled }
        : {}),
    }
  }
  async setBreakpointEnabled(id: string, enabled: boolean) {
    if (this.breakpointCapabilities.breakpoint_enabled) {
      const result = await this.patchBreakpoints((s) => {
        const point =
          s.breakpoints.find((b) => b.breakpoint_id === id) ?? this.disabledBreakpoints.get(id)
        if (!point) throw new Error('Breakpoint is unavailable')
        return { upsert: [{ ...this.breakpointRequest(point), enabled }], remove: [] }
      })
      if (result?.outcome === 'completed') this.disabledBreakpoints.delete(id)
      return result
    }
    const b = enabled
      ? this.disabledBreakpoints.get(id)
      : this.control.snapshot?.breakpoints.find((b) => b.breakpoint_id === id)
    if (!b) return
    const request = this.breakpointRequest(b)
    const result = await this.patchBreakpoints(() =>
      enabled ? { upsert: [request], remove: [] } : { upsert: [], remove: [id] }
    )
    if (!result) return
    if (result.outcome !== 'completed') return
    if (enabled) this.disabledBreakpoints.delete(id)
    else this.disabledBreakpoints.set(id, request)
    this.control.session.breakpoints = this.knownBreakpoints()
    this.control.notify()
  }
  async removeAllBreakpoints() {
    const result = await this.patchBreakpoints((s) => ({
      upsert: [],
      remove: s.breakpoints.map((b) => b.breakpoint_id),
    }))
    if (result?.outcome === 'completed') {
      this.disabledBreakpoints.clear()
      this.control.session.breakpoints = this.knownBreakpoints()
      this.control.notify()
    }
  }
  /** The breakpoints with the identities and conditions the node holds for them. */
  knownBreakpoints() {
    return [
      ...(this.control.snapshot?.breakpoints ?? []).filter(
        (b) => !this.disabledBreakpoints.has(b.breakpoint_id)
      ),
      ...this.disabledBreakpoints.values(),
    ].map((b) => ({
      file: this.control.path(b.source_id) ?? b.source_id,
      line: 'resolved_line' in b ? ((b.resolved_line as number | null) ?? b.line) : b.line,
      state:
        this.disabledBreakpoints.has(b.breakpoint_id) || b.enabled === false
          ? ('disabled' as const)
          : 'status' in b && (b.status === 'verified' || b.status === 'relocated')
            ? ('set' as const)
            : 'status' in b && b.status === 'rejected'
              ? ('rejected' as const)
              : ('pending' as const),
      reason: breakpointMessage(
        'message' in b && typeof b.message === 'string' ? b.message : undefined
      ),
      enabled: !this.disabledBreakpoints.has(b.breakpoint_id) && b.enabled !== false,
      id: b.breakpoint_id,
      sourceId: b.source_id,
      requestedLine: b.line,
      ...(b.condition ? { condition: b.condition } : {}),
      ...(b.log_message ? { log_message: b.log_message } : {}),
      ...(b.hit_condition ? { hit_condition: b.hit_condition } : {}),
      ...(b.log_message ? { kind: 'log' as const, logMessage: b.log_message } : {}),
    }))
  }
  private patchBreakpoints(
    change: (s: DebuggerSnapshot) => {
      upsert: DebuggerBreakpointRequest[]
      remove: string[]
    },
    allowRebase = true
  ): Promise<DebuggerReceipt | undefined> {
    return this.control
      .human(async () => {
        // Earlier queued clicks may have confirmed a new set while this click waited.
        const invocation = this.control.invocation()
        const s = invocation.snapshot
        const generation = this.control.serial
        const patch = change(s)
        const result = responseSchema(DebuggerReceiptSchema).parse(
          await this.control.ownerCommand('breakpoints.patch', {
            ...this.control.precondition(invocation),
            operation_id: crypto.randomUUID(),
            expected_breakpoint_revision: s.breakpoint_revision,
            ...patch,
          })
        )
        if (!this.control.current || generation !== this.control.serial) return
        const rebase =
          allowRebase &&
          result.outcome === 'rejected' &&
          result.dispatch === 'not_dispatched' &&
          result.code === 'stale_state' &&
          result.snapshot.debug_session_id === s.debug_session_id &&
          result.snapshot.incarnation === s.incarnation &&
          result.snapshot.target.target_id === s.target.target_id &&
          result.snapshot.breakpoint_revision === s.breakpoint_revision &&
          result.snapshot.state_revision > s.state_revision
        this.control.observe({ observation: 'current', snapshot: result.snapshot })
        if (rebase)
          return {
            rebase: {
              patch,
              sessionId: s.debug_session_id,
              incarnation: s.incarnation,
              targetId: s.target.target_id,
              breakpointRevision: s.breakpoint_revision,
            },
          }
        if (result.outcome === 'pending') {
          this.control.error = ''
          await this.control.refreshApprovals()
        } else if (result.outcome !== 'completed')
          this.control.error = receiptMessage(result.code ?? result.outcome)
        else if (this.control.error === receiptMessage('stale_state')) this.control.error = ''
        this.control.notify()
        return { result }
      })
      .then((outcome): Promise<DebuggerReceipt | undefined> | DebuggerReceipt | undefined => {
        if (!outcome) return undefined
        if ('result' in outcome) return outcome.result
        const rebase = outcome.rebase
        const current = this.control.snapshot
        if (
          !this.control.current ||
          !current ||
          current.debug_session_id !== rebase.sessionId ||
          current.incarnation !== rebase.incarnation ||
          current.target.target_id !== rebase.targetId ||
          current.breakpoint_revision !== rebase.breakpointRevision
        )
          return undefined
        // A rejected, non-dispatched patch had no effect. Keep its exact intent, retire fresh
        // proposals again, and rebase only its state fence once; never retry uncertain effects.
        return this.patchBreakpoints(() => rebase.patch, false)
      })
  }
}
