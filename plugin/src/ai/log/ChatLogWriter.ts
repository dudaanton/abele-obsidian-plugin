import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import type { ChatMessage, ChatMetadata } from '../types'
import type { Message } from '../client'
import { applyMetadataRecord } from '../chatMetadataRecord'
import {
  IMMEDIATE_CHAT_LENGTH,
  finishChatWork,
  finishChatWorkCooperatively,
} from './cooperativeWork'
import {
  type ChatSnapshot,
  type ParsedChat,
  isMetadataLine,
  metaLine,
  serializeMetadata,
  messageLine,
  internalLine,
  MSG_START,
  serializeChatSteps,
  logLines,
} from './chatRecords'
import { parseChatMetadata, mergeMetadataEvidence } from './chatMetadataHistory'

/** Rewrite the file once it holds this many times more records than live entities. */
const COMPACTION_RATIO = 2

const MIN_OBSOLETE_LOG_LENGTH = 4 * 1024 * 1024

// A retry can have a new plan (and a new path) while still belonging to
// the same writer revision. Keep that identity out of serialized plans.
const appendOwners = new WeakMap<object, object>()
export function appendOwner(plan: ChatWritePlan) {
  return appendOwners.get(plan)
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

function liveRecords(snapshot: ChatSnapshot): number {
  return 1 + snapshot.messages.length + snapshot.internalMessages.length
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
  private compactionSource: ReturnType<typeof sha256.create> | undefined = sha256.create()
  private legacySnapshot: string | null = null
  private appendOwner = {}
  /** Whether the file is known to end with a whole line, so an append may start right there. */
  private clean = true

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
  interrupted(): void {
    this.clean = false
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
    this.records = 0
    this.compactOnNextWrite = false
    this.compactionSource = sha256.create()
    this.clean = true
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
    if (this.legacySnapshot === null && !this.compactOnNextWrite && snapshot.messages.length <= 500)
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
    this.internalCount += delta.internalCount
    this.metaLine = delta.metaLine
    this.records = delta.records
    this.compactionSource = delta.compactionSource
    this.clean = true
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
    if (target !== this) Object.assign(this, target)
  }
}
