import type { ToolContext } from '../toolContext'
import type { Destination } from '@/secrets/DestinationPolicy'

// ── Message types ────────────────────────────────────────────

export interface TextContent {
  type: 'text'
  text: string
}

export interface ThinkingContent {
  type: 'thinking'
  thinking: string
}

export interface ToolCallContent {
  /** Pinned from the request's tool list, never supplied by the provider. */
  permissionKey?: string
  destinationKey?: string
  type: 'toolCall'
  id: string
  name: string
  arguments: Record<string, unknown>
}

export type AssistantContentBlock = TextContent | ThinkingContent | ToolCallContent

export interface ImageUrlContent {
  type: 'image_url'
  image_url: { url: string }
}

export type UserContentPart = TextContent | ImageUrlContent

export interface UserMessage {
  role: 'user'
  provenance?: 'tool-injection' | 'note-annotation' | 'chat-wake'
  content: string | UserContentPart[]
  timestamp: number
  chatMessageId?: string
  /** Notes whose text this message handed the agent — its attachments. See `ReadMark`. */
  reads?: ReadMark[]
}

export interface AssistantMessage {
  role: 'assistant'
  content: AssistantContentBlock[]
  model: string
  usage: Usage
  stopReason: StopReason
  errorMessage?: string
  /** The failure is this key waiting for its address; its name alone could mean another key. */
  waitingKey?: Destination
  timestamp: number
  chatMessageId?: string
}

export interface ToolResultMessage {
  backgroundOutputReference?: string
  role: 'toolResult'
  toolCallId: string
  toolName: string
  content: TextContent[]
  isError: boolean
  timestamp: number
  /** Messages to inject after this tool result (e.g. user message with image) */
  injectMessages?: Message[]
  /** Synthetic stop pairing, never presented as a tool-produced result. */
  interruption?: import('./toolInterruption').ToolInterruption
  chatMessageId?: string
  /** What this call showed the agent of a file, or left in it. See `ReadMark`. */
  reads?: ReadMark[]
  /**
   * The whole of a result too big to send, when `content` is only the start of it. The model is
   * never sent this; `read_result` reads it by its key. See `resultStore.ts`.
   */
  stored?: StoredResult
}

/** A tool's whole answer, kept beside the shortened one the model was sent. */
export interface StoredResult {
  /** What the agent names it by, e.g. `r1a2b3c4d`. */
  key: string
  text: string
}

/**
 * The state of one file as the agent last saw it: by reading it, by having it attached, or by
 * writing it itself. It travels on the message that carried it, so a read counts exactly while
 * that message is in what the model is sent — a compacted, abandoned or never-saved turn takes
 * its reads with it. `readGuard.ts` is what reads these.
 */
export interface ReadMark {
  path: string
  /** `contentHash` of the file's text at that moment. */
  hash: string
  /** Milliseconds since the epoch. */
  at: number
  via: 'read' | 'attachment' | 'write'
  /** Source UTF-16 characters (1-based, inclusive) seen by a bounded deck read.
   * Kept separately from file-line windows; absence of both ranges means the whole file. */
  chars?: [number, number]
  totalChars?: number
  /** Set when only these lines (1-based, inclusive) were seen; absent for a whole/character read. */
  lines?: [number, number]
  /**
   * How many lines the file had, with `lines`: what lets two windows read one after the other
   * add up to the whole file.
   */
  total?: number
}

export interface SystemMessage {
  role: 'system'
  /** Immutable per-request context, retained on its branch to keep earlier request bytes. */
  contextSnapshot?: boolean
  compactionOutcome?: { callId: string; tokens: number }
  compactionNotice?: number
  content: string
  timestamp: number
  chatMessageId?: string
}

export type Message = UserMessage | AssistantMessage | ToolResultMessage | SystemMessage

export type StopReason = 'stop' | 'length' | 'toolUse' | 'error' | 'aborted'

export interface Usage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  totalTokens: number
}

export const EMPTY_USAGE: Usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
}

// ── Tool types ──────────────────────────────────────────────

export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown> // JSON Schema object
}

export interface AgentTool extends ToolDefinition {
  /** Stable permission identity when the provider-facing name is only an alias. */
  permissionKey?: string
  /** Execution destination retained separately from saved per-agent permissions. */
  destinationKey?: string
  label: string
  /** The group the settings show it in, for tools that bring their own (an MCP server's). */
  category?: string
  execute: (
    toolCallId: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
    ctx?: ToolContext
  ) => Promise<AgentToolResult>
}

export interface AgentToolResult {
  content: TextContent[]
  details?: unknown
  /** Extra messages injected into conversation after the tool result (e.g. image user messages) */
  injectMessages?: Message[]
  /**
   * The text of a file this call read or left behind, as the tool saw it. Only the session's
   * read guard looks at it; it turns it into the `reads` of the tool's result message.
   */
  seen?: {
    path: string
    hash: string
    lines?: [number, number]
    total?: number
    chars?: [number, number]
    totalChars?: number
  }
  /** Filled by the session's read guard, carried onto the result message by whoever makes it. */
  reads?: ReadMark[]
  /** Filled by the session's result store when the answer was too big to send whole. */
  stored?: StoredResult
}

// ── Model / Provider types ──────────────────────────────────

export interface ModelConfig {
  id: string
  name: string
  baseUrl: string
  /** Absent preserves Chat Completions. */
  apiMode?: 'chat-completions' | 'responses'
  /** Provider capability; absent enables only the known direct OpenAI endpoint. */
  promptCacheKey?: boolean
  clientName?: string
  apiKey: string
  /** Seconds to connect or wait for the next response chunk. Defaults to 60. */
  requestTimeoutSeconds?: number
  /** A stored key is held until its destination is approved on this device. */
  keyError?: string
  /** Which key and address `keyError` is about. */
  waitingKey?: Destination
  contextWindow: number
  maxTokens: number
  supportsReasoning: boolean
  /** Explicit off choice; absent preserves the provider's default. */
  reasoningDisabled?: boolean
  reasoningEffort?: 'low' | 'medium' | 'high'
}

export interface StreamOptions {
  promptCacheKey?: string
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
  reasoningEffort?: 'low' | 'medium' | 'high'
}

// ── Event types ─────────────────────────────────────────────

export type StreamEvent =
  | { type: 'text_start' }
  | { type: 'text_delta'; delta: string }
  | { type: 'text_end'; text: string }
  | { type: 'thinking_start' }
  | { type: 'thinking_delta'; delta: string }
  | { type: 'thinking_end'; thinking: string }
  | { type: 'tool_call_start'; toolCallId: string; toolName: string }
  | { type: 'tool_call_delta'; delta: string; toolCallId?: string }
  | { type: 'tool_call_end'; toolCall: ToolCallContent }
  | { type: 'done'; message: AssistantMessage }
  | { type: 'error'; error: string; message?: AssistantMessage }

export type AgentEvent =
  | { type: 'agent_start' }
  | { type: 'agent_end' }
  | { type: 'reconnecting'; state: 'waiting' | 'connecting' | null }
  | { type: 'message_start'; message: Message }
  | { type: 'message_end'; message: Message }
  | { type: 'stream_event'; event: StreamEvent }
  | { type: 'tool_start'; toolCallId: string; toolName: string; args: Record<string, unknown> }
  | {
      type: 'tool_interrupted'
      call: ToolCallContent
      interruption: import('./toolInterruption').ToolInterruption
    }
  | {
      type: 'tool_end'
      toolCallId: string
      toolName: string
      result: AgentToolResult
      isError: boolean
    }
