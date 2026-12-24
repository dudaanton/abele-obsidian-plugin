import { responseSchema } from '@abele/channel-protocol'
import {
  DebuggerActorSchema,
  DebuggerBreakpointRequestSchema,
  DebuggerControlMethodSchemas,
  DebuggerReceiptSchema,
} from '@abele/node-protocol'
import { z } from 'zod'
import type { DebugAction } from '@/components/debugger/types'
import { t } from '@/i18n'
import type { DebuggerReceipt, HistoryEntry, Invocation, SessionControl } from './sessionControl'

const ProposalSchema = z
  .object({
    key: z.string(),
    principal_key: z.string(),
    actor: z.unknown().transform((raw) => responseSchema(DebuggerActorSchema).parse(raw)),
    method: z.string(),
    params: z.record(z.string(), z.unknown()),
    effective_breakpoints: z
      .array(
        z.unknown().transform((raw) => responseSchema(DebuggerBreakpointRequestSchema).parse(raw))
      )
      .optional(),
    receipt: z.unknown().transform((raw) => responseSchema(DebuggerReceiptSchema).parse(raw)),
  })
  .strict()
const ApprovalPageSchema = z
  .object({
    proposals: z.array(ProposalSchema).max(128),
    truncated: z.boolean(),
    next: z.string().nullable(),
  })
  .strict()
type Proposal = z.infer<typeof ProposalSchema>

/** What agents asked to do in the session and what came of it: the node's proposals, the cards
 * drawn for them, and which of them the owner has already answered. */
export class AgentActions {
  actions: DebugAction[] = []
  private proposals = new Map<string, Proposal>()
  private deciding = new Set<string>()
  private submitted = new Set<string>()
  constructor(private readonly control: SessionControl) {}
  private location() {
    const s = this.control.snapshot
    return s?.threads.find((t) => t.thread_id === s.selected_thread_id)?.stop?.location
  }
  markSubmittedUnknown(reason: string) {
    for (const a of this.actions)
      if (a.status === 'asked' && a.awaitingResult) {
        a.status = 'unknown'
        a.awaitingResult = false
        a.result = reason
      }
  }
  private applyReceipt(action: DebugAction, receipt: DebuggerReceipt, deny: boolean) {
    action.awaitingResult = receipt.outcome === 'pending'
    if (receipt.outcome === 'completed') {
      action.status = 'done'
      action.result = undefined
    } else if (receipt.outcome === 'pending') action.status = 'asked'
    else if (
      deny &&
      receipt.outcome === 'rejected' &&
      receipt.dispatch === 'not_dispatched' &&
      ['denied', 'approval_denied'].includes(receipt.code ?? '')
    ) {
      action.status = 'denied'
      action.result = t('streamC.176a60da255fb23b')
    } else if (receipt.dispatch !== 'not_dispatched' || receipt.outcome === 'outcome_unknown') {
      action.status = 'unknown'
      action.result = t('streamC.de044a672af115e3', { v1: String(receipt.code ?? receipt.outcome) })
    } else {
      action.status = 'expired'
      action.result = receipt.code ?? receipt.outcome
    }
  }
  expireLocal() {
    for (const a of this.actions)
      if (a.status === 'asked' && !a.awaitingResult) a.status = 'expired'
  }
  /** The proposals behind the cards still waiting for an answer. */
  waiting(): Proposal[] {
    return this.actions
      .filter((a) => a.status === 'asked' && !a.awaitingResult)
      .map((a) => this.proposals.get(a.id))
      .filter((p): p is Proposal => !!p)
  }
  /** Deny on the node every one of these the owner has not answered, each once. */
  retire(proposals: Proposal[], invocation: Invocation) {
    return this.expireRemote(
      [
        ...new Map(
          proposals
            .filter(
              (p) => !this.submitted.has(JSON.stringify([p.principal_key, p.receipt.operation_id]))
            )
            .map((p) => [p.key, p])
        ).values(),
      ],
      invocation
    )
  }
  private async expireRemote(proposals: Proposal[], invocation: Invocation) {
    for (const p of proposals) {
      if (!this.control.matches(invocation)) return
      const hash = p.receipt.proposal_hash
      if (!hash) throw new Error('Missing exact proposal hash')
      const receipt = responseSchema(DebuggerReceiptSchema).parse(
        await this.control.rpc('approve', {
          principal_key: p.principal_key,
          operation_id: p.receipt.operation_id,
          proposal_hash: hash,
          decision: 'deny',
        })
      )
      if (!this.control.matches(invocation)) return
      if (
        receipt.outcome === 'pending' ||
        receipt.outcome === 'outcome_unknown' ||
        receipt.dispatch === 'possible'
      )
        throw new Error('Debugger proposal retirement is not confirmed')
      if (receipt.outcome === 'completed') {
        const action = this.actions.find((a) => this.proposals.get(a.id)?.key === p.key)
        if (action) {
          action.status = 'done'
          action.result = 'Agent action completed; retirement was not confirmed'
          this.control.notify()
        }
        throw new Error(
          'Debugger proposal retirement was not confirmed; a fresh observation is required'
        )
      }
    }
  }
  addProposal(raw: unknown) {
    const p = ProposalSchema.parse(raw)
    // A click is the owner's approval. Only agent requests belong in approval cards.
    if (p.actor.kind !== 'agent') return
    const schema =
      DebuggerControlMethodSchemas[
        `debugger.v1.${p.method}` as keyof typeof DebuggerControlMethodSchemas
      ]
    if (!schema || !p.receipt.proposal_hash) throw new Error('Invalid debugger proposal')
    schema.parse(p.params)
    if (p.receipt.snapshot.debug_session_id !== this.control.snapshot?.debug_session_id)
      throw new Error('Debugger proposal session mismatch')
    const id = JSON.stringify([p.principal_key, p.receipt.operation_id])
    this.proposals.set(id, p)
    const existing = this.actions.find((a) => a.id === id)
    if (existing) return
    const stale =
      !this.control.current ||
      p.params.incarnation !== this.control.snapshot?.incarnation ||
      p.params.expected_state_revision !== this.control.snapshot?.state_revision
    this.actions.push({
      id,
      timestamp: Date.parse(p.receipt.completed_at),
      kind:
        p.method === 'step'
          ? `step-${p.params.kind === 'over' ? 'over' : p.params.kind === 'in' ? 'into' : 'out'}`
          : ({ setVariable: 'set', 'breakpoints.patch': 'breakpoint', terminate: 'stop' }[
              p.method
            ] ?? p.method),
      detail:
        typeof p.params.expression === 'string'
          ? p.params.expression
          : p.method === 'setVariable' &&
              typeof p.params.name === 'string' &&
              typeof p.params.value === 'string'
            ? `${p.params.name} = ${p.params.value}`
            : undefined,
      // Exact normalized arguments and complete breakpoint intent remain available in the card.
      exact: JSON.stringify({
        params: p.params,
        ...(p.effective_breakpoints ? { effective_breakpoints: p.effective_breakpoints } : {}),
      }),
      at: this.location()
        ? `${this.control.path(this.location().source_id) ?? this.location().source_id}:${this.location().line}`
        : '',
      status: stale ? 'expired' : 'asked',
    })
    this.control.notify()
  }
  async refreshApprovals(current: () => boolean = () => this.control.current): Promise<Proposal[]> {
    if (!current() || !this.control.snapshot) return []
    const generation = this.control.serial,
      sessionId = this.control.snapshot.debug_session_id
    const proposals: Proposal[] = []
    let after = ''
    do {
      const page = responseSchema(ApprovalPageSchema).parse(
        await this.control.rpc('approvals', { debug_session_id: sessionId, after })
      )
      if (!current() || generation !== this.control.serial) return []
      for (const p of page.proposals) {
        this.addProposal(p)
        proposals.push(p)
      }
      if (!page.truncated) break
      if (!page.next || page.next === after)
        throw new Error('Debugger approval cursor did not advance')
      if (proposals.length >= 128) throw new Error('Too many pending debugger proposals')
      after = page.next
    } while (after !== '')
    return proposals
  }
  async decide(id: string, allow: boolean) {
    const a = this.actions.find((a) => a.id === id),
      p = this.proposals.get(id)
    if (
      !this.control.current ||
      !a ||
      a.status !== 'asked' ||
      a.awaitingResult ||
      !p?.receipt.proposal_hash ||
      this.deciding.has(id)
    )
      return
    const invocation = this.control.invocation()
    this.deciding.add(id)
    try {
      await (async () => {
        if (!this.control.matches(invocation) || a.status !== 'asked') return
        a.awaitingResult = true
        this.submitted.add(id)
        this.control.notify()
        const result = responseSchema(DebuggerReceiptSchema).parse(
          await this.control.rpc('approve', {
            principal_key: p.principal_key,
            operation_id: p.receipt.operation_id,
            proposal_hash: p.receipt.proposal_hash,
            decision: allow ? 'approve' : 'deny',
          })
        )
        if (!this.control.matches(invocation)) return
        this.applyReceipt(a, result, !allow)
        this.control.observe({ observation: 'current', snapshot: result.snapshot })
        this.control.notify()
      })()
    } catch (e) {
      if (!this.control.matches(invocation)) return
      this.control.disconnected()
      throw e
    } finally {
      this.deciding.delete(id)
    }
  }
  /** One entry of the node's history, as the card of the agent's action it belongs to. */
  recordHistory(entry: HistoryEntry, data: Record<string, unknown> | undefined) {
    if (entry.actor.kind !== 'agent' || !entry.operation_id) return
    const actorKey = JSON.stringify(entry.actor),
      historyId = JSON.stringify(['history', entry.actor, entry.operation_id])
    let a = this.actions.find((a) => {
      const proposal = this.proposals.get(a.id)
      return (
        (proposal?.receipt.operation_id === entry.operation_id &&
          JSON.stringify(proposal.actor) === actorKey) ||
        a.id === historyId
      )
    })
    if (!a) {
      a = {
        id: historyId,
        awaitingResult: true,
        timestamp: Date.parse(entry.observed_at),
        kind: entry.operation,
        at: '',
        status: 'asked',
      }
      this.actions.push(a)
    }
    if (['completed', 'denied', 'rejected', 'outcome_unknown', 'failed'].includes(entry.outcome))
      a.awaitingResult = false
    if (entry.outcome === 'completed') a.status = 'done'
    if (entry.outcome === 'denied') a.status = 'denied'
    if (
      entry.outcome === 'rejected' ||
      entry.outcome === 'outcome_unknown' ||
      entry.outcome === 'failed'
    ) {
      a.status =
        entry.outcome === 'outcome_unknown' || a.status === 'unknown' ? 'unknown' : 'expired'
      const detail = typeof data?.code === 'string' ? data.code : entry.outcome.replaceAll('_', ' ')
      a.result =
        a.status === 'unknown' ? t('streamC.90e0c7eafb4fa1a1', { v1: String(detail) }) : detail
    }
    if (entry.outcome === 'completed' && entry.payload_status === 'expired')
      a.result = t('streamC.293e117d569d3395')
    if (entry.outcome === 'proposed' && entry.stop?.location)
      a.at = `${this.control.path(entry.stop.location.source_id) ?? entry.stop.location.source_id}:${entry.stop.location.line}`
    if (data) {
      if (entry.outcome === 'proposed') a.exact = JSON.stringify(data)
      else if (entry.outcome === 'completed') a.result = JSON.stringify(data)
    }
  }
}
