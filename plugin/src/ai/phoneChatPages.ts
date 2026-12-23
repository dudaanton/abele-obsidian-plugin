import { sha256 } from '@noble/hashes/sha2'
import { confirmDialog } from '@/components/obsidian/dialogs'
import { t } from '@/i18n'
import type { ChunkSource } from '@abele/sync-sdk/core'
import type { Vault } from 'obsidian'
import { previewReader } from './chatPreview'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { ChatSummarizer } from './ChatSummarizer'
import type { Message } from './client'
import { mergeMetadataEvidence, nodeCommandIdentity } from './ChatLog'
import { MetadataRecordReader, applyMetadataRecord } from './chatMetadataRecord'
import { displayMetadata, type OpenChatPages } from './chatPages'
import { isDiscussion } from './commentIdentity'
import type { ChatMessage, ChatMetadata } from './types'

const BLOCK = 256 * 1024
const PAGE = 80
const LIMIT = 12 * 1024 * 1024
export function needsDesktop(): never {
  throw new UiError(uiMessage('chat.largeDesktop'))
}

export async function confirmWholeChat(): Promise<null> {
  const title = t('chat.loadWhole')
  if (!(await confirmDialog({ title, message: t('chat.loadWarning'), confirmText: title })))
    throw new DOMException('Cancelled', 'AbortError')
  return null
}

export interface PhoneHistory {
  onLinearPath?(id: string): boolean
  userCount?: number
  earlier?: ChatMessage[]
  opening?: ChatMessage[]
  prepare?(matches: (message: ChatMessage) => boolean): Promise<OpenChatPages>
  cached?: boolean
  readonly writable: boolean
  append(data: string, write: () => Promise<void>): Promise<ChunkSource['stamp']>
  check(): void
}
type Position = { offset: number; length: number; parentId?: string }

// Older files store two arrays in a single JSON object. Keep byte positions in
// that original file and parse the envelope with the arrays removed. A display
// page has no write authority. Migration is left to desktop.
async function* legacyRows(source: ChunkSource, first: Uint8Array) {
  let decoder = new TextDecoder('utf-8', { fatal: true })
  let depth = 0,
    quoted = false,
    escaped = false
  let envelope = '',
    row = '',
    offset = -1
  let array: 'msg' | 'int' | null = null
  let skip = false
  const seen = new Set<string>()
  for (let at = 0; at < source.size; at += BLOCK) {
    const bytes = at ? await source.read(at, Math.min(BLOCK, source.size - at)) : first
    if (envelope.length + row.length > LIMIT) needsDesktop()
    let start = 0
    for (let i = 0; i < bytes.length; i++) {
      const byte = bytes[i]
      if (quoted) {
        if (escaped) escaped = false
        else if (byte === 92) escaped = true
        else if (byte === 34) quoted = false
        continue
      }
      if (byte === 34) quoted = true
      else if (byte === 91 || byte === 123) {
        if (depth === 1 && byte === 91) {
          envelope += decoder.decode(bytes.subarray(start, i))
          const name = /"(messages|internalMessages)"\s*:\s*$/.exec(envelope)?.[1]
          if (!name) {
            start = i
            depth++
            continue
          }
          if (seen.has(name)) throw new Error('Invalid chat array')
          seen.add(name)
          array = name === 'messages' ? 'msg' : 'int'
          envelope += '[]'
        } else if (array && depth === 2) {
          if (byte !== 123) throw new Error('Invalid chat message')
          offset = at + i
          start = i
        }
        depth++
      } else if (byte === 93 || byte === 125) {
        depth--
        if (array && depth === 2) {
          if (!skip) row += decoder.decode(bytes.subarray(start, i + 1))
          yield {
            offset,
            length: at + i + 1 - offset,
            text: skip ? null : '{"k":"' + array + '",' + row.slice(1),
          }
          row = ''
          offset = -1
          skip = false
        } else if (array && depth === 1) {
          array = null
          start = i + 1
        }
      }
    }
    if (!array) envelope += decoder.decode(bytes.subarray(start), { stream: true })
    else if (offset >= 0 && !skip) {
      row += decoder.decode(bytes.subarray(start), { stream: true })
      if (array === 'int' && /"role"\s*:\s*"(user|assistant|system)"/.test(row.slice(0, 256))) {
        skip = true
        row = ''
        // A discarded record may cross the block in the middle of a UTF-8 character.
        decoder = new TextDecoder('utf-8', { fatal: true })
      }
    }
  }
  const header = JSON.parse(envelope + decoder.decode())
  if (array || depth || header.type === 'abele-run' || header.metadata?.type !== 'abele-chat')
    throw new Error('Invalid chat envelope')
  yield { offset: 0, length: 0, text: JSON.stringify({ v: 2, k: 'meta', ...header.metadata }) }
}

// Split bytes before decoding. UTF-8 characters and JSON strings can cross blocks.
// A private image record need never become a JS string.
async function* lines(source: ChunkSource, digest?: ReturnType<typeof sha256.create>) {
  let offset = 0
  let parts: Uint8Array[] = []
  let skipping = false
  const prefixDecoder = new TextDecoder()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for (let at = 0; at < source.size; at += BLOCK) {
    const bytes = await source.read(at, Math.min(BLOCK, source.size - at))
    digest?.update(bytes)
    if (
      !at &&
      /^\s*\{\s*"(metadata|messages|internalMessages)"/.test(
        prefixDecoder.decode(bytes.subarray(0, 256))
      )
    ) {
      yield* legacyRows(source, bytes)
      return
    }
    let start = 0
    while (start < bytes.length) {
      const end = bytes.indexOf(10, start)
      if (end < 0) {
        const piece = bytes.subarray(start)
        if (skipping || at + bytes.length - offset > LIMIT) {
          if (
            !skipping &&
            !prefixDecoder.decode(parts[0]?.subarray(0, 128)).startsWith('{"k":"int"')
          )
            needsDesktop()
          parts = []
          skipping = true
        } else parts.push(piece)
        break
      }
      const length = at + end - offset
      let row = bytes.subarray(start, end)
      if (skipping) {
        skipping = false
        yield { offset, length, text: null }
        start = end + 1
        offset = at + start
        continue
      }
      if (parts.length) {
        parts.push(row)
        row = new Uint8Array(length)
        let i = 0
        for (const part of parts) {
          row.set(part, i)
          i += part.length
        }
        parts = []
      }
      yield { offset, length, text: decoder.decode(row) }
      start = end + 1
      offset = at + start
    }
  }
  if (offset !== source.size) throw new SyntaxError('Incomplete chat record')
}

function messageOf(record: Record<string, unknown>): ChatMessage {
  const { k, ...message } = record
  void k
  return message as unknown as ChatMessage
}

async function index(
  source: ChunkSource,
  expected: ReturnType<typeof sha256.create>,
  matches?: (message: ChatMessage) => boolean
) {
  const mismatches = new Set<string>()
  const positions = new Map<string, Position>()
  const special = new Map<string, ChatMessage>()
  const exchanges = new Map<string, ChatMessage>()
  const users = new Set<string>()
  let specialBytes = 0
  const tail = new Map<string, ChatMessage>()
  const runs = new Map<string, NonNullable<ReturnType<typeof nodeCommandIdentity>>>()
  const reader = new MetadataRecordReader()
  let metadata: ChatMetadata | null = null
  let hasInternalMessages = false
  let records = 0
  let legacy = false
  let context: Message[] = []
  let contextBytes = 0
  let truncated = false
  let tailBytes = 0
  for await (const { offset, length, text } of lines(source, expected)) {
    records++
    if (!length && text) legacy = true
    if (text === null) {
      context = []
      contextBytes = LIMIT + 1
      hasInternalMessages = true
      continue
    }
    if (!text.trim()) continue
    const record = text.startsWith('{"v":2,"k":"meta') ? reader.read(text) : JSON.parse(text)
    if (record.k === 'meta' || record.k === 'meta-delta') {
      if (record.v !== 2) return null
      try {
        metadata = mergeMetadataEvidence(applyMetadataRecord(record, metadata), metadata)
      } catch {
        // The ordinary loader counts and skips damaged metadata records.
        return null
      }
      continue
    }
    if (record.k === 'int') {
      hasInternalMessages = true
      if (
        record.role === 'system' &&
        typeof record.content === 'string' &&
        record.content.startsWith(ChatSummarizer.COMPACT_MARKER)
      ) {
        context = []
        contextBytes = 0
        truncated = true
      }
      contextBytes += length
      if (contextBytes <= LIMIT) {
        const { k, ...message } = record
        void k
        context.push(message)
      } else context = []
      if (record.role === 'toolResult' && record.stored) {
        const run = nodeCommandIdentity(record.toolName, record)
        if (run) runs.set(record.toolCallId, run)
      }
    } else if (record.k === 'msg' && record.id) {
      const message = messageOf(record)
      const id = message.id
      if (matches && !matches(message)) mismatches.add(id)
      else mismatches.delete(id)
      if (message.role === 'user') users.add(id)
      else users.delete(id)
      if (message.role === 'user' || message.role === 'assistant') {
        if (exchanges.size < 6 || exchanges.has(id))
          exchanges.set(id, {
            id,
            role: message.role,
            draft: message.draft,
            content: message.content.slice(0, 401),
            timestamp: message.timestamp,
          })
      }
      if (special.delete(id)) specialBytes -= positions.get(id).length
      if (
        message.revisions?.length ||
        message.decorationOperations?.length ||
        message.chatLetter ||
        message.toolName === 'fetch' ||
        message.sessionMark?.taskWake ||
        message.toolExecution ||
        message.branchCutAfter
      ) {
        specialBytes += length
        if (specialBytes > LIMIT) needsDesktop()
        special.set(id, message)
      }
      if (!positions.has(id) || tail.has(id)) {
        tailBytes += length - (positions.get(id)?.length ?? 0)
        tail.set(id, message)
      }
      positions.set(id, { offset, length, parentId: message.parentId })
      if (length > LIMIT) needsDesktop()
      while (tail.size > PAGE || tailBytes > LIMIT) {
        const first = tail.keys().next().value
        tailBytes -= positions.get(first).length
        tail.delete(first)
      }
    } else if (record.k === 'msg' || !record.k) return null
  }
  if (mismatches.size) throw new UiError(uiMessage('streamBError.c85c1160fb'))
  if (
    metadata?.type !== 'abele-chat' ||
    isDiscussion(metadata) ||
    (metadata.kind && metadata.kind !== 'chat') ||
    !positions.size
  )
    return null
  const unlinked = ![...positions.values()].some((position) => position.parentId)
  const seen = new Set<string>()
  let branched = false
  let parent: string | undefined
  for (const [id, position] of positions) {
    if (position.parentId && !seen.has(position.parentId)) return null
    seen.add(id)
    if (unlinked) position.parentId = parent
    if ((position.parentId || undefined) !== parent) branched = true
    parent = id
  }
  if (metadata.activeLeafId && metadata.activeLeafId !== parent) branched = true
  return {
    branched,
    special,
    userCount: users.size,
    opening: [...exchanges.values()],
    unlinked,
    metadata,
    context,
    writable:
      !legacy &&
      contextBytes <= LIMIT &&
      !(branched && truncated) &&
      !(unlinked && positions.size > 1),
    positions,
    tail,
    runs,
    records,
    hasInternalMessages,
  }
}

export async function phoneChatPages(
  vault: Vault,
  path: () => string,
  revision: string,
  current: () => boolean,
  publish: (size: number) => void,
  matches?: (message: ChatMessage) => boolean
): Promise<OpenChatPages | null> {
  const io = previewReader(vault)
  const source = await io.openRead(path())
  let size = source.size
  const expected = sha256.create()
  let data: Awaited<ReturnType<typeof index>>
  try {
    try {
      data = await index(source, expected, matches)
    } catch (error) {
      // Leave malformed records and interrupted appends to the recovery reader.
      if (!(error instanceof SyntaxError)) throw error
      data = null
    }
    await source.assertUnchanged()
  } finally {
    await source.close()
  }
  if (!data?.writable || !current()) return null
  const conflict = () => new UiError(uiMessage('streamBError.c85c1160fb'))
  async function compare(target: string, bytes: number, digest: Uint8Array) {
    const archive = await io.openRead(target)
    try {
      if (archive.size !== bytes) throw conflict()
      const actual = sha256.create()
      for (let i = 0; i < bytes; i += BLOCK) {
        actual.update(await archive.read(i, Math.min(BLOCK, bytes - i)))
      }
      await archive.assertUnchanged()
      if (!actual.digest().every((b, i) => digest[i] === b)) throw conflict()
      return archive.stamp
    } finally {
      await archive.close()
    }
  }
  const { metadata, positions, tail, runs, records, hasInternalMessages } = data
  const { unlinked } = data
  const link = (message: ChatMessage) => {
    if (unlinked) message.parentId = positions.get(message.id).parentId
    if (
      !message.nodeCommandRun &&
      message.toolCallId &&
      ['node_command_run', 'node_git_integrate'].includes(message.toolName ?? '')
    ) {
      const identity = runs.get(message.toolCallId)
      if (identity) message.nodeCommandRun = identity
    }
    return message
  }
  const ids = [...positions.keys()]
  let writable: boolean = data.writable
  const contextIds = new Set(data.context.map((m) => m.chatMessageId).filter(Boolean))
  if ([...contextIds].some((id) => !positions.has(id))) writable = false
  const firstLinked = ids.findIndex((id) => contextIds.has(id))
  const start = data.branched ? 0 : firstLinked < 0 ? ids.length : firstLinked
  const bytesFor = (keys: string[]) => keys.reduce((sum, id) => sum + positions.get(id).length, 0)
  let loadedBytes = bytesFor(ids.slice(-tail.size))
  let uncertain = false
  const check = () => {
    if (uncertain || !current()) throw new UiError(uiMessage('streamBError.c85c1160fb'))
  }
  const phone: PhoneHistory = {
    get writable() {
      return writable
    },
    check,
    async append(text, write) {
      if (!writable) needsDesktop()
      check()
      const target = path()
      await compare(target, size, expected.clone().digest())
      check()
      if (target !== path()) throw conflict()
      const delta = new TextEncoder().encode(text)
      // If the host loses the acknowledgement, only a reopen can establish
      // what reached disk. Retrying an uncertain append can duplicate a turn.
      uncertain = true
      await write()
      expected.update(delta)
      const stamp = await compare(target, size + delta.length, expected.clone().digest())
      if (target !== path()) throw conflict()
      size += delta.length
      publish(size)
      uncertain = false
      return stamp
    },
  }
  const messages = [...tail.values()].map(link)
  const pages: OpenChatPages = {
    phone,
    revision,
    rootId: ids[0],
    remaining: ids.length - messages.length,
    hasInternalMessages,
    snapshot: {
      metadata: displayMetadata(metadata),
      messages,
      internalMessages: writable ? data.context : [],
      version: 2,
      records,
      damaged: 0,
      torn: false,
    },
    async older() {
      if (!pages.remaining) return []
      if (!current()) throw new Error('Chat changed before paging')
      const start = Math.max(0, pages.remaining - PAGE)
      const wanted = ids.slice(start, pages.remaining)
      const amount = bytesFor(wanted)
      if (loadedBytes + amount > LIMIT) needsDesktop()
      const loaded = new Map<string, ChatMessage>()
      const archive = await io.openRead(path())
      try {
        const decoder = new TextDecoder('utf-8', { fatal: true })
        for (const id of [...wanted].sort(
          (a, b) => positions.get(a).offset - positions.get(b).offset
        )) {
          const { offset, length } = positions.get(id)
          let text = ''
          for (let i = 0; i < length; i += BLOCK) {
            const count = Math.min(BLOCK, length - i)
            text += decoder.decode(await archive.read(offset + i, count), {
              stream: i + count < length,
            })
          }
          const record = JSON.parse(text)
          if ((record.k !== undefined && record.k !== 'msg') || record.id !== id)
            throw new Error('Chat page changed')
          loaded.set(id, link(messageOf(record)))
        }
        await archive.assertUnchanged()
        if (!current()) throw new Error('Chat changed during paging')
      } finally {
        await archive.close()
      }
      loadedBytes += amount
      pages.remaining = start
      return wanted.map((id) => loaded.get(id))
    },
  }
  // The writer must adopt every row used to build the model path. Rows
  // requested later are adopted as they enter the session.
  const needed = Math.ceil(Math.max(0, pages.remaining - start) / PAGE)
  if (bytesFor(ids.slice(Math.max(0, pages.remaining - needed * PAGE))) > LIMIT) {
    if (data.branched) needsDesktop()
    if (start < pages.remaining) writable = false
  } else if (writable || data.branched) {
    while (pages.remaining > start) messages.unshift(...(await pages.older()))
  }
  if (!writable) return null
  if (!data.branched) {
    phone.onLinearPath = (id) => positions.has(id)
    phone.userCount = data.userCount
    phone.opening = data.opening
    phone.earlier = ids
      .slice(0, pages.remaining)
      .flatMap((id) => (data.special.has(id) ? [link(data.special.get(id))] : []))
  }
  check()
  return pages
}

export async function phoneChatReferences(vault: Vault, path: string) {
  let metadata: ChatMetadata | null = null
  const source = await previewReader(vault).openRead(path)
  const ids = new Map<string, string>()
  try {
    for await (const { text } of lines(source)) {
      if (!text?.trim()) continue
      const record = JSON.parse(text)
      if (record.k === 'meta' || record.k === 'meta-delta')
        metadata = applyMetadataRecord(record, metadata)
      if (record.k !== 'msg') continue
      if (record.subAgentRun?.runId) ids.set(record.id, record.subAgentRun.runId)
      else ids.delete(record.id)
    }
    await source.assertUnchanged()
    return { runs: [...ids.values()], metadata }
  } finally {
    await source.close()
  }
}
