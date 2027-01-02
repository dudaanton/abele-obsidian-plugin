import { ResponsesStreamAdapter, type ResponsesEvent } from './responses'
import { request as requestUrl, withDeadline, readTextLimited, checkRequest } from '@/helpers/http'
import { KeyAddressWaits, SERVICE_REQUEST } from '@/secrets/destinations'
import { requestTimeoutSeconds } from '@/ai/requestTimeout'
import { mobileBackground } from '@/ai/mobileBackground'
import { prepareImageForApi } from '@/ai/imagePrep'
import { repairOpenAIToolHistory } from './toolHistory'
import { clientHeaders } from './clientName'
import { modelFetch } from './modelFetch'
import { acceptsPromptCacheKey } from './promptCache'
import type {
  AssistantMessage,
  AssistantContentBlock,
  TextContent,
  ThinkingContent,
  ToolCallContent,
  ToolDefinition,
  Message,
  ModelConfig,
  StreamOptions,
  StreamEvent,
  StopReason,
  Usage,
} from './types'

// ── OpenAI API types (request/response) ─────────────────────

type OpenAIContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | OpenAIContentPart[] | null
  tool_calls?: OpenAIToolCall[]
  tool_call_id?: string
  name?: string
  reasoning_content?: string
}

interface OpenAIToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

interface OpenAITool {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
    strict: boolean
  }
}

// ── Streaming delta types ───────────────────────────────────

interface ChunkChoice {
  delta: {
    content?: string | null
    reasoning_content?: string | null
    reasoning?: string | null
    reasoning_text?: string | null
    tool_calls?: Array<{
      index: number
      id?: string
      function?: { name?: string; arguments?: string }
    }>
  }
  finish_reason?: string | null
  usage?: ChunkUsage
}

interface ChunkUsage {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
  prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number }
  completion_tokens_details?: { reasoning_tokens?: number }
}

export interface StreamChunk {
  id?: string
  choices?: ChunkChoice[]
  usage?: ChunkUsage
  error?: string | { message?: string }
}

// ── Client ──────────────────────────────────────────────────

export interface RemoteModel {
  id: string
  owned_by?: string
  created?: number
}

/** Keep the request JSON and transport unchanged while yielding between historical records. */
async function serializeRequest(
  body: Record<string, unknown>,
  signal: AbortSignal
): Promise<string> {
  const fragments = ['{']
  let started = performance.now()
  for (const [key, value] of Object.entries(body)) {
    if ((key === 'messages' || key === 'input') && Array.isArray(value)) {
      if (fragments.length > 1) fragments.push(',')
      fragments.push(JSON.stringify(key), ':[')
      let first = true
      for (const row of value) {
        if (!first) fragments.push(',')
        first = false
        fragments.push(JSON.stringify(row) ?? 'null')
        if (performance.now() - started >= 8) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
          signal.throwIfAborted()
          started = performance.now()
        }
      }
      fragments.push(']')
    } else {
      const serialized = JSON.stringify(value)
      if (serialized === undefined) continue
      if (fragments.length > 1) fragments.push(',')
      fragments.push(JSON.stringify(key), ':', serialized)
    }
  }
  fragments.push('}')
  return fragments.join('')
}

/** Text that is not an event is skipped; an event that cannot be read fails the request. */
function eventChunks(json: string, adapter?: ResponsesStreamAdapter): StreamChunk[] {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return []
  }
  if (!raw || typeof raw !== 'object') return []
  return adapter ? adapter.accept(raw as ResponsesEvent) : [raw as StreamChunk]
}

// Shared across clients in the renderer. Queued work has not read or decoded the image yet.
const waitingImages = new Set<() => void>()
const IMAGE_SLOT_MS = 15_000
let preparingImages = 0

async function prepareVaultImage(path: string, signal: AbortSignal): Promise<string | null> {
  signal.throwIfAborted()
  if (preparingImages < 2) {
    preparingImages++
  } else {
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        waitingImages.delete(start)
        signal.removeEventListener('abort', abort)
        resolve()
      }
      const abort = () => {
        waitingImages.delete(start)
        // Preserve the abort reason that throwIfAborted would raise.
        reject(signal.reason as Error)
      }
      waitingImages.add(start)
      signal.addEventListener('abort', abort, { once: true })
    })
  }
  let released = false
  const release = () => {
    if (released) return
    released = true
    const next = waitingImages.values().next()
    if (next.done) preparingImages--
    else next.value()
  }
  let timer: number | undefined
  let abort: (() => void) | undefined
  try {
    signal.throwIfAborted()
    return await new Promise<string | null>((resolve, reject) => {
      abort = () => {
        release()
        reject(signal.reason as Error)
      }
      signal.addEventListener('abort', abort, { once: true })
      // The slot bounds new work. A slow preparation can still deliver its image later.
      timer = window.setTimeout(release, IMAGE_SLOT_MS)
      void prepareImageForApi(path).then(resolve, reject)
    })
  } finally {
    if (abort) signal.removeEventListener('abort', abort)
    if (timer !== undefined) window.clearTimeout(timer)
    release()
  }
}

export class OpenAIClient {
  private static readonly DEFAULT_MAX_COMPLETION_TOKENS = 32000
  private static readonly MAX_TOOL_CALL_ID_LENGTH = 40

  /**
   * Fetch available models from a provider's /models endpoint.
   */
  async fetchModels(baseUrl: string, apiKey: string, clientName?: string): Promise<RemoteModel[]> {
    const url = `${baseUrl.replace(/\/+$/, '')}/models`

    // `requestUrl` rather than `fetch`: it goes out from the main process, so a provider that
    // sends no CORS headers — most self-hosted ones — still answers. `throw: false` keeps the
    // error message below, which reports the provider's own body.
    const response = await requestUrl({
      url,
      keyConsent: SERVICE_REQUEST,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...clientHeaders(clientName),
      },
      throw: false,
    })

    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Failed to fetch models: HTTP ${response.status} ${response.text ?? ''}`)
    }

    const data = response.json
    const models: RemoteModel[] = (data.data || []).map(
      (m: { id: string; owned_by?: string; created?: number }) => ({
        id: m.id,
        owned_by: m.owned_by,
        created: m.created,
      })
    )

    return models.sort((a, b) => a.id.localeCompare(b.id))
  }

  /**
   * Stream a chat completion, yielding events as they arrive.
   * Handles SSE parsing, tool call assembly, thinking content, and usage tracking.
   */
  async *stream(
    model: ModelConfig,
    systemPrompt: string,
    messages: Message[],
    tools: ToolDefinition[],
    options: StreamOptions = {}
  ): AsyncGenerator<StreamEvent> {
    // State for assembling the response
    const output: AssistantMessage = {
      role: 'assistant',
      content: [],
      model: model.id,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
      stopReason: 'stop',
      timestamp: Date.now(),
    }

    const timeoutMs = requestTimeoutSeconds(model.requestTimeoutSeconds) * 1000
    const connection = new AbortController()
    const signal = options.signal
      ? AbortSignal.any([options.signal, connection.signal])
      : connection.signal
    let currentBlock: (AssistantContentBlock & { partialArgs?: string }) | null = null
    const responseCalls = new Map<string, ToolCallContent & { partialArgs?: string }>()
    // Track which reasoning field this model uses (reasoning_content, reasoning, reasoning_text)
    let reasoningField: string | null = null

    try {
      // Preparation and connection failures are turn outcomes too: throwing past the loop
      // would discard the tool calls and results it has already accumulated this run.
      if (model.keyError) {
        output.waitingKey = model.waitingKey
        throw new Error(model.keyError)
      }
      const response = await this.request(
        model,
        systemPrompt,
        // Older chat files store plain text for assistant replies. Keep those
        // records intact on disk and adapt only the provider request.
        messages.map(
          (message): Message =>
            (message.role === 'assistant' || message.role === 'toolResult') &&
            typeof message.content === 'string'
              ? { ...message, content: [{ type: 'text', text: message.content }] }
              : message
        ),
        tools,
        options,
        signal,
        connection,
        timeoutMs
      )
      if (!response.ok) {
        const errorText = await withDeadline(
          readTextLimited(response, 64 * 1024),
          timeoutMs,
          () => {
            console.debug('[Abele model] close: error response timeout')
            connection.abort()
          },
          () => mobileBackground.active
        ).catch(() => 'Unreadable or oversized error response')
        throw new Error(
          `HTTP ${response.status}: ${model.apiMode === 'responses' ? 'Responses request failed: ' : ''}${errorText}`
        )
      }
      if (!response.body) throw new Error('No response body')

      const adapter = model.apiMode === 'responses' ? new ResponsesStreamAdapter() : undefined
      for await (const chunk of this.parseSSE(response.body, signal, timeoutMs, adapter)) {
        if (!chunk || typeof chunk !== 'object') continue
        if (chunk.error) {
          throw new Error(
            typeof chunk.error === 'string'
              ? chunk.error
              : chunk.error.message || 'Provider returned a streaming error'
          )
        }

        // Track usage
        if (chunk.usage) {
          output.usage = this.parseUsage(chunk.usage)
        }

        const choice = chunk.choices?.[0]
        if (!choice) continue

        // Fallback usage from choice (some providers like Moonshot)
        if (choice.usage && !chunk.usage) {
          output.usage = this.parseUsage(choice.usage)
        }

        // Stop reason
        if (choice.finish_reason) {
          output.stopReason = this.mapStopReason(choice.finish_reason)
          if (output.stopReason === 'error') {
            output.errorMessage = `Provider stop reason: ${choice.finish_reason}`
          }
        }

        const delta = choice.delta
        if (!delta) continue

        // ── Text content ──
        if (delta.content != null && delta.content.length > 0) {
          if (!currentBlock || currentBlock.type !== 'text') {
            if (currentBlock) yield* this.finishBlock(currentBlock, output)
            currentBlock = { type: 'text', text: '' }
            yield { type: 'text_start' }
          }
          ;(currentBlock as TextContent).text += delta.content
          yield { type: 'text_delta', delta: delta.content }
        }

        // ── Thinking / reasoning content ──
        // Models use different fields: reasoning_content, reasoning, reasoning_text
        const thinkingFields = ['reasoning_content', 'reasoning', 'reasoning_text'] as const
        for (const field of thinkingFields) {
          const value = delta[field]
          if (value == null || value.length === 0) continue
          // Prevent duplicate content from providers that emit same data in multiple fields
          if (reasoningField && reasoningField !== field) continue
          reasoningField = field

          if (!currentBlock || currentBlock.type !== 'thinking') {
            if (currentBlock) yield* this.finishBlock(currentBlock, output)
            currentBlock = { type: 'thinking', thinking: '' }
            yield { type: 'thinking_start' }
          }
          ;(currentBlock as ThinkingContent).thinking += value
          yield { type: 'thinking_delta', delta: value }
          break
        }

        // ── Tool calls ──
        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const tcId = tc.id
            const tcName = tc.function?.name
            const tcArgs = tc.function?.arguments || ''

            if (model.apiMode === 'responses') {
              if (!tcId) throw new Error('Responses function call has no call ID')
              let call = responseCalls.get(tcId)
              if (!call) {
                call = {
                  type: 'toolCall',
                  id: tcId,
                  name: tcName || '',
                  arguments: {},
                  partialArgs: '',
                }
                responseCalls.set(tcId, call)
                yield { type: 'tool_call_start', toolCallId: call.id, toolName: call.name }
              }
              if (tcArgs) {
                call.partialArgs = (call.partialArgs || '') + tcArgs
                yield { type: 'tool_call_delta', delta: tcArgs, toolCallId: call.id }
              }
              continue
            }

            // New tool call starts when we get an ID
            if (tcId) {
              if (currentBlock) yield* this.finishBlock(currentBlock, output)
              currentBlock = {
                type: 'toolCall',
                id: this.sanitizeToolCallId(tcId),
                name: tcName || '',
                arguments: {},
                partialArgs: '',
              }
              yield {
                type: 'tool_call_start',
                toolCallId: currentBlock.id,
                toolName: currentBlock.name,
              }
            }

            // Accumulate argument deltas
            if (currentBlock?.type === 'toolCall' && tcArgs) {
              currentBlock.partialArgs = (currentBlock.partialArgs || '') + tcArgs
              yield { type: 'tool_call_delta', delta: tcArgs }
            }

            // Update name if provided later
            if (currentBlock?.type === 'toolCall' && tcName && !currentBlock.name) {
              ;(currentBlock as ToolCallContent).name = tcName
            }
          }
        }
      }
    } catch (err: unknown) {
      console.debug('[Abele model] request ended', {
        reason: options.signal?.aborted ? 'turn_signal' : 'transport_failure',
      })
      if (currentBlock) yield* this.finishBlock(currentBlock, output)
      for (const call of responseCalls.values()) yield* this.finishBlock(call, output)

      // Only Stop's signal is a user cancellation. A transport can also reject with
      // AbortError (for example its own timeout); that must remain a visible failure.
      if (options.signal?.aborted) {
        output.stopReason = 'aborted'
        yield { type: 'done', message: output }
        return
      }
      const msg = err instanceof Error ? err.message : String(err)
      output.stopReason = 'error'
      output.errorMessage = msg
      if (err instanceof KeyAddressWaits) output.waitingKey = err.destination
      yield { type: 'error', error: msg, message: output }
      return
    }

    // Finish any remaining block
    console.debug('[Abele model] usage', output.usage)
    if (currentBlock) yield* this.finishBlock(currentBlock, output)
    for (const call of responseCalls.values()) yield* this.finishBlock(call, output)

    const hasAnswer = output.content.some(
      (block) =>
        block.type === 'toolCall' || (block.type === 'text' && block.text.trim().length > 0)
    )
    if (output.stopReason === 'error' || !hasAnswer) {
      output.errorMessage ||=
        output.stopReason === 'length'
          ? 'Model reached its output token limit before producing an answer. Increase max output tokens or reduce thinking effort, then retry.'
          : 'Model completed without an answer. Retry the request.'
      output.stopReason = 'error'
      yield { type: 'error', error: output.errorMessage, message: output }
      return
    }
    yield { type: 'done', message: output }
  }

  // ── Vault image resolution ──────────────────────────────────

  private static readonly VAULT_PREFIX = 'vault:'

  /**
   * Replace vault: image references with base64 data URLs.
   * Only clones messages that actually contain vault references.
   */
  private static async resolveVaultImages(
    messages: Message[],
    signal: AbortSignal
  ): Promise<Message[]> {
    let cloned = false
    let result = messages

    for (let i = 0; i < result.length; i++) {
      const msg = result[i]
      if (msg.role !== 'user' || !Array.isArray(msg.content)) continue

      const parts = msg.content
      const hasVaultRef = parts.some(
        (p) => p.type === 'image_url' && p.image_url.url.startsWith(OpenAIClient.VAULT_PREFIX)
      )
      if (!hasVaultRef) continue

      if (!cloned) {
        result = [...messages]
        cloned = true
      }

      const resolvedParts = await Promise.all(
        parts.map(async (p) => {
          if (p.type !== 'image_url' || !p.image_url.url.startsWith(OpenAIClient.VAULT_PREFIX))
            return p
          const path = p.image_url.url.slice(OpenAIClient.VAULT_PREFIX.length)
          const dataUrl = await prepareVaultImage(path, signal)
          return dataUrl
            ? { type: 'image_url' as const, image_url: { url: dataUrl } }
            : { type: 'text' as const, text: `[Image unavailable: ${path}]` }
        })
      )

      result[i] = { ...msg, content: resolvedParts }
    }

    return result
  }

  // ── Internals ─────────────────────────────────────────────

  /** Keep converted history and the outgoing body in the request setup frame. */
  private async request(
    model: ModelConfig,
    systemPrompt: string,
    messages: Message[],
    tools: ToolDefinition[],
    options: StreamOptions,
    signal: AbortSignal,
    connection: AbortController,
    timeoutMs: number
  ): Promise<Response> {
    const resolved = await OpenAIClient.resolveVaultImages(messages, signal)
    const body = this.buildRequestBody(model, systemPrompt, resolved, tools, options)
    const serialized = await serializeRequest(body, signal)
    signal.throwIfAborted()
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${model.apiKey}`,
      ...clientHeaders(model.clientName),
    }
    checkRequest({ url: this.getUrl(model), headers }, SERVICE_REQUEST)
    // Both transports stream the answer and accept Stop's abort signal.
    return withDeadline(
      modelFetch(
        this.getUrl(model),
        {
          method: 'POST',
          headers,
          body: serialized,
          signal,
        },
        model.clientName
      ),
      timeoutMs,
      () => {
        console.debug('[Abele model] close: response headers timeout')
        connection.abort()
      },
      () => mobileBackground.active
    )
  }

  private getUrl(model: ModelConfig): string {
    const base = model.baseUrl.replace(/\/+$/, '')
    return `${base}/${model.apiMode === 'responses' ? 'responses' : 'chat/completions'}`
  }

  private buildRequestBody(
    model: ModelConfig,
    systemPrompt: string,
    messages: Message[],
    tools: ToolDefinition[],
    options: StreamOptions
  ): Record<string, unknown> {
    const openaiMessages = this.convertMessages(
      model.apiMode === 'responses' ? '' : systemPrompt,
      messages,
      model.supportsReasoning
    )
    if (model.apiMode === 'responses') {
      const input = openaiMessages.flatMap((message): Record<string, unknown>[] => {
        if (message.role === 'tool')
          return [
            {
              type: 'function_call_output',
              call_id: message.tool_call_id,
              output: message.content,
            },
          ]
        const items: Record<string, unknown>[] = []
        if (message.content)
          items.push({
            role: message.role,
            content: Array.isArray(message.content)
              ? message.content.map((part) =>
                  part.type === 'text'
                    ? { type: 'input_text', text: part.text }
                    : { type: 'input_image', image_url: part.image_url.url }
                )
              : message.content,
          })
        for (const call of message.tool_calls ?? [])
          items.push({
            type: 'function_call',
            call_id: call.id,
            name: call.function.name,
            arguments: call.function.arguments,
          })
        return items
      })
      const body: Record<string, unknown> = {
        model: model.id,
        stream: true,
        store: false,
        instructions: systemPrompt,
        input,
        max_output_tokens:
          options.maxTokens ||
          Math.min(model.maxTokens, OpenAIClient.DEFAULT_MAX_COMPLETION_TOKENS),
      }
      if (tools.length)
        body.tools = tools.map((tool) => ({ type: 'function', ...tool, strict: false }))
      if (options.reasoningEffort && model.supportsReasoning)
        body.reasoning = { effort: options.reasoningEffort, summary: 'auto' }
      if (options.temperature != null) body.temperature = options.temperature
      if (options.promptCacheKey && acceptsPromptCacheKey(model))
        body.prompt_cache_key = options.promptCacheKey
      return body
    }
    const openaiTools = this.convertTools(tools)

    const body: Record<string, unknown> = {
      model: model.id,
      messages: openaiMessages,
      stream: true,
      stream_options: { include_usage: true },
    }

    if (openaiTools.length > 0) {
      body.tools = openaiTools
    } else if (this.hasToolHistory(messages)) {
      // Some providers require tools param when conversation includes tool_calls
      body.tools = []
    }

    const maxTokens =
      options.maxTokens || Math.min(model.maxTokens, OpenAIClient.DEFAULT_MAX_COMPLETION_TOKENS)
    body.max_completion_tokens = maxTokens

    if (options.temperature != null) {
      body.temperature = options.temperature
    }

    if (!model.supportsReasoning && model.reasoningDisabled) {
      body.reasoning_effort = 'none'
    } else if (options.reasoningEffort && model.supportsReasoning) {
      body.reasoning_effort = options.reasoningEffort
    }

    if (options.promptCacheKey && acceptsPromptCacheKey(model))
      body.prompt_cache_key = options.promptCacheKey
    return body
  }

  private convertMessages(
    systemPrompt: string,
    messages: Message[],
    supportsReasoning: boolean
  ): OpenAIMessage[] {
    const result: OpenAIMessage[] = []

    if (systemPrompt) {
      result.push({ role: 'system', content: systemPrompt })
    }

    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i]

      if (msg.role === 'user') {
        if (Array.isArray(msg.content)) {
          // Multipart content (text + images)
          result.push({
            role: 'user',
            content: msg.content.map((p) =>
              p.type === 'text'
                ? { type: 'text' as const, text: p.text }
                : { type: 'image_url' as const, image_url: p.image_url }
            ),
          })
        } else {
          result.push({ role: 'user', content: msg.content })
        }
        continue
      }

      if (msg.role === 'system') {
        result.push({ role: 'system', content: msg.content })
        continue
      }

      if (msg.role === 'assistant') {
        // Only an empty cut-off answer needs a placeholder. Streamed words remain history.
        if (
          (msg.stopReason === 'error' || msg.stopReason === 'aborted') &&
          !msg.content.some(
            (block) => block.type === 'toolCall' || (block.type === 'text' && block.text.trim())
          )
        ) {
          result.push({ role: 'assistant', content: '[Response interrupted]' })
          continue
        }

        const textParts = msg.content.filter((b): b is TextContent => b.type === 'text')
        const toolCalls = msg.content.filter((b): b is ToolCallContent => b.type === 'toolCall')
        const thinkingParts = msg.content.filter((b): b is ThinkingContent => b.type === 'thinking')

        const text = textParts.map((t) => t.text).join('')
        const openaiMsg: OpenAIMessage = {
          role: 'assistant',
          content: text || '',
        }

        // Include reasoning_content only when sending to a reasoning model
        if (thinkingParts.length > 0 && supportsReasoning) {
          openaiMsg.reasoning_content = thinkingParts.map((t) => t.thinking).join('')
        }

        if (toolCalls.length > 0) {
          openaiMsg.tool_calls = toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function' as const,
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.arguments),
            },
          }))
        }

        result.push(openaiMsg)

        continue
      }

      if (msg.role === 'toolResult') {
        const text = msg.content.map((c) => c.text).join('\n')
        result.push({
          role: 'tool',
          content: text || '(empty result)',
          tool_call_id: msg.toolCallId,
        })
        continue
      }
    }

    return repairOpenAIToolHistory(result)
  }

  private convertTools(tools: ToolDefinition[]): OpenAITool[] {
    return tools.map((t) => ({
      type: 'function' as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
        strict: false,
      },
    }))
  }

  private hasToolHistory(messages: Message[]): boolean {
    return messages.some(
      (m) =>
        m.role === 'toolResult' ||
        (m.role === 'assistant' && m.content.some((b) => b.type === 'toolCall'))
    )
  }

  private *finishBlock(
    block: AssistantContentBlock & { partialArgs?: string },
    output: AssistantMessage
  ): Generator<StreamEvent> {
    if (block.type === 'text') {
      output.content.push({ type: 'text', text: (block as TextContent).text })
      yield { type: 'text_end', text: (block as TextContent).text }
    } else if (block.type === 'thinking') {
      output.content.push({ type: 'thinking', thinking: (block as ThinkingContent).thinking })
      yield { type: 'thinking_end', thinking: (block as ThinkingContent).thinking }
    } else if (block.type === 'toolCall') {
      // Parse accumulated partial args
      const tc = block
      if (tc.partialArgs) {
        tc.arguments = this.parseJsonSafe(tc.partialArgs)
      }
      delete tc.partialArgs
      const clean: ToolCallContent = {
        type: 'toolCall',
        id: tc.id,
        name: tc.name,
        arguments: tc.arguments,
      }
      output.content.push(clean)
      yield { type: 'tool_call_end', toolCall: clean }
    }
  }

  private mapStopReason(reason: string): StopReason {
    switch (reason) {
      case 'stop':
      case 'end':
        return 'stop'
      case 'length':
        return 'length'
      case 'function_call':
      case 'tool_calls':
        return 'toolUse'
      case 'content_filter':
      case 'network_error':
      case 'error':
        return 'error'
      default:
        // Providers extend their completion vocabulary. An unknown end marker is not proof
        // the answer failed: keep its content rather than discarding an otherwise valid turn.
        return 'stop'
    }
  }

  private parseUsage(usage: ChunkUsage): Usage {
    const promptTokens = usage.prompt_tokens || 0
    const completionTokens = usage.completion_tokens || 0
    const reasoningTokens = usage.completion_tokens_details?.reasoning_tokens || 0

    const reportedCached = usage.prompt_tokens_details?.cached_tokens || 0
    const cacheWrite = usage.prompt_tokens_details?.cache_write_tokens || 0
    // Correction: some providers count cacheWrite in cachedTokens
    const cacheRead = cacheWrite > 0 ? Math.max(0, reportedCached - cacheWrite) : reportedCached
    const input = Math.max(0, promptTokens - cacheRead - cacheWrite)
    // Reasoning is normally part of the completion count. It is added only when the reported
    // total shows a provider that counts it apart.
    const separate = (usage.total_tokens ?? 0) >= promptTokens + completionTokens + reasoningTokens
    const output = completionTokens + (separate ? reasoningTokens : 0)

    return {
      input,
      output,
      cacheRead,
      cacheWrite,
      totalTokens: input + output + cacheRead + cacheWrite,
    }
  }

  private sanitizeToolCallId(id: string): string {
    // Some providers generate very long IDs with special chars (e.g. pipe-separated)
    let clean = id.includes('|') ? id.split('|')[0] : id
    clean = clean.replace(/[^a-zA-Z0-9_-]/g, '')
    return clean.slice(0, OpenAIClient.MAX_TOOL_CALL_ID_LENGTH)
  }

  private parseJsonSafe(raw: string): Record<string, unknown> {
    if (!raw || !raw.trim()) return {}
    try {
      return JSON.parse(raw)
    } catch {
      // Try to fix common partial JSON issues
      try {
        let fixed = raw
        const opens = (fixed.match(/\{/g) || []).length
        const closes = (fixed.match(/\}/g) || []).length
        for (let i = 0; i < opens - closes; i++) fixed += '}'
        return JSON.parse(fixed)
      } catch {
        console.warn('[Abele] Failed to parse tool arguments:', raw.slice(0, 200))
        return {}
      }
    }
  }

  /**
   * Parse Server-Sent Events from a ReadableStream.
   * Handles `data: [DONE]`, multi-line data fields, and partial chunks.
   */
  private async *parseSSE(
    body: ReadableStream<Uint8Array>,
    signal?: AbortSignal,
    timeoutMs = requestTimeoutSeconds(undefined) * 1000,
    adapter?: ResponsesStreamAdapter
  ): AsyncGenerator<StreamChunk> {
    const reader = body.getReader()
    const abort = () => {
      void reader.cancel().catch(() => {})
    }
    signal?.addEventListener('abort', abort, { once: true })
    const decoder = new TextDecoder()
    let buffer = ''
    let dataLines: string[] = []
    let bytes = 0
    let eventSize = 0
    let completed = false

    try {
      while (true) {
        signal?.throwIfAborted()

        const { done, value } = await withDeadline(
          reader.read(),
          timeoutMs,
          () => {
            console.debug('[Abele model] close: stream read timeout')
            void reader.cancel().catch(() => {})
          },
          () => mobileBackground.active
        )
        signal?.throwIfAborted()
        if (done) break
        bytes += value.byteLength
        if (bytes > 20 * 1024 * 1024) throw new Error('Chat response too large')
        buffer += decoder.decode(value, { stream: true })
        if (buffer.length > 2 * 1024 * 1024) throw new Error('Chat event too large')

        // Process complete lines
        const lines = buffer.split('\n')
        buffer = lines.pop() || '' // Keep incomplete last line in buffer

        for (const line of lines) {
          const stripped = line.replace(/\r$/, '')

          // Empty line = end of event, dispatch accumulated data
          if (!stripped) {
            if (dataLines.length > 0) {
              const jsonStr = dataLines.join('\n')
              dataLines = []
              eventSize = 0
              for (const chunk of eventChunks(jsonStr, adapter)) {
                if (chunk?.choices?.[0]?.finish_reason || adapter?.completed) completed = true
                yield chunk
              }
              if (adapter?.completed) return
            }
            continue
          }

          if (stripped.startsWith(':')) continue // SSE comment

          if (stripped === 'data: [DONE]') {
            if (!adapter || adapter.completed) return
            throw new Error('Model response ended before completion. Retry the request.')
          }

          eventSize += stripped.length
          if (eventSize > 2 * 1024 * 1024) throw new Error('Chat event too large')
          if (stripped.startsWith('data: ')) {
            dataLines.push(stripped.slice(6))
          } else if (stripped.startsWith('data:')) {
            dataLines.push(stripped.slice(5))
          }
        }
      }

      // Flush remaining data lines (stream ended without trailing empty line)
      if (dataLines.length > 0) {
        const jsonStr = dataLines.join('\n')
        for (const chunk of eventChunks(jsonStr, adapter)) {
          if (chunk?.choices?.[0]?.finish_reason || adapter?.completed) completed = true
          yield chunk
        }
      }
      // A proxy may close HTTP 200 while the model is still reasoning. EOF is not
      // a successful turn unless it carried a finish reason or the [DONE] sentinel.
      if (!completed)
        throw new Error(
          'Model response ended before completion; the connection may have timed out. Retry the request.'
        )
    } finally {
      console.debug('[Abele model] stream close', {
        reason: completed ? 'complete' : signal?.aborted ? 'aborted' : 'incomplete',
      })
      void reader.cancel().catch(() => {})
      signal?.removeEventListener('abort', abort)
      reader.releaseLock()
    }
  }
}
