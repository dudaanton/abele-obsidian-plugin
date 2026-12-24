import { displayAttention } from '@/ai/chatPages'
import { isDiscussion } from '@/ai/commentIdentity'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import type { ChatMetadata } from '@/ai/types'
import { t } from '@/i18n'
import { agentText } from '@/i18n/streamBText'
import {
  attentionReasons,
  mergeAttentionTruth,
  reconcileAttentionReasons,
  settledAttention,
  type AttentionReason,
  type AttentionRow,
  type LocalAttention,
} from './attention'
import { type CheckedRevision, indexReasons } from './AttentionIndex'

/**
 * What each saved chat still asks of the person, and what its file has already settled. A row
 * leaves only on evidence from the file; a view that lost sight of a request never retires it.
 */
export class AttentionLedger {
  private readonly files = new Map<string, AttentionRow>()
  /** Only disk-confirmed decisions may subtract from the evidence ledger. */
  private readonly truths = new Map<string, LocalAttention>()
  private readonly settledTruths = new Map<string, Set<string>>()

  get rows(): ReadonlyMap<string, AttentionRow> {
    return this.files
  }
  put(path: string, row: AttentionRow): void {
    this.files.set(path, row)
  }
  /** The decisions the file confirms, never those still on their way to it. */
  settled(path: string): Set<string> {
    return this.settledTruths.get(path) ?? settledAttention(this.truths.get(path) ?? {})
  }
  private metadataRow(path: string, metadata: ChatMetadata, live: boolean): AttentionRow {
    return {
      key: path,
      reference: {
        kind: 'local',
        path,
        ...(isDiscussion(metadata) && metadata.commentId ? { commentId: metadata.commentId } : {}),
      },
      title: metadata.title || path.split('/').pop() || t('streamB.chat.460b3a'),
      agent:
        AgentRegistry.getInstance().get(metadata.agentId ?? '')?.name || t('streamB.agent.11b39c'),
      source: isDiscussion(metadata)
        ? t('streamB.discussion.c5d2c7', { v0: String(metadata.anchor?.note ?? '') })
        : t('streamB.chat.460b3a'),
      model: metadata.modelId || AgentRegistry.getInstance().get(metadata.agentId ?? '')?.modelId,
      folder: (metadata.anchor?.note || path).split('/').slice(0, -1).join('/') || '/',
      quote: metadata.anchor?.quote,
      reasons: attentionReasons(metadata.attention ?? {}, metadata.pendingToolCalls ?? [], live),
    }
  }
  fileRow(path: string, metadata: ChatMetadata, live = false): AttentionRow {
    const row = this.metadataRow(path, metadata, live)
    row.reasons = reconcileAttentionReasons(
      this.files.get(path)?.reasons ?? [],
      row.reasons,
      this.truths.get(path)
    ).map((reason) => ({
      ...reason,
      ...(reason.kind === 'error' && !reason.text
        ? { text: agentText('streamB.errorDetailsWereNotSaved.7381e0') }
        : {}),
      ...(!live && reason.kind === 'running' ? { kind: 'interrupted' as const } : {}),
    }))
    row.uncertain =
      row.reasons.some((reason) => reason.uncertain) ||
      row.reasons.some(
        (reason) =>
          !attentionReasons(metadata.attention ?? {}, metadata.pendingToolCalls ?? [], live).some(
            (current) => current.id === reason.id
          )
      )
    return row
  }
  /** Takes what the file says. Returns it with the evidence for the sessions that hold it. */
  accept(
    path: string,
    metadata: ChatMetadata,
    held: string[],
    partial?: ChatMetadata,
    fileName?: string
  ): ChatMetadata {
    // The file owns the complete ledger. The overview only needs decisions for
    // previously visible requests and requests held by an open session. Keeping every
    // completed tool here would copy that ledger on each scan and every publish.
    const relevant = new Set([
      ...(this.files.get(path)?.reasons.map((reason) => reason.id) ?? []),
      ...(metadata.pendingToolCalls?.map((call) => call.id) ?? []),
      ...held,
    ])
    const fullAttention = metadata.attention ?? {}
    const settled = this.settledTruths.get(path) ?? new Set<string>()
    for (const id of settledAttention(fullAttention)) settled.add(id)
    this.settledTruths.set(path, settled)
    const compact = displayAttention(fullAttention, settled)
    compact.resolved = [...relevant].filter((id) => settled.has(id))
    const visibleMetadata = {
      ...metadata,
      attention: compact,
      pendingToolCalls: metadata.pendingToolCalls?.filter((call) => !settled.has(call.id)),
    }
    const truth = mergeAttentionTruth(compact, this.truths.get(path) ?? {})
    this.truths.set(path, truth)
    const row = this.fileRow(path, { ...visibleMetadata, attention: truth })
    const previous = this.files.get(path)
    if (partial && previous) {
      if (!partial.title && previous.title !== fileName) row.title = previous.title
      if (!partial.agentId && previous.agent !== t('streamB.agent.11b39c'))
        row.agent = previous.agent
      if (!partial.modelId && previous.model) row.model = previous.model
    }
    this.files.set(path, row)
    return { ...visibleMetadata, attention: truth }
  }
  /** The file could not be read: what is known of it stays, marked as unsure. */
  doubt(path: string): void {
    const row = this.files.get(path)
    if (row)
      this.files.set(path, {
        ...row,
        uncertain: true,
        reasons: row.reasons.map((r) => ({ ...r, uncertain: true })),
      })
  }
  /** What to remember of a chat checked now; nothing while its row is unsure. */
  revision(path: string): Omit<CheckedRevision, 'mtime' | 'size'> | undefined {
    const row = this.files.get(path)
    if (row?.uncertain) return undefined
    return {
      resolved: [...(this.settledTruths.get(path) ?? [])],
      tools: this.truths.get(path)?.tools,
      reasons: JSON.stringify(indexReasons(row?.reasons ?? [])),
      discussion: row?.reference.kind === 'local' && !!row.reference.commentId,
    }
  }
  restoreRow(
    reference: Extract<AttentionRow['reference'], { kind: 'local' }>,
    reasons: AttentionReason[]
  ): void {
    const path = reference.path
    this.files.set(path, {
      key: path,
      reference,
      title: path.split('/').pop()!,
      agent: t('streamB.agent.11b39c'),
      source: t('streamB.updating.dfe40e'),
      reasons: reconcileAttentionReasons(
        reasons.map((reason: AttentionReason) =>
          reason.kind === 'running' ? { ...reason, kind: 'interrupted' } : reason
        ),
        this.files.get(path)?.reasons ?? []
      ),
    })
  }
  restoreRevision(path: string, revision: CheckedRevision): void {
    const tools = revision.tools as LocalAttention['tools'] | undefined
    const settled = new Set<string>(revision.resolved)
    for (const [id, phase] of Object.entries(tools ?? {})) if (phase === 'done') settled.add(id)
    this.settledTruths.set(path, settled)
    const relevant = new Set(this.files.get(path)?.reasons.map((reason) => reason.id) ?? [])
    this.truths.set(path, {
      resolved: [...relevant].filter((id) => settled.has(id)),
      tools: Object.fromEntries(
        Object.entries(tools ?? {}).filter(([, phase]) => phase !== 'done')
      ),
    })
  }
  /** Moves the only durable evidence with its file. */
  move(oldPath: string, path: string): void {
    const previous = this.files.get(oldPath)
    if (previous)
      this.files.set(path, {
        ...previous,
        key: path,
        reference: { ...previous.reference, path } as AttentionRow['reference'],
      })
    const truth = this.truths.get(oldPath)
    if (truth) this.truths.set(path, truth)
    const settled = this.settledTruths.get(oldPath)
    if (settled) this.settledTruths.set(path, settled)
    this.files.delete(oldPath)
    this.truths.delete(oldPath)
    this.settledTruths.delete(oldPath)
  }
  remove(path: string): void {
    this.files.delete(path)
    this.truths.delete(path)
    this.settledTruths.delete(path)
  }
}
