import { SyncTaskBudget } from '@/sync/syncTaskBudget'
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
  archivedTurnId?: string
  updatedWake?: ChatMessage
  opening?: ChatMessage[]
  prepare?(matches: (message: ChatMessage) => boolean): Promise<OpenChatPages>
  cached?: boolean
  readonly writable: boolean
  queueMetadata?: ChatMetadata
  hasSavedBubble?(id: string): boolean
  append(data: string, write: () => Promise<void>): Promise<ChunkSource['stamp']>
  check(): void
}
type Position = { offset: number; length: number; parentId?: string; turn: boolean }

// An individual record can itself be larger than the page budget. Keep a
// display preview of scalar fields, including keys after an inline payload.
// Never feed this projection to a writer or the model.
async function previewRecord(source: ChunkSource, offset: number, length: number, levels = 1) {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let result = '',
    depth = 0,
    arrayDepth = 0,
    quoted = false,
    escape = 0,
    count = 0
  for (let at = 0; at < length; at += BLOCK) {
    const size = Math.min(BLOCK, length - at)
    const chunk = decoder.decode(await source.read(offset + at, size), {
      stream: at + size < length,
    })
    for (const char of chunk) {
      if (arrayDepth && !quoted && char === ']' && depth === arrayDepth) arrayDepth = 0
      if (quoted) {
        if (escape) {
          escape = escape === 1 && char === 'u' ? 4 : escape - 1
        } else if (char === '"') {
          quoted = false
        } else {
          if (char === '\\') escape = 1
          if (++count === 65537 && !arrayDepth && depth <= levels) result += '…'
        }
        if (!arrayDepth && depth <= levels && (!quoted || count <= 65536)) result += char
      } else {
        if (char === '}' || char === ']') depth--
        if (!arrayDepth && depth <= levels && char > ' ') result += char
        if (char === '{' || char === '[') depth++
        // Preserve the object structure of metadata patches while dropping
        // bulk lists (images, tool arguments and resolved attention entries).
        if (char === '[' && !arrayDepth && !result.endsWith('"remove":[')) arrayDepth = depth
        if (char === '{' && depth === 2 && result.endsWith('"delta":{')) levels = 5
        if (char === '"') {
          quoted = true
          count = 0
        }
      }
    }
    if (result.length > LIMIT) throw new SyntaxError('Invalid chat fields')
  }
  return result
}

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
  let skip = false,
    largeEnvelope = false
  const seen = new Set<string>()
  for (let at = 0; at < source.size; at += BLOCK) {
    const bytes = at ? await source.read(at, Math.min(BLOCK, source.size - at)) : first
    if (envelope.length > LIMIT) {
      largeEnvelope = true
      envelope = envelope.slice(-256)
    }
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
          if (seen.has(name)) throw new SyntaxError('Invalid chat array')
          seen.add(name)
          array = name === 'messages' ? 'msg' : 'int'
          envelope += '[]'
        } else if (array && depth === 2) {
          if (byte !== 123) throw new SyntaxError('Invalid chat message')
          offset = at + i
          start = i
        }
        depth++
      } else if (byte === 93 || byte === 125) {
        depth--
        if (array && depth === 2) {
          if (!skip) row += decoder.decode(bytes.subarray(start, i + 1))
          if (skip && array === 'msg') {
            row = await previewRecord(source, offset, at + i + 1 - offset)
            skip = false
          }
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
      if (
        row.length > LIMIT ||
        (array === 'int' && /"role"\s*:\s*"(user|assistant|system)"/.test(row.slice(0, 256)))
      ) {
        skip = true
        row = ''
        // A discarded record may cross the block in the middle of a UTF-8 character.
        decoder = new TextDecoder('utf-8', { fatal: true })
      }
    }
  }
  const header = JSON.parse(
    largeEnvelope ? await previewRecord(source, 0, source.size, 2) : envelope + decoder.decode()
  )
  if (array || depth || header.type === 'abele-run' || header.metadata?.type !== 'abele-chat')
    throw new SyntaxError('Invalid chat envelope')
  yield { offset: 0, length: 0, text: JSON.stringify({ v: 2, k: 'meta', ...header.metadata }) }
}

// Split bytes before decoding. UTF-8 characters and JSON strings can cross blocks.
// A private image record need never become a JS string.
async function* lines(source: ChunkSource, digest?: ReturnType<typeof sha256.create>) {
  let offset = 0
  let parts: Uint8Array[] = []
  let skipping = false,
    privateRecord = false
  const budget = new SyncTaskBudget()
  const prefixDecoder = new TextDecoder()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for (let at = 0; at < source.size; at += BLOCK) {
    const bytes = await source.read(at, Math.min(BLOCK, source.size - at))
    await budget.account(bytes.length)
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
      let end = bytes.indexOf(10, start)
      if (end < 0 && at + bytes.length === source.size) end = bytes.length
      if (end < 0) {
        const piece = bytes.subarray(start)
        if (skipping || at + bytes.length - offset > LIMIT) {
          if (!skipping)
            privateRecord = prefixDecoder
              .decode(parts[0]?.subarray(0, 128))
              .startsWith('{"k":"int"')
          parts = []
          skipping = true
        } else parts.push(piece)
        break
      }
      const length = at + end - offset
      let row = bytes.subarray(start, end)
      if (skipping || length > LIMIT) {
        skipping = false
        parts = []
        yield {
          offset,
          length,
          text: privateRecord ? null : await previewRecord(source, offset, length),
        }
        privateRecord = false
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
  let specialOverflow = false
  const tail = new Map<string, ChatMessage>()
  const runs = new Map<string, NonNullable<ReturnType<typeof nodeCommandIdentity>>>()
  const reader = new MetadataRecordReader()
  let metadata: ChatMetadata | null = null
  let hasInternalMessages = false
  let records = 0
  let legacy = false,
    displayOnly = false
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
    if (offset + length === source.size) displayOnly = true
    if (!text.trim()) continue
    const record = text.startsWith('{"v":2,"k":"meta') ? reader.read(text) : JSON.parse(text)
    if (length > LIMIT && record.k !== 'int') displayOnly = true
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
        if (specialBytes > LIMIT) {
          specialOverflow = true
          special.clear()
        }
        if (!specialOverflow) special.set(id, message)
      }
      if (!positions.has(id) || tail.has(id)) {
        tailBytes += length - (positions.get(id)?.length ?? 0)
        tail.set(id, message)
      }
      positions.set(id, {
        offset,
        length,
        parentId: message.parentId,
        turn: message.role === 'user' || message.sessionMark?.kind === 'notice',
      })

      while (tail.size > PAGE || tailBytes > LIMIT) {
        const first = tail.keys().next().value
        tailBytes -= positions.get(first).length
        tail.delete(first)
      }
    } else if (record.k === 'msg' || !record.k) return null
  }
  if (mismatches.size) throw new UiError(uiMessage('streamBError.c85c1160fb'))
  if (metadata?.type !== 'abele-chat') return null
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
      !displayOnly &&
      !legacy &&
      !specialOverflow &&
      !isDiscussion(metadata) &&
      (!metadata.kind || metadata.kind === 'chat') &&
      positions.size > 0 &&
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
  if (!data || !current()) return null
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
  let ids = [...positions.keys()]
  const bytesFor = (keys: string[]) => keys.reduce((sum, id) => sum + positions.get(id).length, 0)
  const contextIds = new Set(data.context.map((m) => m.chatMessageId).filter(Boolean))
  const firstLinked = ids.findIndex((id) => contextIds.has(id))
  const start = data.branched ? 0 : firstLinked < 0 ? ids.length : firstLinked
  const remaining = ids.length - tail.size
  const needed = Math.ceil(Math.max(0, remaining - start) / PAGE)
  // Display needs only the selected path. An incomplete model projection must
  // never authorize a send or an append, even after scrolling to the beginning.
  const writable =
    data.writable &&
    [...contextIds].every((id) => positions.has(id)) &&
    bytesFor(ids.slice(Math.max(0, remaining - needed * PAGE))) <= LIMIT
  if (!writable && data.branched) {
    let leaf =
      metadata.activeLeafId && positions.has(metadata.activeLeafId)
        ? metadata.activeLeafId
        : ids.at(-1)
    ids = []
    while (leaf) {
      ids.push(leaf)
      leaf = positions.get(leaf).parentId
    }
    ids.reverse()
  }
  let loadedBytes = 0
  let uncertain = false
  const check = () => {
    if (uncertain || !current()) throw new UiError(uiMessage('streamBError.c85c1160fb'))
  }
  const phone: PhoneHistory = {
    queueMetadata: metadata,
    hasSavedBubble: (id) => positions.has(id),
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
  const messages: ChatMessage[] = []
  for (let i = ids.length - 1; i >= 0 && tail.has(ids[i]); i--) {
    messages.unshift(link(tail.get(ids[i])))
    loadedBytes += positions.get(ids[i]).length
  }
  const pages: OpenChatPages = {
    phone,
    revision,
    rootId: ids[0] ?? '',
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
    async older(search = false) {
      if (!pages.remaining) return []
      if (!current()) throw new Error('Chat changed before paging')
      let start = pages.remaining
      let amount = 0
      while (start && pages.remaining - start < PAGE) {
        const length = positions.get(ids[start - 1]).length
        if (amount && amount + length > LIMIT) break
        amount += length
        start--
      }
      // A search drains the entire archive at once. Scrolling requests one page.
      if (search && loadedBytes + amount > LIMIT) needsDesktop()
      const wanted = ids.slice(start, pages.remaining)
      const loaded = new Map<string, ChatMessage>()
      const archive = await io.openRead(path())
      try {
        const decoder = new TextDecoder('utf-8', { fatal: true })
        for (const id of [...wanted].sort(
          (a, b) => positions.get(a).offset - positions.get(b).offset
        )) {
          const { offset, length } = positions.get(id)
          let text = length > LIMIT ? await previewRecord(archive, offset, length) : ''
          for (let i = 0; length <= LIMIT && i < length; i += BLOCK) {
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
  if (writable) {
    while (pages.remaining > start) messages.unshift(...(await pages.older()))
  } else if (!messages.length && pages.remaining) {
    messages.push(...(await pages.older()))
  }
  if (!data.branched) {
    phone.onLinearPath = (id) => positions.has(id)
    phone.userCount = data.userCount
    phone.archivedTurnId = ids.slice(0, pages.remaining).findLast((id) => positions.get(id).turn)
    phone.opening = data.opening
    if (writable)
      phone.earlier = ids
        .slice(0, pages.remaining)
        .flatMap((id) => (data.special.has(id) ? [link(data.special.get(id))] : []))
  }
  check()
  return pages
}

/** Every row of a chat file, one after another: however long it is, no more than one is held. */
export async function* phoneChatRows(vault: Vault, path: string) {
  const source = await previewReader(vault).openRead(path)
  try {
    for await (const { text } of lines(source)) yield text
    await source.assertUnchanged()
  } finally {
    await source.close()
  }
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
