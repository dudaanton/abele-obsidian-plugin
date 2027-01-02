import {
  type Ref,
  type ShallowRef,
  type ComputedRef,
  type WritableComputedRef,
  ref,
  toRaw,
} from 'vue'
import { type TFile, Notice } from 'obsidian'
import { nanoid } from 'nanoid'
import type { UiMessage } from '@/i18n/streamBErrors'
import type { LetterChat } from '@/chats/chatLetters'
import type { FileWake } from '@/automations/FileTriggers'
import { t } from '@/i18n'
import { resetFileTriggerRate } from '@/automations/VaultFileTriggers'
import { resumeBackgroundWakes } from '@/automations/VaultBackgroundCommands'
import { deviceInstallation } from '@/services/deviceInstallation'
import { queuePredecessors } from '../queueWithdrawals'
import { GlobalStore } from '@/stores/GlobalStore'
import { isHeicImport } from '@/media/imageImport'
import type { TurnPolicy } from '../interceptor/turnPolicy'
import type { SessionKind } from '../ChatSession'
import type { ModelConfig, Message, ToolCallContent, ReadMark, UserContentPart } from '../client'
import type {
  ChatReplyTo,
  ChatMessage,
  DelegationWakeFence,
  CommentAnchor,
  PermissionMode,
  ToolMode,
  QueuedMessage,
  ChatMetadata,
} from '../types'
import type { ChatInterceptor } from '../ChatInterceptor'
import type { InterceptorEntry, AgentDefinition } from '../agents/types'
import type { ScopeResolver } from '../ScopeResolver'
import type { ReadGuard } from '../readGuard'
import { sendThroughChain, type ScriptSendHost } from '../interceptor/scriptSend'
import { matchesPattern } from '../interceptor/pattern'
import { anyReads, runChain } from '../interceptor/chain'
import { buildAnswerInput, buildInterceptInput, type InterceptSource } from '../interceptor/context'
import { interceptorRevision } from '../replyAnnotations'
import { agentReplyText } from '../replyLinks'
import { linkedNotesNote } from '../linkedNotes'
import { isImagePath } from '../tools/ReadImageTool'
import { resolveAttachmentsForApi } from '../attachments'
import { abortable } from '../client/abortable'
import type { ToolPolicy } from '../interceptor/policy'
import type { ChatWakes } from './ChatWakes'
import type { ChatPersistence } from './ChatPersistence'
import type { ChatTurn } from './ChatTurn'
import type { ChatApprovals } from './ChatApprovals'
import type { ChatReplyEdits } from './ChatReplyEdits'
import type { ChatTranscript } from './ChatTranscript'
import {
  forgetQueueEntries,
  moveQueueEntries,
  queueDigest,
  rememberQueueEntry,
  remembersQueueEntry,
} from './queueProvenance'
import { sharedQueueOf, type QueueHolder, type SharedQueue } from './sharedQueue'

/** What sending needs from the chat around it. */
export interface SendingHost {
  markDirty(): void
  /** Moves whenever the conversation is replaced: cleared, reopened. */
  readonly generation: number
  /** Something is running that a message sent now would land in the middle of. */
  readonly isBusy: boolean
  /** Set once the chat is torn down; nothing may be published after it. */
  readonly destroyed: boolean
  ensureModelHistory(interactive?: boolean): Promise<void>
  /** A reserved clone tab, read-only until its snapshot is adopted. */
  readonly preparingClone: Ref<boolean>
  readonly retrying: Ref<{ attempt: number; of: number; secondsLeft: number } | null>
  cancelAutoRetry(): void
  save(): Promise<void>
  readonly errorPresentation: ShallowRef<UiMessage | null>
  readonly error: Ref<string | null>
  /** Set by a write in this turn, so the card under the note gets a recap. */
  wroteThisTurn: boolean
  readonly turnPolicy: TurnPolicy
  automaticTurn: boolean
  readonly kind: SessionKind
  saveForRelease(): Promise<void>
  resolveModel(options?: { fallback?: boolean }): ModelConfig | null
  userMessage(
    content: string,
    attachments?: string[],
    review?: boolean,
    replyTo?: ChatReplyTo[],
    fromChat?: LetterChat,
    automaticNotice?: boolean | FileWake,
    deferPublication?: (bubble: ChatMessage) => void,
    queuedId?: string
  ): Promise<Message>
  runAgentLoop(unattended?: boolean, onFirstAssistantTurn?: () => Promise<void>): Promise<void>
  /** Holds the chat busy until the returned release is called; calling it again does nothing. */
  holdTurnStart(): () => void
  /** Whether a background task was started on the active branch. */
  ownsBackgroundBranch(anchor?: string): boolean
  completeListenerTurn(taskWakeId: string): Promise<void>
  checkAnswer(): Promise<void>
  afterTurn(): Promise<void>
  readonly interceptor: ChatInterceptor
  messageReaders(content: string): InterceptorEntry[]
  readonly turnAborted: boolean
  readonly pendingToolCalls: Ref<ToolCallContent[]>
  readonly pendingQuestions: Ref<{
    questions: { question: string; options: string[] }[]
    currentIndex: number
    answers: string[]
    resolve: (answers: string[] | null) => void
  } | null>
  findMessage(id: string): ChatMessage | undefined
  sendMessage(
    content: string,
    attachments?: string[],
    delegationWake?: DelegationWakeFence,
    replyTo?: ChatReplyTo[],
    fromChat?: LetterChat,
    causalChain?: readonly string[],
    queuedId?: string
  ): Promise<void>
  /** The file this chat is saved in; null until its first save. */
  readonly currentChatFile: ShallowRef<TFile | null>
  /** Durable identity, once this file is known to own it. */
  readonly delegationParentId: string | undefined
  /** The notes this chat may touch. */
  readonly scopeResolver: ScopeResolver
  readonly readGuard: ReadGuard
  readonly id: string
  readonly chatTitle: Ref<string>
  readonly anchor: ShallowRef<CommentAnchor | null>
  readonly agent: ComputedRef<AgentDefinition | null>
  readonly activeProviderId: WritableComputedRef<string>
  readonly activeModelId: WritableComputedRef<string>
  readonly permissionMode: WritableComputedRef<PermissionMode>
  readonly toolModes: WritableComputedRef<Record<string, ToolMode>>
  readonly wakes: Pick<
    ChatWakes,
    'isDelegationWakeCurrent' | 'resumeDelegationWake' | 'fileWakeBlocked' | 'fileTriggerChain'
  >
  readonly persistence: Pick<
    ChatPersistence,
    'writing' | 'checkQueueOnDisk' | 'noteQueueCancellation' | 'transferOnDisk'
  >
  readonly turn: Pick<
    ChatTurn,
    'autoRetryInProgress' | 'retryStoppedByMessage' | 'agentLoop' | 'turnStartedAt'
  >
  readonly approvals: Pick<ChatApprovals, 'endTurnPolicy'>
  readonly replyEdits: Pick<ChatReplyEdits, 'writeReplyChange'>
}

/**
 * How a person's message becomes a turn: the bubble, the interceptors that read it, the queue it
 * waits in while the chat is busy, and what a finished turn leaves behind.
 *
 * It owns the queue and the attachment preparation Stop can cancel.
 */
export class ChatSending implements QueueHolder {
  private readonly messageTurns = ref(0)
  get activeMessageTurns(): number {
    return this.messageTurns.value
  }
  /** Counts the sends that got past every refusal: the message is in the chat or its queue. */
  private sendsTaken = 0
  /** Attachment preparation owns no visible bubbles or history until the batch commits. */
  queuePreparation: AbortController | null = null
  /** A stopped batch stays available until an explicit send or the composer takes it back. */
  stoppedQueuePreparation = false
  /**
   * The finished answer the interceptor is reading now, and who reads it. The chat is busy for
   * that long: what is typed waits, and Stop cancels the check and keeps the answer.
   */
  readonly answerCheck = ref<{ id: string; by: string; at?: number; of?: number } | null>(null)
  /** Answers already checked here, so a turn resumed twice never checks one twice. */
  private readonly answersChecked = new Set<string>()
  /**
   * Messages typed while the model was already working.
   *
   * Sending used to be refused outright while a turn was running, so a correction thought of
   * mid-answer had to be held by the person until the agent stopped. These wait instead, and
   * go in at the next iteration of the loop — before the next reply or tool call — rather
   * than after the whole turn.
   */
  readonly queuedMessages = ref<QueuedMessage[]>([])
  /** The queued message being given a turn: it stays in the queue until the chat has taken it. */
  readonly withdrawals = ref<NonNullable<ChatMetadata['withdrawnQueue']>>([])

  get deviceId(): string {
    try {
      return deviceInstallation(GlobalStore.getInstance().app)
    } catch {
      return deviceInstallation(undefined)
    }
  }

  private creationPath?: { generation: number; path?: string }

  private get queueCreation(): { generation: number; path?: string } {
    const generation = this.host.generation
    if (this.creationPath?.generation !== generation) this.creationPath = { generation }
    return this.creationPath
  }

  private queueProvenanceScope(): () => string {
    const file = this.file
    const creation = this.queueCreation
    const pending = `session:${this.sessionId}:${creation.generation}`
    return () => {
      const path = file?.path ?? creation.path
      return path === undefined ? pending : `file:${path}`
    }
  }

  private get queueScope(): string {
    return this.queueProvenanceScope()()
  }

  bindNewQueue(): (path: string) => void {
    const creation = this.queueCreation
    const scope = this.queueScope
    return (path) => {
      moveQueueEntries(GlobalStore.getInstance().app, scope, `file:${path}`)
      creation.path = path
    }
  }

  private readonly explicitSends = new WeakMap<QueuedMessage, string>()

  isLocal(message: QueuedMessage): boolean {
    const explicit = this.explicitSends.get(toRaw(message))
    return (
      !!message.delegationWake ||
      (explicit !== undefined && explicit === queueDigest(message)) ||
      (message.ownerDeviceId === this.deviceId &&
        remembersQueueEntry(GlobalStore.getInstance().app, this.queueScope, message))
    )
  }

  private addLocal(message: QueuedMessage): void {
    if (!message.delegationWake)
      rememberQueueEntry(GlobalStore.getInstance().app, this.queueScope, message)
    this.shared.add(this, message)
  }

  private startingQueued: string | null = null
  private sharedQueue: SharedQueue | null = null

  constructor(
    private readonly host: SendingHost,
    private readonly transcript: ChatTranscript
  ) {}

  private get shared(): SharedQueue {
    return (this.sharedQueue ??= sharedQueueOf(GlobalStore.getInstance().app))
  }

  get sessionId(): string {
    return this.host.id
  }

  get file(): TFile | null {
    return this.host.currentChatFile.value
  }
  get queued(): QueuedMessage[] {
    return this.queuedMessages.value
  }
  set queued(messages: QueuedMessage[]) {
    this.queuedMessages.value = messages
  }

  has(id: string): boolean {
    return this.transcript.allChatMessages.some((message) => message.id === id)
  }
  queueChanged(): void {
    this.host.markDirty()
  }

  /** The chat has a file: its queue is one with the queues of its other tabs. */
  joinQueue(): void {
    if (!this.host.destroyed) this.shared.join(this)
  }

  /** The queue as the file has it, without what was sent already and only the file says waits. */
  restoreQueue(metadata?: ChatMetadata | null): void {
    this.queued = this.shared.waiting(
      this,
      (metadata?.queuedMessages ?? []).filter(
        (q) => typeof q?.id === 'string' && typeof q.content === 'string' && !q.delegationWake
      )
    )
    this.joinQueue()
    this.receiveQueueMetadata(metadata)
    this.currentQueuedMessages()
  }

  /** The tab is closed or begins another conversation; its other tabs may send what it had. */
  leaveQueue(): void {
    this.shared.leave(this)
    this.startingQueued = null
    this.withdrawals.value = []
    this.queued = []
  }

  /** The conversation goes on in a file of its own, before it is given that file. */
  partQueue(): void {
    this.shared.part(this)
  }

  settledQueueIds(): ReadonlySet<string> {
    return this.shared.settledFor(this)
  }

  linkQueueRecovery(file: TFile, recovery: TFile): void {
    this.shared.linkRecovery(file, recovery)
  }

  queueToSave(): QueuedMessage[] {
    return this.shared.toSave(this)
  }

  /** A file has these messages now, so it need not say any longer that they wait. */
  noteWritten(messages: ChatMessage[], writtenFile: TFile | null = this.file): void {
    const written = this.shared.written(this, messages, writtenFile)
    if (!written.length) return
    const byScope = new Map<string, string[]>()
    for (const { message, provenanceScope } of written) {
      const scope = provenanceScope()
      const ids = byScope.get(scope) ?? []
      ids.push(message.id)
      byScope.set(scope, ids)
    }
    for (const [scope, ids] of byScope)
      forgetQueueEntries(GlobalStore.getInstance().app, scope, ids)
    if (!this.host.destroyed) this.host.markDirty()
  }

  settleQueueFromDisk(ids: Set<string>, metadata?: ChatMetadata): void {
    this.shared.mergeWithdrawals(this, metadata?.withdrawnQueue)
    const now = Date.now()
    const known = new Set(
      this.withdrawals.value.filter((entry) => entry.delivered).map(({ id }) => id)
    )
    for (const q of this.queued) {
      if (q.originalQueueId && [q.id, ...queuePredecessors(q)].some((id) => ids.has(id)))
        ids.add(q.originalQueueId)
    }
    const evidence = [...ids]
      .filter((id) => !known.has(id))
      .map((id) => ({ id, at: now, delivered: true as const }))
    for (const q of this.queued) if (queuePredecessors(q).some((id) => ids.has(id))) ids.add(q.id)
    if (evidence.length) {
      this.shared.mergeWithdrawals(this, evidence)
      this.host.markDirty()
    }
    this.settleQueuedEntries(ids)
  }

  settleQueuedEntries(ids: Set<string>): void {
    if (!ids.size) return
    forgetQueueEntries(GlobalStore.getInstance().app, this.queueScope, ids)
    const displayed = this.queued.some(({ id }) => ids.has(id))
    this.shared.settle(this, ids)
    if (displayed) this.host.markDirty()
  }

  receiveQueueMetadata(metadata?: ChatMetadata | null): void {
    if (metadata?.type !== 'abele-chat') return
    this.shared.mergeWithdrawals(this, metadata.withdrawnQueue)
    const withdrawn = new Set(this.withdrawals.value.map(({ id }) => id))
    const delivered = new Set(
      this.withdrawals.value.filter((entry) => entry.delivered).map(({ id }) => id)
    )
    const entries = Array.isArray(metadata.queuedMessages) ? metadata.queuedMessages : []
    const removed = this.queued.filter(
      (q) => withdrawn.has(q.id) || queuePredecessors(q).some((id) => delivered.has(id))
    )
    if (removed.length) {
      this.shared.settle(
        this,
        removed.map(({ id }) => id)
      )
      for (const q of removed) {
        if (this.isLocal(q)) {
          this.host.persistence.noteQueueCancellation(q)
          this.host.markDirty()
        }
      }
      forgetQueueEntries(
        GlobalStore.getInstance().app,
        this.queueScope,
        removed.map(({ id }) => id)
      )
    }
    const waiting = this.shared.waiting(
      this,
      entries.filter(
        (q) =>
          typeof q?.id === 'string' &&
          typeof q.content === 'string' &&
          !q.delegationWake &&
          !withdrawn.has(q.id) &&
          !queuePredecessors(q).some((id) => delivered.has(id)) &&
          !this.has(q.id)
      )
    )
    if (waiting.length) this.shared.showFromDisk(this, waiting)
  }

  private waitingForQueueCheck = false

  resumeQueueAfterCheck(): void {
    if (!this.waitingForQueueCheck) return
    this.waitingForQueueCheck = false
    if (!this.startingQueued)
      void this.drainQueue().catch((error) =>
        console.error('[Abele] Queued message not sent', error)
      )
  }

  noteQueueCommit(metadata: ChatMetadata): void {
    if (!this.host.destroyed && this.file && this.shared.confirmTransfers(metadata, this.file))
      void this.drainQueue().catch((error) =>
        console.error('[Abele] Queued message not sent', error)
      )
  }

  async sendQueuedFromHere(id: string): Promise<void> {
    const displayed = this.queued.find((q) => q.id === id)
    if (!displayed) return
    const generation = this.host.generation
    if (!(await this.host.persistence.checkQueueOnDisk())) return
    if (this.host.destroyed || generation !== this.host.generation) return
    const message = this.queued.find((q) => q.id === id)
    const file = this.file
    if (
      !file ||
      !message ||
      queueDigest(message) !== queueDigest(displayed) ||
      this.isLocal(message) ||
      !this.withdraw(message)
    )
      return
    // Send from here is explicit and awaits no peer acknowledgment, so both sends can appear within one sync delay.
    const replacement = {
      ...message,
      id: nanoid(),
      ownerDeviceId: this.deviceId,
      replacesQueueId: id,
      originalQueueId: message.originalQueueId ?? message.replacesQueueId ?? id,
    }
    this.shared.holdTransfer(replacement.id, id, file)
    this.explicitSends.set(replacement, queueDigest(replacement))
    this.addLocal(replacement)
    this.stoppedQueuePreparation = false
    await this.host.save()
    if (generation === this.host.generation) await this.drainQueue()
  }

  private withdraw(message: QueuedMessage): boolean {
    if (this.withdrawals.value.some(({ id }) => id === message.id)) return false
    forgetQueueEntries(GlobalStore.getInstance().app, this.queueScope, [message.id])
    this.shared.settle(this, [message.id], true)
    this.host.markDirty()
    return true
  }

  /** What this tab may send of the queue: not what was typed in another tab that is open. */
  private sendableQueue(): QueuedMessage[] {
    return this.currentQueuedMessages().filter((q) => this.isLocal(q) && this.shared.sends(this, q))
  }

  /**
   * Takes a queued message out of the queue of every tab for its bubble, which carries its id.
   * False when it was taken back meanwhile, or is in the conversation already.
   */
  private takeOut(id: string, expected?: QueuedMessage): boolean {
    const message = this.queued.find((q) => q.id === id)
    if (!message || (expected && queueDigest(message) !== queueDigest(expected))) return false
    const phone = this.transcript.displayPages?.phone
    if (
      [id, ...queuePredecessors(message)].some((id) => this.has(id) || phone?.hasSavedBubble?.(id))
    ) {
      this.settleQueuedEntries(new Set([id]))
      this.host.markDirty()
      return false
    }
    if (!this.isLocal(message)) return false
    this.shared.sent(this, message, this.queueProvenanceScope())
    return true
  }

  /** Keep ordinary user messages, but drop wakes from a stopped or replaced session. */
  currentQueuedMessages(): QueuedMessage[] {
    const stale = this.queued.filter(
      (q) => q.delegationWake && !this.host.wakes.isDelegationWakeCurrent(q.delegationWake)
    )
    if (stale.length) {
      const fenced = stale.filter(
        (q) => this.isLocal(q) && !this.shared.hasOtherSession(this, q.delegationWake.sessionId)
      )
      this.shared.settle(
        this,
        fenced.map(({ id }) => id)
      )
      const hidden = new Set(stale.map(({ id }) => id))
      this.queued = this.queued.filter(({ id }) => !hidden.has(id))
      if (fenced.length) this.host.markDirty()
    }
    return this.queued
  }

  async sendMessage(
    content: string,
    attachments?: string[],
    delegationWake?: DelegationWakeFence,
    replyTo?: ChatReplyTo[],
    fromChat?: LetterChat,
    causalChain?: readonly string[],
    queuedId?: string
  ): Promise<void> {
    const started = performance.now()
    const history = this.transcript.displayPages ? 'paged' : 'loaded'
    try {
      await this.sendMessageInternal(
        content,
        attachments,
        delegationWake,
        replyTo,
        fromChat,
        causalChain,
        undefined,
        queuedId
      )
    } finally {
      console.debug('[Abele] Chat send', { history, elapsedMs: performance.now() - started })
    }
  }

  async sendComposerMessage(
    content: string,
    attachments: string[],
    replyTo: ChatReplyTo[] | undefined,
    accepted: () => void
  ) {
    await this.sendMessageInternal(
      content,
      attachments,
      undefined,
      replyTo,
      undefined,
      undefined,
      accepted
    )
  }

  private async sendMessageInternal(
    content: string,
    attachments?: string[],
    delegationWake?: DelegationWakeFence,
    replyTo?: ChatReplyTo[],
    fromChat?: LetterChat,
    causalChain?: readonly string[],
    accepted?: () => void,
    /** The message is in the queue under this id, and leaves it only when the chat takes it. */
    queuedId?: string
  ): Promise<void> {
    const conversation = this.host.generation
    if (this.transcript.displayPages && !(this.transcript.displayPages.phone && this.host.isBusy)) {
      if (this.transcript.displayPages.phone && this.host.persistence.writing !== null)
        await this.host.persistence.writing
      if (this.host.destroyed || conversation !== this.host.generation) return
      await this.host.ensureModelHistory(!delegationWake)
    }
    if (this.host.destroyed || conversation !== this.host.generation) return
    const isCurrent = delegationWake
      ? () => this.host.wakes.isDelegationWakeCurrent(delegationWake)
      : undefined
    if (isCurrent && !isCurrent()) {
      this.currentQueuedMessages()
      return
    }
    if (this.host.preparingClone.value) {
      new Notice(t('streamB.waitForTheChatCopyToFinish.389500'))
      return
    }
    // Only a new explicit send can resume after Stop; automatic mailbox sends carry a fence.
    if (!isCurrent) {
      this.stoppedQueuePreparation = false
      this.host.wakes.resumeDelegationWake()
    }
    // Busy is not a reason to lose what was typed: it waits its turn instead. `takeQueued`
    // hands it to the loop that is already running, at its next iteration; `drainQueue` gives
    // it a turn of its own when the one it waited behind ends without another iteration.
    if (delegationWake?.taskWakeId && this.host.wakes.fileWakeBlocked) return
    if (this.host.isBusy) {
      if (queuedId) return
      // A question on screen means the retry got its answer: what is sent beside it waits for the
      // agent, and stopping the loop here would cancel the question under the person's reply.
      const wasRetrying =
        !this.host.pendingQuestions.value &&
        (this.host.retrying.value !== null || this.host.turn.autoRetryInProgress)
      this.addLocal({
        id: nanoid(),
        ownerDeviceId: this.deviceId,
        content,
        attachments: attachments?.length ? [...attachments] : undefined,
        ...(replyTo?.length ? { replyTo: replyTo.map((to) => ({ ...to })) } : {}),
        ...(delegationWake ? { delegationWake: { ...delegationWake } } : {}),
      })
      accepted?.()
      this.sendsTaken++
      // The new message owns the next turn. Settle the wait before any further retry fires.
      if (wasRetrying) {
        this.host.turn.retryStoppedByMessage = true
        this.host.cancelAutoRetry()
        if (this.host.turn.autoRetryInProgress) this.host.turn.agentLoop?.abort()
      }
      await this.host.save()
      return
    }

    if (queuedId) {
      const check = !!delegationWake || (await this.host.persistence.checkQueueOnDisk())
      const queued = this.queued.find((q) => q.id === queuedId)
      if (queued?.ownerDeviceId && (!check || !this.host.persistence.transferOnDisk(queued))) {
        this.waitingForQueueCheck = true
        return
      }
      if (this.host.generation !== conversation || this.host.isBusy) return
      if (!queued) return
      if (!delegationWake) {
        if (!this.takeOut(queuedId, { ...queued, content, attachments, replyTo })) return
        this.startingQueued = null
      }
    }
    accepted?.()
    this.sendsTaken++
    // The interceptor looks first, when there is one and the message is its kind. Never in a
    // run, where nobody is there to send a draft on.
    if (!isCurrent && !fromChat && this.interceptorHolds(content)) {
      this.host.errorPresentation.value = null
      this.host.error.value = null
      return sendThroughChain(this.scriptSendHost(), content, attachments, replyTo, queuedId)
    }

    const gen = this.host.generation
    this.host.errorPresentation.value = null
    this.host.error.value = null
    this.transcript.userMessageCount++
    this.host.wroteThisTurn = false
    this.host.turnPolicy.clear()

    this.host.automaticTurn = !!(delegationWake || fromChat || causalChain?.length)
    if (this.host.kind !== 'run')
      this.host.wakes.fileTriggerChain = [
        ...(causalChain ?? delegationWake?.fileTriggerChain ?? []),
      ]
    this.messageTurns.value++
    const started = this.host.holdTurnStart()
    const consumeQueuedWake = () => {
      if (!delegationWake || !queuedId) return
      this.shared.settle(this, [queuedId])
      this.startingQueued = null
      this.host.markDirty()
    }
    try {
      if (delegationWake?.taskWakeId) {
        const marker = delegationWake.taskWakeId
        if (!this.transcript.allChatMessages.some((message) => message.id === marker)) {
          const bubble = this.userBubble(content, undefined, undefined, undefined, true)
          bubble.id = delegationWake.taskWakeId
          bubble.sessionMark = {
            kind: 'notice',
            text: delegationWake.taskWakeText ?? t('chat.backgroundWake'),
            taskWake: {
              sequences: delegationWake.taskWakeSequences ?? [],
              ...(delegationWake.externalWake ? { external: true } : {}),
            },
          }
          const message = await this.modelMessage(bubble, false)
          if (!isCurrent?.()) return
          consumeQueuedWake()
          this.publishUserMessage(bubble, false)
          this.transcript.rememberInternal(message)
        } else consumeQueuedWake()
      } else {
        consumeQueuedWake()
        const message = await this.host.userMessage(
          content,
          attachments,
          !isCurrent && !fromChat,
          replyTo,
          fromChat,
          delegationWake?.fileWake ?? !!delegationWake,
          undefined,
          delegationWake ? undefined : queuedId
        )
        // Stop may arrive while attachments/message preparation is awaiting I/O.
        if (isCurrent && !isCurrent()) return
        this.transcript.rememberInternal(message)
      }
      if (delegationWake?.taskWakeId) {
        await this.host.saveForRelease()
        if (!isCurrent?.() || !this.host.resolveModel()) return
      }
      const taskWakeId = delegationWake?.taskWakeId
      const turn = this.host.runAgentLoop(
        !!delegationWake,
        taskWakeId
          ? async () => {
              if (gen !== this.host.generation || !this.host.ownsBackgroundBranch(taskWakeId))
                throw new Error('Background turn changed')
              this.transcript.updateChatMessage(
                (message) => message.id === taskWakeId,
                (message) =>
                  message.sessionMark?.taskWake
                    ? {
                        ...message,
                        sessionMark: {
                          ...message.sessionMark,
                          taskWake: {
                            ...message.sessionMark.taskWake,
                            started: true,
                          },
                        },
                      }
                    : message
              )
              await this.host.saveForRelease()
            }
          : undefined
      )
      started()
      await turn

      if (gen !== this.host.generation) return

      if (delegationWake?.externalWake && taskWakeId)
        await this.host.completeListenerTurn(taskWakeId)

      // A turn just ended: a natural point to be sure the disk has it.
      await this.host.save()

      await this.host.checkAnswer()
      await this.host.afterTurn()
    } finally {
      started()
      this.messageTurns.value--
      this.host.approvals.endTurnPolicy()
      // Whatever became of the turn — an answer, a bare tool call, an error, a title that
      // failed to generate — what was typed while it ran is what comes next.
      await this.drainQueue()
    }
  }

  /** The interceptors that would read a message as typed, in their order. Never in a run. */
  messageReaders(content: string): InterceptorEntry[] {
    if (this.host.kind === 'run') return []
    return this.host.interceptor
      .chain('message')
      .filter((e) => matchesPattern(e.pattern, content).matches)
  }

  /** Some interceptor would hold the message, rather than only comment beside it. */
  private interceptorHolds(content: string): boolean {
    return this.host.messageReaders(content).some((e) => !e.replyOnly)
  }

  /**
   * The interceptor reads the answer a turn just finished and may put its own text in its place,
   * by itself, asking nobody. The replacement is a revision of the reply, so the next turn, a
   * retry, a branch and the reply window all see it, and the agent's own text stays beside it.
   * A failure, a timeout or Stop keeps the answer and says why under it. Only the final text
   * changes; what the turn's tools did stays done. Delegated runs never check: nobody is there.
   */
  async checkAnswer(): Promise<void> {
    if (
      this.host.kind === 'run' ||
      this.host.destroyed ||
      this.host.turnAborted ||
      this.host.error.value
    )
      return
    if (this.host.pendingToolCalls.value.length || this.host.pendingQuestions.value) return
    const answer = this.transcript.messages.value.at(-1)
    if (answer?.role !== 'assistant' || answer.draft || !answer.content.trim()) return
    if (answer.timestamp < this.host.turn.turnStartedAt || this.answersChecked.has(answer.id))
      return
    const chain = this.host.interceptor.chain('answer')
    if (!anyReads(chain, answer.content)) return
    this.answersChecked.add(answer.id)

    const generation = this.host.generation
    const gone = () => this.host.destroyed || generation !== this.host.generation
    try {
      await this.host.save()
      // One after another, each given the answer as the one before left it. One that fails or is
      // stopped keeps the answer as it stands, and the ones after it do not read it.
      await runChain<null>(chain, 0, answer.content, async ({ entry, at, of, broken }, text) => {
        if (gone()) return { kind: 'stop', result: null }
        const by = this.host.interceptor.nameOf(entry)
        const { replyOnly: _held, ...route } = this.host.interceptor.routeOf(entry, broken)
        const current = this.host.findMessage(answer.id) ?? answer
        const input =
          route.kind === 'script'
            ? buildAnswerInput(current, this.interceptSource(this.transcript.messages.value))
            : null
        this.answerCheck.value = { id: answer.id, by, ...(of > 1 ? { at, of } : {}) }
        const outcome = await this.host.interceptor.checkAnswer(route, current, input)
        if (gone()) return { kind: 'stop', result: null }
        console.debug('[Abele interceptor] answer', { by, at, of, outcome: outcome.kind })
        const lines = broken
          ? [`The pattern does not compile (${broken}), so every answer is checked.`]
          : []
        if ('note' in outcome && outcome.note) lines.push(outcome.note)
        let next: string | null = text
        if (outcome.kind === 'replace') {
          try {
            await this.host.replyEdits.writeReplyChange(answer.id, (message) =>
              interceptorRevision(message, outcome.text, by, Date.now())
            )
            next = outcome.text
          } catch (err) {
            const reason = err instanceof Error ? err.message : String(err)
            lines.push(`Not replaced: ${reason} The answer stays as it was.`)
            next = null
          }
        } else if (outcome.kind === 'failed') {
          lines.push(`Not checked: ${outcome.reason}. The answer stays as it was.`)
          next = null
        } else if (outcome.kind === 'stopped') {
          lines.push('Not checked: stopped. The answer stays as it was.')
          next = null
        }
        if (next === null && at < of) lines.push('The interceptors after it did not read it.')
        if (lines.length) await this.noteUnderAnswer(answer.id, by, route.kind === 'script', lines)
        return next === null ? { kind: 'stop', result: null } : { kind: 'pass', text: next }
      })
    } finally {
      this.answerCheck.value = null
    }
  }

  /** The interceptor's lines under an answer it checked, in the side conversation messages use. */
  private async noteUnderAnswer(
    id: string,
    by: string,
    script: boolean,
    lines: string[]
  ): Promise<void> {
    const at = Date.now()
    this.transcript.updateChatMessage(
      (m) => m.id === id,
      (m) => ({
        ...m,
        interceptorName: by,
        ...(script ? { interceptorScript: true } : {}),
        interceptorCollapsed: false,
        interceptorChat: [
          ...(m.interceptorChat ?? []),
          ...lines.map((content) => ({
            id: nanoid(),
            role: 'assistant' as const,
            content,
            timestamp: at,
            by,
          })),
        ],
      })
    )
    this.transcript.updateVisibleMessages()
    await this.host.save()
  }

  /**
   * Starts a turn for the next queued message, when nothing is running to take it.
   *
   * Most of what is queued reaches the model through `beforeIteration`, handed to the loop
   * that is already running. What is left was typed when there was no such loop — after its
   * last iteration, or while the chat was being compacted — so it needs a turn of its own.
   * Waiting on approval is not the moment: the loop resumes once the tool is answered, and
   * takes the queue with it. What was typed in another open tab of the chat is that tab's to send.
   */
  async drainQueue(): Promise<void> {
    if (this.host.destroyed || this.stoppedQueuePreparation) return
    if (this.host.isBusy) return
    if (this.host.pendingToolCalls.value.length) return

    if (this.startingQueued) return
    const [next] = this.sendableQueue()
    if (!next) return
    await this.startQueued(next)
  }

  /** One refused, where its history could not be read, was never out of the queue. */
  private async startQueued(next: QueuedMessage): Promise<void> {
    const { sendsTaken } = this
    this.shared.claim(this, next)
    this.startingQueued = next.id
    try {
      await this.host.sendMessage(
        next.content,
        next.attachments,
        next.delegationWake,
        next.replyTo,
        undefined,
        undefined,
        next.id
      )
    } finally {
      if (this.startingQueued === next.id) this.startingQueued = null
    }
    // A withdrawn or edited entry may no longer be eligible after checking disk.
    if (this.sendsTaken === sendsTaken && !this.sendableQueue().some((q) => q.id === next.id))
      await this.drainQueue()
  }

  /**
   * Build a person's bubble without publishing it, so queued attachments can be prepared
   * before anything is removed from the queue or becomes visible in the conversation.
   */
  userBubble(
    content: string,
    attachments?: string[],
    replyTo?: ChatReplyTo[],
    fromChat?: LetterChat,
    automaticNotice: boolean | FileWake = false
  ): ChatMessage {
    const userMsg: ChatMessage = {
      id: nanoid(),
      role: automaticNotice ? 'system' : 'user',
      ...(automaticNotice
        ? {
            sessionMark: {
              kind: 'notice' as const,
              text: t(
                typeof automaticNotice === 'object'
                  ? 'chat.fileTriggers'
                  : 'chat.nodeActivityNotice'
              ),
              ...(typeof automaticNotice === 'object' ? { fileWake: automaticNotice } : {}),
            },
          }
        : {}),
      ...(fromChat ? { fromSession: fromChat } : {}),
      content,
      attachments: attachments?.length ? attachments : undefined,
      ...(replyTo?.length ? { replyTo: replyTo.map((to) => ({ ...to })) } : {}),
      timestamp: Date.now(),
    }
    return userMsg
  }

  private acceptUserFileTriggerMessage(message: ChatMessage): void {
    if (message.role !== 'user' || message.fromSession || this.host.kind === 'run') return
    this.host.wakes.fileTriggerChain = []
    const chat = this.host.currentChatFile.value?.path
    if (chat) resetFileTriggerRate(chat)
    if (this.host.delegationParentId) resumeBackgroundWakes(this.host.delegationParentId)
  }

  publishUserMessage(userMsg: ChatMessage, review: boolean): void {
    if (!userMsg.draft) this.acceptUserFileTriggerMessage(userMsg)
    const content = userMsg.content
    const attachments = userMsg.attachments
    // Reply-only interceptors comment beside it, one after another, the turn never waiting.
    const readers = review ? this.host.messageReaders(content).filter((e) => e.replyOnly) : []
    // Snapshot before this bubble joins the conversation, just like a blocking script sees it.
    const input = readers.some((e) => e.script)
      ? buildInterceptInput(
          { text: content, attachments: attachments ?? [] },
          this.interceptSource(this.transcript.messages.value)
        )
      : null
    this.transcript.appendChatMessage(userMsg)
    this.transcript.updateVisibleMessages()
    // It is only in memory from here on, however long what the model reads of it takes to build.
    this.host.markDirty()
    for (const entry of readers) {
      const route = this.host.interceptor.routeOf(entry)
      // A separate request, never awaited by the main turn (including queued injections).
      const reviewing =
        route.kind === 'script' && input
          ? this.host.interceptor.reviewScriptReply(userMsg.id, route, input)
          : this.host.interceptor.reviewReply(userMsg.id, entry)
      void reviewing.catch((err) => {
        console.error('[Abele interceptor save]', err)
      })
    }
  }

  async userMessage(
    content: string,
    attachments?: string[],
    review = true,
    replyTo?: ChatReplyTo[],
    fromChat?: LetterChat,
    automaticNotice: boolean | FileWake = false,
    deferPublication?: (bubble: ChatMessage) => void,
    queuedId?: string
  ): Promise<Message> {
    const bubble = this.userBubble(content, attachments, replyTo, fromChat, automaticNotice)
    if (queuedId) bubble.id = queuedId
    if (deferPublication) {
      deferPublication(bubble)
      return this.modelMessage(bubble, false)
    }
    this.publishUserMessage(bubble, review)
    return this.modelMessage(bubble)
  }

  /**
   * The message the model is shown for a person's bubble: what it says, where its links point,
   * and what is attached to it, read. One builder for a message sent at once and for a draft
   * sent after its interceptor, so the two never differ in what the agent is told.
   */
  async modelMessage(bubble: ChatMessage, recordReads = true): Promise<Message> {
    const content = bubble.content
    const attachments = bubble.attachments
    // The model is told where each link points, and which places of earlier answers the
    // question replies to; the bubble keeps what was typed.
    const text =
      agentReplyText(content, bubble.replyTo) +
      linkedNotesNote(
        content,
        GlobalStore.getInstance().app,
        this.host.scopeResolver,
        attachments?.filter(isImagePath)
      )

    if (attachments?.length) {
      // A picture explicitly sent to the agent is also a file its editing tools may use.
      for (const path of recordReads ? attachments : []) {
        if (isImagePath(path) || isHeicImport(path)) this.host.scopeResolver.addFile(path)
      }
      // An attached note is read: its text is in the message.
      const reads: ReadMark[] = []
      const parts = await resolveAttachmentsForApi(attachments, (seen) =>
        reads.push({ ...seen, at: Date.now(), via: 'attachment' })
      )
      const allParts: UserContentPart[] = [{ type: 'text', text }, ...parts]
      if (recordReads) this.host.readGuard.note(reads)
      return {
        role: 'user',
        content: allParts,
        ...(bubble.fromSession || bubble.role === 'system'
          ? { provenance: 'chat-wake' as const }
          : {}),
        timestamp: Date.now(),
        chatMessageId: bubble.id,
        ...(reads.length ? { reads } : {}),
      }
    }
    return {
      role: 'user',
      content: text,
      timestamp: Date.now(),
      chatMessageId: bubble.id,
      ...(bubble.fromSession || bubble.role === 'system'
        ? { provenance: 'chat-wake' as const }
        : {}),
    }
  }

  /**
   * Everything queued since the loop started, as messages for the model.
   *
   * Preparation is transactional: keep the batch queued until all attachment reads finish.
   * Stop can then return it to the composer without publishing incomplete bubbles.
   */
  async takeQueued(externalSignal?: AbortSignal): Promise<Message[]> {
    const queued = this.sendableQueue()
    // Only the run of messages at the front that the interceptor would not look at: one it
    // would look at waits for its own turn, through `drainQueue` and `sendMessage`, rather
    // than slipping into this one past it. Order is kept, so nothing behind it goes first.
    const cut = queued.findIndex((q) => !q.delegationWake && this.interceptorHolds(q.content))
    const taken = cut === -1 ? queued : queued.slice(0, cut)
    if (!taken.length) return []
    for (const q of taken) this.shared.claim(this, q)
    const generation = this.host.generation
    const controller = new AbortController()
    const signal = controller.signal
    const abort = () => controller.abort()
    if (externalSignal?.aborted) abort()
    else externalSignal?.addEventListener('abort', abort, { once: true })
    this.queuePreparation = controller
    try {
      const prepared = []
      for (const q of taken) {
        signal.throwIfAborted()
        if (q.delegationWake && !this.host.wakes.isDelegationWakeCurrent(q.delegationWake)) continue
        let bubble: ChatMessage | undefined
        const message = await abortable(
          this.host.userMessage(
            q.content,
            q.attachments,
            !q.delegationWake,
            q.replyTo,
            undefined,
            !!q.delegationWake,
            (prepared) => {
              bubble = prepared
            },
            q.delegationWake ? undefined : q.id
          ),
          signal
        )
        prepared.push({ q, bubble, message })
      }
      const verified = await abortable(
        Promise.resolve(this.host.persistence.checkQueueOnDisk()),
        signal
      )
      signal.throwIfAborted()
      if (this.host.destroyed || generation !== this.host.generation) return []
      const current = new Set(this.currentQueuedMessages().map((q) => q.id))
      const messages: Message[] = []
      // No awaits between publishing the batch and returning it to the loop.
      this.host.turnPolicy.clear()
      let humanMessage = false
      for (const { q, bubble, message } of prepared) {
        if (
          !q.delegationWake &&
          q.ownerDeviceId &&
          (!verified || !this.host.persistence.transferOnDisk(q))
        ) {
          this.waitingForQueueCheck = true
          continue
        }
        if (
          !current.has(q.id) ||
          (q.delegationWake && !this.host.wakes.isDelegationWakeCurrent(q.delegationWake))
        )
          continue
        if (q.delegationWake) this.shared.settle(this, [q.id])
        else if (!this.takeOut(q.id, q)) continue
        if (bubble) this.publishUserMessage(bubble, !q.delegationWake)
        if (!q.delegationWake) humanMessage = true
        this.host.readGuard.note(message.role === 'user' ? (message.reads ?? []) : [])
        for (const path of q.attachments ?? []) {
          if (isImagePath(path) || isHeicImport(path)) this.host.scopeResolver.addFile(path)
        }
        messages.push(message)
      }
      if (messages.length) this.host.automaticTurn = !humanMessage
      return messages
    } catch (error) {
      if (signal.aborted) return []
      throw error
    } finally {
      externalSignal?.removeEventListener('abort', abort)
      if (this.queuePreparation === controller) this.queuePreparation = null
    }
  }

  /** Drop what is waiting and hand it back, for whoever stopped the agent to keep. */
  takeQueuedMessages(): QueuedMessage[] {
    const queued = this.queued.filter((q) => this.isLocal(q) && this.shared.heldBy(this, q))
    this.shared.settle(
      this,
      queued.map((q) => q.id)
    )
    if (queued.length) {
      forgetQueueEntries(
        GlobalStore.getInstance().app,
        this.queueScope,
        queued.map(({ id }) => id)
      )
      this.host.markDirty()
    }
    return queued
  }

  removeQueuedMessage(id: string): void {
    const message = this.queued.find((queued) => queued.id === id)
    if (message && !this.isLocal(message)) {
      if (this.withdraw(message)) void this.host.save()
      return
    }
    if (message) this.host.persistence.noteQueueCancellation(message)
    forgetQueueEntries(GlobalStore.getInstance().app, this.queueScope, [id])
    this.shared.settle(this, [id], true)
    this.host.markDirty()
  }

  scriptSendHost(): ScriptSendHost {
    return {
      interceptor: this.host.interceptor,
      generation: () => this.host.generation,
      visible: () => this.transcript.messages.value,
      source: (earlier) => this.interceptSource(earlier),
      append: (message) => {
        this.transcript.appendChatMessage(message)
        this.transcript.updateVisibleMessages()
      },
      update: (id, change) => {
        this.transcript.updateChatMessage((m) => m.id === id, change)
        this.transcript.updateVisibleMessages()
      },
      find: (id) => this.host.findMessage(id),
      save: () => this.host.save(),
      modelMessage: (bubble) => this.modelMessage(bubble),
      remember: (...messages) => this.transcript.rememberInternal(...messages),
      countUserMessage: () => void this.transcript.userMessageCount++,
      runTurnFor: (bubble, policy) => this.runTurnFor(bubble, policy),
      drainQueue: () => this.drainQueue(),
    }
  }

  /** What the chat knows, for an interceptor script to read. */
  private interceptSource(earlier: ChatMessage[]): InterceptSource {
    const { app } = GlobalStore.getInstance()
    return {
      id: this.host.id,
      title: this.host.chatTitle.value,
      kind: this.host.kind,
      path: this.host.currentChatFile.value?.path ?? null,
      messages: earlier,
      activeNote: app?.workspace?.getActiveFile?.()?.path ?? null,
      note: this.host.anchor.value?.note ?? null,
      agent: this.host.agent.value,
      overrides: {
        providerId: this.host.activeProviderId.value,
        modelId: this.host.activeModelId.value,
        permissionMode: this.host.permissionMode.value,
        toolModes: this.host.toolModes.value,
      },
    }
  }

  /**
   * A turn for a message already in the chat — a draft sent on, or one an interceptor script
   * let through — with what the script said about the turn's tool calls, if anything.
   */
  async runTurnFor(bubble: ChatMessage, policy?: ToolPolicy): Promise<void> {
    const gen = this.host.generation
    this.host.errorPresentation.value = null
    this.host.error.value = null
    this.transcript.userMessageCount++
    this.host.wroteThisTurn = false
    this.host.turnPolicy.set(policy)

    this.acceptUserFileTriggerMessage(bubble)
    this.messageTurns.value++
    const started = this.host.holdTurnStart()
    try {
      this.transcript.rememberInternal(await this.modelMessage(bubble))
      const turn = this.host.runAgentLoop()
      started()
      await turn

      if (gen !== this.host.generation) return

      await this.host.save()

      await this.host.checkAnswer()
      await this.host.afterTurn()
    } finally {
      started()
      this.messageTurns.value--
      this.host.approvals.endTurnPolicy()
      await this.drainQueue()
    }
  }
}
