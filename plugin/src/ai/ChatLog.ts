import type { ChatMessage, ChatMetadata } from './types'
import type { Message, AgentToolResult } from './client'
import { MetadataRecordReader, applyMetadataRecord } from './chatMetadataRecord'
import {
  IMMEDIATE_CHAT_LENGTH,
  finishChatWork,
  finishChatWorkCooperatively,
} from './log/cooperativeWork'
import {
  CHAT_FORMAT_VERSION,
  COMPACT_MARKER,
  type ParsedChat,
  META_PREFIX,
  isMetadataLine,
  MSG_START,
  logLines,
  isTorn,
  RECORD_START,
  salvageGlued,
  parseLegacy,
} from './log/chatRecords'
import { mergeMetadataEvidence } from './log/chatMetadataHistory'
import type { ChatWritePlan } from './log/ChatLogWriter'

export { finishChatWorkCooperatively } from './log/cooperativeWork'
export {
  CHAT_FORMAT_VERSION,
  type ChatSnapshot,
  type ParsedChat,
  serializeMetadata,
  serializeChat,
} from './log/chatRecords'
export {
  parseChatMetadata,
  appendedChatMetadata,
  parseChatMetadataCooperatively,
  mergeMetadataEvidence,
} from './log/chatMetadataHistory'
export {
  appendOwner,
  appendBase,
  recordEvidence,
  evidenceNow,
  type ChatWritePlan,
  compactionDigest,
  ChatLogWriter,
} from './log/ChatLogWriter'

/** Keep placement independent of the model-facing paged output. */
export function nodeCommandIdentity(name: string, result: AgentToolResult) {
  if (!['node_command_run', 'node_git_integrate'].includes(name)) return undefined
  const text = result.stored?.text ?? result.content.map((part) => part.text).join('')
  try {
    const value: unknown = JSON.parse(text)
    if (
      value &&
      typeof value === 'object' &&
      'session_id' in value &&
      typeof value.session_id === 'string' &&
      'run_id' in value &&
      typeof value.run_id === 'string'
    )
      return { session_id: value.session_id, run_id: value.run_id }
  } catch {
    // Older chats saved only the preview on the visible call. Read complete top-level
    // scalar fields before the cut, never matching identities inside command output.
    if (!text.trimStart().startsWith('{')) return undefined
    const field =
      /\s*("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*"|null|true|false|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*([,}])/y
    field.lastIndex = text.indexOf('{') + 1
    const identity: Record<string, unknown> = {}
    let match: RegExpExecArray | null
    while ((match = field.exec(text))) {
      try {
        const key: unknown = JSON.parse(match[1])
        if (key === 'session_id' || key === 'run_id') identity[key] = JSON.parse(match[2])
      } catch {
        return undefined
      }
      if (typeof identity.session_id === 'string' && typeof identity.run_id === 'string')
        return { session_id: identity.session_id, run_id: identity.run_id }
      if (match[3] === '}') break
    }
  }
  return undefined
}

/**
 * Reads either version.
 *
 * A version 2 file starts with a record naming its version; a version 1 file starts with `{`
 * on its own line, which is not valid JSON, or is a whole object with no `v`. Either way the
 * first line settles it without reading the rest twice.
 */
/** Conversation-only readers need branch topology, but never private internal records. */
export function parseChat(content: string, conversationOnly = false): ParsedChat {
  return finishChatWork(parseChatSteps(content, conversationOnly))
}

/** Ordinary opens share the exact codec, but give input and painting time between records. */
export function parseChatCooperatively(
  content: string,
  conversationOnly = false
): Promise<ParsedChat> {
  // Tiny transcripts finish within one task; scheduling a fresh task here makes ordinary
  // chat and comment opens needlessly lag behind the caller's current presentation update.
  if (content.length <= IMMEDIATE_CHAT_LENGTH)
    return Promise.resolve(parseChat(content, conversationOnly))
  return finishChatWorkCooperatively(parseChatSteps(content, conversationOnly))
}

/** A canonical cold open needs display records and derived tool links, but no model history. */
export function parseColdChatDisplay(content: string): Promise<{
  parsed: ParsedChat & { metadata: ChatMetadata }
  hasInternalMessages: boolean
  compactedThrough?: string | null
} | null> {
  if (!content.startsWith(META_PREFIX) || isTorn(content)) return Promise.resolve(null)
  function* read(): Generator<
    void,
    {
      parsed: ParsedChat & { metadata: ChatMetadata }
      hasInternalMessages: boolean
      compactedThrough?: string | null
    } | null
  > {
    const display: DisplayEvidence = { hasInternalMessages: false }
    const parsed: ParsedChat = yield* parseChatSteps(content, false, display)
    if (
      parsed.damaged ||
      parsed.metadata?.type !== 'abele-chat' ||
      parsed.messages.length <= 500 ||
      parsed.messages[0]?.parentId ||
      (parsed.metadata.activeLeafId && parsed.metadata.activeLeafId !== parsed.messages.at(-1)?.id)
    )
      return null
    for (let index = 0; index < parsed.messages.length; index++) {
      const message = parsed.messages[index]
      if (!message.id || (index > 0 && message.parentId !== parsed.messages[index - 1].id))
        return null
      yield
    }
    return {
      parsed: { ...parsed, metadata: parsed.metadata, internalMessages: [] },
      hasInternalMessages: display.hasInternalMessages,
      compactedThrough: display.compactedThrough,
    }
  }
  return finishChatWorkCooperatively(read())
}

/** Display-cache input comes from committed bytes, never a snapshot changing during IO. */
interface DisplayEvidence {
  hasInternalMessages: boolean
  compactedThrough?: string | null
}

export function writtenChatMessages(plan: Exclude<ChatWritePlan, { kind: 'noop' }>): Promise<
  DisplayEvidence & {
    messages: ChatMessage[]
  }
> {
  function* read(): Generator<void, DisplayEvidence & { messages: ChatMessage[] }> {
    const messages: ChatMessage[] = []
    const display: DisplayEvidence = { hasInternalMessages: false }
    for (const line of logLines(plan.kind === 'append' ? plan.data : plan.content)) {
      if (line.startsWith(MSG_START)) {
        const { k, ...message } = JSON.parse(line)
        void k
        messages.push(message as ChatMessage)
      } else if (line.startsWith('{"k":"int"')) {
        display.hasInternalMessages = true
        if (line.includes(COMPACT_MARKER)) {
          const row = JSON.parse(line) as Message
          if (row.role === 'system' && row.content.startsWith(COMPACT_MARKER))
            display.compactedThrough = row.chatMessageId ?? null
        }
      }
      yield
    }
    return { messages, ...display }
  }
  if (plan.kind === 'append' && plan.data.length <= IMMEDIATE_CHAT_LENGTH)
    return Promise.resolve(finishChatWork(read()))
  return finishChatWorkCooperatively(read())
}

function* parseChatSteps(
  content: string,
  conversationOnly: boolean,
  display?: DisplayEvidence
): Generator<void, ParsedChat> {
  const firstLine = content.slice(
    0,
    content.indexOf('\n') === -1 ? undefined : content.indexOf('\n')
  )

  let head: unknown = null
  try {
    head = JSON.parse(firstLine)
  } catch {
    head = null
  }

  const isLog =
    !!head &&
    typeof head === 'object' &&
    (head as { k?: string }).k === 'meta' &&
    typeof (head as { v?: number }).v === 'number'

  const parsed = isLog ? yield* parseLog(content, conversationOnly, display) : parseLegacy(content)
  if (conversationOnly) {
    parsed.internalMessages = []
    return parsed
  }
  const storedRuns = new Map<string, { session_id: string; run_id: string }>()
  for (const message of parsed.internalMessages) {
    yield
    if (message.role !== 'toolResult' || !message.stored) continue
    const identity = nodeCommandIdentity(message.toolName, {
      content: message.content,
      stored: message.stored,
    })
    if (identity) storedRuns.set(message.toolCallId, identity)
  }
  for (let index = 0; index < parsed.messages.length; index++) {
    yield
    const message = parsed.messages[index]
    if (
      message.nodeCommandRun ||
      !message.toolCallId ||
      !['node_command_run', 'node_git_integrate'].includes(message.toolName ?? '')
    )
      continue
    const identity = storedRuns.get(message.toolCallId)
    if (identity) parsed.messages[index] = { ...message, nodeCommandRun: identity }
  }
  return parsed
}

/** Discovery retains metadata and terminal tool identities, never a transcript. */
export interface ChatAttentionSnapshot {
  metadata: ChatMetadata | null
  records: number
  damaged: number
  torn: boolean
  version: 1 | 2
}

/** Validate the log cooperatively without constructing message or internal-message arrays.
 * The adapter has no portable range-read API, but parsing can still yield within a large file.
 * Retain last-wins tool records exactly as parseChat does, including legacy resolutions. */
export async function parseChatAttention(
  content: string,
  yieldControl: () => Promise<void>
): Promise<ChatAttentionSnapshot> {
  const firstEnd = content.indexOf('\n')
  let head
  try {
    head = JSON.parse(content.slice(0, firstEnd < 0 ? undefined : firstEnd))
  } catch {
    /* legacy */
  }
  if (!head || head.k !== 'meta' || typeof head.v !== 'number') {
    await yieldControl()
    const parsed = parseChat(content)
    return withToolResolutions(parsed, parsed.messages)
  }
  let metadata: ChatMetadata | null = null
  const metadataReader = new MetadataRecordReader()
  let records = 0,
    damaged = 0,
    offset = 0,
    budget = 0
  const tools = new Map<string, Pick<ChatMessage, 'toolCallId' | 'toolResult' | 'toolStatus'>>()
  while (offset < content.length) {
    const end = content.indexOf('\n', offset)
    const line = content.slice(offset, end < 0 ? undefined : end)
    offset = end < 0 ? content.length : end + 1
    budget += line.length
    if (budget >= 256 * 1024) {
      await yieldControl()
      budget = 0
    }
    if (!line.trim()) continue
    try {
      const record = isMetadataLine(line) ? metadataReader.read(line) : JSON.parse(line)
      records++
      if (record.k === 'meta' || record.k === 'meta-delta') {
        metadata = mergeMetadataEvidence(applyMetadataRecord(record, metadata), metadata)
      } else if (record.k === 'msg') {
        // An update without a result replaces an older result for the same message ID.
        if (record.toolCallId)
          tools.set(record.id, {
            toolCallId: record.toolCallId,
            toolResult: record.toolResult === undefined ? undefined : '',
            toolStatus: record.toolStatus,
          })
        else tools.delete(record.id)
      }
    } catch {
      damaged++
      // A glued complete record still counts when comparing a safety copy with the main log.
      records += salvageGlued(line).length
    }
  }
  return withToolResolutions(
    { metadata, records, damaged, torn: isTorn(content), version: 2 },
    tools.values()
  )
}

function withToolResolutions(
  parsed: ChatAttentionSnapshot,
  messages: Iterable<Pick<ChatMessage, 'toolCallId' | 'toolResult' | 'toolStatus'>>
): ChatAttentionSnapshot {
  if (!parsed.metadata)
    return {
      metadata: null,
      records: parsed.records,
      damaged: parsed.damaged,
      torn: parsed.torn,
      version: parsed.version,
    }
  const resolved = new Set(parsed.metadata.attention?.resolved ?? [])
  for (const message of messages)
    if (
      message.toolCallId &&
      (message.toolResult !== undefined || message.toolStatus === 'rejected')
    )
      resolved.add(message.toolCallId)
  return {
    metadata: {
      ...parsed.metadata,
      attention: { ...parsed.metadata.attention, resolved: [...resolved] },
    },
    records: parsed.records,
    damaged: parsed.damaged,
    torn: parsed.torn,
    version: parsed.version,
  }
}

/** Reduce canonical JSONL without allocating its private records. Keep all other lines so
 * the existing codec still owns last-wins messages, metadata and damaged-line recovery.
 * Scan bounded pieces, including within an unusually long private line, to let the UI run.
 * Legacy single-object chats retain the compatibility parser. */
export async function conversationLog(
  content: string,
  yieldControl: () => Promise<void>
): Promise<string> {
  const source = content.trimStart()
  if (!source.startsWith(META_PREFIX)) return content
  const kept: string[] = []
  let start = 0
  let offset = 0
  let budget = 0
  let yieldedAt = performance.now()
  const cooperate = async () => {
    if (performance.now() - yieldedAt < 8) return
    await yieldControl()
    yieldedAt = performance.now()
  }
  while (offset < source.length) {
    const stop = Math.min(offset + 256 * 1024, source.length)
    const relativeEnd = source.slice(offset, stop).indexOf('\n')
    const end = relativeEnd < 0 ? -1 : offset + relativeEnd
    if (end < 0 || end >= stop) {
      offset = stop
      budget += 256 * 1024
      if (offset < source.length) {
        await cooperate()
        budget = 0
        continue
      }
    } else {
      offset = end + 1
      budget += offset - start
    }
    const line = source.slice(start, end < 0 ? undefined : end)
    if (!line.startsWith('{"k":"int"')) kept.push(line)
    else {
      // Preserve a complete public record glued to a torn private line. Search in bounded
      // windows: escaped JSON strings cannot contain an unescaped record opening.
      for (let at = 1; at < line.length; at += 256 * 1024) {
        const part = line.slice(at, at + 256 * 1024 + 32)
        const record = [...part.matchAll(RECORD_START)].find(
          (match) => !match[0].startsWith('{"k":"int"')
        )
        if (record) {
          // A nested object inside a valid private record is not a public record.
          // Keep the original line: parseLog validates it before attempting salvage.
          kept.push(line)
          break
        }
        if (at + 256 * 1024 < line.length) await cooperate()
      }
    }
    start = offset
    if (budget >= 256 * 1024) {
      await cooperate()
      budget = 0
    }
  }
  return kept.join('\n') + '\n'
}

function* parseLog(
  content: string,
  conversationOnly = false,
  display?: DisplayEvidence
): Generator<void, ParsedChat> {
  let metadata: ChatMetadata | null = null
  const messages: ChatMessage[] = []
  const positions = new Map<string, number>()
  const messageLengths: number[] | undefined = conversationOnly || display ? undefined : []
  let obsoleteMessageLength = 0
  const internalMessages: Message[] = []
  let records = 0
  let damaged = 0
  let knownFormat = true
  const metadataReader = new MetadataRecordReader()

  for (const line of logLines(content)) {
    yield
    if (!line.trim()) continue

    // Skip canonical private records before JSON allocation. A glued public record must
    // still reach the existing salvage path; escaped JSON inside tool text cannot match.
    if (
      conversationOnly &&
      line.startsWith('{"k":"int"') &&
      ![...line.matchAll(RECORD_START)].some((match) => match.index > 0)
    )
      continue

    let found: Record<string, unknown>[]
    try {
      found = [isMetadataLine(line) ? metadataReader.read(line) : JSON.parse(line)]
    } catch {
      // A write torn by a crash loses its last line and nothing else, which is the point of
      // the format. Anything else here is a hand-edit that went wrong — or a torn line that
      // the next session's first append was glued onto, whose record is still whole at its end.
      damaged++
      found = salvageGlued(line)
    }
    for (const record of found) {
      records++

      if (record.k === 'meta' || record.k === 'meta-delta') {
        if (record.v !== CHAT_FORMAT_VERSION) knownFormat = false
        try {
          metadata = mergeMetadataEvidence(applyMetadataRecord(record, metadata), metadata)
        } catch {
          damaged++
        }
      } else if (record.k === 'msg') {
        const { k, ...rest } = record
        void k
        const message = rest as unknown as ChatMessage
        const at = positions.get(message.id)
        if (at === undefined) {
          positions.set(message.id, messages.length)
          messages.push(message)
          messageLengths?.push(line.length + 1)
        } else {
          if (messageLengths) {
            obsoleteMessageLength += messageLengths[at]
            messageLengths[at] = line.length + 1
          }
          messages[at] = message
        }
      } else if (record.k === 'int') {
        if (display) {
          display.hasInternalMessages = true
          if (
            record.role === 'system' &&
            typeof record.content === 'string' &&
            record.content.startsWith(COMPACT_MARKER)
          )
            display.compactedThrough =
              typeof record.chatMessageId === 'string' ? record.chatMessageId : null
          if (record.role !== 'toolResult' || !record.stored) continue
        }
        const { k, ...rest } = record
        void k
        internalMessages.push(rest as unknown as Message)
      } else knownFormat = false
    }
  }

  return {
    metadata,
    messages,
    internalMessages,
    records,
    obsoleteMessageLength: knownFormat && messageLengths ? obsoleteMessageLength : undefined,
    compactionSource: knownFormat && messageLengths ? content : undefined,
    version: 2,
    damaged,
    torn: isTorn(content),
  }
}

/** Bump when the cached history dates need to be derived again from existing files. */
export const MESSAGE_TIMES_VERSION = 2

/** Only sent conversation turns date a chat, not maintenance, tools or unsent drafts. */
export function conversationMessageTime(message: Partial<ChatMessage>): number {
  const at = message.timestamp
  if (message.role !== 'user' && message.role !== 'assistant') return 0
  return !message.draft && typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : 0
}

/**
 * When the conversation began and when it was last written in: the earliest and the latest of
 * its sent user and assistant messages' own timestamps, 0 when none have dates.
 *
 * What the history is ordered by. The file's modification time is not: it moves for a new title,
 * a summary, a recap, a note renamed, sync from another device — none of which is somebody
 * writing in the chat. A message rewritten later — a tool's result arriving — keeps the time it
 * was written at, so it moves nothing either. Only message records are parsed; the agent's own
 * records, most of a long chat's file, are skipped by their first characters.
 */
export function messageTimes(content: string): { first: number; last: number } {
  return finishChatWork(messageTimeSteps(content))
}

export function messageTimesCooperatively(
  content: string
): Promise<{ first: number; last: number }> {
  if (content.length <= IMMEDIATE_CHAT_LENGTH) return Promise.resolve(messageTimes(content))
  return finishChatWorkCooperatively(messageTimeSteps(content))
}

function* messageTimeSteps(content: string): Generator<void, { first: number; last: number }> {
  let first = 0
  let last = 0
  const take = (message: Partial<ChatMessage>) => {
    const at = conversationMessageTime(message)
    if (!at) return
    if (!first || at < first) first = at
    if (at > last) last = at
  }

  if (!content.startsWith(META_PREFIX)) {
    const parsed = yield* parseChatSteps(content, false)
    for (const message of parsed.messages) {
      yield
      take(message)
    }
    return { first, last }
  }
  for (const line of logLines(content)) {
    yield
    if (!line.startsWith(MSG_START)) continue
    try {
      take(JSON.parse(line) as Partial<ChatMessage>)
    } catch {
      // A torn line: the chat skips it too.
    }
  }
  return { first, last }
}
