import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import type { ChatMessage, ChatMetadata } from './types'
import { MetadataRecordReader, applyMetadataRecord, metadataDelta } from './chatMetadataRecord'
import type { Message, AgentToolResult } from './client'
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

/** Kept self-contained with the log codec: only positive records retire an identity. */
function settledAttention(state: NonNullable<ChatMetadata['attention']> = {}): Set<string> {
  const settled = new Set(state.resolved ?? [])
  for (const error of state.errors ?? []) if (error.seen) settled.add(error.id)
  if (state.run?.status === 'done') settled.add(state.run.id)
  if (state.question && ['answered', 'cancelled'].includes(state.question.status))
    settled.add(state.question.id)
  // Metadata is appended on every checkpoint. Avoid allocating entry tuples and several
  // intermediate arrays for every historical copy of the (potentially large) tool ledger.
  for (const id of Object.keys(state.tools ?? {})) if (state.tools![id] === 'done') settled.add(id)
  return settled
}

/**
 * The `.abchat` file format.
 *
 * Version 2 is a log: one JSON record per line, appended as the conversation goes. Version 1
 * was a single JSON object rewritten in full on every change, which cost time proportional to
 * the whole conversation — measured at 27ms per save on an 8MB chat, against 2ms flat for an
 * append, and a long agentic conversation saves once per tool call.
 *
 * The data suits a log: internal messages, three quarters of a chat file, are only ever added.
 * Chat messages are added and occasionally rewritten in place — a tool result arriving, a
 * delegated run being attached — so a later record for the same id replaces an earlier one.
 * Nothing is ever removed, which is why there is no tombstone record; adding deletion to the
 * session means adding one here too.
 */
export const CHAT_FORMAT_VERSION = 2

/** Rewrite the file once it holds this many times more records than live entities. */
const COMPACTION_RATIO = 2
const MIN_OBSOLETE_LOG_LENGTH = 4 * 1024 * 1024
const IMMEDIATE_CHAT_LENGTH = 16_384

export interface ChatSnapshot {
  metadata: ChatMetadata
  messages: ChatMessage[]
  internalMessages: Message[]
}

export interface ParsedChat {
  metadata: ChatMetadata | null
  messages: ChatMessage[]
  internalMessages: Message[]
  /** Lines the file holds. Compared against live entities to decide when to compact. */
  records: number
  /** Character count of superseded message records in a complete, recognized log. */
  obsoleteMessageLength?: number
  /** Exact source of a fully recognized log, used to fence compaction. */
  compactionSource?: string | ReturnType<typeof sha256.create>
  version: 1 | 2
  /** Lines that could not be parsed — a torn final write, or a bad hand-edit. */
  damaged: number
  /**
   * The file does not end with a line break: a write was cut short, most likely by the app
   * being killed while it waited for the next piece of a long write. Whatever is appended next
   * must start on a line of its own, or it is glued to the torn line and lost with it.
   */
  torn: boolean
}

// A retry can have a new plan (and a new path) while still belonging to
// the same writer revision. Keep that identity out of serialized plans.
const appendOwners = new WeakMap<object, object>()
export function appendOwner(plan: ChatWritePlan) {
  return appendOwners.get(plan)
}

// What the file held when an append was planned, as the digest the storage keeps of it too.
const appendBases = new WeakMap<object, string>()
export function appendBase(plan: ChatWritePlan) {
  return appendBases.get(plan)
}

type ChatAppendPlan = { kind: 'append'; data: string; records: number; unqualified?: true }

export type ChatWritePlan =
  | { kind: 'noop' }
  | ChatAppendPlan
  | {
      kind: 'rewrite'
      content: string
      records: number
      compaction?: { source: string; append: ChatAppendPlan; addedRecords: number }
      migration?: true
      /** Only over exactly the file the writer adopted. */
      fenced?: true
    }

/** How a metadata record starts, which is what makes it findable without parsing every line. */
const META_PREFIX = `{"v":${CHAT_FORMAT_VERSION},"k":"meta"`
const DELTA_PREFIX = `{"v":${CHAT_FORMAT_VERSION},"k":"meta-delta"`
const isMetadataLine = (line: string): boolean =>
  line.startsWith(META_PREFIX) || line.startsWith(DELTA_PREFIX)

const metaLine = (metadata: ChatMetadata): string =>
  JSON.stringify({ v: CHAT_FORMAT_VERSION, k: 'meta', ...metadata })

/**
 * One metadata record, ready to append.
 *
 * For a writer with no session in hand — `CommentService` following a note rename. Appending
 * it updates the file's metadata, because `parseChatMetadata` reads the last such record.
 */
export function serializeMetadata(metadata: ChatMetadata, previous?: ChatMetadata): string {
  return previous ? metadataDelta(metadata, previous) : metaLine(metadata) + '\n'
}

// Clone before extending: a pending append must not advance the committed fence.
// Invalid Unicode cannot be represented losslessly in the UTF-8 recovery copy.
function* extendSource(
  text: string,
  previous = sha256.create()
): Generator<void, ReturnType<typeof sha256.create> | undefined> {
  const state = previous.clone()
  const encoder = new TextEncoder()
  for (let start = 0; start < text.length; ) {
    let end = Math.min(start + 128 * 1024, text.length)
    const last = text.charCodeAt(end - 1)
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end++
    const chunk = text.slice(start, end)
    if (/\p{Surrogate}/u.test(chunk)) return undefined
    state.update(encoder.encode(chunk))
    start = end
    yield
  }
  return state
}

export async function compactionDigest(text: string) {
  const state = await finishChatWorkCooperatively(extendSource(text))
  return state && bytesToHex(state.digest())
}

// Canonical JSON records escape lone surrogates. Small lines cost less to keep directly.
function* lineEvidence(line: string) {
  if (line.length < 2048) return line
  const hash = yield* extendSource(line)
  return hash ? line.length + ':' + bytesToHex(hash.digest()) : line
}

/**
 * What a private record is recognised by, worked out in slices: hashing a long chat takes longer
 * than one task may. Rows already in `known` are left as they are.
 */
export function recordEvidence(rows: Message[], known: Map<Message, string>): Promise<void> {
  function* read(): Generator<void, void> {
    for (const row of rows) {
      if (!known.has(row)) known.set(row, yield* lineEvidence(internalLine(row)))
      yield
    }
  }
  return finishChatWorkCooperatively(read())
}

/** The same for the few rows that came since, at once. */
export function evidenceNow(row: Message, known: Map<Message, string>): string {
  return known.get(row) ?? finishChatWork(lineEvidence(internalLine(row)))
}

/** Optional selections, retained versions and decoration evidence stay on the winning msg.
 * Compaction copies that entire record; it must not rebuild only the conversation fields. */
const messageLine = (message: ChatMessage): string => JSON.stringify({ k: 'msg', ...message })

const internalLine = (message: Message): string => JSON.stringify({ k: 'int', ...message })

/** The whole conversation as a log, for a new file or a compaction. */
export function serializeChat(snapshot: ChatSnapshot): string {
  return finishChatWork(serializeChatSteps(snapshot))
}

function* serializeChatSteps(snapshot: ChatSnapshot): Generator<void, string> {
  const lines = [metaLine(snapshot.metadata)]
  for (const message of snapshot.messages) {
    lines.push(messageLine(message))
    yield
  }
  for (const message of snapshot.internalMessages) {
    lines.push(internalLine(message))
    yield
  }
  lines.push('')
  return lines.join('\n')
}

function liveRecords(snapshot: ChatSnapshot): number {
  return 1 + snapshot.messages.length + snapshot.internalMessages.length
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
} | null> {
  if (!content.startsWith(META_PREFIX) || isTorn(content)) return Promise.resolve(null)
  function* read(): Generator<
    void,
    { parsed: ParsedChat & { metadata: ChatMetadata }; hasInternalMessages: boolean } | null
  > {
    const display = { hasInternalMessages: false }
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
    }
  }
  return finishChatWorkCooperatively(read())
}

/** Display-cache input comes from committed bytes, never a snapshot changing during IO. */
export function writtenChatMessages(plan: Exclude<ChatWritePlan, { kind: 'noop' }>): Promise<{
  messages: ChatMessage[]
  hasInternalMessages: boolean
}> {
  function* read(): Generator<void, { messages: ChatMessage[]; hasInternalMessages: boolean }> {
    const messages: ChatMessage[] = []
    let hasInternalMessages = false
    for (const line of logLines(plan.kind === 'append' ? plan.data : plan.content)) {
      if (line.startsWith(MSG_START)) {
        const { k, ...message } = JSON.parse(line)
        void k
        messages.push(message as ChatMessage)
      } else if (line.startsWith('{"k":"int"')) hasInternalMessages = true
      yield
    }
    return { messages, hasInternalMessages }
  }
  if (plan.kind === 'append' && plan.data.length <= IMMEDIATE_CHAT_LENGTH)
    return Promise.resolve(finishChatWork(read()))
  return finishChatWorkCooperatively(read())
}

function finishChatWork<T>(work: Generator<void, T>): T {
  for (;;) {
    const step = work.next()
    if (step.done) return step.value
  }
}

export async function finishChatWorkCooperatively<T>(work: Generator<void, T>): Promise<T> {
  const channel = new MessageChannel()
  const yieldControl = () =>
    new Promise<void>((resolve) => {
      channel.port1.onmessage = () => resolve()
      channel.port2.postMessage(null)
    })
  try {
    // The caller may already have spent its task's allowance restoring other state.
    await yieldControl()
    let started = performance.now()
    for (;;) {
      const step = work.next()
      if (step.done) {
        // Restoring the caller's state starts a fresh task too, not the tail of this chunk.
        await yieldControl()
        return step.value
      }
      if (performance.now() - started >= 8) {
        await yieldControl()
        started = performance.now()
      }
    }
  } finally {
    channel.port1.close()
    channel.port2.close()
  }
}

function* parseChatSteps(
  content: string,
  conversationOnly: boolean,
  display?: { hasInternalMessages: boolean }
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

/**
 * The metadata alone, for the history list.
 *
 * In a log the current metadata is the *last* meta record, not the first — a renamed chat
 * appends a new one. Finding it needs the file's lines but parses only the records that could
 * be metadata, which in a long conversation is a handful out of thousands.
 */
export function parseChatMetadata(content: string): ChatMetadata | null {
  return finishChatWork(chatMetadataSteps(content))
}

export async function appendedChatMetadata(
  data: string,
  previous: ChatMetadata
): Promise<ChatMetadata> {
  const steps = chatMetadataSteps(data, previous)
  return (
    (data.length <= IMMEDIATE_CHAT_LENGTH
      ? finishChatWork(steps)
      : await finishChatWorkCooperatively(steps)) ?? previous
  )
}

export function parseChatMetadataCooperatively(content: string): Promise<ChatMetadata | null> {
  if (content.length <= IMMEDIATE_CHAT_LENGTH) return Promise.resolve(parseChatMetadata(content))
  return finishChatWorkCooperatively(chatMetadataSteps(content))
}

function* chatMetadataSteps(
  content: string,
  metadata: ChatMetadata | null = null
): Generator<void, ChatMetadata | null> {
  const reader = new MetadataRecordReader()
  for (const line of logLines(content)) {
    yield
    if (!isMetadataLine(line)) continue
    try {
      metadata = mergeMetadataEvidence(applyMetadataRecord(reader.read(line), metadata), metadata)
    } catch {
      continue
    }
  }
  return metadata ?? parseLegacy(content).metadata
}

/** Keep only the current line, not an array of slices into a large source buffer. */
function* logLines(content: string): Generator<string> {
  let offset = 0
  while (offset < content.length) {
    const end = content.indexOf('\n', offset)
    yield content.slice(offset, end < 0 ? undefined : end)
    offset = end < 0 ? content.length : end + 1
  }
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

/** Metadata remains last-wins except for irreversible, disk-recorded attention decisions. */
export function mergeMetadataEvidence(
  current: ChatMetadata,
  previous: ChatMetadata | null
): ChatMetadata {
  const state = current.attention ?? {}
  const prior = previous?.attention ?? {}
  const settled = settledAttention(prior)
  const currentSettled = settledAttention(state)
  const extra: string[] = []
  for (const id of settled) if (!currentSettled.has(id)) extra.push(id)
  const accepted: [string, NonNullable<typeof prior.tools>[string]][] = []
  for (const id of Object.keys(prior.tools ?? {})) {
    const phase = prior.tools![id]
    if (phase !== 'done' && !state.tools?.[id] && !currentSettled.has(id))
      accepted.push([id, phase])
  }
  const allSettled = settled
  for (const id of currentSettled) allSettled.add(id)
  const staleError = state.errors?.some((error) => !error.seen && allSettled.has(error.id))
  const staleQuestion =
    state.question &&
    allSettled.has(state.question.id) &&
    ['waiting', 'interrupted'].includes(state.question.status)
  const attention =
    extra.length || accepted.length || staleError || staleQuestion
      ? {
          ...state,
          ...(extra.length
            ? { resolved: [...new Set([...(state.resolved ?? []), ...extra])] }
            : {}),
          ...(accepted.length
            ? { tools: { ...Object.fromEntries(accepted), ...state.tools } }
            : {}),
          ...(state.errors
            ? {
                errors: state.errors.map((error) =>
                  allSettled.has(error.id) ? { ...error, seen: true } : error
                ),
              }
            : {}),
          ...(state.question &&
          allSettled.has(state.question.id) &&
          ['waiting', 'interrupted'].includes(state.question.status)
            ? { question: { ...state.question, status: 'cancelled' as const } }
            : {}),
        }
      : current.attention
  return {
    ...current,
    ...(attention ? { attention } : {}),
    ...(current.commentId === undefined && previous?.commentId
      ? { commentId: previous.commentId }
      : {}),
    ...(current.commentLocation === undefined &&
    previous?.commentLocation &&
    (current.commentId ?? previous.commentId) === previous.commentId
      ? { commentLocation: previous.commentLocation }
      : {}),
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
  display?: { hasInternalMessages: boolean }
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

const isTorn = (content: string): boolean => content.length > 0 && !content.endsWith('\n')

/** Where a record can begin: every line the writer produces starts with one of these. */
const RECORD_START = /\{"(?:k":"(?:msg|int)"|v":\d+,"k":"meta(?:-delta)?")/g

/**
 * The whole records of a line that is not one: what follows a torn record, and what comes before
 * a record that was added where the last one had no line break.
 *
 * Builds before 1.46.1 appended straight after whatever the file ended with, so a line cut
 * short by a crash took the first record of the next session's first append down with it. That
 * record is intact from where it starts to the end of the line: inside a JSON string a quote is
 * escaped, so the first unescaped record opening after the start of the line is where it
 * begins.
 */
function salvageGlued(line: string): Record<string, unknown>[] {
  for (const match of line.matchAll(RECORD_START)) {
    if (match.index === 0) continue
    try {
      const record = JSON.parse(line.slice(match.index)) as Record<string, unknown> | null
      if (!record || typeof record !== 'object') continue
      const head = line.slice(0, match.index)
      try {
        const previous = JSON.parse(head) as Record<string, unknown> | null
        return previous && typeof previous === 'object' ? [previous, record] : [record]
      } catch {
        return [...salvageGlued(head), record]
      }
    } catch {
      // A record opening inside the torn part, or one torn itself: try the next.
    }
  }
  return []
}

function parseLegacy(content: string): ParsedChat {
  try {
    const data = JSON.parse(content) as {
      metadata?: ChatMetadata
      messages?: ChatMessage[]
      internalMessages?: Message[]
    }
    return {
      metadata: data.metadata ?? null,
      messages: data.messages ?? [],
      internalMessages: data.internalMessages ?? [],
      records: 0,
      version: 1,
      damaged: 0,
      torn: false,
    }
  } catch {
    return {
      metadata: null,
      messages: [],
      internalMessages: [],
      records: 0,
      version: 1,
      damaged: 0,
      torn: isTorn(content),
    }
  }
}

function committedMessage(message: ChatMessage, line: string): ChatMessage {
  const committed = JSON.parse(line) as ChatMessage
  // Immutable payloads can share storage even though nested objects must
  // remain independent of in-place edits in the live transcript.
  if (committed.content === message.content) committed.content = message.content
  if (committed.toolResult && committed.toolResult === message.toolResult)
    committed.toolResult = message.toolResult
  return committed
}

/** Whether a version of a tool call is from before the result another version of it has. */
function withoutResult(theirs: ChatMessage, ours: ChatMessage | undefined): boolean {
  return (
    !!ours?.toolCallId &&
    ours.toolCallId === theirs.toolCallId &&
    ours.toolResult !== undefined &&
    theirs.toolResult === undefined &&
    (theirs.toolStatus === 'pending' || theirs.toolStatus === 'approved')
  )
}

/** Whether one version of a message is another one further on: longer, or with its result. */
function continues(later: ChatMessage, earlier: ChatMessage): boolean {
  if (
    earlier.toolCallId &&
    earlier.toolCallId === later.toolCallId &&
    earlier.toolResult === undefined &&
    later.toolResult !== undefined
  )
    return true
  return Object.entries(earlier).every(([key, value]) => {
    const next = later[key as keyof ChatMessage]
    if (sameRecord(next, value)) return true
    if (key === 'toolStatus') return value === 'pending'
    return (
      (key === 'content' || key === 'thinking') &&
      typeof next === 'string' &&
      next.startsWith(value as string)
    )
  })
}

/**
 * One sequence out of two that share some of their rows, those rows in the order both have them.
 * Null when they disagree about it, or `between` cannot place what each has between two of them.
 */
function weave<T>(
  theirs: T[],
  ours: T[],
  theirKey: (row: T) => string,
  ourKey: (row: T) => string,
  between: (theirs: T[], ours: T[]) => T[] | null,
  shared: (theirs: T, ours: T) => T = (theirs) => theirs
): T[] | null {
  const places = new Map<string, number[]>()
  theirs.forEach((row, index) => {
    const key = theirKey(row)
    const list = places.get(key)
    if (list) list.push(index)
    else places.set(key, [index])
  })
  for (const list of places.values()) list.reverse()
  const result: T[] = []
  let at = 0
  let own: T[] = []
  const settle = (end: number): boolean => {
    const other = theirs.slice(at, end)
    const both = !own.length ? other : !other.length ? own : between(other, own)
    if (!both) return false
    for (const row of both) result.push(row)
    own = []
    return true
  }
  for (const row of ours) {
    const index = places.get(ourKey(row))?.pop()
    if (index === undefined) {
      own.push(row)
      continue
    }
    if (index < at || !settle(index)) return null
    result.push(shared(theirs[index], row))
    at = index + 1
  }
  return settle(theirs.length) ? result : null
}

/** Model records are read along one branch, so only those of one branch need an order. */
function branchOrder(
  theirs: Message[],
  ours: Message[],
  parents: Map<string, string | undefined>
): Message[] | null {
  const idsOf = (rows: Message[]) => {
    const ids = new Set<string>()
    for (const row of rows) {
      if (!row.chatMessageId || !parents.has(row.chatMessageId)) return null
      ids.add(row.chatMessageId)
    }
    return ids
  }
  const above = (ids: Set<string>) => {
    const seen = new Set<string>()
    for (const id of ids)
      for (let next = parents.get(id); next && !seen.has(next); next = parents.get(next))
        seen.add(next)
    return seen
  }
  const their = idsOf(theirs)
  const our = idsOf(ours)
  if (!their || !our) return null
  const aboveOurs = above(our)
  const aboveTheirs = above(their)
  const first = [...their].some((id) => aboveOurs.has(id))
  const last = [...our].some((id) => aboveTheirs.has(id))
  if ((first && last) || [...their].some((id) => our.has(id))) return null
  return last ? [...ours, ...theirs] : [...theirs, ...ours]
}

/** Compare detached committed JSON values without constructing another serialized history. */
function sameRecord(left: unknown, right: unknown, recordRoot = false): boolean {
  // Match JSON's scalar normalization without serializing historical objects.
  if (typeof right === 'number' && !Number.isFinite(right)) right = null
  if (left === right) return true
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object')
    return false
  if (Array.isArray(left) !== Array.isArray(right)) return false
  if (Array.isArray(left) && Array.isArray(right))
    return (
      left.length === right.length && left.every((value, index) => sameRecord(value, right[index]))
    )
  const a = left as Record<string, unknown>
  const b = right as Record<string, unknown>
  // JSON omits undefined object properties; the record discriminator is not part of the message.
  const keys = Object.keys(a).filter((key) => (!recordRoot || key !== 'k') && a[key] !== undefined)
  const other = Object.keys(b).filter((key) => (!recordRoot || key !== 'k') && b[key] !== undefined)
  return (
    keys.length === other.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && sameRecord(a[key], b[key]))
  )
}

/**
 * One writer per open chat. It is deliberately ignorant of files and I/O: it answers what
 * should be written, and is told afterwards that the write succeeded.
 */
export class ChatLogWriter {
  private metaLine = ''
  // Large records already have an independent committed object. Recreate their
  // canonical JSON only for a revision check, never on a normal append.
  private messageLines = new Map<string, string>()
  private committedMessages = new Map<string, unknown>()
  private internalCount = 0
  /** Committed internal record identities: equal counts alone cannot detect sync edits. */
  private internalLines: string[] = []
  private records = 0
  private compactOnNextWrite = false
  private reorderOnNextWrite = false
  private compactionSource: ReturnType<typeof sha256.create> | undefined = sha256.create()
  private legacySnapshot: string | null = null
  private appendOwner = {}
  /** Whether the file is known to end with a whole line, so an append may start right there. */
  private clean = true
  /** Messages of writes that failed and may still have landed: ours, not somebody else's. */
  private attempted = new Set<string>()
  /** What this session has put there itself: ids, and private records from this one on. */
  private ownMessages = new Set<string>()
  private ownFrom = 0
  /** Private records have no id: only reading the file tells whether a failed write left some. */
  private attemptedPrivate = false

  /** Seeds the writer from a file just read, so the next save appends rather than rewrites. */
  adopt(parsed: ParsedChat): void {
    finishChatWork(this.adoptSteps(parsed))
  }

  /** A phone page writes deltas only. Defaults supplied by the session on open
   * are its baseline, so closing cannot remove unknown metadata or migrate a file. */
  adoptPageMetadata(metadata: ChatMetadata): void {
    this.metaLine = metaLine(metadata)
  }

  adoptArchived(messages: ChatMessage[]): void {
    for (const message of messages) {
      if (!this.committedMessages.has(message.id))
        this.committedMessages.set(message.id, committedMessage(message, messageLine(message)))
    }
  }

  pageChanged(message: ChatMessage): boolean {
    return !sameRecord(this.committedMessages.get(message.id), message, true)
  }

  matchesPage(message: ChatMessage): boolean {
    return !this.committedMessages.has(message.id) || !this.pageChanged(message)
  }

  // Unchanged cached or archived rows never win over disk. Keep every local
  // edit, but send simultaneous changes through the ordinary conflict path.
  mergePages(local: ChatMessage[], disk: ChatMessage[]): ChatMessage[] | null {
    const edits = new Map(local.filter((m) => this.pageChanged(m)).map((m) => [m.id, m]))
    const merged = []
    for (const message of disk) {
      const edit = edits.get(message.id)
      if (edit && this.pageChanged(message) && !sameRecord(message, edit, true)) return null
      merged.push(edit ?? message)
      edits.delete(message.id)
    }
    for (const edit of edits.values()) {
      if (this.committedMessages.has(edit.id)) return null
      merged.push(edit)
    }
    return merged
  }

  /** The display cache omits private rows. Seed their count before the
   * first delta so only locally added model messages are appended. */
  async adoptPageContext(messages: Message[]): Promise<void> {
    const lines: string[] = []
    await finishChatWorkCooperatively(
      (function* () {
        for (const message of messages) {
          lines.push(yield* lineEvidence(internalLine(message)))
          yield
        }
      })()
    )
    this.internalLines = lines
    this.internalCount = messages.length
    this.ownFrom = lines.length
  }

  /** Build a complete writer checkpoint without monopolizing the renderer on a long log. */
  adoptCooperatively(parsed: ParsedChat): Promise<void> {
    if (!parsed.messages?.length && !parsed.internalMessages?.length) {
      this.adopt(parsed)
      return Promise.resolve()
    }
    return finishChatWorkCooperatively(this.adoptSteps(parsed))
  }

  private *adoptSteps(parsed: ParsedChat): Generator<void, void> {
    if (parsed.version !== 2) {
      // A version 1 file is migrated by the first save, which rewrites it as a log.
      this.forget()
      this.legacySnapshot = JSON.stringify([
        parsed.metadata,
        parsed.messages,
        parsed.internalMessages,
      ])
      return
    }

    const metadata = parsed.metadata ? metaLine(parsed.metadata) : ''
    const messageLines = new Map<string, string>()
    const committedMessages = new Map<string, unknown>()
    const internalLines: string[] = []
    let liveLength = metadata.length + 1
    for (const message of parsed.messages) {
      const line = messageLine(message)
      messageLines.set(message.id, line.length < 1024 ? line : '')
      const committed = committedMessage(message, line)
      committedMessages.set(message.id, committed)
      liveLength += line.length + 1
      yield
    }
    for (const message of parsed.internalMessages) {
      const line = internalLine(message)
      internalLines.push(yield* lineEvidence(line))
      liveLength += line.length + 1
      yield
    }
    const source =
      typeof parsed.compactionSource === 'string'
        ? yield* extendSource(parsed.compactionSource)
        : parsed.compactionSource
    this.appendOwner = {}
    // Publish only the complete checkpoint; no caller can observe a partially seeded writer.
    this.legacySnapshot = null
    this.metaLine = metadata
    this.messageLines = messageLines
    this.committedMessages = committedMessages
    this.internalCount = parsed.internalMessages.length
    this.internalLines = internalLines
    this.ownMessages = new Set()
    this.ownFrom = internalLines.length
    this.records = parsed.records
    this.compactionSource = source
    // Superseded screenshots can dominate the file even when the obsolete record count
    // is low. Leave metadata-only logs on their existing append path.
    const obsoleteLength = parsed.obsoleteMessageLength ?? 0
    this.compactOnNextWrite =
      !parsed.damaged &&
      !parsed.torn &&
      obsoleteLength > liveLength &&
      obsoleteLength >= MIN_OBSOLETE_LOG_LENGTH
    this.clean = !parsed.torn
  }

  /**
   * A write failed part way, or may have: the file can end in a torn line now, so the next
   * append starts with a line break of its own.
   */
  interrupted(plan?: ChatWritePlan): void {
    this.clean = false
    if (!plan || plan.kind === 'noop') return
    for (const line of logLines(plan.kind === 'append' ? plan.data : plan.content))
      if (line.startsWith(MSG_START)) this.attempted.add(line)
      else if (line.startsWith('{"k":"int"')) this.attemptedPrivate = true
  }

  /** What the file is known to say about the chat itself: its title, its agent and so on. */
  committedMetadata(): ChatMetadata | null {
    return this.metaLine ? parseChatMetadata(this.metaLine) : null
  }

  /** A queue entry may have been published by a peer after this tab last read the file. */
  noteQueueCancellation(message: NonNullable<ChatMetadata['queuedMessages']>[number]): void {
    const metadata = this.committedMetadata()
    if (metadata && !metadata.queuedMessages?.some(({ id }) => id === message.id))
      this.metaLine = metaLine({
        ...metadata,
        queuedMessages: [...(metadata.queuedMessages ?? []), message],
      })
  }

  /** Whether a file lost something this session wrote to it or read from it. */
  lostFrom(parsed: ParsedChat): boolean {
    if (this.records === 0 || parsed.version !== 2) return false
    if (parsed.internalMessages.length < this.internalCount) return true
    const ids = new Set(parsed.messages.map((message) => message.id))
    for (const id of this.committedMessages.keys()) if (!ids.has(id)) return true
    return false
  }

  /**
   * Whether a file somebody else has written lacks what this session knows it to have held: a row
   * that is gone, or a message as it was before its later record. Rows are compared one by one:
   * as many of them can be there with somebody else's in place of one of ours.
   */
  async lacksOurs(parsed: ParsedChat, queued: ReadonlySet<string> = new Set()): Promise<boolean> {
    if (this.records === 0) return false
    if (parsed.version !== 2) return this.legacySnapshot === null
    if (this.lostFrom(parsed)) return true
    if (queued.size) {
      const missing = new Set(queued)
      for (const { id } of parsed.metadata?.queuedMessages ?? []) missing.delete(id)
      for (const { id } of parsed.messages) missing.delete(id)
      if (missing.size) return true
    }
    const lines = new Map<Message, string>()
    await recordEvidence(parsed.internalMessages, lines)
    const there = new Set(lines.values())
    if (this.internalLines.some((line) => !there.has(line))) return true
    return parsed.messages.some(
      (theirs) =>
        this.pageChanged(theirs) &&
        (parsed.records < this.records ||
          withoutResult(theirs, this.committedMessages.get(theirs.id) as ChatMessage))
    )
  }

  /**
   * The same of a file too long to be held whole, from its rows one by one, null for one nobody
   * reads here. `own` when only a part of the chat was ever loaded: it answers for what this
   * session has written, not for the rest.
   */
  async lacksOursIn(
    rows: AsyncIterable<string | null>,
    own: boolean,
    queued: ReadonlySet<string> = new Set()
  ): Promise<boolean> {
    if (this.records === 0) return false
    const missing = new Set(own ? this.ownMessages : this.committedMessages.keys())
    const missingRows = new Set(own ? this.internalLines.slice(this.ownFrom) : this.internalLines)
    if (!missing.size && !missingRows.size && !queued.size) return false
    const missingQueue = new Set(queued)
    let metadata: ChatMetadata | null = null
    const ours = new Set(missing)
    const changed = new Set<string>()
    const unanswered = new Set<string>()
    let records = 0
    for await (const text of rows) {
      records++
      if (!text?.trim()) continue
      let found: Record<string, unknown>[]
      try {
        found = [JSON.parse(text)]
      } catch {
        found = salvageGlued(text)
      }
      for (const record of found) {
        const { k, ...rest } = record
        if (queued.size && (k === 'meta' || k === 'meta-delta'))
          metadata = applyMetadataRecord(record, metadata)
        if (k === 'msg' && typeof rest.id === 'string') missingQueue.delete(rest.id)
        if (k === 'int' && missingRows.size)
          missingRows.delete(evidenceNow(rest as unknown as Message, new Map()))
        if (k !== 'msg' || !ours.has(rest.id as string)) continue
        const theirs = rest as unknown as ChatMessage
        const { id } = theirs
        missing.delete(id)
        // A later record of a message stands for the earlier ones.
        changed.delete(id)
        unanswered.delete(id)
        if (!this.pageChanged(theirs)) continue
        changed.add(id)
        if (withoutResult(theirs, this.committedMessages.get(id) as ChatMessage)) unanswered.add(id)
      }
    }
    for (const { id } of metadata?.queuedMessages ?? []) missingQueue.delete(id)
    return (
      missingQueue.size > 0 ||
      missing.size > 0 ||
      missingRows.size > 0 ||
      unanswered.size > 0 ||
      (records < this.records && changed.size > 0)
    )
  }

  /**
   * Whether a file already has private rows this append would add, or rows that answer them.
   * Another session of the same chat had them too and wrote first; nothing about a row says it is
   * there twice, and after its own answer it would be read as said later.
   */
  wouldRepeat(parsed: ParsedChat, plan: ChatWritePlan): boolean {
    if (this.records === 0 || parsed.internalMessages.length <= this.internalCount) return false
    const append = plan.kind === 'rewrite' ? plan.compaction?.append : plan
    if (append?.kind !== 'append') return false
    const added = new Map<string, string | undefined>()
    for (const line of logLines(append.data))
      if (line.startsWith('{"k":"int"'))
        added.set(line, (JSON.parse(line) as Message).chatMessageId)
    if (!added.size) return false
    const unknown = parsed.internalMessages.slice(this.internalCount)
    if (unknown.some((row) => added.has(internalLine(row)))) return true
    const parents = new Map(parsed.messages.map((message) => [message.id, message.parentId]))
    const answered = new Set<string>()
    for (const { chatMessageId } of unknown)
      for (let id = parents.get(chatMessageId ?? ''); id && !answered.has(id); id = parents.get(id))
        answered.add(id)
    return [...added.values()].some((id) => !!id && answered.has(id))
  }

  /** Whether writing these messages over a file would undo or drop something it says. */
  wouldLose(parsed: ParsedChat, messages: ChatMessage[], internalCount: number): boolean {
    if (parsed.version !== 2) return false
    if (this.records === 0) {
      // The writer knows nothing of this file, and is about to write it whole.
      const ids = new Set(messages.map((message) => message.id))
      return (
        parsed.internalMessages.length > internalCount ||
        parsed.messages.some((message) => !ids.has(message.id))
      )
    }
    if (this.lostFrom(parsed)) return true
    if (this.attemptedPrivate && parsed.internalMessages.length > this.internalCount) return true
    if (parsed.records < this.records && parsed.messages.some((theirs) => this.pageChanged(theirs)))
      return true
    const edits = new Map(
      messages
        .filter((message) => this.pageChanged(message))
        .map((message) => [message.id, message])
    )
    return parsed.messages.some((theirs) => {
      const ours = edits.get(theirs.id)
      return !!ours && this.contradicts(theirs, ours)
    })
  }

  /** One message changed here and, to something else, in the file by somebody else. */
  private contradicts(theirs: ChatMessage, ours: ChatMessage): boolean {
    return (
      this.pageChanged(theirs) &&
      !sameRecord(theirs, ours, true) &&
      !this.attempted.has(messageLine(theirs))
    )
  }

  /**
   * The conversation in memory joined with a file somebody else has written since: every message
   * of both, by id, in the order both agree on. Null when one message was changed on both sides,
   * when nothing says which of its versions is the later one, or which of two rows came first:
   * neither version may then go.
   *
   * `lines` stand for the private records as the file would hold them, one for each of
   * `internal`, and `next` for the file: a writer that has adopted it. See `recordEvidence`.
   * `reordered` when something belongs before the end of the file, where an append cannot put it.
   */
  joinFile(
    disk: ParsedChat,
    messages: ChatMessage[],
    internal: Message[],
    lines: string[],
    next: ChatLogWriter
  ): { messages: ChatMessage[]; internalMessages: Message[]; reordered: boolean } | null {
    const onDisk = new Map(disk.messages.map((message) => [message.id, message]))
    const held = new Map(messages.map((message) => [message.id, message]))
    // One comparison each: on a long chat a second pass over every message is felt.
    const mine = new Set<string>()
    const lost = this.lostFrom(disk)
    for (const ours of messages) {
      const theirs = onDisk.get(ours.id)
      if (!theirs || sameRecord(theirs, ours, true)) continue
      if (!this.pageChanged(ours)) {
        // A log only grows, so a file with more records was changed since and its version stands.
        // One that lost rows is an older one; one that is only shorter may be written anew.
        // A call never goes back to waiting for its result, however much was added since.
        if (withoutResult(theirs, ours)) {
          mine.add(ours.id)
          continue
        }
        if (!lost && disk.records >= this.records) continue
        if (lost && continues(theirs, ours)) continue
        if (!lost || !continues(ours, theirs)) return null
        mine.add(ours.id)
        continue
      }
      if (this.contradicts(theirs, ours)) return null
      mine.add(ours.id)
    }
    // A file of before replies were linked says what follows what by position alone.
    if (
      disk.messages.length > 1 &&
      !disk.messages.some((message) => message.parentId) &&
      disk.messages.some((message) => !held.has(message.id))
    )
      return null
    const order = weave(
      disk.messages,
      messages,
      (message) => message.id,
      (message) => message.id,
      // Each names the message it answers, so two additions here are two branches.
      (theirs, ours) => [...theirs, ...ours]
    )
    if (!order) return null
    const joined = order.map((message) => (mine.has(message.id) ? held.get(message.id)! : message))

    // A file of the old format has no lines of its own until it is written anew.
    const theirLines = new Map(
      disk.internalMessages.map((row, index) => [
        row,
        next.internalLines[index] ?? evidenceNow(row, new Map()),
      ])
    )
    const committed = new Set(this.internalLines)
    const ourLines = new Map(internal.map((row, index) => [row, lines[index]]))
    const lineOf = (row: Message) => ourLines.get(row) ?? theirLines.get(row)!
    const parents = new Map(joined.map((message) => [message.id, message.parentId]))
    const history = weave(
      disk.internalMessages,
      internal,
      lineOf,
      lineOf,
      (theirs, ours) => {
        // What this session had read or written comes before what it has added since.
        const old = (row: Message) => committed.has(lineOf(row))
        if (theirs.every(old) && !ours.some(old)) return [...theirs, ...ours]
        return branchOrder(theirs, ours, parents)
      },
      (_theirs, ours) => ours
    )
    if (!history) return null
    const starts = <T>(whole: T[], from: T[], same: (a: T, b: T) => boolean) =>
      from.every((row, index) => same(whole[index], row))
    return {
      messages: joined,
      internalMessages: history,
      reordered:
        !starts(joined, disk.messages, (a, b) => a.id === b.id) ||
        !starts(history, disk.internalMessages, (a, b) => lineOf(a) === lineOf(b)),
    }
  }

  /** The next write puts every record in its place, provided the file is still the one adopted. */
  rewriteInOrder(): void {
    this.reorderOnNextWrite = true
  }

  /** Forgets the file, so the next save writes the whole conversation. */
  forget(): void {
    this.appendOwner = {}
    this.legacySnapshot = null
    this.metaLine = ''
    this.messageLines = new Map()
    this.committedMessages = new Map()
    this.internalCount = 0
    this.internalLines = []
    this.ownMessages = new Set()
    this.ownFrom = 0
    this.records = 0
    this.compactOnNextWrite = false
    this.reorderOnNextWrite = false
    this.compactionSource = sha256.create()
    this.clean = true
    this.attempted = new Set()
    this.attemptedPrivate = false
  }

  /** What the file calls each of these rows, which it was read as, whatever is added to them. */
  nameRows(rows: Message[], names: WeakMap<Message, string>): void {
    rows.forEach((row, index) => {
      if (this.internalLines[index]) names.set(row, this.internalLines[index])
    })
  }

  /** Whether both writers know the same file. */
  sameAs(other: ChatLogWriter): boolean {
    return (
      this.records > 0 &&
      this.metaLine === other.metaLine &&
      this.internalLines.length === other.internalLines.length &&
      this.internalLines.every((line, index) => line === other.internalLines[index]) &&
      this.committedMessages.size === other.committedMessages.size &&
      [...this.committedMessages].every(([id, message]) =>
        sameRecord(message, other.committedMessages.get(id), true)
      )
    )
  }

  /** Whether another writer changed the file since this session last read or saved it. */
  matches(parsed: ParsedChat): boolean {
    if (parsed.version === 1)
      return (
        this.legacySnapshot !== null &&
        this.legacySnapshot ===
          JSON.stringify([parsed.metadata, parsed.messages, parsed.internalMessages])
      )
    return (
      parsed.version === 2 &&
      !!parsed.metadata &&
      metaLine(parsed.metadata) === this.metaLine &&
      parsed.messages.length === this.messageLines.size &&
      parsed.internalMessages.length === this.internalCount &&
      parsed.internalMessages.every(
        (message, i) =>
          this.internalLines[i] === finishChatWork(lineEvidence(internalLine(message)))
      ) &&
      parsed.messages.every(
        (message) =>
          (this.messageLines.get(message.id) ||
            JSON.stringify(this.committedMessages.get(message.id))) === messageLine(message)
      )
    )
  }

  /** A trusted rename changes only the committed binding, not any conversation records. */
  relocateDiscussion(id: string, location: string): void {
    const metadata = parseChatMetadata(this.metaLine)
    if (metadata)
      this.metaLine = metaLine({ ...metadata, commentId: id, commentLocation: location })
  }

  /** Discussion writes merge monotone attention, but never arbitrate concurrent content edits. */
  matchesDiscussionRevision(parsed: ParsedChat, comparePendingCalls = false): boolean {
    const previous = this.legacySnapshot
      ? (JSON.parse(this.legacySnapshot)[0] as ChatMetadata | null)
      : parseChatMetadata(this.metaLine)
    if (!previous || !parsed.metadata) return this.matches(parsed)
    return this.matches({
      ...parsed,
      metadata: {
        ...parsed.metadata,
        attention: previous.attention,
        pendingAutomaticTurn: comparePendingCalls
          ? parsed.metadata.pendingAutomaticTurn
          : previous.pendingAutomaticTurn,
        pendingToolCalls: comparePendingCalls
          ? parsed.metadata.pendingToolCalls
          : previous.pendingToolCalls,
      },
    })
  }

  /** What the next write should be. Pure: call `commit` once the write has happened. */
  plan(snapshot: ChatSnapshot): ChatWritePlan {
    return finishChatWork(this.planSteps(snapshot))
  }

  planCooperatively(snapshot: ChatSnapshot): Promise<ChatWritePlan> {
    if (
      this.legacySnapshot === null &&
      !this.compactOnNextWrite &&
      !this.reorderOnNextWrite &&
      snapshot.messages.length <= 500
    )
      return Promise.resolve(this.plan(snapshot))
    return finishChatWorkCooperatively(
      this.planSteps({
        ...snapshot,
        messages: snapshot.messages.slice(),
        internalMessages: snapshot.internalMessages.slice(),
      })
    )
  }

  private *planSteps(snapshot: ChatSnapshot): Generator<void, ChatWritePlan> {
    const live = liveRecords(snapshot)

    if (this.records === 0) {
      return {
        kind: 'rewrite',
        content: yield* serializeChatSteps(snapshot),
        records: live,
        ...(this.legacySnapshot !== null ? { migration: true } : {}),
      }
    }
    if (this.reorderOnNextWrite)
      return {
        kind: 'rewrite',
        content: yield* serializeChatSteps(snapshot),
        records: live,
        fenced: true,
      }

    const lines: string[] = []

    const meta = metaLine(snapshot.metadata)
    if (meta !== this.metaLine) {
      const previous = parseChatMetadata(this.metaLine)
      // Restoring JSON can change key order without changing a field. Do not turn that
      // into an empty delta and a disk write, especially from a recent-page checkpoint.
      if (!previous || !sameRecord(previous, snapshot.metadata))
        lines.push(
          (previous ? serializeMetadata(snapshot.metadata, previous) : meta + '\n').trimEnd()
        )
    }

    for (const message of snapshot.messages) {
      if (!sameRecord(this.committedMessages.get(message.id), message, true))
        lines.push(messageLine(message))
      yield
    }

    for (const message of snapshot.internalMessages.slice(this.internalCount)) {
      lines.push(internalLine(message))
      yield
    }

    if (lines.length === 0) return { kind: 'noop' }

    const records = this.records + lines.length
    const start = this.clean ? '' : '\n'
    const append: ChatAppendPlan = {
      kind: 'append',
      data: start + lines.join('\n') + '\n',
      records,
    }
    appendOwners.set(append, this.appendOwner)
    if (this.compactionSource)
      appendBases.set(append, bytesToHex(this.compactionSource.clone().digest()))
    if (
      this.compactionSource !== undefined &&
      (this.compactOnNextWrite || records > live * COMPACTION_RATIO)
    ) {
      return {
        kind: 'rewrite',
        content: yield* serializeChatSteps(snapshot),
        records: live,
        compaction: {
          source: bytesToHex(this.compactionSource.clone().digest()),
          append,
          addedRecords: lines.length,
        },
      }
    }

    // A blank line costs nothing to read back; a record glued to a torn one is lost with it.
    return append
  }

  /**
   * Records exactly the bytes that reached the file, never the live snapshot: messages can
   * change while I/O is pending. Such changes must remain outstanding for the next save.
   * The snapshot parameter is retained for callers; only the serialized plan is authoritative.
   */
  commit(_snapshot: ChatSnapshot, plan: ChatWritePlan): void {
    finishChatWork(this.commitSteps(plan))
  }

  commitCooperatively(snapshot: ChatSnapshot, plan: ChatWritePlan): Promise<void> {
    if (plan.kind === 'append' && plan.data.length > IMMEDIATE_CHAT_LENGTH)
      return finishChatWorkCooperatively(this.commitAppendSteps(plan))
    if (plan.kind === 'rewrite' && plan.content.length > IMMEDIATE_CHAT_LENGTH)
      return finishChatWorkCooperatively(this.commitSteps(plan))
    this.commit(snapshot, plan)
    return Promise.resolve()
  }

  /** Decode only the delta across tasks. Readers still see the previous checkpoint
   * until all records are ready, without copying the entire existing history. */
  private *commitAppendSteps(plan: ChatAppendPlan): Generator<void, void> {
    const delta = new ChatLogWriter()
    delta.metaLine = this.metaLine
    delta.compactionSource = this.compactionSource
    yield* delta.commitSteps(plan)
    for (const [id, line] of delta.messageLines) this.messageLines.set(id, line)
    for (const [id, message] of delta.committedMessages) this.committedMessages.set(id, message)
    for (const line of delta.internalLines) this.internalLines.push(line)
    for (const id of delta.ownMessages) this.ownMessages.add(id)
    this.internalCount += delta.internalCount
    this.metaLine = delta.metaLine
    this.records = delta.records
    this.compactionSource = delta.compactionSource
    this.clean = true
    this.attempted.clear()
    this.attemptedPrivate = false
  }

  private *commitSteps(plan: ChatWritePlan): Generator<void, void> {
    if (plan.kind === 'noop') return
    // Keep the old checkpoint available until an entire replacement is ready.
    const target = plan.kind === 'rewrite' ? new ChatLogWriter() : this

    const written = plan.kind === 'rewrite' ? plan.content : plan.data
    for (const line of logLines(written)) {
      // V8 can keep split results as slices of the entire plan, including large tool results.
      // Re-serialize only retained records to independent strings; parse ids from those copies
      // too, so neither map keys nor values keep the plan buffer alive.
      if (isMetadataLine(line)) {
        const previous = parseChatMetadata(target.metaLine)
        target.metaLine = metaLine(
          mergeMetadataEvidence(applyMetadataRecord(JSON.parse(line), previous), previous)
        )
      } else if (line.startsWith(MSG_START)) {
        const message = JSON.parse(line) as { id: string }
        target.messageLines.set(message.id, line.length < 1024 ? JSON.stringify(message) : '')
        target.committedMessages.set(message.id, message)
        target.ownMessages.add(message.id)
      } else if (line.startsWith('{"k":"int"')) {
        target.internalLines.push(yield* lineEvidence(JSON.stringify(JSON.parse(line))))
        target.internalCount++
      }
      yield
    }
    target.records = plan.records
    target.compactionSource =
      plan.kind === 'rewrite'
        ? yield* extendSource(written)
        : plan.unqualified || target.compactionSource === undefined
          ? undefined
          : yield* extendSource(written, target.compactionSource)
    target.clean = true
    target.attempted.clear()
    target.attemptedPrivate = false
    if (target !== this) Object.assign(this, target)
  }
}

const MSG_START = '{"k":"msg"'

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
