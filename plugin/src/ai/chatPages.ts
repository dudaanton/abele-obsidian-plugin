import type { ChatSnapshot, ParsedChat } from './ChatLog'
import type { ChatMessage } from './types'
import { nanoid } from 'nanoid'
import { settledAttention, type LocalAttention } from '@/agents/attention'
import { COMPACT_MARKER } from './log/chatRecords'

/** Keep only actionable attention in a display page; the log owns settled evidence. */
export function displayAttention(
  attention: LocalAttention,
  resolved = settledAttention(attention)
): LocalAttention {
  return {
    ...attention,
    resolved: undefined,
    run:
      attention.run && resolved.has(attention.run.id)
        ? { ...attention.run, status: 'done' }
        : attention.run,
    question:
      attention.question &&
      resolved.has(attention.question.id) &&
      ['waiting', 'interrupted'].includes(attention.question.status)
        ? { ...attention.question, status: 'cancelled' }
        : attention.question,
    errors: attention.errors?.map((error) =>
      resolved.has(error.id) ? { ...error, seen: true } : error
    ),
    approvals: attention.approvals
      ? Object.fromEntries(Object.entries(attention.approvals).filter(([id]) => !resolved.has(id)))
      : undefined,
    tools: attention.tools
      ? Object.fromEntries(
          Object.entries(attention.tools).filter(
            ([id, state]) => !resolved.has(id) && (state === 'executing' || state === 'interrupted')
          )
        )
      : undefined,
  }
}

export interface ChatPageDisk {
  read(key: string): Promise<string | null>
  write(key: string, value: string): Promise<void>
  removePrefix?(prefix: string): Promise<void>
  remove?(key: string): Promise<void>
}

export interface ChatPageChanges {
  baseRevision?: string
  ids?: ReadonlySet<string>
  hasInternalMessages?: boolean
  compactedThrough?: string | null
  isCurrent?: () => boolean
}

export interface OpenChatPages {
  phone?: import('./phoneChatPages').PhoneHistory
  revision: string
  snapshot: ParsedChat
  remaining: number
  rootId: string
  hasInternalMessages: boolean
  /** Link of the latest cached summary, null for an unlinked summary, false for none. */
  compactedThrough?: string | null | false
  older(search?: boolean): Promise<ChatMessage[]>
}

export function displayMetadata(metadata: ChatSnapshot['metadata']): ChatSnapshot['metadata'] {
  const resolved = settledAttention(metadata.attention ?? {})
  const attention = metadata.attention && displayAttention(metadata.attention, resolved)
  return {
    ...metadata,
    pendingToolCalls: metadata.pendingToolCalls?.filter((call) => !resolved.has(call.id)),
    attention:
      attention && Object.values(attention).some((value) => value !== undefined)
        ? attention
        : undefined,
  }
}

/** Page an uncached, validated linear display projection without writing a disk cache. */
export function coldDisplayPages(
  revision: string,
  parsed: ParsedChat & Pick<ChatSnapshot, 'metadata'>,
  hasInternalMessages: boolean,
  compactedThrough: string | null | false = false
): OpenChatPages {
  const archive = parsed.messages
  const rootId = archive[0].id
  const messages = archive.splice(Math.floor((archive.length - 1) / 500) * 500)
  const opened: OpenChatPages = {
    revision,
    snapshot: { ...parsed, metadata: displayMetadata(parsed.metadata), messages },
    remaining: archive.length,
    rootId,
    hasInternalMessages,
    compactedThrough,
    async older() {
      const start = Math.max(0, archive.length - 500)
      const messages = archive.splice(start)
      opened.remaining = archive.length
      return messages
    },
  }
  return opened
}

/** Reconstructible display pages; the transcript remains the authoritative write source. */
export class ChatPages {
  constructor(private disk: ChatPageDisk) {}

  /** Advance the head using only the committed records and the last display page. */
  async append(
    key: string,
    base: string,
    revision: string,
    metadata: ChatSnapshot['metadata'],
    changes: ChatMessage[],
    hasInternalMessages: boolean,
    isCurrent: () => boolean,
    compactedThrough?: string | null
  ): Promise<void> {
    const raw = await this.disk.read(`${key}/head`)
    if (!raw) return
    const head = JSON.parse(raw)
    if (
      head.version !== 2 ||
      head.revision !== base ||
      !Number.isSafeInteger(head.count) ||
      head.count <= 0 ||
      !Array.isArray(head.pages) ||
      head.pages.length !== Math.ceil(head.count / 500)
    )
      return
    const page = Math.floor((head.count - 1) / 500)
    const path = `${key}/${head.pages[page]}/${page}`
    const tail = changes.length ? await this.disk.read(path) : undefined
    const messages = tail ? (JSON.parse(tail) as ChatMessage[]) : []
    if (changes.length && (!Array.isArray(messages) || messages.length !== head.count - page * 500))
      return
    const positions = new Map(messages.map((message, offset) => [message.id, offset]))
    for (const message of changes) {
      const position = positions.get(message.id)
      if (position === undefined) {
        if (message.parentId !== messages.at(-1)?.id) return
        positions.set(message.id, messages.length)
        messages.push(message)
      } else {
        if (message.parentId !== messages[position].parentId) return
        messages[position] = message
      }
    }
    const leaf = changes.length ? messages.at(-1)?.id : head.metadata?.activeLeafId
    if (metadata.activeLeafId && metadata.activeLeafId !== leaf) return
    const generation = nanoid()
    try {
      if (changes.length) {
        for (let offset = 0; offset < messages.length; offset += 500) {
          const index = page + offset / 500
          await this.disk.write(
            `${key}/${generation}/${index}`,
            JSON.stringify(messages.slice(offset, offset + 500))
          )
          head.pages[index] = generation
        }
      }
      if (!isCurrent()) throw new Error('Chat display source changed')
      await this.disk.write(
        `${key}/head`,
        JSON.stringify({
          ...head,
          revision,
          generation,
          count: changes.length ? page * 500 + messages.length : head.count,
          metadata: displayMetadata(metadata),
          hasInternalMessages: head.hasInternalMessages || hasInternalMessages,
          compactedThrough:
            compactedThrough === undefined ? head.compactedThrough : compactedThrough,
        })
      )
    } catch (error) {
      await this.disk.removePrefix?.(`${key}/${generation}/`).catch(() => {})
      throw error
    }
    if (changes.length) await this.disk.remove?.(path)
  }

  async write(
    key: string,
    revision: string,
    snapshot: ChatSnapshot,
    changes: ChatPageChanges = {}
  ): Promise<void> {
    // Branches still use the complete tree reader. A linear page must never conceal siblings.
    if (
      snapshot.messages[0]?.parentId ||
      (snapshot.metadata.activeLeafId &&
        snapshot.metadata.activeLeafId !== snapshot.messages.at(-1)?.id) ||
      snapshot.messages.some((m, i) => i > 0 && m.parentId !== snapshot.messages[i - 1].id)
    )
      return
    const generation = nanoid()
    const previous = await this.disk.read(`${key}/head`)
    const old = previous ? JSON.parse(previous) : null
    const count = snapshot.messages.length
    if (!count) return
    const reuse =
      old?.version === 2 &&
      old.revision === changes.baseRevision &&
      old.count <= count &&
      Array.isArray(old.pages) &&
      changes.ids !== undefined
    const pages: string[] = []
    const summary = snapshot.internalMessages.findLast(
      (row) => row.role === 'system' && row.content.startsWith(COMPACT_MARKER)
    )
    try {
      for (let offset = 0; offset < count; offset += 500) {
        const page = offset / 500
        const messages = snapshot.messages.slice(offset, offset + 500)
        if (
          reuse &&
          old.pages[page] &&
          Math.min(old.count - offset, 500) === messages.length &&
          !messages.some((message) => changes.ids!.has(message.id))
        ) {
          pages.push(old.pages[page])
          continue
        }
        await this.disk.write(`${key}/${generation}/${page}`, JSON.stringify(messages))
        pages.push(generation)
      }
      // Settled tool evidence is required for subsequent writes, not for the display page.
      if (changes.isCurrent && !changes.isCurrent()) throw new Error('Chat display source changed')
      await this.disk.write(
        `${key}/head`,
        JSON.stringify({
          version: 2,
          revision,
          generation,
          pages,
          count,
          metadata: displayMetadata(snapshot.metadata),
          rootId: snapshot.messages[0].id,
          hasInternalMessages: changes.hasInternalMessages ?? snapshot.internalMessages.length > 0,
          compactedThrough:
            changes.compactedThrough !== undefined
              ? changes.compactedThrough
              : summary
                ? (summary.chatMessageId ?? null)
                : reuse
                  ? old.compactedThrough
                  : false,
        })
      )
    } catch (error) {
      await this.disk.removePrefix?.(`${key}/${generation}/`).catch(() => {})
      throw error
    }
    if (old?.version === 2 && Array.isArray(old.pages)) {
      for (let page = 0; page < old.pages.length; page++)
        if (old.pages[page] !== pages[page])
          await this.disk.remove?.(`${key}/${old.pages[page]}/${page}`)
    } else if (typeof old?.generation === 'string')
      await this.disk.removePrefix?.(`${key}/${old.generation}/`)
  }

  async open(key: string, revision: string): Promise<OpenChatPages | null> {
    const raw = await this.disk.read(`${key}/head`)
    if (!raw) return null
    const head = JSON.parse(raw)
    if (
      head.version !== 2 ||
      head.revision !== revision ||
      !Number.isSafeInteger(head.count) ||
      head.count <= 0 ||
      typeof head.generation !== 'string' ||
      typeof head.rootId !== 'string' ||
      !Array.isArray(head.pages) ||
      head.pages.length !== Math.ceil(head.count / 500) ||
      head.metadata?.type !== 'abele-chat' ||
      head.metadata.commentId ||
      (head.metadata.kind && head.metadata.kind !== 'chat')
    )
      return null
    let page = Math.floor((head.count - 1) / 500)
    const read = async (index: number): Promise<ChatMessage[]> => {
      const text = await this.disk.read(`${key}/${head.pages[index]}/${index}`)
      if (!text) throw new Error('Chat display page is missing')
      const messages = JSON.parse(text)
      const expected = Math.min(500, head.count - index * 500)
      if (
        !Array.isArray(messages) ||
        messages.length !== expected ||
        messages.some(
          (message, offset) =>
            typeof message?.id !== 'string' ||
            (offset > 0 && message.parentId !== messages[offset - 1].id)
        )
      )
        throw new Error('Chat display page is invalid')
      const ids = new Set(messages.map((message) => message.id))
      if (ids.size !== messages.length || ids.has(messages[0].parentId))
        throw new Error('Chat display page has invalid parent links')
      return messages
    }
    const messages = await read(page)
    let parentId = messages[0].parentId
    const opened: OpenChatPages = {
      revision,
      snapshot: {
        metadata: head.metadata,
        messages,
        internalMessages: [],
        version: 2,
        records: messages.length + 1,
        damaged: 0,
        torn: false,
      },
      rootId: head.rootId,
      hasInternalMessages: head.hasInternalMessages === true,
      compactedThrough: head.compactedThrough,
      remaining: page * 500,
      async older() {
        if (!page) return []
        const messages = await read(page - 1)
        if (messages.at(-1)?.id !== parentId) throw new Error('Chat display pages are disconnected')
        parentId = messages[0].parentId
        page--
        opened.remaining = page * 500
        return messages
      },
    }
    return opened
  }
}

/** Local browser storage, shared by windows but never part of a chat's synced source. */
export function browserChatPageDisk(): ChatPageDisk | null {
  if (typeof indexedDB === 'undefined') return null
  let connection: Promise<IDBDatabase> | undefined
  const database = () =>
    (connection ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('abele-chat-display-pages', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('pages')
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close()
          connection = undefined
        }
        resolve(request.result)
      }
      request.onerror = () => {
        connection = undefined
        reject(request.error)
      }
    }))
  const run = async <T>(
    mode: IDBTransactionMode,
    action: (store: IDBObjectStore) => IDBRequest<T>
  ) => {
    const db = await database()
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('pages', mode)
      const request = action(transaction.objectStore('pages'))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error)
      transaction.onerror = () => reject(transaction.error)
    })
  }
  return {
    read: async (key) => (await run('readonly', (store) => store.get(key))) ?? null,
    write: async (key, value) => {
      await run('readwrite', (store) => store.put(value, key))
    },
    removePrefix: async (prefix) => {
      await run('readwrite', (store) => store.delete(IDBKeyRange.bound(prefix, `${prefix}\uffff`)))
    },
    remove: async (key) => {
      await run('readwrite', (store) => store.delete(key))
    },
  }
}
