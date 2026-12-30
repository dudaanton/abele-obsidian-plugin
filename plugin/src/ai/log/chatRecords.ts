import { sha256 } from '@noble/hashes/sha2'
import type { ChatMessage, ChatMetadata } from '../types'
import type { Message } from '../client'
import { metadataDelta } from '../chatMetadataRecord'
import { finishChatWork } from './cooperativeWork'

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

export const COMPACT_MARKER = '[Conversation compacted]'

export interface ChatSnapshot {
  settledQueueIds?: ReadonlySet<string>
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

/** How a metadata record starts, which is what makes it findable without parsing every line. */
export const META_PREFIX = `{"v":${CHAT_FORMAT_VERSION},"k":"meta"`
const DELTA_PREFIX = `{"v":${CHAT_FORMAT_VERSION},"k":"meta-delta"`
export const isMetadataLine = (line: string): boolean =>
  line.startsWith(META_PREFIX) || line.startsWith(DELTA_PREFIX)

export const metaLine = (metadata: ChatMetadata): string =>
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

/** Optional selections, retained versions and decoration evidence stay on the winning msg.
 * Compaction copies that entire record; it must not rebuild only the conversation fields. */
export const messageLine = (message: ChatMessage): string =>
  JSON.stringify({
    k: 'msg',
    ...message,
    ...(message.hostOperation?.kind === 'run' && !message.hostOperation.terminal
      ? { hostCommandOutput: undefined }
      : {}),
  })

export const internalLine = (message: Message): string => JSON.stringify({ k: 'int', ...message })

export const MSG_START = '{"k":"msg"'

/** The whole conversation as a log, for a new file or a compaction. */
export function serializeChat(snapshot: ChatSnapshot): string {
  return finishChatWork(serializeChatSteps(snapshot))
}

export function* serializeChatSteps(snapshot: ChatSnapshot): Generator<void, string> {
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

/** Keep only the current line, not an array of slices into a large source buffer. */
export function* logLines(content: string): Generator<string> {
  let offset = 0
  while (offset < content.length) {
    const end = content.indexOf('\n', offset)
    yield content.slice(offset, end < 0 ? undefined : end)
    offset = end < 0 ? content.length : end + 1
  }
}

export const isTorn = (content: string): boolean => content.length > 0 && !content.endsWith('\n')

/** Where a record can begin: every line the writer produces starts with one of these. */
export const RECORD_START = /\{"(?:k":"(?:msg|int)"|v":\d+,"k":"meta(?:-delta)?")/g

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
export function salvageGlued(line: string): Record<string, unknown>[] {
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

export function parseLegacy(content: string): ParsedChat {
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
