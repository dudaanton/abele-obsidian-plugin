/**
 * One chat open in several tabs: what waits in its queue is sent once, by the tab it was typed in
 * while that one is open, and is neither lost nor shown twice in any of them.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { flushPromises } from '@vue/test-utils'
import type { TFile } from 'obsidian'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { ChatStorage } from '@/ai/ChatStorage'
import { ChatLogWriter } from '@/ai/log/ChatLogWriter'
import { applyMetadataRecord } from '@/ai/chatMetadataRecord'
import { ChatSummarizer } from '@/ai/ChatSummarizer'
import { AgentLoop } from '@/ai/client/AgentLoop'
import { EMPTY_USAGE } from '@/ai/client'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { parseChat, serializeChat } from '@/ai/ChatLog'
import { DEFAULT_AI_SETTINGS, type ChatMetadata } from '@/ai/types'
import type { AgentEvent, AssistantMessage, Message } from '@/ai/client'
import { useVault } from '../helpers/testEnv'

const PATH = 'Samples/Sample.abchat'
let app: ReturnType<typeof useVault>
let sessions: ChatSession[]
/** What each turn was started with: the texts of the person nobody has answered. */
let turns: string[][]

const textOf = (message: Message) =>
  typeof message.content === 'string'
    ? message.content
    : message.content.map((part) => ('text' in part ? part.text : '')).join('')

const file = () => app.vault.getAbstractFileByPath(PATH) as TFile
const onDisk = async () => parseChat(await app.vault.read(file()))
const texts = (session: ChatSession) =>
  session.allMessages.value.filter((m) => m.role === 'user').map((m) => m.content)
const waiting = (session: ChatSession) => session.queuedMessages.value.map((q) => q.content)

async function open(): Promise<ChatSession> {
  const session = new ChatSession(ChatService.getInstance())
  sessions.push(session)
  await session.load(file())
  return session
}

/** Types a message while the tab is busy, as in the middle of an answer. */
async function typeWhileBusy(session: ChatSession, text: string) {
  session.isStreaming.value = true
  await session.sendMessage(text)
  session.isStreaming.value = false
}

beforeEach(() => {
  app = useVault([
    {
      path: PATH,
      content: serializeChat({
        metadata: { type: 'abele-chat', chatId: 'sample-chat', activeLeafId: 'a1' },
        messages: [
          { id: 'u1', role: 'user', content: 'first', timestamp: 1 },
          { id: 'a1', parentId: 'u1', role: 'assistant', content: 'answer', timestamp: 2 },
        ],
        internalMessages: [
          { role: 'user', content: 'first', timestamp: 1, chatMessageId: 'u1' },
          {
            role: 'assistant',
            content: [{ type: 'text', text: 'answer' }],
            timestamp: 2,
            chatMessageId: 'a1',
          } as unknown as Message,
        ],
      }),
    },
  ])
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    providers: [
      {
        id: 'p1',
        name: 'Sample',
        baseUrl: 'http://localhost/v1',
        apiKeyId: '',
        models: [
          { id: 'm1', name: 'M1', contextWindow: 9999, maxTokens: 10, supportsReasoning: false },
        ],
      },
    ],
    chatHistory: [],
  }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  const registry = AgentRegistry.getInstance()
  registry.setDefault(registry.create({ name: 'Sample', providerId: 'p1', modelId: 'm1' }).id)
  vi.spyOn(ChatService.getInstance(), 'saveTabs').mockImplementation(() => {})
  vi.spyOn(ChatService.getInstance(), 'getSystemPrompt').mockResolvedValue('')
  for (const key of ['generateTitle', 'generateSummary', 'autoCompactIfNeeded'] as const)
    vi.spyOn(ChatSummarizer.prototype, key).mockResolvedValue(undefined)
  turns = []
  sessions = []
  vi.spyOn(AgentLoop.prototype, 'run').mockImplementation(async function (this: AgentLoop, opts) {
    const messages = [...opts.messages, ...((await opts.beforeIteration?.()) ?? [])]
    const answered = messages.findLastIndex((m) => m.role === 'assistant')
    turns.push(
      messages
        .slice(answered + 1)
        .filter((m) => m.role === 'user')
        .map(textOf)
    )
    const reply: AssistantMessage = {
      role: 'assistant',
      content: [{ type: 'text', text: `reply ${turns.length}` }],
      stopReason: 'stop',
      timestamp: 3,
      model: 'm1',
      usage: EMPTY_USAGE,
    }
    // The reply bubble links the model row to the branch when two tabs' turns are joined.
    const loop = this as unknown as { emit(event: AgentEvent): void }
    loop.emit({
      type: 'message_end',
      message: reply,
    })
    messages.push(reply)
    return { messages }
  })
})

afterEach(async () => {
  for (const session of sessions) if (!session.isDestroyed) await session.flush()
  for (const session of sessions) session.destroy()
  ChatStorage.destroy()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('is sent by the tab it was typed in, not by another one that ends a turn first', async () => {
  const typed = await open()
  await typeWhileBusy(typed, 'waits')
  const other = await open()
  expect(waiting(other)).toEqual(['waits'])

  await other.sendMessage('something else')
  expect(turns.flat()).not.toContain('waits')
  expect(waiting(typed)).toEqual(['waits'])

  await typed.drainQueue()
  await other.drainQueue()
  expect(turns.flat().filter((text) => text === 'waits')).toHaveLength(1)
  expect(waiting(typed)).toEqual([])
  expect(waiting(other)).toEqual([])
  expect((await onDisk()).messages.filter((m) => m.content === 'waits')).toHaveLength(1)
})

it('is not given to the turn another tab is in', async () => {
  const typed = await open()
  await typeWhileBusy(typed, 'waits')
  const other = await open()
  expect(await other.takeQueued()).toEqual([])
  expect(await typed.takeQueued()).toHaveLength(1)
})

it('does not rescan the transcript after its own verified queue writes', async () => {
  const typed = await open()
  const append = app.vault.append.bind(app.vault)
  vi.spyOn(app.vault, 'append').mockImplementation(async (target, data) => {
    await append(target, data)
    target.stat.size += Buffer.byteLength(data)
    target.stat.mtime++
    app.emit('vault', 'modify', target)
  })
  const read = vi.spyOn(typed, 'readChatFile')
  for (const message of ['one', 'two', 'three']) {
    await typeWhileBusy(typed, message)
    await typed.drainQueue()
  }
  expect(turns.flat()).toEqual(['one', 'two', 'three'])
  expect(read).not.toHaveBeenCalled()
})

it('is sent by another tab once the one it was typed in is closed', async () => {
  const typed = await open()
  const other = await open()
  await typeWhileBusy(typed, 'waits')
  await typed.saveForRelease()
  typed.destroy()

  await other.drainQueue()
  expect(turns).toEqual([['waits']])
  await other.flush()
  expect((await onDisk()).metadata?.queuedMessages).toBeUndefined()
})

it('is sent by one of the tabs left, whichever is first', async () => {
  const typed = await open()
  const others = [await open(), await open()]
  await typeWhileBusy(typed, 'waits')
  await typed.saveForRelease()
  typed.destroy()

  await Promise.all(others.map((tab) => tab.drainQueue()))
  expect(turns).toEqual([['waits']])
})

it('stays in the file when another tab saves the chat', async () => {
  const typed = await open()
  const other = await open()
  await typeWhileBusy(typed, 'waits')
  await other.renameChat('Sample title')
  const saved = app.vault.getFiles().find((one) => one.extension === 'abchat')!
  expect(parseChat(await app.vault.read(saved)).metadata?.queuedMessages).toMatchObject([
    { content: 'waits' },
  ])
})

it('goes from every tab when it is taken back in one of them', async () => {
  const typed = await open()
  const other = await open()
  await typeWhileBusy(typed, 'waits')
  other.removeQueuedMessage(other.queuedMessages.value[0].id)
  expect(waiting(typed)).toEqual([])
  await typed.drainQueue()
  expect(turns).toEqual([])
})

it('keeps a cancellation in another tab across an app restart', async () => {
  const typed = await open()
  const other = await open()
  await typeWhileBusy(typed, 'waits')
  expect((await onDisk()).metadata?.queuedMessages).toHaveLength(1)

  typed.isStreaming.value = true
  other.removeQueuedMessage(other.queuedMessages.value[0].id)
  await other.flush()
  const content = await app.vault.read(file())
  typed.isStreaming.value = false
  typed.destroy()
  other.destroy()

  ChatStorage.destroy()
  app = useVault([{ path: PATH, content }])
  expect(waiting(await open())).toEqual([])
})

it.each(['unreadable metadata', 'persistent read failure'])(
  'saves a chat with a waiting message despite %s',
  async (failure) => {
    const typed = await open()
    await typeWhileBusy(typed, 'waits')
    const before = await app.vault.read(file())
    await app.vault.modify(
      file(),
      failure === 'unreadable metadata' ? '{"k":"broken"}\n' : before + '\n'
    )
    if (failure === 'persistent read failure') {
      const read = app.vault.read.bind(app.vault)
      vi.spyOn(app.vault, 'read').mockImplementation(async (target) => {
        if (target.path === PATH) throw new Error('Read failed')
        return read(target)
      })
    }
    file().stat.mtime++
    app.emit('vault', 'modify', file())
    await typeWhileBusy(typed, 'new local')
    await typed.saveForRelease()
    const saved = parseChat(await app.vault.read(typed.currentChatFile.value!))
    expect(saved.metadata?.queuedMessages?.map(({ content }) => content)).toEqual([
      'waits',
      'new local',
    ])
  }
)

it('shows a legacy entry introduced by a changed file and waits for an explicit send', async () => {
  const typed = await open()
  await typeWhileBusy(typed, 'local')
  const saved = await onDisk()
  await app.vault.modify(
    file(),
    serializeChat({
      ...saved,
      metadata: {
        ...saved.metadata!,
        queuedMessages: [
          ...saved.metadata!.queuedMessages!,
          { id: 'remote-id', content: 'remote' },
        ],
      },
    })
  )
  file().stat.mtime++
  app.emit('vault', 'modify', file())
  await typed.flush()
  expect(waiting(typed)).toEqual(['local', 'remote'])
  await typed.drainQueue()
  expect(turns.flat()).toEqual(['local'])
  await typed.save()
  expect((await onDisk()).metadata?.queuedMessages).toContainEqual({
    id: 'remote-id',
    content: 'remote',
  })
  await typed.sendQueuedFromHere('remote-id')
  await vi.waitFor(() => expect(turns.flat()).toEqual(['local', 'remote']))
})

it.each(['own turn', 'running turn'])(
  'does not send a waiting message sent elsewhere (%s)',
  async (mode) => {
    const typed = await open()
    await typeWhileBusy(typed, 'waits')
    const saved = await onDisk()
    const [queued] = saved.metadata!.queuedMessages!
    await app.vault.modify(
      file(),
      serializeChat({
        metadata: { ...saved.metadata!, queuedMessages: undefined },
        messages: [
          ...saved.messages,
          { id: queued.id, parentId: 'a1', role: 'user', content: queued.content, timestamp: 3 },
        ],
        internalMessages: saved.internalMessages,
      })
    )
    file().stat.mtime++
    app.emit('vault', 'modify', file())
    if (mode === 'own turn') await typed.drainQueue()
    else expect(await typed.takeQueued()).toEqual([])
    expect(turns).toEqual([])
    expect(waiting(typed)).toEqual([])
    expect((await onDisk()).messages.filter((message) => message.id === queued.id)).toHaveLength(1)
  }
)

it('is left alone by stopping another tab, and handed back only by its own', async () => {
  const typed = await open()
  const other = await open()
  await typeWhileBusy(typed, 'waits')
  other.isStreaming.value = true
  expect(other.takeQueuedMessages()).toEqual([])
  other.abort()
  other.isStreaming.value = false
  expect(waiting(typed)).toEqual(['waits'])
  expect(typed.takeQueuedMessages().map((q) => q.content)).toEqual(['waits'])
  expect(waiting(other)).toEqual([])
})

it('is not shown as waiting by a file read after it was sent', async () => {
  const typed = await open()
  await typeWhileBusy(typed, 'waits')
  const before = await app.vault.read(file())
  await typed.drainQueue()
  await typed.flush()
  const sent = (await onDisk()).messages.find((m) => m.content === 'waits')!
  // A write cut short after the bubble: the list of what waits is still the old one.
  const listed = parseChat(before).metadata!.queuedMessages!
  expect(sent.id).toBe(listed[0].id)
  typed.destroy()
  const saved = await onDisk()
  ChatStorage.destroy()
  app = useVault([
    {
      path: PATH,
      content: serializeChat({
        metadata: { ...saved.metadata!, queuedMessages: listed },
        messages: saved.messages,
        internalMessages: saved.internalMessages,
      }),
    },
  ])
  const reopened = await open()
  expect(waiting(reopened)).toEqual([])
  expect(texts(reopened)).toEqual(['first', 'waits'])
})

it('is still listed as waiting by a save that does not have its bubble yet', async () => {
  const typed = await open()
  const other = await open()
  await typeWhileBusy(typed, 'waits')
  let answer = () => {}
  vi.spyOn(typed, 'runAgentLoop' as never).mockImplementation(
    (() => new Promise<void>((resolve) => (answer = resolve))) as never
  )
  const draining = typed.drainQueue()
  await flushPromises()
  expect(texts(typed)).toContain('waits')
  expect(waiting(typed)).toEqual([])
  expect(other.snapshot().metadata.queuedMessages).toMatchObject([{ content: 'waits' }])
  await typed.flush()
  expect(other.snapshot().metadata.queuedMessages).toBeUndefined()
  answer()
  await draining
})

it('resolves an arriving bubble before accepting Send from here', async () => {
  const original = {
    id: 'sample-remote-wait',
    ownerDeviceId: 'sample-peer',
    content: 'Sample sent elsewhere',
  }
  const initial = await onDisk()
  await app.vault.modify(
    file(),
    serializeChat({
      ...initial,
      metadata: { ...initial.metadata!, queuedMessages: [original] },
    })
  )
  const session = await open()
  const target = file()
  const sent = serializeChat({
    ...initial,
    metadata: { ...initial.metadata!, activeLeafId: original.id },
    messages: [
      ...initial.messages,
      { id: original.id, role: 'user', content: original.content, timestamp: 3 },
    ],
  })
  await app.vault.modify(target, sent)
  target.stat = { ...target.stat, size: sent.length, mtime: target.stat.mtime + 1 }
  let release!: () => void
  const pause = new Promise<void>((resolve) => {
    release = resolve
  })
  const read = session.readChatFile.bind(session)
  vi.spyOn(session, 'readChatFile').mockImplementationOnce(async (file) => {
    await pause
    return read(file)
  })
  app.emit('vault', 'modify', target)
  const action = session.sendQueuedFromHere(original.id)
  release()
  await action
  expect(waiting(session)).toEqual([])
  expect(turns).toEqual([])
})

it('holds a replacement after a failed save until the pair is committed', async () => {
  const initial = await onDisk()
  const original = {
    id: 'sample-remote-pending',
    ownerDeviceId: 'sample-peer',
    content: 'Sample takeover',
  }
  await app.vault.modify(
    file(),
    serializeChat({
      ...initial,
      metadata: { ...initial.metadata!, queuedMessages: [original] },
    })
  )
  const session = await open()
  const failure = vi
    .spyOn(ChatStorage.getInstance(), 'saveChat')
    .mockRejectedValue(new Error('Sample disk failure'))
  await session.sendQueuedFromHere(original.id)
  await session.drainQueue()
  expect(turns).toEqual([])
  expect(session.queuedMessages.value.some((q) => q.replacesQueueId === original.id)).toBe(true)
  expect((await onDisk()).metadata?.withdrawnQueue).toBeUndefined()
  failure.mockRestore()
  await session.save()
  await vi.waitFor(() => expect(turns).toEqual([[original.content]]))
})

it('keeps an owned message queued when the current file cannot be checked', async () => {
  const session = await open()
  await typeWhileBusy(session, 'Sample kept during read failure')
  const target = file()
  target.stat = { ...target.stat, mtime: target.stat.mtime + 1 }
  const failure = vi
    .spyOn(session, 'readChatFile')
    .mockRejectedValue(new Error('Sample read failure'))
  await session.drainQueue()
  expect(waiting(session)).toEqual(['Sample kept during read failure'])
  expect(turns).toEqual([])
  failure.mockRestore()
  await session.drainQueue()
  expect(turns).toEqual([['Sample kept during read failure']])
})

it('settles a replacement when the locked save finds the original bubble', async () => {
  const initial = await onDisk()
  const original = {
    id: 'sample-remote-race',
    ownerDeviceId: 'sample-peer',
    content: 'Sample delivered during save',
  }
  const target = file()
  await app.vault.modify(
    target,
    serializeChat({
      ...initial,
      metadata: { ...initial.metadata!, queuedMessages: [original] },
    })
  )
  const session = await open()
  const storage = ChatStorage.getInstance()
  const save = storage.saveChat.bind(storage)
  vi.spyOn(storage, 'saveChat').mockImplementationOnce(async (...args) => {
    const changed = serializeChat({
      ...initial,
      metadata: { ...initial.metadata!, activeLeafId: original.id },
      messages: [
        ...initial.messages,
        { id: original.id, role: 'user', content: original.content, timestamp: 3 },
      ],
    })
    await app.vault.modify(target, changed)
    target.stat = { ...target.stat, size: changed.length, mtime: target.stat.mtime + 1 }
    return save(...args)
  })
  await session.sendQueuedFromHere(original.id)
  expect(waiting(session)).toEqual([])
  expect(turns).toEqual([])
})

it('waits to restore the committed pair after an older file replaces it', async () => {
  const initial = await onDisk()
  const original = {
    id: 'sample-remote-replaced',
    ownerDeviceId: 'sample-peer',
    content: 'Sample older revision',
  }
  const target = file()
  const older = serializeChat({
    ...initial,
    metadata: { ...initial.metadata!, queuedMessages: [original] },
  })
  await app.vault.modify(target, older)
  const session = await open()
  session.isStreaming.value = true
  await session.sendQueuedFromHere(original.id)
  expect((await onDisk()).metadata?.withdrawnQueue).toHaveLength(1)

  await app.vault.modify(target, older)
  target.stat = { ...target.stat, size: older.length, mtime: target.stat.mtime + 1 }
  app.emit('vault', 'modify', target)
  await session.persistence.checkQueueOnDisk()
  session.isStreaming.value = false
  await session.drainQueue()
  expect(turns).toEqual([])
  await session.save()
  await vi.waitFor(() => expect(turns).toEqual([[original.content]]))
})

it('writes observed delivery evidence back over an old queue revision before reopening', async () => {
  const session = await open()
  await typeWhileBusy(session, 'Sample already delivered')
  const saved = await onDisk()
  const [entry] = saved.metadata!.queuedMessages!
  const target = file()
  const replace = async (raw: string) => {
    await app.vault.modify(target, raw)
    target.stat = { ...target.stat, size: raw.length, mtime: target.stat.mtime + 1 }
    app.emit('vault', 'modify', target)
    await session.persistence.checkQueueOnDisk()
  }
  await replace(
    serializeChat({
      ...saved,
      metadata: { ...saved.metadata!, queuedMessages: undefined },
      messages: [
        ...saved.messages,
        { id: entry.id, role: 'user', content: entry.content, timestamp: 3 },
      ],
    })
  )
  await replace(serializeChat({ ...saved, metadata: saved.metadata! }))
  await session.save()
  const latest = await onDisk()
  expect(latest.metadata?.queuedMessages ?? []).toEqual([])
  expect(latest.metadata?.withdrawnQueue).toContainEqual(expect.objectContaining({ id: entry.id }))
  const raw = await app.vault.read(target)
  session.destroy()
  ChatStorage.destroy()
  app = useVault([{ path: PATH, content: raw }])
  expect(waiting(await open())).toEqual([])
})

it('carries delivery identity through two transfers', async () => {
  const initial = await onDisk()
  const original = {
    id: 'sample-first',
    ownerDeviceId: 'sample-device-a',
    content: 'Sample message',
  }
  await app.vault.modify(
    file(),
    serializeChat({
      ...initial,
      metadata: { ...initial.metadata!, queuedMessages: [original] },
    })
  )
  const second = await open()
  vi.spyOn(second.sending, 'deviceId', 'get').mockReturnValue('sample-device-b')
  second.isStreaming.value = true
  await second.sendQueuedFromHere(original.id)
  const [middle] = second.queuedMessages.value.filter((q) => q.replacesQueueId === original.id)
  expect(middle.originalQueueId).toBe(original.id)
  second.destroy()

  const third = await open()
  third.isStreaming.value = true
  await third.sendQueuedFromHere(middle.id)
  const [replacement] = third.queuedMessages.value.filter((q) => q.replacesQueueId === middle.id)
  expect(replacement.originalQueueId).toBe(original.id)

  const current = await onDisk()
  const target = file()
  const delivered = serializeChat({
    ...current,
    metadata: current.metadata!,
    messages: [
      ...current.messages,
      { id: original.id, role: 'user', content: original.content, timestamp: 3 },
    ],
  })
  await app.vault.modify(target, delivered)
  target.stat = { ...target.stat, size: delivered.length, mtime: target.stat.mtime + 1 }
  app.emit('vault', 'modify', target)
  await third.persistence.checkQueueOnDisk()
  third.isStreaming.value = false
  await third.drainQueue()
  expect(turns).toEqual([])
  expect(third.queuedMessages.value.some((q) => q.id === replacement.id)).toBe(false)
})

it('rechecks a withdrawal that arrives while opening before the watcher is installed', async () => {
  const producer = await open()
  await typeWhileBusy(producer, 'Sample queued before opening')
  const saved = await onDisk()
  const [entry] = saved.metadata!.queuedMessages!
  producer.destroy()
  const target = file()
  const adopt = ChatLogWriter.prototype.adoptCooperatively
  vi.spyOn(ChatLogWriter.prototype, 'adoptCooperatively').mockImplementationOnce(async function (
    this: ChatLogWriter,
    read
  ) {
    await adopt.call(this, read)
    await app.vault.modify(
      target,
      serializeChat({
        ...saved,
        metadata: {
          ...saved.metadata!,
          queuedMessages: undefined,
          withdrawnQueue: [{ id: entry.id, at: Date.now() }],
        },
      })
    )
    target.stat = { ...target.stat, mtime: target.stat.mtime + 1 }
  })
  const restored = await open()
  await restored.drainQueue()
  expect(turns).toEqual([])
  expect(waiting(restored)).toEqual([])
})

it('appends an ordinary save without writing the unchanged ledger again', async () => {
  const initial = await onDisk()
  const now = Date.now()
  const withdrawnQueue = Array.from({ length: 1000 }, (_, index) => ({
    id: 'sample-ledger-' + index,
    at: now - index,
    settled: true as const,
  }))
  const raw = serializeChat({
    ...initial,
    metadata: { ...initial.metadata!, withdrawnQueue },
  })
  await app.vault.modify(file(), raw)
  const session = await open()
  session.chatTitle.value = 'Sample renamed chat'
  await session.save()
  const written = await app.vault.read(file())
  expect(written.startsWith(raw)).toBe(true)
  expect(written.slice(raw.length)).toContain('Sample renamed chat')
  expect(written.slice(raw.length)).not.toContain('withdrawnQueue')
  expect((await onDisk()).metadata?.withdrawnQueue).toEqual(withdrawnQueue)
})

it.each(['sample-local', 'sample-previous', 'sample-first'])(
  'skips a queued transfer when %s is already archived on the phone',
  async (savedId) => {
    const session = await open()
    session.queuedMessages.value = [
      {
        id: 'sample-local',
        ownerDeviceId: session.queueDeviceId,
        replacesQueueId: 'sample-previous',
        originalQueueId: 'sample-first',
        content: 'Sample transfer',
      },
    ]
    const pages = session.transcript.displayPages
    session.transcript.displayPages = {
      phone: { hasSavedBubble: (id: string) => id === savedId },
    } as NonNullable<typeof pages>
    try {
      expect(session.sending['takeOut']('sample-local')).toBe(false)
      expect(waiting(session)).toEqual([])
    } finally {
      session.transcript.displayPages = pages
    }
  }
)

it.each([false, true])(
  'rechecks same-stamp withdrawals during adoption (paged %s)',
  async (paged) => {
    if (paged) vi.stubGlobal('indexedDB', new IDBFactory())
    const producer = await open()
    await typeWhileBusy(producer, 'Sample queued before opening')
    const saved = await onDisk()
    const [entry] = saved.metadata!.queuedMessages!
    producer.destroy()
    const target = file()
    const raw = serializeChat({
      ...saved,
      messages: paged
        ? saved.messages.map((row) => ({ ...row, content: row.content + 'x'.repeat(70_000) }))
        : saved.messages,
      metadata: {
        ...saved.metadata!,
        withdrawnQueue: [{ id: 'x'.repeat(entry.id.length), at: Date.now() }],
      },
    })
    await app.vault.modify(target, raw)
    if (paged) {
      target.stat.size = new TextEncoder().encode(raw).length
      const parsed = parseChat(raw)
      await ChatStorage.getInstance()['cachePages'](target, {
        ...parsed,
        metadata: parsed.metadata!,
      })
    }
    const adopt = ChatLogWriter.prototype.adoptCooperatively
    vi.spyOn(ChatLogWriter.prototype, 'adoptCooperatively').mockImplementationOnce(async function (
      this: ChatLogWriter,
      read
    ) {
      await adopt.call(this, read)
      const stat = { ...target.stat }
      await app.vault.modify(target, raw.replace('x'.repeat(entry.id.length), entry.id))
      target.stat = stat
      app.emit('vault', 'modify', target)
    })
    const pages = paged ? await ChatStorage.getInstance().openDisplayPages(target) : null
    if (paged) expect(pages).not.toBeNull()
    const restored = new ChatSession(ChatService.getInstance())
    sessions.push(restored)
    await restored.load(target, undefined, pages)
    await restored.drainQueue()
    expect(turns).toEqual([])
    expect(waiting(restored)).toEqual([])
  }
)

it('invalidates queue verification when a peer writes during display cache publication', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  const target = file()
  const append = app.vault.append.bind(app.vault)
  vi.spyOn(app.vault, 'append').mockImplementation(async (target, data) => {
    await append(target, data)
    target.stat.size += Buffer.byteLength(data)
    target.stat.mtime++
    app.emit('vault', 'modify', target)
  })
  const session = await open()
  const storage = ChatStorage.getInstance()
  const publish = vi.spyOn(storage, 'cachePages' as never).mockImplementationOnce(async () => {
    const raw = await app.vault.read(target)
    const stat = { ...target.stat }
    await app.vault.modify(target, raw.replace('Sample updated title', 'Sample changed title'))
    target.stat = stat
    app.emit('vault', 'modify', target)
  })
  session.chatTitle.value = 'Sample updated title'
  await session.save()
  expect(publish).toHaveBeenCalledOnce()
  expect.soft(await storage.queueWriteEvidence(target)).toBeUndefined()
  const check = session.persistence.checkQueueOnDisk()
  expect(check).toBeInstanceOf(Promise)
  await check
})

it('preserves a sibling edit in a small chat with an unknown record and withdrawals', async () => {
  const initial = await onDisk()
  await app.vault.modify(
    file(),
    serializeChat({
      ...initial,
      metadata: {
        ...initial.metadata!,
        withdrawnQueue: [{ id: 'sample-stopped', at: Date.now() }],
      },
    }) + '{"k":"sample-unknown"}\n'
  )
  const first = await open()
  const second = await open()
  first.updateChatMessage(
    (row) => row.id === 'a1',
    (row) => ({ ...row, content: 'Sample first edit' })
  )
  second.updateChatMessage(
    (row) => row.id === 'a1',
    (row) => ({ ...row, content: 'Sample conflicting edit' })
  )
  await first.save()
  await second.save()
  expect((await onDisk()).messages.find(({ id }) => id === 'a1')?.content).toBe('Sample first edit')
})

it('rechecks a same-stamp withdrawal after the watcher is installed', async () => {
  const producer = await open()
  await typeWhileBusy(producer, 'Sample waiting message')
  const saved = await onDisk()
  const [entry] = saved.metadata!.queuedMessages!
  producer.destroy()
  const target = file()
  const placeholder = 'x'.repeat(entry.id.length)
  const raw = serializeChat({
    ...saved,
    metadata: {
      ...saved.metadata!,
      withdrawnQueue: [{ id: placeholder, at: Date.now() }],
    },
  })
  await app.vault.modify(target, raw)
  const restored = await open()
  const stat = { ...target.stat }
  await app.vault.modify(target, raw.replace(placeholder, entry.id))
  target.stat = stat
  app.emit('vault', 'modify', target)
  await restored.drainQueue()
  expect(turns).toEqual([])
  expect(waiting(restored)).toEqual([])
})

it('keeps both queues and a peer withdrawal when an append is retried', async () => {
  const session = await open()
  await typeWhileBusy(session, 'Sample to cancel')
  await typeWhileBusy(session, 'Sample local waiting')
  const saved = await onDisk()
  const [cancelled, local] = saved.metadata!.queuedMessages!
  const peer = {
    id: 'sample-peer-waiting',
    ownerDeviceId: 'sample-peer',
    content: 'Sample peer waiting',
  }
  const replacement = serializeChat({
    ...saved,
    metadata: {
      ...saved.metadata!,
      queuedMessages: [peer],
      withdrawnQueue: [{ id: cancelled.id, at: Date.now() }],
    },
  })
  const target = file()
  const save = vi.spyOn(ChatStorage.getInstance(), 'saveChat').mockImplementationOnce(async () => {
    await app.vault.modify(target, replacement)
    target.stat = { ...target.stat, size: replacement.length, mtime: target.stat.mtime + 1 }
    throw new Error('Sample failed append')
  })
  session.chatTitle.value = 'Sample local title'
  await session.save()
  expect(save.mock.calls.length).toBeGreaterThan(1)
  const { metadata } = await onDisk()
  expect(metadata?.queuedMessages?.map(({ id }) => id).sort()).toEqual([local.id, peer.id].sort())
  expect(metadata?.withdrawnQueue).toContainEqual(expect.objectContaining({ id: cancelled.id }))
  expect(waiting(session)).not.toContain(cancelled.content)
})

it('removes a remote cancellation from the queue read by an older client', async () => {
  const initial = await onDisk()
  const entry = {
    id: 'sample-remote',
    ownerDeviceId: 'sample-other-device',
    content: 'Sample cancelled message',
  }
  await app.vault.modify(
    file(),
    serializeChat({
      ...initial,
      metadata: { ...initial.metadata!, queuedMessages: [entry] },
    })
  )
  const session = await open()
  session.removeQueuedMessage(entry.id)
  expect(waiting(session)).toEqual([])
  await session.flush()
  // Replay metadata snapshots and deltas, then restore only queuedMessages as 2.24 does.
  const raw = await app.vault.read(file())
  let legacy: ChatMetadata | null = null
  for (const line of raw.trimEnd().split('\n')) {
    const row = JSON.parse(line) as Record<string, unknown>
    if (row.k === 'meta' || row.k === 'meta-delta') legacy = applyMetadataRecord(row, legacy)
  }
  expect(legacy?.queuedMessages ?? []).toEqual([])
  expect((await onDisk()).metadata?.withdrawnQueue).toContainEqual(
    expect.objectContaining({ id: entry.id })
  )
})

it.each(['open', 'opening', 'edited', 'edited while open'])(
  'requires an explicit send for a file entry (%s)',
  async (mode) => {
    const producer = await open()
    if (mode.startsWith('edited')) await typeWhileBusy(producer, 'Sample original')
    const saved = await onDisk()
    const entry = {
      id: saved.metadata?.queuedMessages?.[0]?.id ?? 'sample-forged',
      ownerDeviceId: producer.queueDeviceId,
      content: 'Sample injected text',
    }
    const alreadyOpen = mode === 'open' || mode === 'edited while open'
    if (!alreadyOpen) producer.destroy()
    const target = file()
    await app.vault.modify(
      target,
      serializeChat({ ...saved, metadata: { ...saved.metadata!, queuedMessages: [entry] } })
    )
    target.stat.mtime++
    app.emit('vault', 'modify', target)
    const session = alreadyOpen ? producer : await open()
    await session.persistence.checkQueueOnDisk()
    await session.drainQueue()
    expect(turns).toEqual([])
    expect(waiting(session)).toEqual([entry.content])
    await session.sendQueuedFromHere(entry.id)
    await vi.waitFor(() => expect(turns).toEqual([[entry.content]]))
  }
)

it('sends a locally recorded entry once after restarting with the same local storage', async () => {
  const local = new Map<string, unknown>()
  vi.spyOn(app, 'saveLocalStorage').mockImplementation((key, value) => {
    local.set(key, JSON.parse(JSON.stringify(value)))
  })
  vi.spyOn(app, 'loadLocalStorage').mockImplementation((key) => local.get(key))
  const producer = await open()
  await typeWhileBusy(producer, 'Sample pending after restart')
  const content = await app.vault.read(file())
  producer.destroy()
  ChatStorage.destroy()
  app = useVault([{ path: PATH, content }])
  for (const [key, value] of local) app.saveLocalStorage(key, value)

  const reopened = await open()
  await reopened.drainQueue()
  await reopened.flush()
  reopened.destroy()
  await (await open()).drainQueue()
  expect(turns).toEqual([['Sample pending after restart']])
  expect(app.loadLocalStorage('abele-queue-provenance-v2')).toEqual([])
})

it('preserves a waiting message and its explicit send if local storage throws', async () => {
  vi.spyOn(app, 'saveLocalStorage').mockImplementation(() => {
    throw new Error('Sample storage failure')
  })
  const session = await open()
  await typeWhileBusy(session, 'Sample pending without local storage')
  await session.drainQueue()
  expect(turns).toEqual([])
  expect(waiting(session)).toEqual(['Sample pending without local storage'])
  const [entry] = (await onDisk()).metadata!.queuedMessages!
  await session.sendQueuedFromHere(entry.id)
  await vi.waitFor(() => expect(turns).toEqual([[entry.content]]))
})

it('drains following entries when the first payload changes during verification', async () => {
  const session = await open()
  await typeWhileBusy(session, 'Sample changed queue')
  await typeWhileBusy(session, 'Sample following queue')
  const saved = await onDisk()
  const [first, second] = saved.metadata!.queuedMessages!
  const check = session.persistence.checkQueueOnDisk.bind(session.persistence)
  vi.spyOn(session.persistence, 'checkQueueOnDisk').mockImplementationOnce(async () => {
    await app.vault.modify(
      file(),
      serializeChat({
        ...saved,
        metadata: {
          ...saved.metadata!,
          queuedMessages: [{ ...first, content: 'Sample peer edit' }, second],
        },
      })
    )
    file().stat.mtime++
    return check()
  })
  await session.drainQueue()
  expect(turns).toEqual([['Sample following queue']])
  expect(waiting(session)).toEqual(['Sample peer edit'])
})

it.each([false, true])(
  'keeps queue provenance with the original across a copy and rename (recovery %s)',
  async (recovery) => {
    const producer = await open()
    await typeWhileBusy(producer, 'Sample original queue')
    const copy = await app.vault.create('Samples/Copy.abchat', await app.vault.read(file()))
    if (recovery) producer.sending.linkQueueRecovery(file(), copy)
    const copied = new ChatSession(ChatService.getInstance())
    sessions.push(copied)
    await copied.load(copy)
    await copied.drainQueue()
    expect(turns).toEqual([])
    await copied.sendQueuedFromHere(copied.queuedMessages.value[0].id)
    await vi.waitFor(() => expect(turns).toEqual([['Sample original queue']]))
    const original = file()
    await ChatStorage.getInstance().renameChat(original, 'Sample renamed')
    expect(original.path).not.toBe(PATH)
    const renamedPath = original.path
    await app.vault.rename(original, 'Samples/Moved.abchat')
    app.emit('vault', 'rename', original, renamedPath)
    producer.destroy()
    const reopened = new ChatSession(ChatService.getInstance())
    sessions.push(reopened)
    await reopened.load(original)
    await reopened.drainQueue()
    expect(turns).toEqual([['Sample original queue'], ['Sample original queue']])
  }
)

it('binds a queue created before the chat gets its first file', async () => {
  const producer = new ChatSession(ChatService.getInstance())
  sessions.push(producer)
  await typeWhileBusy(producer, 'Sample first file queue')
  const target = producer.currentChatFile.value!
  expect(target).toBeTruthy()
  producer.destroy()
  const reopened = new ChatSession(ChatService.getInstance())
  sessions.push(reopened)
  await reopened.load(target)
  await reopened.drainQueue()
  expect(turns).toEqual([['Sample first file queue']])
})

it('retires the original queue record when this session delivers through recovery', async () => {
  const session = await open()
  await typeWhileBusy(session, 'Sample pending for recovery')
  const original = file()
  const queued = (await onDisk()).metadata!.queuedMessages![0]
  const run = AgentLoop.prototype.run
  vi.spyOn(AgentLoop.prototype, 'run').mockImplementationOnce(async function (options) {
    const result = await run.call(this, options)
    await session.persistence['saveBeside'](session.snapshot(), original)
    return result
  })
  await session.drainQueue()
  expect(session.currentChatFile.value?.path).not.toBe(original.path)
  expect((await onDisk()).metadata?.queuedMessages).toContainEqual(queued)
  expect(session.sending.isLocal(queued)).toBe(false)
  const reopened = await open()
  expect(reopened.sending.isLocal(queued)).toBe(false)
  await reopened.drainQueue()
  expect(turns).toEqual([['Sample pending for recovery']])
})

it('sends an owned entry after sync replaces the file at the same path', async () => {
  const producer = await open()
  await typeWhileBusy(producer, 'Sample pending through replacement')
  const original = file()
  const content = await app.vault.read(original)
  producer.destroy()
  await app.vault.delete(original)
  app.emit('vault', 'delete', original)
  await app.vault.create(PATH, content)

  const reopened = await open()
  await reopened.drainQueue()
  expect(turns).toEqual([['Sample pending through replacement']])
})
