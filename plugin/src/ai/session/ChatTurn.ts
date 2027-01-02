import { type Ref, type ShallowRef, type ComputedRef, ref } from 'vue'
import { COMPACT_CONTEXT, pendingCompaction } from '../tools/CompactContextTool'
import { COMPACT_MARKER } from '../log/chatRecords'
import { compactionThreshold } from '../agents/compactionThreshold'
import type { TFile } from 'obsidian'
import { nanoid } from 'nanoid'
import { listenerRefusal } from '@/automations/listenerPermission'
import { type UiMessage, uiMessage, uiErrorMessage } from '@/i18n/streamBErrors'
import type { LocalAttention } from '@/agents/attention'
import { AbeleConfig } from '@/services/AbeleConfig'
import { t } from '@/i18n'
import type {
  ToolCallContent,
  ModelConfig,
  AgentTool,
  Message,
  AgentEvent,
  TextContent,
  ThinkingContent,
} from '../client'
import type { AgentDefinition, SessionOverrides } from '../agents/types'
import type { ReadGuard } from '../readGuard'
import type { ResultStore } from '../resultStore'
import type { ChatService } from '../ChatService'
import type { ChatSession, SessionKind } from '../ChatSession'
import type { ChatSummarizer } from '../ChatSummarizer'
import type { nodeScopeEntries } from '../nodeScope'
import type { PolicyDecision } from '../interceptor/policy'
import type { TurnPolicy } from '../interceptor/turnPolicy'
import { AgentLoop } from '../client/AgentLoop'
import { KeyAddressWaits, waitingServiceFor, type Destination } from '@/secrets/destinations'
import { DEFAULT_RETRY, retryPlan, providerErrorPresentation } from '../retry'
import type { ChatMessage } from '../types'
import { mobileBackground } from '../mobileBackground'
import { resolveChatEffort } from '../chatEffort'
import { chatPromptCacheKey } from '../client/promptCache'
import { type ApprovedCall, finishedCallFields, type ChatApprovals } from './ChatApprovals'
import { attachHostRunObservation, hostRunObservation } from '../tools/node/hostRunControls'
import type { ChatWakes } from './ChatWakes'
import type { ChatPersistence } from './ChatPersistence'
import type { ChatTranscript } from './ChatTranscript'

/** What a turn needs from its chat: the history to send, the tools, and who decides about a call. */
export interface TurnHost {
  /** Moves whenever the conversation is replaced: cleared, reopened. */
  readonly generation: number
  /** Set once the chat is torn down; nothing may be published after it. */
  readonly destroyed: boolean
  readonly error: Ref<string | null>
  readonly errorPresentation: ShallowRef<UiMessage | null>
  ensureModelHistory(interactive?: boolean): Promise<void>
  readonly attention: ShallowRef<LocalAttention>
  runAgentLoopOnce(
    unattended: boolean,
    onFirstAssistantTurn: (() => Promise<void>) | undefined,
    started: () => void
  ): Promise<void>
  readonly pendingToolCalls: Ref<ToolCallContent[]>
  readonly pendingQuestions: Ref<{
    questions: { question: string; options: string[] }[]
    currentIndex: number
    answers: string[]
    resolve: (answers: string[] | null) => void
  } | null>
  recordAttentionError(text: string): void
  /** The file this chat is saved in; null until its first save. */
  readonly currentChatFile: ShallowRef<TFile | null>
  markDirty(): void
  resolveModel(options?: { fallback?: boolean }): ModelConfig | null
  readonly agent: ComputedRef<AgentDefinition | null>
  getTools(): AgentTool[]
  waitForFolderAccess?(): Promise<void> | undefined
  readonly overrides: Ref<SessionOverrides>
  readonly readGuard: ReadGuard
  readonly results: ResultStore
  linkInternalMessages(newMsgs: Message[]): void
  readonly chatService: Pick<ChatService, 'getSystemPrompt' | 'getTurnContext'>
  /** The chat itself, for what is bound to the whole chat. */
  readonly chat: ChatSession
  /** Durable identity written into the file. */
  chatIdentity: string | undefined
  hiddenTool(name: string): AgentTool | undefined
  missingToolHint(name: string): string | undefined
  takeQueued(externalSignal?: AbortSignal): Promise<Message[]>
  readonly summarizer: ChatSummarizer
  readonly effectiveNodeScope: ReturnType<typeof nodeScopeEntries>
  refusalReason(toolName: string, args?: Record<string, unknown>): string
  needsApproval(toolName: string, args?: Record<string, unknown>, permissionKey?: string): boolean
  readonly kind: SessionKind
  policyFor(
    id: string,
    name: string,
    args: Record<string, unknown> | undefined,
    permissionKey?: string,
    destinationKey?: string
  ): Promise<PolicyDecision>
  readonly turnPolicy: TurnPolicy
  processAllPendingToolCalls(approved?: ApprovedCall): Promise<void>
  readonly approvals: Pick<ChatApprovals, 'showInterruptedCall' | 'widenScopeFor' | 'callIdUsed'>
  readonly wakes: Pick<ChatWakes, 'resumeDelegationWake' | 'delegationStopEpoch'>
  readonly persistence: Pick<ChatPersistence, 'persistTimer'>
}

/** A key that waits for its address is said in the person's language; the rest as the provider did. */
const presentTurnError = (error: string, waitingKey?: Destination): UiMessage | null =>
  waitingServiceFor(error, AbeleConfig.getInstance(), waitingKey)?.message ??
  providerErrorPresentation(error)

/**
 * One turn of the agent loop at a time: the request, what streams back, automatic retries and the
 * mark Stop leaves.
 *
 * It owns the running loop, its abort controller and the retry countdown.
 */
export class ChatTurn {
  agentLoop: AgentLoop | null = null
  turnAbortController: AbortController | null = null
  turnAborted = false
  /** Stop pressed during a streamed reply: its mark follows the partial text the loop keeps. */
  stopMarkPending = false
  /** An explicit flush after Stop waits for the loop's final history checkpoint. */
  stoppedLoopSettlement: { promise: Promise<void>; resolve: () => void } | null = null
  private unsubscribe: (() => void) | null = null
  private streamStartTime = 0
  /** The countdown to an automatic retry, for the chat to show; null when nothing is waiting. */
  readonly retrying = ref<{ attempt: number; of: number; secondsLeft: number } | null>(null)
  /** A retry countdown handing back to its loop is still the same unfinished turn. */
  readonly activeAgentTurns = ref(0)
  /**
   * Turns admitted but not streaming yet: attachments are being read or the history loaded.
   * Raised before the first await, so a message sent in that gap waits instead of overlapping.
   */
  readonly startingTurns = ref(0)
  private retryTimer: number | null = null
  private retryCancel: (() => void) | null = null
  autoRetryInProgress = false
  retryStoppedByMessage = false
  private retryHasOutput = false
  private requestRetryHandled = false
  /** When the latest agent loop started; only an answer written since then is checked. */
  turnStartedAt = 0
  lastModelId = ''
  readonly isStreaming = ref(false)
  readonly reconnecting = ref<'waiting' | 'connecting' | null>(null)
  readonly streamingContent = ref('')
  readonly streamingThinking = ref('')

  constructor(
    private readonly host: TurnHost,
    private readonly transcript: ChatTranscript
  ) {}

  /** Holds the chat busy until the returned release is called; calling it again does nothing. */
  holdTurnStart(): () => void {
    let held = true
    this.startingTurns.value++
    return () => {
      if (!held) return
      held = false
      this.startingTurns.value--
    }
  }

  /** Compaction retries stay at their own request boundary, never replaying a chat turn. */
  async retryCompaction(failure: string, attempt: number, signal: AbortSignal): Promise<boolean> {
    const generation = this.host.generation
    const settings = { ...DEFAULT_RETRY, ...(AbeleConfig.getInstance().ai.autoRetry ?? {}) }
    const plan = retryPlan(settings, failure, attempt)
    if (!plan || signal.aborted || this.host.destroyed || this.retryStoppedByMessage) return false
    console.debug('[Abele compact] retrying request', {
      attempt: attempt + 1,
      of: plan.of,
      failure,
    })
    const cancel = () => this.cancelAutoRetry()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const carryOn = await this.waitBeforeRetry(plan.waitMs, attempt + 1, plan.of)
      return (
        carryOn && !signal.aborted && !this.host.destroyed && generation === this.host.generation
      )
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }

  handleAgentEvent(event: AgentEvent): void {
    // Once anything arrived, repeating the whole loop could duplicate an answer or a write.
    if (
      event.type === 'tool_start' ||
      (event.type === 'stream_event' && !['error', 'done'].includes(event.event.type)) ||
      (event.type === 'message_end' &&
        event.message.role === 'assistant' &&
        event.message.content.length > 0)
    )
      this.retryHasOutput = true
    switch (event.type) {
      case 'reconnecting':
        this.reconnecting.value = event.state
        break
      case 'message_start':
        this.host.error.value = null
        this.host.errorPresentation.value = null
        this.streamingContent.value = ''
        this.streamingThinking.value = ''
        this.streamStartTime = 0
        break
      case 'stream_event': {
        const se = event.event
        if (se.type === 'text_delta') {
          if (!this.streamStartTime) this.streamStartTime = Date.now()
          this.streamingContent.value += se.delta
        } else if (se.type === 'thinking_delta') {
          this.streamingThinking.value += se.delta
        } else if (se.type === 'error') {
          this.host.errorPresentation.value = se.error
            ? presentTurnError(se.error, se.message?.waitingKey)
            : uiMessage('streamBError.545311af41')
          this.host.error.value = se.error || 'Unknown streaming error'
          console.error('[Abele AI]', se.error)
        }
        break
      }

      case 'message_end': {
        const msg = event.message
        if (msg.role === 'assistant') {
          const am = msg

          if (am.errorMessage) {
            this.host.errorPresentation.value = presentTurnError(am.errorMessage, am.waitingKey)
            this.host.error.value = am.errorMessage
            console.error('[Abele AI]', am.errorMessage)
          }

          /*
           * A failed turn that said nothing is an error to show, not a message to keep.
           *
           * The provider gave no answer, so appending its empty shell put a blank bubble at
           * the end of the chat — and the loop kept it in the history too, which made "retry"
           * send the conversation *plus* an empty assistant turn. Providers refuse that.
           * The loop now leaves it out of the history; this leaves it out of the chat.
           *
           * One cut off after it had begun stays with what it said, marked as cut off. Its
           * unfinished tool calls ran nothing and are left out. How the model is told of it:
           * `withoutUnansweredFailures`.
           */
          const textParts = am.content.filter((c): c is TextContent => c.type === 'text')
          const cutOff = am.stopReason === 'error'
          if (cutOff && !textParts.some((part) => part.text.trim())) {
            this.streamingContent.value = ''
            this.streamingThinking.value = ''
            this.streamStartTime = 0
            break
          }

          const thinkingParts = am.content.filter(
            (c): c is ThinkingContent => c.type === 'thinking'
          )

          // A reply can end within the millisecond it began: it has no speed then.
          const elapsed = this.streamStartTime ? Date.now() - this.streamStartTime : 0
          const chatMsg: ChatMessage = {
            id: nanoid(),
            role: 'assistant',
            content: textParts.map((translationItem) => translationItem.text).join(''),
            incompleteReply:
              am.stopReason === 'error' || am.stopReason === 'aborted' || am.stopReason === 'length'
                ? true
                : undefined,
            thinking: thinkingParts.length
              ? thinkingParts.map((translationItem) => translationItem.thinking).join('')
              : undefined,
            usage: am.usage
              ? {
                  input: am.usage.input,
                  output: am.usage.output,
                  cacheRead: am.usage.cacheRead,
                  cacheWrite: am.usage.cacheWrite,
                  total: am.usage.totalTokens,
                  speed:
                    elapsed > 0 && am.usage.output
                      ? Math.round((am.usage.output / elapsed) * 1000)
                      : undefined,
                }
              : undefined,
            timestamp: Date.now(),
          }
          this.transcript.appendChatMessage(chatMsg)
          if (cutOff) {
            this.transcript.rememberInternal({
              ...am,
              content: textParts,
              chatMessageId: chatMsg.id,
            })
            this.transcript.appendChatMessage({
              id: nanoid(),
              role: 'system',
              content: t('streamB.replyCutOffByAnError.e5a9d3'),
              timestamp: Date.now(),
            })
            this.host.markDirty()
          }
          this.transcript.updateVisibleMessages()
          this.streamingContent.value = ''
          this.streamingThinking.value = ''
          this.streamStartTime = 0
        } else if (msg.role === 'toolResult') {
          if (msg.isError && !msg.interruption) {
            const chatMsg: ChatMessage = {
              id: nanoid(),
              role: 'tool-result',
              content: msg.content.map((c) => c.text).join(''),
              toolName: msg.toolName,
              toolStatus: 'rejected',
              timestamp: Date.now(),
            }
            this.transcript.appendChatMessage(chatMsg)
            this.transcript.updateVisibleMessages()
          }
        }
        break
      }

      case 'tool_interrupted': {
        this.host.approvals.showInterruptedCall(event.call, event.interruption)
        break
      }

      case 'tool_start': {
        const chatMsg: ChatMessage = {
          id: nanoid(),
          role: 'tool-call',
          content: `Calling ${event.toolName}`,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          toolParams: event.args,
          // tool_start follows the permission check; running is not a request for approval.
          toolStatus: 'approved',
          timestamp: Date.now(),
        }
        this.transcript.appendChatMessage(chatMsg)
        this.transcript.updateVisibleMessages()
        break
      }

      case 'tool_end': {
        this.transcript.updateChatMessage(
          (m) => m.role === 'tool-call' && m.toolCallId === event.toolCallId,
          (m) => {
            const row = { ...m, ...finishedCallFields(event.toolName, event.result, event.isError) }
            const observation = hostRunObservation(m)
            const run = (
              event.result.details as
                | {
                    hostRun?: Pick<import('@abele/node-protocol').HostRun, 'state' | 'exit_code'>
                  }
                | undefined
            )?.hostRun
            if (row.hostOperation?.kind === 'run' && run && run.state !== 'running')
              row.hostOperation = {
                ...row.hostOperation,
                terminal: {
                  state: run.state,
                  exitCode: run.exit_code,
                  finishedAt: observation?.finishedAt ?? Date.now(),
                },
              }
            if (observation) attachHostRunObservation(row, observation)
            return row
          }
        )
        break
      }
    }
  }

  /**
   * A turn, tried again by itself when the failure was the sort that passes on its own.
   *
   * Empty transport failures get two retries by default. Other retries are opt-in.
   * What it repeats is decided by `isTransient`: a rate limit or a
   * dropped connection is worth another go, a rejected key is not — that would be the same
   * refusal five times over with a growing wait between them.
   */
  async runAgentLoop(
    unattended = false,
    onFirstAssistantTurn?: () => Promise<void>
  ): Promise<void> {
    const stopEpoch = this.host.wakes.delegationStopEpoch
    const started = this.holdTurnStart()
    try {
      await this.host.ensureModelHistory()
    } catch (error) {
      started()
      throw error
    }
    if (stopEpoch !== this.host.wakes.delegationStopEpoch || this.host.destroyed) {
      started()
      return
    }
    this.turnStartedAt = Date.now()
    this.activeAgentTurns.value++
    const endBackgroundTurn = mobileBackground.beginTurn()
    const interruptedTools = Object.entries(this.host.attention.value.tools ?? {})
      .filter(([, phase]) => phase === 'interrupted')
      .map(([id]) => id)
    const generation = this.host.generation
    this.turnAborted = false
    const question = this.host.attention.value.question
    if (question?.status === 'interrupted') {
      // An explicit new turn ends a lost questionnaire; there is no old resolver to answer.
      this.host.attention.value = {
        ...this.host.attention.value,
        question: { ...question, status: 'cancelled' },
        resolved: [...new Set([...(this.host.attention.value.resolved ?? []), question.id])],
      }
    }
    try {
      const settings = { ...DEFAULT_RETRY, ...(AbeleConfig.getInstance().ai.autoRetry ?? {}) }
      this.retryStoppedByMessage = false
      for (let attempt = 0; ; attempt++) {
        this.retryHasOutput = false
        this.requestRetryHandled = false
        this.autoRetryInProgress = attempt > 0
        await this.host.runAgentLoopOnce(unattended, onFirstAssistantTurn, started)
        this.autoRetryInProgress = false

        const failure = this.host.error.value
        if (
          interruptedTools.length &&
          !failure &&
          !this.turnAborted &&
          !this.host.destroyed &&
          generation === this.host.generation &&
          !this.host.pendingToolCalls.value.length &&
          !this.host.pendingQuestions.value
        ) {
          this.host.attention.value = {
            ...this.host.attention.value,
            tools: {
              ...this.host.attention.value.tools,
              ...Object.fromEntries(interruptedTools.map((id) => [id, 'done' as const])),
            },
            resolved: [
              ...new Set([...(this.host.attention.value.resolved ?? []), ...interruptedTools]),
            ],
          }
        }
        const plan = failure ? retryPlan(settings, failure, attempt) : null
        if (!plan || this.retryStoppedByMessage) return
        // The reader is in charge: a pending tool call or a stopped turn is not retried behind
        // their back.
        if (
          this.host.pendingToolCalls.value.length ||
          this.retryHasOutput ||
          this.requestRetryHandled ||
          this.turnAborted ||
          this.host.destroyed ||
          generation !== this.host.generation
        )
          return

        console.debug('[Abele AI] retrying request', {
          attempt: attempt + 1,
          of: plan.of,
          failure,
        })

        const carryOn = await this.waitBeforeRetry(plan.waitMs, attempt + 1, plan.of)
        if (
          !carryOn ||
          this.turnAborted ||
          this.host.destroyed ||
          generation !== this.host.generation
        )
          return
      }
    } finally {
      started()
      this.autoRetryInProgress = false
      this.activeAgentTurns.value--
      endBackgroundTurn()
      if (this.host.error.value && !this.host.destroyed && !this.turnAborted)
        this.host.recordAttentionError(this.host.error.value)
    }
  }

  /** Counts down out loud, so a chat that looks stuck says what it is waiting for. */
  private waitBeforeRetry(ms: number, attempt: number, of: number): Promise<boolean> {
    return new Promise((resolve) => {
      const deadline = Date.now() + ms
      if (ms <= 0) {
        this.retrying.value = { attempt, of, secondsLeft: 0 }
        this.retryCancel = () => {
          if (this.retryTimer !== null) window.clearTimeout(this.retryTimer)
          this.retryTimer = null
          this.retryCancel = null
          this.retrying.value = null
          resolve(false)
        }
        this.retryTimer = window.setTimeout(() => {
          this.retryTimer = null
          this.retryCancel = null
          this.retrying.value = null
          resolve(true)
        }, 0)
        return
      }
      let left = Math.ceil(ms / 1000)
      this.retrying.value = { attempt, of, secondsLeft: left }

      const finish = (carryOn: boolean) => {
        if (this.retryTimer !== null) window.clearTimeout(this.retryTimer)
        this.retryTimer = null
        this.retryCancel = null
        this.retrying.value = null
        resolve(carryOn)
      }

      const tick = () => {
        const remaining = Math.max(0, deadline - Date.now())
        left = Math.ceil(remaining / 1000)
        if (remaining <= 0) return finish(true)
        this.retrying.value = { attempt, of, secondsLeft: left }
        this.retryTimer = window.setTimeout(tick, Math.min(1000, remaining))
      }

      this.retryCancel = () => finish(false)
      this.retryTimer = window.setTimeout(tick, Math.min(1000, ms))
    })
  }

  /** Stops a countdown: the reader asked for something else, or gave up on it. */
  cancelAutoRetry(): void {
    this.retryCancel?.()
  }

  async runAgentLoopOnce(
    unattended: boolean,
    onFirstAssistantTurn: (() => Promise<void>) | undefined,
    started: () => void
  ): Promise<void> {
    const controller = new AbortController()
    this.turnAbortController = controller
    this.turnAborted = false
    this.host.wakes.resumeDelegationWake()
    const generation = this.host.generation
    this.isStreaming.value = true
    started()
    this.streamingContent.value = ''
    this.streamingThinking.value = ''
    this.host.errorPresentation.value = null
    this.host.error.value = null
    // Give a new conversation a durable reference during a long first request. Fast turns
    // still use their ordinary single save; later transitions use the small local index.
    if (!this.host.currentChatFile.value && this.transcript.allChatMessages.length)
      this.host.markDirty()

    try {
      const folderAccess = this.host.waitForFolderAccess?.()
      if (folderAccess !== undefined) {
        await folderAccess
        if (controller.signal.aborted || this.host.destroyed || generation !== this.host.generation)
          return
      }
      const model = this.host.resolveModel()
      if (!model) {
        this.host.errorPresentation.value = this.host.agent.value
          ? uiMessage('streamBError.338214ff83', { v0: this.host.agent.value.name })
          : uiMessage('streamBError.a07cc0a057')
        this.host.error.value = this.host.agent.value
          ? `Agent "${this.host.agent.value.name}" has no usable model configured`
          : 'No agent is configured'
        return
      }
      let compactionUnavailable = false
      const getTools = () => {
        const tools = this.host.getTools()
        return compactionUnavailable ? tools.filter((tool) => tool.name !== COMPACT_CONTEXT) : tools
      }
      const tools = getTools()
      const reasoningEffort = resolveChatEffort(model, this.host.overrides.value.reasoningEffort)

      // Show model indicator when model changes between messages
      if (this.lastModelId && this.lastModelId !== model.id) {
        const sysMsg: ChatMessage = {
          id: nanoid(),
          role: 'system',
          content: model.name || model.id,
          timestamp: Date.now(),
        }
        this.transcript.appendChatMessage(sysMsg)
        this.transcript.updateVisibleMessages()
      }
      this.lastModelId = model.id

      // Whatever the last turn read is in the history now, or went with a turn that was stopped.
      this.host.readGuard.settle()
      this.host.results.settle()
      this.agentLoop = new AgentLoop()
      this.unsubscribe = this.agentLoop.subscribe((event) => {
        if (!this.host.destroyed && generation === this.host.generation)
          this.handleAgentEvent(event)
      })

      const toSend = this.transcript.getMessagesForModel()
      let committed = toSend.length
      let lastEmergencyTokens = -Infinity
      const checkpoint = (messages: Message[]) => {
        const added = messages.slice(committed)
        this.host.linkInternalMessages(added)
        this.transcript.rememberInternal(...added)
        committed = messages.length
      }
      const systemPrompt = await this.host.chatService.getSystemPrompt(this.host.chat)
      this.host.chatIdentity ??= crypto.randomUUID()
      const promptCacheKey = chatPromptCacheKey(this.host.chatIdentity)
      const result = await this.agentLoop.run({
        model,
        systemPrompt,
        tools,
        getTools,
        hiddenTool: (name) => this.host.hiddenTool(name),
        callIdUsed: (id) => this.host.approvals.callIdUsed(id),
        missingTool: (name) => this.host.missingToolHint(name),
        messages: toSend,
        onFirstAssistantTurn,
        onHistory: (messages) => {
          if (this.host.destroyed || generation !== this.host.generation) return
          checkpoint(messages)
          this.host.markDirty()
        },
        retryRequest: async (failure, attempt) => {
          // AgentLoop owns the request boundary; never restart the whole turn afterwards.
          this.requestRetryHandled = true
          const settings = { ...DEFAULT_RETRY, ...(AbeleConfig.getInstance().ai.autoRetry ?? {}) }
          const plan = retryPlan(settings, failure, attempt)
          if (
            !plan ||
            this.retryStoppedByMessage ||
            controller.signal.aborted ||
            this.turnAborted ||
            this.host.destroyed ||
            generation !== this.host.generation ||
            this.host.pendingToolCalls.value.length
          )
            return false
          console.debug('[Abele AI] retrying request', {
            attempt: attempt + 1,
            of: plan.of,
            failure,
          })
          const carryOn = await this.waitBeforeRetry(plan.waitMs, attempt + 1, plan.of)
          if (carryOn) this.autoRetryInProgress = true
          return (
            carryOn &&
            !this.retryStoppedByMessage &&
            !controller.signal.aborted &&
            !this.turnAborted &&
            !this.host.destroyed &&
            generation === this.host.generation
          )
        },
        streamOptions: {
          promptCacheKey,
          reasoningEffort,
          signal: controller.signal,
        },
        beforeIteration: () => this.host.takeQueued(controller.signal),
        prepareMessages: async (messages) => {
          if (
            this.host.destroyed ||
            generation !== this.host.generation ||
            controller.signal.aborted
          )
            return messages
          // The loop has completed all calls and their injected messages. Publish them
          // before summarizing, not only when the entire agent turn eventually ends.
          checkpoint(messages)
          try {
            const options = { atIterationBoundary: true, systemPrompt, signal: controller.signal }
            const proactive = getTools().some((tool) => tool.name === COMPACT_CONTEXT)
            const project = () => {
              const projected = this.transcript.getMessagesForModel()
              return proactive
                ? projected
                : projected.filter(
                    (message) => message.role !== 'system' || message.compactionNotice === undefined
                  )
            }
            const request =
              !compactionUnavailable && this.host.kind === 'chat'
                ? pendingCompaction(project())
                : undefined
            if (!compactionUnavailable && !proactive && !request)
              await this.host.summarizer.autoCompactIfNeeded(options)
            const context = project()
            const previous = context.findLast((m) => m.role === 'system' && m.contextSnapshot)
            const current = await this.host.chatService.getTurnContext(this.host.chat)
            if (
              this.host.destroyed ||
              generation !== this.host.generation ||
              controller.signal.aborted
            )
              return context
            const content =
              current ||
              (previous
                ? 'Current context snapshot (supersedes earlier context snapshots):\n\nNo current agent memory or anchored context.'
                : '')
            const appendSystem = (record: Message) => {
              messages.push(record)
              checkpoint(messages)
              this.host.markDirty()
            }
            const withSnapshot = (projected: Message[]) => {
              const snapshot = projected.findLast(
                (message) => message.role === 'system' && message.contextSnapshot
              )
              if (
                content &&
                content !== snapshot?.content &&
                !controller.signal.aborted &&
                !this.host.destroyed &&
                generation === this.host.generation
              ) {
                console.debug('[Abele chat] context snapshot updated', {
                  nodeScopes: this.host.effectiveNodeScope.length,
                })
                const record: Message = {
                  role: 'system',
                  contextSnapshot: true,
                  content,
                  timestamp: Date.now(),
                  chatMessageId: this.transcript.messages.value.at(-1)?.id,
                }
                appendSystem(record)
                projected.push(record)
              }
              return projected
            }
            withSnapshot(context)
            if (!proactive && !request) return context
            if (this.host.pendingToolCalls.value.length) return context
            const { tokens, fallbackTokens, window } = await this.host.summarizer.measureContext(
              { ...options, deferOversizedPrefix: true },
              context
            )
            if (
              controller.signal.aborted ||
              this.host.destroyed ||
              generation !== this.host.generation
            )
              return context
            const lastOutcome = context.findLastIndex(
              (message) => message.role === 'system' && message.compactionOutcome !== undefined
            )
            const previousOutcome = context[lastOutcome]
            if (request) {
              const throttled =
                lastOutcome >= 0 &&
                lastOutcome > this.host.summarizer.latestOwner(context) &&
                previousOutcome?.role === 'system' &&
                tokens < (previousOutcome.compactionOutcome?.tokens ?? 0) + 50_000
              const outcome = throttled
                ? { status: 'insufficient-history' }
                : await this.host.summarizer.compactRequested(
                    request.keep,
                    controller.signal,
                    tokens,
                    (after) => {
                      withSnapshot(project())
                      appendSystem({
                        role: 'system',
                        compactionOutcome: { callId: request.id, tokens: after },
                        content: `Context compacted from approximately ${tokens} to ${after} tokens. Continue your task.`,
                        timestamp: Date.now(),
                        chatMessageId: this.transcript.messages.value.at(-1)?.id,
                      })
                    }
                  )
              if (
                controller.signal.aborted ||
                this.host.destroyed ||
                generation !== this.host.generation
              )
                return context
              if (outcome.status === 'success' || outcome.status === 'cancelled') return project()
              appendSystem({
                role: 'system',
                compactionOutcome: {
                  callId: request.id,
                  tokens: throttled
                    ? (previousOutcome.compactionOutcome?.tokens ?? tokens)
                    : tokens,
                },
                content:
                  outcome.status === 'insufficient-history'
                    ? 'There is no older completed work to compact. Continue working.'
                    : 'Compaction failed. Your previous context is unchanged. Continue working.',
                timestamp: Date.now(),
                chatMessageId: this.transcript.messages.value.at(-1)?.id,
              })
              if (!throttled) return project()
            }
            if (window && fallbackTokens >= window * 0.9) {
              const marker = context.find(
                (message) => message.role === 'system' && message.content.startsWith(COMPACT_MARKER)
              )
              await this.host.summarizer.autoCompactIfNeeded({
                ...options,
                tokens: fallbackTokens,
                reportFailure: !proactive,
              })
              const projected = project()
              const currentMarker = projected.find(
                (message) => message.role === 'system' && message.content.startsWith(COMPACT_MARKER)
              )
              if (currentMarker && currentMarker.chatMessageId !== marker?.chatMessageId)
                return withSnapshot(projected)
              if (
                proactive &&
                !request &&
                fallbackTokens >= window * 0.95 &&
                fallbackTokens >= lastEmergencyTokens + 50_000 &&
                !controller.signal.aborted &&
                !this.host.destroyed &&
                generation === this.host.generation
              ) {
                const outcome = await this.host.summarizer.compactRequested(
                  'Preserve the current task, decisions, completed work and next steps.',
                  controller.signal,
                  tokens,
                  () => {
                    withSnapshot(project())
                  }
                )
                if (outcome.status !== 'insufficient-history') lastEmergencyTokens = fallbackTokens
                if (outcome.status === 'success' || outcome.status === 'cancelled') return project()
              }
            }
            if (!proactive) return project()
            const threshold = compactionThreshold(this.host.agent.value?.compactAtTokens, window)
            const priorTokens =
              tokens >= threshold
                ? await this.host.summarizer.noticeBaseline(context, options)
                : undefined
            if (
              tokens >= threshold &&
              (priorTokens === undefined ||
                priorTokens < threshold ||
                tokens >= priorTokens + 50_000) &&
              !controller.signal.aborted &&
              !this.host.destroyed &&
              generation === this.host.generation
            ) {
              appendSystem({
                role: 'system',
                compactionNotice: tokens,
                content: `Your context is approximately ${tokens}${window ? ` of ${window}` : ''} tokens full. Before compacting, if you have a place where you normally keep working notes, update it now with what is done, what is running, what comes next, and important decisions. Then call compact_context with one line describing what to preserve. After compaction, continue working on the current task without waiting for the user. Do not stop just because you received this notice.`,
                timestamp: Date.now(),
                chatMessageId: this.transcript.messages.value.at(-1)?.id,
              })
            }
            return project()
          } catch (error) {
            controller.signal.throwIfAborted()
            if (this.host.destroyed || generation !== this.host.generation) return messages
            console.warn('[Abele] could not prepare context compaction', error)
            compactionUnavailable = true
            return this.transcript
              .getMessagesForModel()
              .filter(
                (message) => message.role !== 'system' || message.compactionNotice === undefined
              )
          }
        },
        beforeToolCall: async (toolName, _id, args, permissionKey, destinationKey) => {
          // Refused before anyone is asked: approving a write that cannot run wastes a click.
          const refused = await this.host.readGuard.check(toolName, args)
          if (refused) return { block: true, reason: refused }
          if (unattended && toolName === 'rename_chat') {
            return { block: true, reason: this.host.refusalReason(toolName, args) }
          }
          if (!this.host.needsApproval(toolName, args, permissionKey)) return

          // A run has nobody to ask, so a tool that would need approval is refused with a
          // reason the agent can read and work around, rather than hanging forever.
          if (this.host.kind === 'run') {
            return { block: true, reason: this.host.refusalReason(toolName, args) }
          }
          const listenerError = listenerRefusal(this.host.chat, toolName, args)
          if (listenerError) return { block: true, reason: listenerError }
          const decided = await this.host.policyFor(
            _id,
            toolName,
            args,
            permissionKey,
            destinationKey
          )
          // Stopped while the script decided: ask, which a stopped turn never gets to.
          if (!this.host.turnPolicy.active) return { pause: true }
          if (decided.kind === 'deny') return { block: true, reason: decided.reason }
          if (decided.kind === 'approve') {
            this.host.approvals.widenScopeFor(toolName, args)
            return
          }
          return { pause: true }
        },
      })

      if (this.host.destroyed || generation !== this.host.generation) return
      // Requests may have used compacted context; the loop result remains the full history.
      checkpoint(result.messages)

      if (result.pausedAt?.length) {
        this.host.pendingToolCalls.value = result.pausedAt.map((tc) => ({
          ...tc,
          permissionKey:
            tc.permissionKey ?? tools.find((tool) => tool.name === tc.name)?.permissionKey,
          destinationKey:
            tc.destinationKey ?? tools.find((tool) => tool.name === tc.name)?.destinationKey,
        }))
        await this.host.processAllPendingToolCalls()
      }
    } catch (err: unknown) {
      if (controller.signal.aborted || this.host.destroyed || generation !== this.host.generation)
        return
      if (err instanceof DOMException && err.name === 'AbortError') return
      const errObj = err instanceof Error ? err : new Error(String(err))
      if (errObj.name === 'AbortError') return
      this.host.errorPresentation.value = errObj.message
        ? (presentTurnError(
            errObj.message,
            errObj instanceof KeyAddressWaits ? errObj.destination : undefined
          ) ?? uiErrorMessage(errObj))
        : uiMessage('streamBError.0f56130f3d')
      this.host.error.value = errObj.message || 'An unknown error occurred'
      console.error('[Abele AI]', err)
    } finally {
      if (this.turnAbortController === controller) this.turnAbortController = null
      this.reconnecting.value = null
      this.isStreaming.value = false
      // The caller commits the completed turn. Do not leave a second delayed write behind
      // or retry a failed write within the same turn merely because this timer was pending.
      if (this.host.persistence.persistTimer !== null) {
        window.clearTimeout(this.host.persistence.persistTimer)
        this.host.persistence.persistTimer = null
      }
      this.unsubscribe?.()
      this.unsubscribe = null
      this.agentLoop = null
      if (this.stopMarkPending) {
        this.stopMarkPending = false
        // A tab reused for another chat must not show the stop of the one it replaced.
        if (!this.host.destroyed && generation === this.host.generation) this.appendStopMark()
      }
      const settlement = this.stoppedLoopSettlement
      this.stoppedLoopSettlement = null
      settlement?.resolve()
    }
  }

  appendStopMark() {
    this.transcript.appendChatMessage({
      id: nanoid(),
      role: 'system',
      content: t('streamB.stoppedByYou'),
      timestamp: Date.now(),
    })
    this.transcript.updateVisibleMessages()
    this.host.markDirty()
  }
}
