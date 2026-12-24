import { type Ref, shallowRef, ref, watch } from 'vue'
import { nanoid } from 'nanoid'
import { type LocalAttention, settledAttention, mergeAttentionTruth } from '@/agents/attention'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import type { ToolCallContent } from '../client'
import type { SessionKind } from '../ChatSession'
import type { ChatMessage, ChatMetadata } from '../types'
import type { ParsedChat } from '../ChatLog'
import { displayAttention } from '../chatPages'
import type { ChatTranscript } from './ChatTranscript'

/** What the attention ledger reads from the chat, and how it asks for a write. */
export interface AttentionStateHost {
  readonly pendingToolCalls: Ref<ToolCallContent[]>
  /** Something is running that a message sent now would land in the middle of. */
  readonly isBusy: boolean
  automaticTurn: boolean
  readonly isStreaming: Ref<boolean>
  readonly isExecutingTool: Ref<boolean>
  readonly retrying: Ref<{ attempt: number; of: number; secondsLeft: number } | null>
  /** Set once the chat is torn down; nothing may be published after it. */
  readonly destroyed: boolean
  readonly kind: SessionKind
  dirty: boolean
  markDirty(): void
  save(): Promise<void>
}

/**
 * What in this chat waits for the person: the ledger of runs, approvals, questions and failures,
 * and the questionnaire on screen.
 *
 * It owns both the live ledger and the part the disk has confirmed; a decision counts as settled
 * only once storage says so.
 */
export class ChatAttentionState {
  // Publish attention as snapshots so synchronous subscribers never traverse the settled ledger.
  readonly attention = shallowRef<LocalAttention>({})
  restoringAttention = false
  readonly attentionAcks = new Set<string>()
  committedAttention: LocalAttention = {}
  /** Calls whose start, as the file has it, was recorded by this session and nobody else. */
  readonly ownStarts = new Set<string>()
  /** Calls that were waiting here and turned out to be answered, or started, somewhere else. */
  readonly answeredCalls = new Set<string>()
  // Questions tool state
  readonly pendingQuestions = ref<{
    questions: { question: string; options: string[] }[]
    currentIndex: number
    answers: string[]
    resolve: (answers: string[] | null) => void
  } | null>(null)

  constructor(
    private readonly host: AttentionStateHost,
    private readonly transcript: ChatTranscript
  ) {}

  /** Disk-confirmed decisions update the holder without saving, approving, or resuming it. */
  applyAttentionTruth(metadata: ChatMetadata, reconcileRequests = true): void {
    const previous = this.restoringAttention
    this.restoringAttention = true
    try {
      // The display page deliberately omits settled facts. A background disk scan can
      // see the complete ledger, but must not put it back in the reactive chat view.
      // Writes and model actions hydrate the authoritative history first.
      const diskAttention = metadata.attention ?? {}
      const settledRequests =
        reconcileRequests &&
        (this.host.pendingToolCalls.value.length || metadata.pendingToolCalls?.length)
          ? settledAttention(diskAttention)
          : null
      this.committedAttention = mergeAttentionTruth(
        this.transcript.displayPages ? displayAttention(diskAttention) : diskAttention,
        this.committedAttention
      )
      const merged = mergeAttentionTruth(this.attention.value, this.committedAttention)
      if (this.transcript.displayPages) {
        this.committedAttention = displayAttention(this.committedAttention)
      }
      if (!this.host.isBusy) {
        if (merged.tools)
          merged.tools = Object.fromEntries(
            Object.entries(merged.tools ?? {}).map(([id, status]) => [
              id,
              status === 'executing' ? 'interrupted' : status,
            ])
          )
        if (merged.run?.status === 'running') merged.run = { ...merged.run, status: 'interrupted' }
        if (merged.question?.status === 'waiting' && !this.pendingQuestions.value)
          merged.question = { ...merged.question, status: 'interrupted' }
      }
      this.attention.value = this.transcript.displayPages ? displayAttention(merged) : merged
      if (!reconcileRequests) return
      const settled = settledRequests ?? settledAttention(this.attention.value)
      const pending = this.host.pendingToolCalls.value.filter(
        (tc) => !settled.has(tc.id) && !this.startedElsewhere(diskAttention, tc.id)
      )
      // Scans can land during a selection return. An equal filtered list is not a local
      // change: replacing it would trip the synchronous revision watcher on every scan.
      if (pending.length !== this.host.pendingToolCalls.value.length)
        this.host.pendingToolCalls.value = pending
      if (
        !this.host.isBusy &&
        !this.host.pendingToolCalls.value.length &&
        metadata.pendingToolCalls?.length
      ) {
        const restored = metadata.pendingToolCalls
          .filter((tc) => !settled.has(tc.id) && !this.attention.value.tools?.[tc.id])
          .filter((tc) => !this.decidedHere(tc.id))
          .map((tc) => ({ ...tc, type: 'toolCall' as const }))
        if (restored.length) {
          this.host.automaticTurn = metadata.pendingAutomaticTurn ?? true
          this.host.pendingToolCalls.value = restored
        }
      }
    } finally {
      this.restoringAttention = previous
    }
  }

  /** Answered in this session, whether or not its file has been told so yet. */
  private decidedHere(id: string): boolean {
    const row = this.transcript.allChatMessages.findLast((message) => message.toolCallId === id)
    return row?.toolResult !== undefined || row?.toolStatus === 'rejected'
  }

  private startedElsewhere(disk: LocalAttention, id: string): boolean {
    const mark = disk.tools?.[id]
    return (mark === 'executing' || mark === 'interrupted') && !this.ownStarts.has(id)
  }

  /**
   * The calls waiting here that a file says were answered or started by somebody else, with the
   * file's own row for each. `starting` are the ones this session is only now recording.
   */
  answeredIn(disk: ParsedChat, starting: string[] = []): Map<string, ChatMessage | null> {
    const answered = new Map<string, ChatMessage | null>()
    if (!this.host.pendingToolCalls.value.length) return answered
    const attention = disk.metadata?.attention ?? {}
    const settled = settledAttention(attention)
    for (const { id } of this.host.pendingToolCalls.value) {
      // By the row of this very call: a provider may have used its id before.
      const row = this.transcript.allChatMessages.findLast((message) => message.toolCallId === id)
      const theirs = row && disk.messages.find((message) => message.id === row.id)
      const mark = starting.includes(id) && !!attention.tools?.[id]
      if (
        mark ||
        settled.has(id) ||
        this.startedElsewhere(attention, id) ||
        (theirs && (theirs.toolResult !== undefined || theirs.toolStatus === 'rejected'))
      )
        answered.set(id, theirs ?? null)
    }
    return answered
  }

  /** What another file decided about a call stands, whatever becomes of the rest of the chat. */
  withdrawAnswered(disk: ParsedChat): Map<string, ChatMessage | null> {
    // A start this session tried to record and the file does not have was never recorded.
    for (const { id } of this.host.pendingToolCalls.value)
      if (!disk.metadata?.attention?.tools?.[id]) this.ownStarts.delete(id)
    const answered = this.answeredIn(disk)
    if (!answered.size) return answered
    console.debug('[Abele] A tool call was answered elsewhere', [...answered.keys()])
    for (const id of answered.keys()) this.answeredCalls.add(id)
    this.host.pendingToolCalls.value = this.host.pendingToolCalls.value.filter(
      (tc) => !answered.has(tc.id)
    )
    const tools = Object.entries(this.attention.value.tools ?? {})
    this.attention.value = {
      ...this.attention.value,
      tools: Object.fromEntries(tools.filter(([id]) => !answered.has(id))),
    }
    return answered
  }

  /** The separate file says of a call answered in the first one what that one says. */
  keepAnswers(answered: Map<string, ChatMessage | null>): void {
    if (!answered.size || this.host.destroyed) return
    for (const [id, theirs] of answered)
      if (theirs)
        this.transcript.updateChatMessage(
          (message) => message.id === theirs.id && message.toolResult === undefined,
          () => theirs
        )
      else
        this.transcript.updateChatMessage(
          (message) => message.toolCallId === id && message.toolStatus === 'approved',
          (message) => ({ ...message, toolExecution: 'interrupted' as const })
        )
    this.attention.value = {
      ...this.attention.value,
      tools: {
        ...this.attention.value.tools,
        ...Object.fromEntries([...answered.keys()].map((id) => [id, 'done' as const])),
      },
    }
  }

  /** Follows the turn and its approvals; called inside the chat's own effect scope. */
  trackAttention(): void {
    watch(
      () =>
        this.host.isStreaming.value ||
        this.host.isExecutingTool.value ||
        !!this.host.retrying.value,
      (working) => {
        if (this.restoringAttention || this.host.destroyed || this.host.kind === 'run') return
        const run = this.attention.value.run
        this.attention.value = {
          ...this.attention.value,
          resolved:
            run && (!working || run.status !== 'running')
              ? [...new Set([...(this.attention.value.resolved ?? []), run.id])]
              : this.attention.value.resolved,
          run: working
            ? run?.status === 'running'
              ? run
              : {
                  id: nanoid(),
                  at: Date.now(),
                  status: 'running',
                  target: this.transcript.activeLeafId ?? undefined,
                }
            : run
              ? { ...run, status: 'done' }
              : undefined,
        }
        // The device-local index records this immediately; the next normal chat write
        // carries it too, without an extra write per state change within a turn.
        this.host.dirty = true
      },
      { flush: 'sync' }
    )
    watch(
      this.host.pendingToolCalls,
      (calls, previousCalls) => {
        if (this.restoringAttention || this.host.destroyed || this.host.kind === 'run') return
        if (!calls.length && !this.attention.value.approvals) return
        this.attention.value = {
          ...this.attention.value,
          approvals: Object.fromEntries(
            calls.map((p) => [p.id, this.attention.value.approvals?.[p.id] ?? Date.now()])
          ),
          resolved: [
            ...new Set([
              ...(this.attention.value.resolved ?? []),
              ...previousCalls
                .filter((tc) => !calls.some((next) => next.id === tc.id))
                .map((tc) => tc.id),
            ]),
          ],
        }
        this.host.markDirty()
      },
      { flush: 'sync' }
    )
  }

  recordAttentionError(text: string): void {
    this.attention.value = {
      ...this.attention.value,
      errors: [
        ...(this.attention.value.errors ?? []),
        {
          id: nanoid(),
          at: Date.now(),
          text,
          target: this.transcript.activeLeafId ?? undefined,
        },
      ],
    }
    // The ordinary end-of-turn save commits this together with the conversation.
    this.host.dirty = true
  }

  async markFailuresSeen(indexedIds: string[] = []): Promise<void> {
    const settled = settledAttention(this.attention.value)
    const ids = [
      ...new Set([
        ...(this.attention.value.errors ?? []).filter((e) => !e.seen).map((e) => e.id),
        ...indexedIds.filter((id) => !settled.has(id)),
      ]),
    ]
    if (ids.length) await this.acknowledgeAttention(ids)
  }

  async markAttentionSeen(id: string): Promise<void> {
    await this.acknowledgeAttention([id])
  }

  private async acknowledgeAttention(ids: string[]): Promise<void> {
    // The visible state and its ledger remain unresolved until storage confirms this ack.
    for (const id of ids) this.attentionAcks.add(id)
    try {
      await this.host.save()
      const settled = settledAttention(this.committedAttention)
      if (ids.some((id) => !settled.has(id)))
        throw new UiError(uiMessage('streamBError.d132590f46'))
    } finally {
      for (const id of ids) this.attentionAcks.delete(id)
    }
  }

  askQuestions(questions: { question: string; options: string[] }[]): Promise<string[] | null> {
    this.attention.value = {
      ...this.attention.value,
      question: {
        id: nanoid(),
        at: Date.now(),
        target: this.transcript.activeLeafId ?? undefined,
        status: 'waiting',
        questions,
        currentIndex: 0,
        answers: [],
      },
    }
    this.host.markDirty()
    return new Promise((resolve) => {
      this.pendingQuestions.value = {
        questions,
        currentIndex: 0,
        answers: [],
        resolve,
      }
    })
  }

  answerCurrentQuestion(answer: string): void {
    const pq = this.pendingQuestions.value
    if (!pq) return

    const answers = [...pq.answers, answer]
    const saved = this.attention.value.question
    if (saved) {
      this.attention.value = {
        ...this.attention.value,
        question: {
          ...saved,
          answers,
          currentIndex: Math.min(pq.currentIndex + 1, pq.questions.length - 1),
          status: pq.currentIndex + 1 < pq.questions.length ? 'waiting' : 'answered',
        },
        resolved:
          pq.currentIndex + 1 < pq.questions.length
            ? this.attention.value.resolved
            : [...new Set([...(this.attention.value.resolved ?? []), saved.id])],
      }
      this.host.markDirty()
    }
    if (pq.currentIndex + 1 < pq.questions.length) {
      this.pendingQuestions.value = {
        ...pq,
        currentIndex: pq.currentIndex + 1,
        answers,
      }
    } else {
      pq.resolve(answers)
      this.pendingQuestions.value = null
    }
  }

  abortQuestions(): void {
    const pq = this.pendingQuestions.value
    if (!pq) return
    pq.resolve(null)
    this.pendingQuestions.value = null
    if (!this.host.destroyed && !this.restoringAttention && this.attention.value.question) {
      this.attention.value = {
        ...this.attention.value,
        question: { ...this.attention.value.question, status: 'cancelled' },
        resolved: [
          ...new Set([...(this.attention.value.resolved ?? []), this.attention.value.question.id]),
        ],
      }
      this.host.markDirty()
    }
  }
}
