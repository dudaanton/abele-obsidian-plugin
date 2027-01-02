import type { Ref, ShallowRef } from 'vue'
import { uiMessage, type UiMessage } from '@/i18n/streamBErrors'
import type { TFile } from 'obsidian'
import { AbeleConfig } from '@/services/AbeleConfig'
import { OpenAIClient } from './client/OpenAIClient'
import type { Message, ModelConfig, TextContent, ToolCallContent, ToolDefinition } from './client'
import { ChatStorage } from './ChatStorage'
import { requestSummary } from './ChatDigest'
import { conversationLines } from './chatText'
import { DEFAULT_AI_SETTINGS, type ChatMessage } from './types'
import { estimateTokens } from './tokens'
import { generateChatTitle } from './chatTitle'
import { isReplyCorrection } from './replyAnnotations'
import { COMPACT_MARKER } from './log/chatRecords'
import { isBindingAnnotation } from './chatBindingHistory'
import { COMPACT_CONTEXT } from './tools/CompactContextTool'

/**
 * The slice of a chat the summarizer touches.
 *
 * Declared as an interface rather than taking `ChatSession` directly for two reasons: it says
 * exactly how much of a chat these background tasks may reach into, and it lets the tests drive
 * them from a small fake instead of standing up a whole session and its agent loop.
 */
export type CompactionOutcome =
  | { status: 'success' }
  | { status: 'insufficient-history' }
  | { status: 'failure' }
  | { status: 'cancelled' }

export interface SummarizerHost {
  readonly generation?: number
  summaryMessages?(): ChatMessage[]
  messages: Ref<ChatMessage[]>
  chatTitle: Ref<string>
  manualTitle?: Ref<boolean>
  currentChatFile: ShallowRef<TFile | null>
  isGeneratingTitle: Ref<boolean>
  isCompacting: Ref<boolean>
  isStreaming: Ref<boolean>
  error: Ref<string | null>
  /** The same error for the screen; `error` itself stays in English. */
  errorPresentation?: Ref<UiMessage | null>
  pendingToolCalls: Ref<ToolCallContent[]>
  /** One sentence on what the chat did, shown on the card under a note it changed. */
  recap: Ref<string>
  setGeneratedRecap?(recap: string): void
  /** A sentence or two on what the chat is about, shown under its title in the history. */
  summary: Ref<string>
  setGeneratedSummary?(summary: string): void
  /** The notes the chat has written to, so the recap can name them. */
  touchedNotes(): string[]
  /** Messages as the model sees them on the active branch. */
  messagesForModel(): Message[]
  /** Stable system prompt and cache identity of an ordinary chat turn. */
  compactionContext(): Promise<{ systemPrompt: string; promptCacheKey?: string }>
  /** Tool definitions sent alongside the chat request. */
  toolDefs(): ToolDefinition[]
  /** Whether there is any conversation to compact. */
  hasInternalMessages(): boolean
  /** Records the summary as a visible divider and as an internal marker in one step. */
  applyCompactSummary(
    summary: string,
    retained?: Message[],
    counts?: { before: number; after: number }
  ): void
  backgroundSignal(): AbortSignal
  applyAutomaticTitle?(title: string, previous: string): Promise<void>
  readonly automaticTitleBase?: string
  save(): Promise<void>
  /** Asks for a write soon, riding along with whatever the chat writes next. */
  markDirty(): void
  /** The model used for background work — cheap, no tools of its own. */
  auxiliaryModel(): ModelConfig
  /** The chat's own model, for compaction and its context window. */
  activeModel(): ModelConfig | null
  retryCompaction?(failure: string, attempt: number, signal: AbortSignal): Promise<boolean>
}

/**
 * Titles and card descriptions use the auxiliary model. Context compaction uses the chat's
 * own model and request prefix, so its instructions and provider cache stay intact.
 *
 * They live outside `ChatSession` because a delegated run has no use for either — it is never
 * titled and never shown in a history list — so phase 5 builds a headless session simply by
 * not constructing one of these.
 */
export class ChatSummarizer {
  private static readonly AUTO_COMPACT_THRESHOLD = 0.9
  private static readonly RECAP_SYSTEM_PROMPT =
    'You summarize what was done in a conversation. Reply with ONLY the sentence, nothing else.'
  private static readonly RECAP_MAX_LENGTH = 200
  /**
   * How much of the conversation a recap sees.
   *
   * A recap runs after every turn that wrote, unlike a title, which runs once — so the whole
   * transcript per turn would make the background cost of a long working session grow with the
   * square of its length. The end of the conversation is what the work was.
   */
  private static readonly RECAP_WINDOW = 8
  private static readonly RECAP_MSG_PREVIEW_LENGTH = 500
  static readonly COMPACT_MARKER = COMPACT_MARKER

  /** The notes named in the last recap this asked for, so the same work is not resummarised. */
  private lastRecapNotes = ''
  private failedCompaction = false
  // The text comparison keeps the cache valid when an existing record is edited in place.
  private readonly tokenEstimates = new WeakMap<Message, { text: string; tokens: number }>()

  get hasFailedCompaction(): boolean {
    return this.failedCompaction && !!this.host.error.value?.startsWith('Compact failed: ')
  }

  constructor(private readonly host: SummarizerHost) {}

  /**
   * Drops what the last recap was about.
   *
   * One tab keeps one summarizer across every chat started in it, so the key has to go when the
   * conversation does — otherwise a second chat that worked on the same notes would be told it
   * had already been summarised, and would never get a sentence at all.
   */
  forgetRecap(): void {
    this.lastRecapNotes = ''
    this.failedCompaction = false
  }

  /**
   * Names the chat from its opening exchange.
   *
   * Best-effort throughout: a title is a convenience, and a failed background request must
   * never surface as a chat error or interrupt what the user is doing.
   */
  async generateTitle(): Promise<void> {
    if (this.host.manualTitle?.value) return
    const previous = this.host.automaticTitleBase ?? this.host.chatTitle.value
    this.host.isGeneratingTitle.value = true
    try {
      const title = await generateChatTitle(
        this.host.summaryMessages?.() ?? this.host.messages.value,
        this.host.auxiliaryModel(),
        this.host.backgroundSignal()
      )

      if (this.host.manualTitle?.value || !title || title === this.host.chatTitle.value) return

      if (this.host.applyAutomaticTitle) {
        await this.host.applyAutomaticTitle(title, previous)
        return
      }
      this.host.chatTitle.value = title
      // The turn was saved before this background request. Queue its metadata change
      // with the incremental writer, without starting another write or retrying a failure.
      this.host.markDirty()

      if (this.host.currentChatFile.value) {
        const newFile = await ChatStorage.getInstance().renameChat(
          this.host.currentChatFile.value,
          title
        )
        if (newFile) this.host.currentChatFile.value = newFile
      }
    } catch {
      // Silently fail — title generation is best-effort
    } finally {
      this.host.isGeneratingTitle.value = false
    }
  }

  /**
   * One sentence on what the chat did to the notes it changed.
   *
   * Unlike a title, which names a conversation once, this describes work — so it is
   * regenerated after every turn that wrote something. Best-effort throughout, exactly like
   * `generateTitle`: a failed background request never surfaces as a chat error, and never
   * replaces a sentence that was already there.
   */
  async generateRecap(): Promise<void> {
    try {
      const config = AbeleConfig.getInstance().ai
      const model = this.host.auxiliaryModel()
      const client = new OpenAIClient()

      const notes = this.host.touchedNotes()
      // Nothing was written, so there is no card for a sentence to appear on.
      if (!notes.length) return
      // A turn that rewrote a note this chat had already written says nothing new about which
      // notes it worked on, and the sentence it would produce is the sentence already there.
      const key = notes.join('\n')
      if (key === this.lastRecapNotes) return

      const conversation = this.renderForSummary(
        this.host.messagesForModel().slice(-ChatSummarizer.RECAP_WINDOW),
        ChatSummarizer.RECAP_MSG_PREVIEW_LENGTH
      )
      const body = `Notes written: ${notes.join(', ')}\n\n${conversation}`

      const prompt = (
        config.prompts?.recapPrompt || DEFAULT_AI_SETTINGS.prompts.recapPrompt
      ).replace('{{messages}}', body)

      let recap = ''
      const signal = this.host.backgroundSignal()
      for await (const event of client.stream(
        model,
        ChatSummarizer.RECAP_SYSTEM_PROMPT,
        [{ role: 'user', content: prompt, timestamp: Date.now() }],
        [],
        { signal }
      )) {
        if (event.type === 'text_delta') recap += event.delta
      }

      recap = recap
        .trim()
        .replace(/^["']|["']$/g, '')
        .trim()
        .slice(0, ChatSummarizer.RECAP_MAX_LENGTH)

      // Recorded whatever the model came back with, an empty or unchanged sentence included:
      // asking again for the same notes would only produce the same answer.
      this.lastRecapNotes = key
      if (!recap || recap === this.host.recap.value) return

      if (this.host.setGeneratedRecap) this.host.setGeneratedRecap(recap)
      else this.host.recap.value = recap
      await this.host.save()
    } catch {
      // Silently fail — a recap is best-effort, and never the chat's problem to report.
    }
  }

  /**
   * Says what the chat is about, for its card in the history.
   *
   * Read from the visible conversation's text alone — what the person and the agent said — so
   * nothing a tool returned reaches a list anybody can scroll. Best-effort like the title: a
   * failed request leaves whatever summary was there.
   */
  async generateSummary(): Promise<void> {
    try {
      const summary = await requestSummary(
        conversationLines(this.host.summaryMessages?.() ?? this.host.messages.value),
        this.host.auxiliaryModel(),
        this.host.backgroundSignal()
      )
      if (!summary || summary === this.host.summary.value) return
      if (this.host.setGeneratedSummary) this.host.setGeneratedSummary(summary)
      else this.host.summary.value = summary
      // Not a write of its own: a summary is a line in the metadata record, and the chat is
      // about to write one anyway — the next turn, or the timer that batches a quiet chat's
      // changes. A write now would be an extra record per summary for nothing.
      this.host.markDirty()
    } catch {
      // Silently fail — a summary is best-effort, like a title.
    }
  }

  /** Replaces the conversation history with a summary of it. */
  async compact(): Promise<void> {
    const messages = this.host.messagesForModel()
    const retainFrom = this.retainFrom(messages)
    await this.compactHistory(messages, messages.slice(retainFrom), false)
  }

  async compactRequested(
    keep: string,
    signal?: AbortSignal,
    before?: number,
    recordSuccess?: (after: number) => void
  ): Promise<CompactionOutcome> {
    const messages = this.host.messagesForModel()
    const newest = messages.findLastIndex(
      (message) => message.role === 'assistant' && !isReplyCorrection(message)
    )
    if (newest < 0) return { status: 'insufficient-history' }
    const starts = this.incomingTurns(messages.slice(0, newest))
    const owner = starts.findLast((start) => start.owner)?.index
    const incoming = starts.at(-1)?.index ?? -1
    const previousReply = messages
      .slice(0, incoming < 0 ? 0 : incoming)
      .findLastIndex((message) => message.role === 'assistant' && !isReplyCorrection(message))
    // Consecutive inputs before a model reply are one batch, even when arriving via
    // different sources. The latest owner instruction can be from an earlier batch.
    const currentInputs = new Set(
      starts.filter((start) => start.index > previousReply).map((start) => start.index)
    )
    const retained = messages.filter(
      (_, index) => index === owner || currentInputs.has(index) || index >= newest
    )
    const older = messages
      .slice(0, newest)
      .some((message) => message.role === 'assistant' && !isReplyCorrection(message))
    if (!older || this.host.pendingToolCalls.value.length) return { status: 'insufficient-history' }
    return this.compactHistory(messages, retained, true, signal, keep, before, recordSuccess)
  }

  private async compactHistory(
    messages: Message[],
    retained: Message[],
    atIterationBoundary: boolean,
    turnSignal?: AbortSignal,
    keep?: string,
    before?: number,
    recordSuccess?: (after: number) => void,
    reportFailure = true
  ): Promise<CompactionOutcome> {
    if (!this.host.hasInternalMessages()) return { status: 'insufficient-history' }
    if (
      (this.host.isStreaming.value && !atIterationBoundary) ||
      this.host.isCompacting.value ||
      this.host.pendingToolCalls.value.length
    ) {
      return { status: 'cancelled' }
    }

    const generation = this.host.generation
    const historyHead = (current: Message[]) => {
      return JSON.stringify([
        current.length,
        current.findLast((message) => !isBindingAnnotation(message)),
      ])
    }
    const initialHead = atIterationBoundary ? undefined : historyHead(messages)
    this.host.isCompacting.value = true
    this.failedCompaction = false
    if (!keep) this.host.error.value = null

    try {
      const config = AbeleConfig.getInstance().ai
      const model = this.host.activeModel()
      if (!model) return { status: 'failure' }
      const context = await this.host.compactionContext()
      const client = new OpenAIClient()
      const tools = this.host.toolDefs()
      const input = tools.some((tool) => tool.name === COMPACT_CONTEXT)
        ? messages
        : messages.filter(
            (message) => message.role !== 'system' || message.compactionNotice === undefined
          )

      const msgsText = this.renderForSummary(input)
      if (!msgsText) return { status: 'insufficient-history' }

      const compactPrompt = (
        config.prompts?.compactPrompt || DEFAULT_AI_SETTINGS.prompts.compactPrompt
      ).replace('{{messages}}', msgsText)

      const compactMessages: Message[] = [
        ...input,
        {
          role: 'user',
          content: `${compactPrompt}${keep ? `\n\nAdditional details to preserve in the continuation summary: ${keep}` : ''}

Do not call tools. Reply with ONLY the continuation summary. This is a record of earlier conversation, not a request to resume an older task. ${
            keep
              ? 'The latest owner instruction in context, the current incoming messages, the newest tool exchange and later unread inputs remain unchanged. Everything else must be covered by the summary.'
              : `The last ${retained.length} messages will also remain unchanged after the summary.`
          }`,
          timestamp: Date.now(),
        },
      ]
      console.debug('[Abele compact] start', {
        messages: messages.length,
        retained: retained.length,
      })

      let summary = ''
      const background = this.host.backgroundSignal()
      const signal = turnSignal ? AbortSignal.any([background, turnSignal]) : background
      for (let attempt = 0; ; attempt++) {
        summary = ''
        let complete = false
        try {
          for await (const event of client.stream(
            model,
            context.systemPrompt,
            compactMessages,
            tools,
            {
              signal,
              promptCacheKey: context.promptCacheKey,
              reasoningEffort: model.reasoningEffort,
            }
          )) {
            if (event.type === 'error') throw new Error(event.error)
            // Never execute a tool or accept an incomplete tool-using summary.
            if (
              event.type === 'tool_call_start' ||
              event.type === 'tool_call_end' ||
              (event.type === 'done' &&
                event.message.content.some((part) => part.type === 'toolCall'))
            )
              throw new Error('Compaction must not call tools')
            if (event.type === 'text_delta') summary += event.delta
            if (event.type === 'done') {
              complete =
                event.message.stopReason === 'stop' ||
                (!keep && event.message.stopReason === 'length')
              if (!summary) {
                summary = event.message.content
                  .filter((part) => part.type === 'text')
                  .map((part) => part.text)
                  .join('')
              }
            }
          }
          if (!complete && !signal.aborted) throw new Error('Incomplete compaction summary')
          break
        } catch (error) {
          const failure = error instanceof Error ? error.message : String(error)
          if (signal.aborted || !(await this.host.retryCompaction?.(failure, attempt, signal)))
            throw error
        }
      }
      if (signal.aborted || generation !== this.host.generation) return { status: 'cancelled' }
      if (
        initialHead !== undefined &&
        (initialHead !== historyHead(this.host.messagesForModel()) ||
          this.host.pendingToolCalls.value.length ||
          this.host.isStreaming.value)
      )
        return { status: 'cancelled' }

      summary = summary.trim()
      if (!summary) return { status: 'failure' }

      if (before === undefined) {
        this.host.applyCompactSummary(summary, retained)
      } else {
        const after =
          (await this.contextTokens(
            retained.filter(
              (message) => message.role !== 'system' || message.compactionNotice === undefined
            ),
            signal
          )) +
          estimateTokens(`${ChatSummarizer.COMPACT_MARKER}\n\n${summary}`) +
          estimateTokens(context.systemPrompt) +
          estimateTokens(JSON.stringify(tools))
        if (signal.aborted || generation !== this.host.generation) return { status: 'cancelled' }
        this.host.applyCompactSummary(summary, retained, { before, after })
        recordSuccess?.(after)
      }
      await this.host.save()
      console.debug('[Abele compact] complete', { retained: retained.length })
      return { status: 'success' }
    } catch (err: unknown) {
      if (turnSignal?.aborted || generation !== this.host.generation) return { status: 'cancelled' }
      console.error('[Abele] compact error:', err)
      const msg = err instanceof Error ? err.message : String(err)
      if (keep || !reportFailure) return { status: 'failure' }
      this.failedCompaction = true
      if (this.host.errorPresentation)
        this.host.errorPresentation.value = uiMessage('screens.chatError.compact', { error: msg })
      this.host.error.value = `Compact failed: ${msg}`
      return { status: 'failure' }
    } finally {
      this.host.isCompacting.value = false
    }
  }

  /** Checks the next context, including results added since the last reported request.
   * Without provider usage, estimate the text, system prompt and tool definitions instead.
   * Only the loop itself may compact while streaming, between completed tool batches. */
  async autoCompactIfNeeded(
    options: {
      atIterationBoundary?: boolean
      systemPrompt?: string
      signal?: AbortSignal
      tokens?: number
      reportFailure?: boolean
    } = {}
  ): Promise<void> {
    try {
      if (this.host.pendingToolCalls.value.length > 0) return
      const model = this.host.activeModel()
      if (!model?.contextWindow) return
      const messages = this.host.messagesForModel()
      const tokens = options.tokens ?? (await this.measureContext(options)).fallbackTokens
      if (tokens < model.contextWindow * ChatSummarizer.AUTO_COMPACT_THRESHOLD) return

      const retainFrom = this.retainFrom(messages)
      const older = messages.slice(0, retainFrom)
      // A summary alone cannot get any shorter by summarizing it again. A single large
      // in-flight result stays intact until the model has consumed it.
      if (!older.some((m) => m.role !== 'system' && !isReplyCorrection(m)) || messages.length <= 2)
        return
      await this.compactHistory(
        messages,
        messages.slice(retainFrom),
        !!options.atIterationBoundary,
        options.signal,
        undefined,
        undefined,
        undefined,
        options.reportFailure
      )
    } catch (error) {
      if (options.atIterationBoundary) options.signal?.throwIfAborted()
      if (options.atIterationBoundary && options.reportFailure === false) throw error
      console.warn('[Abele] automatic compaction could not prepare context', error)
    }
  }

  async measureContext(
    options: { systemPrompt?: string; signal?: AbortSignal; deferOversizedPrefix?: boolean } = {},
    messages = this.host.messagesForModel()
  ): Promise<{
    tokens: number
    fallbackTokens: number
    window: number | undefined
    estimated: boolean
  }> {
    const model = this.host.activeModel()
    // A correction may be projected after the unread tail. Only a real model reply
    // defines which user input and tool results have already reached the model.
    const lastAssistant = messages.findLastIndex(
      (m) => m.role === 'assistant' && !isReplyCorrection(m)
    )
    const assistant = messages[lastAssistant]
    const marker = messages.findLastIndex(
      (m) => m.role === 'system' && m.content.startsWith(ChatSummarizer.COMPACT_MARKER)
    )
    // A retained reply's usage describes the old context, not the summary plus its tail.
    const reported =
      assistant?.role === 'assistant' &&
      (marker < 0 || assistant.chatMessageId !== messages[marker].chatMessageId)
        ? (assistant.usage?.totalTokens ?? 0)
        : 0
    const validReported = Number.isFinite(reported) && reported > 0 ? reported : 0
    const usage =
      assistant?.role === 'assistant' && assistant.model === model?.id ? validReported : 0
    const historyTokens = await this.contextTokens(
      usage > 0 ? messages.slice(lastAssistant + 1) : messages,
      options.signal
    )
    const prefixTokens =
      usage > 0
        ? usage
        : estimateTokens(options.systemPrompt ?? '') +
          estimateTokens(JSON.stringify(this.host.toolDefs()))
    const tokens = historyTokens + prefixTokens
    const window = model?.contextWindow || undefined
    // Shrinking a short transcript cannot make an oversized fixed request prefix fit.
    const oversizedPrefix =
      options.deferOversizedPrefix && usage === 0 && window && prefixTokens >= window
    options.signal?.throwIfAborted()
    return {
      tokens,
      fallbackTokens: Math.max(oversizedPrefix ? historyTokens : tokens, validReported),
      window,
      estimated: usage <= 0,
    }
  }

  async noticeBaseline(
    context: Message[],
    options: { systemPrompt?: string; signal?: AbortSignal }
  ): Promise<number | undefined> {
    const notice = context.findLast(
      (message) => message.role === 'system' && message.compactionNotice !== undefined
    )
    if (notice?.role === 'system') return notice.compactionNotice
    const marker = context.find(
      (message) => message.role === 'system' && message.content.startsWith(COMPACT_MARKER)
    )
    if (!marker?.chatMessageId) return
    // The marker owns the retained copies. Records appended on later bubbles represent growth.
    const retained = context.filter((message) => message.chatMessageId === marker.chatMessageId)
    return (await this.measureContext(options, retained)).tokens
  }

  latestOwner(messages: Message[]): number {
    return this.incomingTurns(messages).findLast((start) => start.owner)?.index ?? -1
  }

  private incomingTurns(messages: Message[]): { index: number; owner: boolean }[] {
    // Tool-generated images are user-role messages too, but must not supersede the owner.
    const injections = messages.flatMap((message) =>
      message.role === 'toolResult' ? (message.injectMessages ?? []) : []
    )
    const bubbles = new Map(this.host.messages.value.map((message) => [message.id, message]))
    return messages.flatMap((message, index) => {
      if (
        message.role !== 'user' ||
        message.provenance === 'tool-injection' ||
        isBindingAnnotation(message)
      )
        return []
      const source = bubbles.get(message.chatMessageId ?? '')
      if (
        source?.role === 'tool-call' ||
        injections.some(
          (injected) =>
            injected === message ||
            (injected.role === message.role &&
              injected.timestamp === message.timestamp &&
              JSON.stringify(injected.content) === JSON.stringify(message.content))
        )
      )
        return []
      return [
        {
          index,
          owner:
            message.provenance !== 'chat-wake' &&
            !source?.fromSession &&
            source?.sessionMark?.kind !== 'notice',
        },
      ]
    })
  }

  /** Keep the latest incoming turn and at least two messages; never split a tool exchange. */
  private retainFrom(messages: Message[]): number {
    const starts = this.incomingTurns(messages)
    const lastAssistant = messages.findLastIndex(
      (message) => message.role === 'assistant' && !isReplyCorrection(message)
    )
    const assistant = messages[lastAssistant]
    const incoming =
      starts.find((start) => start.index > lastAssistant)?.index ??
      starts.at(-1)?.index ??
      messages.length
    let from = Math.min(incoming, Math.max(0, messages.length - 2))
    if (
      assistant?.role === 'assistant' &&
      Array.isArray(assistant.content) &&
      assistant.content.some((part) => part.type === 'toolCall')
    )
      from = Math.min(from, lastAssistant)
    // A result in the tail needs its call, even when a batch extends past the window.
    for (let i = from; i < messages.length; i++) {
      const result = messages[i]
      if (result.role !== 'toolResult') continue
      const call = messages.findIndex(
        (message) =>
          message.role === 'assistant' &&
          Array.isArray(message.content) &&
          message.content.some((part) => part.type === 'toolCall' && part.id === result.toolCallId)
      )
      if (call >= 0) from = Math.min(from, call)
    }
    // Keep a preceding compact marker out of the tail; it belongs to the new summary.
    const marker = messages.findLastIndex(
      (message) =>
        message.role === 'system' && message.content.startsWith(ChatSummarizer.COMPACT_MARKER)
    )
    return Math.max(from, marker + 1)
  }

  private async contextTokens(messages: Message[], signal?: AbortSignal): Promise<number> {
    let total = 0
    let started = performance.now()
    for (const message of messages) {
      const content =
        typeof message.content === 'string'
          ? message.content
          : Array.isArray(message.content)
            ? message.content
                .map((part) => {
                  if (part?.type === 'text') return part.text
                  if (!part) return ''
                  if (part.type === 'thinking') return part.thinking
                  if (part.type === 'toolCall') return part.name + JSON.stringify(part.arguments)
                  // Do not count base64 or a file URL as text tokens. Image pricing is model-specific.
                  return ''
                })
                .join('\n')
            : ''
      let entry = this.tokenEstimates.get(message)
      if (!entry || entry.text !== content) {
        entry = { text: content, tokens: estimateTokens(content) }
        this.tokenEstimates.set(message, entry)
      }
      total += 4 + entry.tokens
      if (performance.now() - started >= 8) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
        signal?.throwIfAborted()
        started = performance.now()
      }
    }
    return total
  }

  /**
   * The conversation as a block of text.
   *
   * `previewLength` bounds each message, for a caller that runs often enough to care what one
   * costs. Compaction passes nothing: it is replacing the history, so it may not lose any of it.
   */
  private renderForSummary(messages: Message[], previewLength?: number): string {
    const cut = (text: string): string =>
      previewLength && text.length > previewLength ? `${text.slice(0, previewLength)}…` : text
    const textOf = (content: Message['content']): string =>
      typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content
              .filter((part): part is TextContent => part?.type === 'text')
              .map((part) => part.text)
              .join('')
          : ''

    return messages
      .map((m) => {
        if (m.role === 'system') return `[system]: ${cut(m.content)}`
        if (m.role === 'user') {
          // A turn with attachments carries its content as parts rather than a string, so the
          // text has to be read out of them — interpolating the array would hand the model
          // `[object Object]` in place of everything the user wrote.
          const text = textOf(m.content)
          return text ? `[user]: ${cut(text)}` : null
        }
        if (m.role === 'assistant') {
          const text = textOf(m.content)
          return text ? `[assistant]: ${cut(text)}` : null
        }
        if (m.role === 'toolResult') {
          // Permission to share device location with the chat model does not authorise
          // forwarding that result to a potentially different helper-model provider.
          if (m.toolName === 'current_location') {
            return '[tool current_location]: [Location result redacted]'
          }
          return `[tool ${m.toolName}]: ${cut(textOf(m.content))}`
        }
        return null
      })
      .filter(Boolean)
      .join('\n\n')
  }
}
