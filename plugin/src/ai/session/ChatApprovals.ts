import { toolWebPages } from '../toolWebPage'
import { COMPACT_CONTEXT } from '../tools/CompactContextTool'
import {
  type WritableComputedRef,
  type ComputedRef,
  type ShallowRef,
  type Ref,
  shallowRef,
  ref,
} from 'vue'
import { Notice, TFile } from 'obsidian'
import { nanoid } from 'nanoid'
import type { MapBlock } from '@/helpers/mapConfig'
import type { LocalAttention } from '@/agents/attention'
import { listenerRefusal, resolveListenerScript } from '@/automations/listenerPermission'
import { AbeleConfig } from '@/services/AbeleConfig'
import { ScriptService } from '@/scripting/ScriptService'
import { t } from '@/i18n'
import { presentUiError, UiError, uiMessage } from '@/i18n/streamBErrors'
import { nodeCommandIdentity } from '@/node/commandIdentity'
import { GlobalStore } from '@/stores/GlobalStore'
import type { AgentToolResult, ToolCallContent, AgentTool } from '../client'
import type { ToolContext } from '../toolContext'
import {
  WRITE_TOOLS,
  type PermissionMode,
  type ToolMode,
  type QueuedMessage,
  type ChatDraft,
  type ChatMessage,
} from '../types'
import { ORDINARY_SCOPED_TOOLS, ordinaryNeedsApproval } from '../ordinaryToolPolicy'
import type { ScopeResolver } from '../ScopeResolver'
import type { SessionKind, ChatSession } from '../ChatSession'
import type { AgentDefinition } from '../agents/types'
import type { PolicyDecision } from '../interceptor/policy'
import { TurnPolicy } from '../interceptor/turnPolicy'
import { skillNeedsApproval } from '../tools/SkillTool'
import { fetchKeyParams, needsSecretApproval } from '../tools/secretUtils'
import { pendingMcpToolRefusal } from '../mcp/permissions'
import { type ToolInterruption, interruptedToolResult } from '../client/toolInterruption'
import { abortable } from '../client/abortable'
import { failedToolResult } from '../client/AgentLoop'
import type { ReplyProposal } from '../replyAnnotations'
import { nodeAccessRefusalOf } from '../tools/node/accessRefusal'
import { HOST_APPROVAL_KEY } from '../tools/node/hostApproval'
import { composerText } from '../replyLinks'
import { callStarted, claimCall } from '../startedCalls'
import type { ChatAttentionState } from './ChatAttentionState'
import type { ChatTranscript } from './ChatTranscript'
import type { ChatToolset, ToolWriteDetails } from './ChatToolset'

/** What a map tool hands back beside its text, for the chat to draw. */
interface ToolMapDetails {
  map?: MapBlock
}

function savedImagePath(result: AgentToolResult, isError: boolean): string | undefined {
  const path = (result.details as { imagePath?: unknown } | undefined)?.imagePath
  return !isError && typeof path === 'string' ? path : undefined
}

function backgroundOutputReference(toolName: string, result: AgentToolResult): unknown {
  return toolName === 'manage_background_tasks'
    ? (result.details as { backgroundOutputReference?: unknown } | undefined)
        ?.backgroundOutputReference
    : undefined
}

/** What a finished call leaves on its bubble, whether the loop ran it or the person approved it. */
export function finishedCallFields(
  toolName: string,
  result: AgentToolResult,
  isError: boolean
): Partial<ChatMessage> {
  const outputReference = backgroundOutputReference(toolName, result)
  const diff = (result.details as ToolWriteDetails)?.diff
  return {
    toolResult: outputReference
      ? JSON.stringify(outputReference)
      : result.content?.map((c) => c.text).join('') || '',
    nodeCommandRun: nodeCommandIdentity(toolName, result),
    toolExecution: undefined,
    toolWebPage: isError ? undefined : toolWebPages.get(result),
    toolImagePath: savedImagePath(result, isError),
    toolDiff: diff ? { old: diff.old, new: diff.new } : undefined,
    toolMap: (result.details as ToolMapDetails)?.map,
    replyProposal: (result.details as { replyProposal?: ReplyProposal })?.replyProposal,
    nodeAccessRefusal: isError ? nodeAccessRefusalOf(result.details) : undefined,
    toolStatus: isError ? 'rejected' : 'approved',
  }
}

/** The call at the head of the pending queue that the reader has just let through by hand. */
export interface ApprovedCall {
  listenerRevision?: string
  listenerPath?: string
  /** Approval belongs to this immutable request, never a later queue head. */
  id: string
  args: Record<string, unknown>
  downloadKeyConsent?: ToolContext['downloadKeyConsent']
}

const copyToolArgs = (args: Record<string, unknown>): Record<string, unknown> =>
  JSON.parse(JSON.stringify(args)) as Record<string, unknown>
const copyPendingCall = (call: ToolCallContent): ToolCallContent => ({
  ...call,
  arguments: copyToolArgs(call.arguments),
})

const EDIT_TOOLS = WRITE_TOOLS
const SCOPED_TOOLS = ORDINARY_SCOPED_TOOLS

/** What deciding on and running a paused call needs from the chat. */
export interface ApprovalsHost {
  readonly permissionMode: WritableComputedRef<PermissionMode>
  /** The notes this chat may touch. */
  readonly scopeResolver: ScopeResolver
  letterAuthority(args?: Record<string, unknown>): string[]
  readonly kind: SessionKind
  readonly automaticTurn: boolean
  readonly toolModes: WritableComputedRef<Record<string, ToolMode>>
  getToolMode(toolName: string, toolCallId?: string): ToolMode
  readonly agent: ComputedRef<AgentDefinition | null>
  readonly skillCeiling: ReadonlySet<string> | undefined
  /** The chat itself, for what is bound to the whole chat. */
  readonly chat: ChatSession
  markDirty(): void
  needsApproval(toolName: string, args?: Record<string, unknown>, permissionKey?: string): boolean
  /** Moves whenever the conversation is replaced: cleared, reopened. */
  readonly generation: number
  policyFor(
    id: string,
    name: string,
    args: Record<string, unknown> | undefined,
    permissionKey?: string,
    destinationKey?: string
  ): Promise<PolicyDecision>
  readonly attention: ShallowRef<LocalAttention>
  save(): Promise<void>
  readonly persistFailed: boolean
  /** Why the conversation is not saved, for as long as it is not. */
  readonly unsaved: ShallowRef<{ reason: string; copy?: string } | null>
  /** Durable identity written into the file. */
  chatIdentity: string | undefined
  /** The file this chat is saved in; null until its first save. */
  readonly currentChatFile: ShallowRef<TFile | null>
  readonly committedAttention: LocalAttention
  runAgentLoop(unattended?: boolean, onFirstAssistantTurn?: () => Promise<void>): Promise<void>
  getTools(): AgentTool[]
  hiddenTool(name: string): AgentTool | undefined
  wrapToolsForSession(tools: AgentTool[]): AgentTool[]
  missingToolHint(name: string): string | undefined
  ensureModelHistory(interactive?: boolean): Promise<void>
  readonly isStreaming: Ref<boolean>
  readonly isCompacting: Ref<boolean>
  /** Set once the chat is torn down; nothing may be published after it. */
  readonly destroyed: boolean
  readonly ownToolModes: ComputedRef<Record<string, ToolMode>>
  pendingListenerMarker(): string | undefined
  processAllPendingToolCalls(approved?: ApprovedCall): Promise<void>
  completeListenerTurn(taskWakeId: string): Promise<void>
  checkAnswer(): Promise<void>
  drainQueue(): Promise<void>
  /** Holds the chat busy until the returned release is called; calling it again does nothing. */
  holdTurnStart(): () => void
  takeQueuedMessages(): QueuedMessage[]
  readonly draft: Ref<ChatDraft>
  abort(): void
  readonly toolset: Pick<ChatToolset, 'bookAnchored' | 'lastOffer'>
  readonly attentionState: Pick<ChatAttentionState, 'ownStarts' | 'answeredCalls'>
}

/**
 * The queue of tool calls a paused turn left behind: whether each may run, running it, and
 * recording what came of it.
 *
 * It owns the queue, the interceptor's say about the turn, and the controller that stops the
 * call running now.
 */
export class ChatApprovals {
  toolAbortController: AbortController | null = null
  /** What an interceptor script said about the tool calls of the turn running now. */
  readonly turnPolicy = new TurnPolicy()
  readonly listenerReview = shallowRef<{
    call: string
    path: string
    revision?: string
    changed: boolean
  }>()
  readonly pendingToolCalls = ref<ToolCallContent[]>([])
  readonly isExecutingTool = ref(false)
  /** The call at the head of the queue that was allowed or refused and could not go on. */
  readonly approvalFailure = shallowRef<{ call: string; reason: string } | null>(null)

  constructor(
    private readonly host: ApprovalsHost,
    private readonly transcript: ChatTranscript
  ) {}

  /**
   * Why a run refused a tool, phrased so the agent can act on it.
   *
   * The distinction matters: out of scope is about *this* file, while a permission mode is
   * about the whole run. Told apart, an agent can retry with a different path in the first
   * case and stop asking in the second.
   */
  refusalReason(toolName: string, args?: Record<string, unknown>): string {
    const denied = this.outOfScopePath(toolName, args)
    if (denied) {
      return `Access denied: ${denied} is not in this run's workspace scope`
    }

    if (EDIT_TOOLS.includes(toolName)) {
      return `Write operations are not permitted in this run (permission mode: ${this.host.permissionMode.value})`
    }

    return `${toolName} needs approval, which a delegated run cannot ask for`
  }

  /** The path a call reads or changes, when the session's scope does not cover it. */
  private outOfScopePath(toolName: string, args?: Record<string, unknown>): string | null {
    if (!args || !SCOPED_TOOLS.includes(toolName)) return null
    const path = (args.path || args.from) as string
    return path && !this.host.scopeResolver.isInScope(path) ? path : null
  }

  needsApproval(toolName: string, args?: Record<string, unknown>, permissionKey?: string): boolean {
    if (permissionKey === HOST_APPROVAL_KEY || toolName === COMPACT_CONTEXT) return false
    if (toolName === 'send_message_to_chat' && this.host.letterAuthority(args).length) return true
    return ordinaryNeedsApproval(
      {
        interactive: this.host.kind !== 'run' && !this.host.automaticTurn,
        permissionMode: this.host.permissionMode.value,
        toolModes: this.host.toolModes.value,
        getToolMode: (name) => this.host.getToolMode(name),
        outOfScopePath: (name, params) => this.outOfScopePath(name, params),
        bookAnchored: this.host.toolset.bookAnchored(),
        skillNeedsApproval: (name) =>
          skillNeedsApproval(
            name,
            this.host.agent.value,
            this.host.scopeResolver,
            this.host.skillCeiling
          ),
      },
      toolName,
      fetchKeyParams(toolName, args, this.host.chat),
      permissionKey
    )
  }

  /**
   * Whether a call by this id was already made here. Its approval, its result and the record
   * that it has run are all kept by id, so a second call must never answer to the first one's.
   */
  callIdUsed(id: string): boolean {
    // Calls of an archive not loaded cannot be looked up, and a fresh id costs nothing.
    if (this.transcript.displayPages?.remaining) return true
    const { tools, resolved } = this.host.attention.value
    return (
      !!tools?.[id] ||
      !!resolved?.includes(id) ||
      this.transcript.allChatMessages.some((message) => message.toolCallId === id) ||
      this.transcript.allInternalMessages.some((message) =>
        message.role === 'toolResult'
          ? message.toolCallId === id
          : message.role === 'assistant' &&
            // Older logs hold a reply as plain text.
            Array.isArray(message.content) &&
            message.content.some((part) => part.type === 'toolCall' && part.id === id)
      )
    )
  }

  /**
   * Works down the queue of calls a paused turn left behind, stopping at the first that has
   * to be asked about.
   *
   * The chat stays marked as working for the whole run of them, and every one of them gets a
   * controller the stop button can reach. Only the call approved by hand used to be marked:
   * a model asks for several at a time, so under "allow all" everything behind the first one
   * ran with the composer showing its idle buttons — no spinner, a greyed send arrow where
   * the stop square belongs, and nothing to press to call off a script taking its time.
   *
   * `approved` is the call at the head of the queue that the reader has just allowed, with
   * the arguments they allowed it with. It runs without being asked about again, whatever
   * the mode still says; everything behind it is checked as usual.
   */
  async processAllPendingToolCalls(approved?: ApprovedCall): Promise<void> {
    let head = approved

    try {
      // Busy from the first look at the queue: an interceptor script may take a moment to
      // answer for a call, and the chat must not read as idle while it does.
      this.isExecutingTool.value = true
      while (this.pendingToolCalls.value.length > 0) {
        const tc = copyPendingCall(this.pendingToolCalls.value[0])
        if (head && head.id !== tc.id) {
          this.ensurePendingToolCallMessage(tc)
          this.host.markDirty()
          return
        }
        const args = head?.args ?? copyToolArgs(tc.arguments)

        if (this.host.chatIdentity && callStarted(this.host.chatIdentity, tc.id)) {
          this.settleStartedCall(tc)
          head = undefined
          continue
        }

        const refusal =
          pendingMcpToolRefusal(tc, AbeleConfig.getInstance().ai.mcpServers) ||
          (!head && listenerRefusal(this.host.chat, tc.name, tc.arguments))
        if (refusal) {
          this.ensurePendingToolCallMessage(tc)
          this.recordRefusal(tc, refusal)
          head = undefined
          continue
        }

        if (!head && this.host.needsApproval(tc.name, tc.arguments, tc.permissionKey)) {
          // The interceptor script may answer for the person: the same question, decided once.
          const gen = this.host.generation
          let decided = await this.host.policyFor(
            tc.id,
            tc.name,
            tc.arguments,
            tc.permissionKey,
            tc.destinationKey
          )
          if (!this.samePendingCall(tc)) {
            this.showRemainingPending()
            return
          }
          // Stopped or cleared while the script decided: its answer no longer holds.
          if (gen !== this.host.generation || !this.turnPolicy.active) decided = { kind: 'ask' }
          if (decided.kind === 'deny') {
            this.ensurePendingToolCallMessage(tc)
            this.recordRefusal(tc, decided.reason)
            continue
          }
          if (decided.kind === 'ask') {
            if (tc.name === 'manage_background_tasks' && tc.arguments.action === 'start_listener') {
              const selection = resolveListenerScript(this.host.chat, tc.arguments.script)
              if (!selection.script) {
                this.ensurePendingToolCallMessage(tc)
                this.recordRefusal(tc, selection.error)
                continue
              }
              this.listenerReview.value = {
                call: tc.id,
                path: selection.script.path,
                revision: selection.script.hash,
                changed: false,
              }
            }
            this.ensurePendingToolCallMessage(tc)
            this.host.markDirty()
            return // Wait for user approve/reject
          }
          this.widenScopeFor(tc.name, tc.arguments)
          this.transcript.updateChatMessage(
            (m) => m.toolCallId === tc.id && m.toolStatus === 'pending',
            (m) => ({ ...m, toolStatus: 'approved' as const })
          )
        }

        // Reevaluate before publishing the next call: automatic and interceptor-approved
        // calls must never enter the pending state, even while execution is awaiting I/O.
        this.ensurePendingToolCallMessage(tc, 'approved')

        const controller = new AbortController()
        this.toolAbortController = controller
        this.isExecutingTool.value = true
        try {
          if (this.host.kind !== 'run') this.host.chatIdentity ??= crypto.randomUUID()
          // An attempt seen here that was interrupted before it began does not stand in the way.
          if (this.host.attention.value.tools?.[tc.id])
            this.host.attentionState.ownStarts.add(tc.id)
          this.host.attention.value = {
            ...this.host.attention.value,
            tools: { ...this.host.attention.value.tools, [tc.id]: 'executing' },
          }
          this.host.markDirty()
          // Commit the accepted identity before admitting an operation. A crash must not
          // offer the same already-started tool as a fresh approval after restart.
          await this.host.save()
          if (!this.samePendingCall(tc)) {
            if (this.host.attentionState.answeredCalls.has(tc.id))
              new Notice(t('chat.answeredElsewhere'), 0)
            this.showRemainingPending()
            return
          }
          if (
            this.host.kind !== 'run' &&
            (this.host.persistFailed ||
              (this.host.currentChatFile.value &&
                this.host.committedAttention.tools?.[tc.id] !== 'executing'))
          ) {
            const tools = { ...this.host.attention.value.tools }
            delete tools[tc.id]
            this.host.attention.value = { ...this.host.attention.value, tools }
            this.transcript.updateChatMessage(
              (m) => m.toolCallId === tc.id,
              (m) => ({ ...m, toolStatus: 'pending' })
            )
            this.approvalFailure.value = {
              call: tc.id,
              reason:
                this.host.unsaved.value?.reason ??
                presentUiError(new UiError(uiMessage('streamBError.dee0fd6565'))),
            }
            throw new UiError(uiMessage('streamBError.55409a75b4'))
          }
          if (controller.signal.aborted) {
            this.settleInterruptedCall(tc, 'not-run')
            this.host.markDirty()
            return
          }
          await this.executeCurrentPendingTool(
            tc,
            args,
            controller.signal,
            !!head,
            head?.downloadKeyConsent,
            head?.listenerRevision,
            head?.listenerPath
          )
        } finally {
          this.toolAbortController = null
        }
        head = undefined

        if (controller.signal.aborted) {
          this.host.markDirty()
          return
        }
      }
    } finally {
      // Cleared here rather than around each call: between two of them the flag would drop
      // for long enough to render, and the composer would blink back to its idle buttons.
      this.isExecutingTool.value = false
    }

    // All pending tools resolved — restart loop. `runAgentLoop` holds the chat busy
    // before it yields, so the chat never reads as idle in between.
    await this.host.runAgentLoop()
  }

  /**
   * The bubble of a call this response made. A provider may give an id again, in a later answer
   * or on a sibling branch: only the visible path after its last answer tells which call it is.
   */
  private callBubble(tc: ToolCallContent): ChatMessage | undefined {
    const path = this.transcript.messages.value
    const answer = path.findLastIndex((m) => m.role === 'assistant')
    const isCall = (m: ChatMessage) => m.role === 'tool-call' && m.toolCallId === tc.id
    return path.slice(answer + 1).find(isCall) ?? this.transcript.allChatMessages.findLast(isCall)
  }

  ensurePendingToolCallMessage(
    tc: ToolCallContent,
    status: 'pending' | 'approved' = 'pending'
  ): void {
    // Provider IDs may repeat across responses. Only reuse a row from this response's
    // visible batch; an older completed call must never become the stopped request.
    const path = this.transcript.messages.value
    const assistantIndex = path.findLastIndex((m) => m.role === 'assistant')
    const exists = path.slice(assistantIndex + 1).some((m) => m.toolCallId === tc.id)
    if (exists) {
      if (status === 'approved')
        this.transcript.updateChatMessage(
          (m) => m.toolCallId === tc.id && m.toolStatus === 'pending',
          (m) => ({ ...m, toolStatus: 'approved' as const })
        )
      return
    }

    const chatMsg: ChatMessage = {
      id: nanoid(),
      role: 'tool-call',
      content: `Calling ${tc.name}`,
      toolCallId: tc.id,
      toolName: tc.name,
      toolParams: tc.arguments,
      toolStatus: status,
      timestamp: Date.now(),
    }
    this.transcript.appendChatMessage(chatMsg)
    this.transcript.updateVisibleMessages()
  }

  showInterruptedCall(tc: ToolCallContent, interruption: ToolInterruption): void {
    this.ensurePendingToolCallMessage(tc)
    this.transcript.updateChatMessage(
      (m) => m.role === 'tool-call' && m.toolCallId === tc.id,
      (m) =>
        m.hostOperation?.terminal
          ? m
          : { ...m, toolStatus: 'rejected', toolExecution: interruption, toolResult: undefined }
    )
  }

  settleInterruptedCall(tc: ToolCallContent, interruption: ToolInterruption): void {
    this.showInterruptedCall(tc, interruption)
    const chatMessageId = this.transcript.messages.value.findLast((m) => m.toolCallId === tc.id)?.id
    this.transcript.rememberInternal({ ...interruptedToolResult(tc, interruption), chatMessageId })
    this.pendingToolCalls.value = this.pendingToolCalls.value.filter((call) => call.id !== tc.id)
    this.host.attention.value = {
      ...this.host.attention.value,
      tools: { ...this.host.attention.value.tools, [tc.id]: 'done' },
    }
    this.host.markDirty()
  }

  /** Another file of this chat went on with it: what it did there is not done twice. */
  private settleStartedCall(tc: ToolCallContent): void {
    new Notice(t('chat.callAlreadyStarted'), 0)
    this.settleInterruptedCall(tc, 'interrupted')
  }

  private samePendingCall(call: ToolCallContent): boolean {
    const queued = this.pendingToolCalls.value.find((tc) => tc.id === call.id)
    return (
      !!queued &&
      queued.name === call.name &&
      queued.permissionKey === call.permissionKey &&
      queued.destinationKey === call.destinationKey &&
      JSON.stringify(queued.arguments) === JSON.stringify(call.arguments)
    )
  }

  private showRemainingPending(): void {
    const next = this.pendingToolCalls.value[0]
    if (next) this.ensurePendingToolCallMessage(next)
    this.host.markDirty()
  }

  async executeCurrentPendingTool(
    tc: ToolCallContent,
    args: Record<string, unknown>,
    signal?: AbortSignal,
    approved = false,
    downloadKeyConsent?: ToolContext['downloadKeyConsent'],
    listenerRevision?: string,
    listenerPath?: string
  ): Promise<void> {
    if (!this.samePendingCall(tc)) {
      this.showRemainingPending()
      return
    }

    const tools = this.host.getTools()
    // The person approved this very call: a tool its modes allow runs even if its section is
    // not in the current offer, as a call stopped for approval before the open was saved.
    const tool =
      tools.find((translationItem) => translationItem.name === tc.name) ??
      this.host.hiddenTool(tc.name) ??
      this.host.wrapToolsForSession(
        (this.host.toolset.lastOffer?.sections ?? [])
          .flatMap((s) => s.tools)
          .filter((translationItem) => translationItem.name === tc.name)
      )[0]
    const identityRefusal = pendingMcpToolRefusal(tc, AbeleConfig.getInstance().ai.mcpServers)
    if (
      identityRefusal ||
      (tc.permissionKey &&
        (tool?.permissionKey !== tc.permissionKey || tool?.destinationKey !== tc.destinationKey))
    ) {
      this.recordRefusal(
        tc,
        identityRefusal || 'The MCP tool changed or no longer exists. Ask for a new tool call.'
      )
      return
    }
    if (!tool) {
      const errText = this.host.missingToolHint(tc.name) ?? `Tool "${tc.name}" not found`
      const toolChatMsg = this.callBubble(tc)
      this.transcript.updateChatMessage(
        (m) => m.id === toolChatMsg?.id,
        (m) => ({ ...m, toolResult: errText, toolStatus: 'rejected' as const })
      )
      this.transcript.rememberInternal({
        role: 'toolResult',
        toolCallId: tc.id,
        toolName: tc.name,
        content: [{ type: 'text', text: errText }],
        isError: true,
        timestamp: Date.now(),
        chatMessageId: toolChatMsg?.id,
      })
      this.pendingToolCalls.value = this.pendingToolCalls.value.filter((next) => next.id !== tc.id)
      return
    }

    // Execute
    let toolResult: AgentToolResult
    let isError = false
    if (signal?.aborted) {
      this.settleInterruptedCall(tc, 'not-run')
      return
    }
    // Both files of a chat may get this far with the same call. Nothing yields from here to it.
    if (this.host.chatIdentity && !claimCall(this.host.chatIdentity, tc.id)) {
      this.settleStartedCall(tc)
      return
    }
    try {
      toolResult = await abortable(
        tool.execute(tc.id, args, signal, {
          scope: this.host.scopeResolver,
          session: this.host.chat,
          interactive: this.host.kind !== 'run',
          approved,
          listenerRevision,
          listenerPath,
          downloadKeyConsent,
        }),
        signal
      )
    } catch (err: unknown) {
      if (signal?.aborted) {
        this.settleInterruptedCall(tc, 'interrupted')
        return
      }
      toolResult = failedToolResult(err)
      isError = true
    }

    const outputReference = backgroundOutputReference(tc.name, toolResult)
    const modelContent = [...toolResult.content]
    if (JSON.stringify(args) !== JSON.stringify(tc.arguments)) {
      // Guidance for the model, never shown to the person, so it stays in English.
      const editedNote = `The user edited the approved action. Actual arguments executed: ${JSON.stringify(args)}. Describe the actual result, using these values rather than the original proposal.`
      modelContent.push({ type: 'text', text: editedNote })
    }

    const toolChatMsg = this.callBubble(tc)

    this.transcript.updateChatMessage(
      (m) => m.id === toolChatMsg?.id,
      (m) => ({
        ...m,
        toolParams: copyToolArgs(args),
        ...finishedCallFields(tc.name, toolResult, isError),
      })
    )

    this.transcript.rememberInternal({
      role: 'toolResult',
      toolCallId: tc.id,
      toolName: tc.name,
      content: modelContent,
      isError,
      timestamp: Date.now(),
      chatMessageId: toolChatMsg?.id,
      ...(toolResult.reads?.length ? { reads: toolResult.reads } : {}),
      ...(outputReference ? { backgroundOutputReference: JSON.stringify(outputReference) } : {}),
      ...(toolResult.stored ? { stored: toolResult.stored } : {}),
    })

    if (toolResult.injectMessages?.length) {
      for (const injected of toolResult.injectMessages) {
        injected.chatMessageId = toolChatMsg?.id
        if (injected.role === 'user') injected.provenance = 'tool-injection'
      }
      this.transcript.rememberInternal(...toolResult.injectMessages)
    }

    this.host.attention.value = {
      ...this.host.attention.value,
      tools: { ...this.host.attention.value.tools, [tc.id]: 'done' },
    }
    this.pendingToolCalls.value = this.pendingToolCalls.value.filter((next) => next.id !== tc.id)
  }

  async approveToolCall(
    modifiedArgs?: Record<string, unknown>,
    alwaysAllow = false,
    expectedCallId?: string,
    downloadKeyConsent?: ToolContext['downloadKeyConsent']
  ): Promise<void> {
    if (this.transcript.displayPages) await this.host.ensureModelHistory()
    if (this.host.isStreaming.value || this.isExecutingTool.value || this.host.isCompacting.value)
      return
    const queued = this.pendingToolCalls.value[0]
    if (!queued || (expectedCallId !== undefined && queued.id !== expectedCallId)) return
    this.approvalFailure.value = null
    const tc = copyPendingCall(queued)
    const args = copyToolArgs(modifiedArgs ?? tc.arguments)
    let listenerRevision: string | undefined
    let listenerPath: string | undefined
    let listenerError: string | undefined
    if (tc.name === 'manage_background_tasks' && args.action === 'start_listener') {
      const review = this.listenerReview.value
      const scripts = ScriptService.getInstance()
      await scripts.refreshForReview()
      if (
        this.host.destroyed ||
        this.pendingToolCalls.value[0] !== queued ||
        this.isExecutingTool.value ||
        this.listenerReview.value !== review ||
        !this.samePendingCall(tc)
      )
        return
      const selection = resolveListenerScript(this.host.chat, args.script)
      if (selection.script) {
        const { path, hash } = selection.script
        if (review?.call !== tc.id || review.path !== path || review.revision !== hash) {
          this.listenerReview.value = { call: tc.id, path, revision: hash, changed: true }
          return
        }
        listenerRevision = hash
        listenerPath = path
      } else {
        listenerError = selection.error
      }
      this.listenerReview.value = undefined
    }

    const identityRefusal =
      listenerError ?? pendingMcpToolRefusal(tc, AbeleConfig.getInstance().ai.mcpServers)
    if (identityRefusal) {
      this.ensurePendingToolCallMessage(tc)
      this.recordRefusal(tc, identityRefusal)
    } else {
      if (alwaysAllow) {
        const key = tc.permissionKey ?? tc.name
        this.host.toolModes.value = { ...this.host.ownToolModes.value, [key]: 'auto' }
      }
      this.transcript.updateChatMessage(
        (m) => m.toolCallId === tc.id && m.toolStatus === 'pending',
        (m) => ({ ...m, toolStatus: 'approved' as const })
      )
      this.widenScopeFor(tc.name, args)
    }

    const listenerMarker = this.host.pendingListenerMarker()
    try {
      await this.host.processAllPendingToolCalls(
        identityRefusal
          ? undefined
          : { id: tc.id, args, downloadKeyConsent, listenerRevision, listenerPath }
      )
      this.host.markDirty()
      if (listenerMarker) await this.host.completeListenerTurn(listenerMarker)
      await this.host.checkAnswer()
    } finally {
      this.endTurnPolicy()
      // The agent carries on after the answer and may finish there: whatever was typed
      // meanwhile is what comes next.
      await this.host.drainQueue()
    }
  }

  /** Reject the paused turn as a whole, without the continuation used by Reject. */
  async stopFromApproval(expectedCallId?: string): Promise<void> {
    if (this.transcript.displayPages) await this.host.ensureModelHistory()
    const pending = this.pendingToolCalls.value
    if (!pending.length || (expectedCallId && !pending.some((tc) => tc.id === expectedCallId)))
      return

    // Match the composer Stop: keep queued human text as a draft, not as a new turn.
    const queued = this.host.takeQueuedMessages().filter((q) => !q.delegationWake)
    if (queued.length) {
      const draft = this.host.draft.value
      const files = queued
        .flatMap((q) => q.attachments ?? [])
        .map((path) => GlobalStore.getInstance().app.vault.getAbstractFileByPath(path))
        .filter((file): file is TFile => file instanceof TFile)
      // In place: a file still being imported is delivered to this very draft.
      draft.text = [...queued.map((q) => composerText(q.content, q.replyTo)), draft.text]
        .filter(Boolean)
        .join('\n')
      draft.attachments = [
        ...draft.attachments,
        ...files.filter((file) => !draft.attachments.includes(file)),
      ]
    }
    // Fence loops, scripts, retries and delegated wakes before settling any call.
    this.host.abort()
    this.host.markDirty()
  }

  async rejectToolCall(reason?: string): Promise<void> {
    // Held before the first await: the message that refuses a call is sent right behind it.
    const started = this.host.holdTurnStart()
    let refused = false
    try {
      if (this.transcript.displayPages) await this.host.ensureModelHistory()
      // An approved call stays at the head of the queue while it runs; it is no longer refusable.
      if (this.host.isStreaming.value || this.isExecutingTool.value) return
      const tc = this.pendingToolCalls.value[0]
      if (!tc) return

      refused = true
      this.approvalFailure.value = null
      this.recordRefusal(
        tc,
        reason || 'User rejected this action',
        'Do not retry this action unchanged or work around the refusal. Ask the user before attempting it again.'
      )

      const listenerMarker = this.host.pendingListenerMarker()
      const turn = this.host.processAllPendingToolCalls()
      started()
      await turn
      this.host.markDirty()
      if (listenerMarker) await this.host.completeListenerTurn(listenerMarker)
      await this.host.checkAnswer()
    } finally {
      started()
      if (refused) this.endTurnPolicy()
      await this.host.drainQueue()
    }
  }

  /**
   * The call at the head of the queue, refused: its bubble says why, the model is told the same,
   * and the queue moves on. Refused by the person or, for them, by an interceptor script.
   */
  private recordRefusal(tc: ToolCallContent, reasonText: string, modelGuidance?: string): void {
    const toolChatMsg = this.callBubble(tc)
    this.transcript.updateChatMessage(
      (m) => m.id === toolChatMsg?.id,
      (m) => ({
        ...m,
        toolResult: reasonText,
        toolStatus: 'rejected' as const,
        toolExecution: 'not-run' as const,
      })
    )

    this.transcript.rememberInternal({
      role: 'toolResult',
      toolCallId: tc.id,
      toolName: tc.name,
      content: [
        { type: 'text', text: modelGuidance ? `${reasonText}. ${modelGuidance}` : reasonText },
      ],
      isError: true,
      timestamp: Date.now(),
      chatMessageId: toolChatMsg?.id,
    })

    this.pendingToolCalls.value = this.pendingToolCalls.value.slice(1)
  }

  /** Existing source-path approval widens access; ZIP's new output is granted only after saving. */
  widenScopeFor(toolName: string, args: Record<string, unknown> | undefined): void {
    if (
      toolName === 'zip' ||
      toolName.startsWith('node_') ||
      toolName === 'list_node_worktrees' ||
      !args
    )
      return
    const path = (args.path || args.from) as string
    if (path && !this.host.scopeResolver.isInScope(path)) this.host.scopeResolver.addFile(path)
  }

  /** What the interceptor script said about a call that would ask; `ask` when it said nothing. */
  policyFor(
    id: string,
    name: string,
    args: Record<string, unknown> | undefined,
    permissionKey?: string,
    destinationKey?: string
  ) {
    if (
      name === 'node_propose_edit' ||
      (name === 'manage_background_tasks' && args?.action === 'start_listener') ||
      needsSecretApproval(name, args) ||
      (name === 'send_message_to_chat' && this.host.letterAuthority(args).length)
    )
      return Promise.resolve({ kind: 'ask' as const })
    return this.turnPolicy.decide(
      id,
      name,
      args ?? {},
      !!this.outOfScopePath(name, args),
      permissionKey,
      destinationKey
    )
  }

  /** The turn is over once nothing is left to answer; the script's say ends with it. */
  endTurnPolicy(): void {
    if (!this.pendingToolCalls.value.length) this.turnPolicy.clear()
  }
}
