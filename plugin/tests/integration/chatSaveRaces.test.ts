/**
 * What a save may never do while it recovers: lose, shorten or reorder a conversation, or run a
 * call a second time because another file, or another device, already answered it.
 *
 * The session and the storage are real, over an in-memory vault; only the model is a stand-in.
 * Another device is its file arriving here.
 */
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Notice, TFile } from 'obsidian'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { ChatStorage } from '@/ai/ChatStorage'
import { AgentsService } from '@/agents/AgentsService'
import { parseChat, serializeChat, serializeMetadata, type ChatSnapshot } from '@/ai/ChatLog'
import { ChatSummarizer } from '@/ai/ChatSummarizer'
import { recoverPagedTurns } from '@/ai/session/recoverPagedTurns'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type ChatMessage } from '@/ai/types'
import type { AgentTool, Message, ModelConfig, ToolCallContent } from '@/ai/client'
import type { FakeApp } from '../helpers/fakeVault'
import { useVault } from '../helpers/testEnv'
import { destroyChatsAfterEach } from '../helpers/chatTeardown'

/** Tool calls the model asks for, one response each; with none left it answers in words. */
let asks: ToolCallContent[][]

vi.mock('@/ai/client/OpenAIClient', () => ({
  OpenAIClient: class {
    async *stream(_model: ModelConfig, _system: string, messages: Message[]) {
      const last = messages.findLast((message) => message.role === 'user')
      const text = `reply to ${typeof last?.content === 'string' ? last.content : ''}`
      const calls = asks.shift()
      yield {
        type: 'done' as const,
        message: {
          role: 'assistant' as const,
          content: calls ?? [{ type: 'text' as const, text }],
          model: 'm1',
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
          stopReason: calls ? ('toolUse' as const) : ('stop' as const),
          timestamp: Date.now(),
        },
      }
    }
  },
}))

const PATH = 'Samples/Sample.abchat'
let app: FakeApp
let ran: unknown[]

destroyChatsAfterEach()

beforeEach(() => {
  // Every test writes the same path, and pages kept from another one would answer for it.
  vi.stubGlobal('indexedDB', new IDBFactory())
  app = useVault([])
  asks = []
  ran = []
  AgentRegistry.destroy()
  ChatStorage.destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    providers: [
      {
        id: 'p1',
        name: 'Sample',
        baseUrl: 'https://sample.invalid/v1',
        apiKeyId: '',
        models: [
          { id: 'm1', name: 'M1', contextWindow: 9999, maxTokens: 100, supportsReasoning: false },
        ],
      },
    ],
    agents: [],
    defaultAgentId: '',
    chatFolder: 'Samples/{{name}}',
    chatHistory: [],
  }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  AgentRegistry.getInstance().setDefault(
    AgentRegistry.getInstance().create({ name: 'Sample', providerId: 'p1', modelId: 'm1' }).id
  )
  vi.spyOn(ChatService.getInstance(), 'saveTabs').mockReturnValue(undefined)
  vi.spyOn(ChatService.getInstance(), 'getSystemPrompt').mockResolvedValue('')
  for (const key of [
    'generateTitle',
    'generateSummary',
    'generateRecap',
    'autoCompactIfNeeded',
  ] as const)
    vi.spyOn(ChatSummarizer.prototype, key).mockResolvedValue(undefined)
  Notice.shown.length = 0
})

afterEach(() => {
  AgentsService.destroyCurrent()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const sampleTool = (): AgentTool => ({
  name: 'script_sample',
  label: 'Sample script',
  description: 'A sample script.',
  parameters: {},
  execute: async (_id, params) => {
    ran.push(params)
    return { content: [{ type: 'text' as const, text: 'sample result' }] }
  },
})

function newSession(): ChatSession {
  const session = new ChatSession(ChatService.getInstance())
  vi.spyOn(session as unknown as { getTools(): AgentTool[] }, 'getTools').mockReturnValue([
    sampleTool(),
  ])
  return session
}

const turn = (n: number): ChatMessage[] => [
  {
    id: `u${n}`,
    parentId: n > 1 ? `a${n - 1}` : undefined,
    role: 'user',
    content: `question ${n}`,
    timestamp: n * 2 - 1,
  },
  { id: `a${n}`, parentId: `u${n}`, role: 'assistant', content: `answer ${n}`, timestamp: n * 2 },
]

const conversation = (turns: number, padding = 0): ChatSnapshot => {
  const messages = Array.from({ length: turns }, (_, i) => turn(i + 1)).flat()
  if (padding) messages[0].content = 'x'.repeat(padding)
  return {
    metadata: {
      type: 'abele-chat',
      chatId: 'sample-chat',
      title: 'Sample',
      activeLeafId: `a${turns}`,
    },
    messages,
    internalMessages: messages.map((message) =>
      message.role === 'user'
        ? { role: 'user', content: message.content, timestamp: 1, chatMessageId: message.id }
        : ({
            role: 'assistant',
            content: [{ type: 'text', text: message.content }],
            timestamp: 1,
            chatMessageId: message.id,
          } as unknown as Message)
    ),
  }
}

async function open(content: string): Promise<{ session: ChatSession; file: TFile }> {
  const file = await app.vault.create(PATH, content)
  file.stat.size = Buffer.byteLength(content)
  const session = newSession()
  await session.load(file)
  return { session, file }
}

/** What an app started afresh shows for the file the tab was on. */
async function afterReload(session: ChatSession, paged = false): Promise<ChatSession> {
  // As the plugin does when it goes away: whatever the coalescing timer still held is written.
  await session.flush()
  const file = session.currentChatFile.value!
  session.destroy()
  file.stat.size = Buffer.byteLength(await app.vault.read(file))
  if (paged) await storage().loadChat(file)
  else ChatStorage.destroy()
  const again = newSession()
  await again.load(file)
  return again
}

const contents = (session: ChatSession) => session.messages.value.map((m) => m.content)
const chatFiles = () => app.vault.getFiles().filter((file) => file.extension === 'abchat')

type Held = {
  allInternalMessages: Message[]
  updateChatMessage(find: (m: ChatMessage) => boolean, next: (m: ChatMessage) => ChatMessage): void
  updateVisibleMessages(): void
}
const held = (session: ChatSession) => session as unknown as Held
const storage = () => ChatStorage.getInstance()
const line = (record: object) => JSON.stringify(record) + '\n'
const parsedAt = async (file: TFile) => parseChat(await app.vault.read(file))
const said = (messages: { content: string }[]) => messages.map((m) => m.content)
/** What the model is given, without the note about its surroundings the plugin adds to a turn. */
const model = (messages: Message[]) =>
  messages
    .map((m) =>
      typeof m.content === 'string' ? m.content : (m.content[0] as { text: string }).text
    )
    .filter((text) => !text.startsWith('Current context snapshot'))
const ask = (id: string): ToolCallContent => ({
  type: 'toolCall',
  id,
  name: 'script_sample',
  arguments: {},
})

/** The file as another device leaves it. */
async function arrive(file: TFile, content: string) {
  await app.vault.modify(file, content)
  file.stat.size = Buffer.byteLength(content)
  file.stat.mtime++
  app.emit('vault', 'modify', file)
}

async function waiting(padding = 0) {
  const opened = await open(serializeChat(conversation(2, padding)))
  asks = [[ask('call-1')]]
  await opened.session.sendMessage('go')
  const row = opened.session.messages.value.find((m) => m.toolCallId === 'call-1')!
  return { ...opened, row }
}

/** Only this file refuses to be written, whichever way it is tried. */
function refuse(refused: (file: TFile) => boolean) {
  const append = app.vault.append.bind(app.vault)
  const process = app.vault.process.bind(app.vault)
  const spies = [
    vi.spyOn(app.vault, 'append').mockImplementation(async (target, data) => {
      if (refused(target)) throw new Error('Sample read-only file')
      await append(target, data)
    }),
    vi.spyOn(app.vault, 'process').mockImplementation(async (target, update) => {
      if (refused(target)) throw new Error('Sample read-only file')
      return process(target, update)
    }),
  ]
  return () => spies.forEach((spy) => spy.mockRestore())
}

describe('a call answered somewhere else', () => {
  it.each([0, 80_000])(
    'is not run beside the answer it got there (padding %i)',
    async (padding) => {
      const { session, file, row } = await waiting(padding)
      const theirs =
        (await app.vault.read(file)) +
        line({ k: 'msg', ...row, toolStatus: 'rejected', toolResult: 'other device' })
      await arrive(file, theirs)
      await session.approveToolCall()
      expect(ran).toEqual([])
      expect(session.pendingToolCalls.value).toEqual([])
      expect(Notice.shown.join()).toContain('answered elsewhere')
      expect(await app.vault.read(file)).toBe(theirs)
    }
  )

  it.each([0, 80_000])(
    'is not run when it was only started there (padding %i)',
    async (padding) => {
      const { session, file, row } = await waiting(padding)
      const { metadata } = await parsedAt(file)
      await arrive(
        file,
        (await app.vault.read(file)) +
          serializeMetadata({ ...metadata!, attention: { tools: { 'call-1': 'executing' } } }) +
          line({ k: 'msg', ...row, toolStatus: 'approved' })
      )
      await session.approveToolCall()
      expect(ran).toEqual([])
      expect(Notice.shown.join()).toContain('answered elsewhere')
    }
  )

  it('is no longer offered once the start of it is seen', async () => {
    const { session, file } = await waiting()
    const { metadata } = await parsedAt(file)
    session.applyAttentionTruth({ ...metadata!, attention: { tools: { 'call-1': 'executing' } } })
    expect(session.pendingToolCalls.value).toEqual([])
    await session.save()
    await session.approveToolCall()
    expect(ran).toEqual([])
  })

  it('is not run again from the file its chat has left', async () => {
    const { session, file } = await waiting()
    const allow = refuse((target) => target === file)
    await session.approveToolCall().catch(() => {})
    if (!ran.length) await session.approveToolCall()
    expect(ran).toHaveLength(1)
    expect(session.currentChatFile.value).not.toBe(file)
    allow()
    const again = newSession()
    await again.load(file)
    expect(again.pendingToolCalls.value.map((call) => call.id)).toEqual(['call-1'])
    await again.approveToolCall()
    expect(ran).toHaveLength(1)
    expect(again.pendingToolCalls.value).toEqual([])
    expect(Notice.shown.join()).toContain('already started')
    expect(contents(again).at(-1)).toBe('reply to go')
  })

  it.each([0, 80_000])(
    'runs on the next press when its first one was recorded and never started (padding %i)',
    async (padding) => {
      const { session, file } = await waiting(padding)
      const append = app.vault.append.bind(app.vault)
      const process = app.vault.process.bind(app.vault)
      let broken = true
      const read = app.vault.read.bind(app.vault)
      vi.spyOn(app.vault, 'append').mockImplementation(async (target, data) => {
        await append(target, data)
        if (broken) throw new Error('Sample interruption')
      })
      vi.spyOn(app.vault, 'process').mockImplementation(async (target, update) => {
        const result = await process(target, update)
        if (broken) throw new Error('Sample interruption')
        return result
      })
      const failing = vi.spyOn(storage(), 'loadChat').mockRejectedValue(new Error('Sample read'))
      await expect(session.approveToolCall()).rejects.toThrow()
      expect(ran).toEqual([])
      expect(session.approvalFailure.value?.reason).toBeTruthy()
      expect(await read(file)).toContain('executing')
      broken = false
      failing.mockRestore()
      session.applyAttentionTruth((await parsedAt(file)).metadata!)
      await session.approveToolCall()
      expect(ran).toHaveLength(1)
    }
  )
})

describe('a call allowed in two places', () => {
  it.each([
    [0, 'read'],
    [80_000, 'read'],
    [0, 'unreadable'],
    [80_000, 'unreadable'],
  ] as const)(
    'is left to the device that started it after a start that never reached the file (padding %i, %s)',
    async (padding, afterwards) => {
      const { session, file, row } = await waiting(padding)
      const { metadata } = await parsedAt(file)
      const before = await app.vault.read(file)
      const allow = refuse(() => true)
      const unread = vi.spyOn(storage(), 'loadChat').mockRejectedValue(new Error('Sample read'))
      const read = app.vault.read.bind(app.vault)
      const raw = vi.spyOn(app.vault, 'read').mockImplementation(async (target) => {
        if (afterwards === 'unreadable') throw new Error('Sample read')
        return read(target)
      })
      await expect(session.approveToolCall()).rejects.toThrow()
      expect(ran).toEqual([])
      allow()
      unread.mockRestore()
      raw.mockRestore()
      await arrive(
        file,
        before +
          serializeMetadata({ ...metadata!, attention: { tools: { 'call-1': 'executing' } } }) +
          line({ k: 'msg', ...row, toolStatus: 'approved' })
      )
      await session.approveToolCall()
      expect(ran).toEqual([])
      expect(session.pendingToolCalls.value).toEqual([])
    }
  )

  it('runs once when both files of a chat are allowed at the same moment', async () => {
    const { session, file } = await waiting()
    const beside = await app.vault.create('Samples/Beside.abchat', await app.vault.read(file))
    const other = newSession()
    await other.load(beside)
    expect(other.pendingToolCalls.value.map((call) => call.id)).toEqual(['call-1'])
    await Promise.all([session.approveToolCall(), other.approveToolCall()])
    expect(ran).toHaveLength(1)
    expect(Notice.shown.join()).toContain('already started')
    for (const one of [session, other]) {
      expect(one.pendingToolCalls.value).toEqual([])
      expect(contents(one).at(-1)).toBe('reply to go')
    }
  })
})

/** A reply saved while it was streaming, and saved again once it was whole. */
async function finished(padding = 0) {
  const partial = conversation(2, padding)
  partial.messages[3].content = 'answer'
  const old = serializeChat(partial)
  const opened = await open(old)
  held(opened.session).updateChatMessage(
    (m) => m.id === 'a2',
    (m) => ({ ...m, content: 'answer 2, whole' })
  )
  await opened.session.save()
  return { ...opened, old }
}

describe('a reply that is shorter in the file', () => {
  it.each([0, 80_000])('stays whole through a rollback (padding %i)', async (padding) => {
    const { session, file, old } = await finished(padding)
    await session.sendMessage('later')
    await arrive(file, old)
    await session.sendMessage('last')
    await session.save()
    const again = await afterReload(session)
    expect(contents(again).slice(-5)).toEqual([
      'answer 2, whole',
      'later',
      'reply to later',
      'last',
      'reply to last',
    ])
    expect(chatFiles()).toHaveLength(1)
  })

  it.each([0, 80_000])(
    'is in one of two chats when only it was taken back (padding %i)',
    async (padding) => {
      const { session, file, old } = await finished(padding)
      await arrive(file, old)
      await session.sendMessage('last')
      await session.save()
      expect(contents(session)).toContain('answer 2, whole')
      const again = await afterReload(session)
      expect(contents(again).slice(-3)).toEqual(['answer 2, whole', 'last', 'reply to last'])
    }
  )

  it.each([0, 80_000])(
    'is taken when it was made shorter there since (padding %i)',
    async (padding) => {
      const { session, file } = await finished(padding)
      await arrive(
        file,
        (await app.vault.read(file)) + line({ k: 'msg', ...turn(2)[1], content: 'answer' })
      )
      await session.sendMessage('last')
      await session.save()
      const again = await afterReload(session)
      expect(contents(again).slice(-3)).toEqual(['answer', 'last', 'reply to last'])
      expect(chatFiles()).toHaveLength(1)
    }
  )

  it('is kept beside the other one when an older file says something else', async () => {
    const { session, file, old } = await finished()
    await session.sendMessage('later')
    const theirs = old.replace('"content":"answer"', '"content":"other words"')
    expect(theirs).not.toBe(old)
    await arrive(file, theirs)
    await session.sendMessage('last')
    await session.save()
    expect(await app.vault.read(file)).toBe(theirs)
    expect(chatFiles()).toHaveLength(2)
    expect(contents(await afterReload(session))).toContain('answer 2, whole')
  })
})

describe('one message changed on both sides', () => {
  it.each([0, 80_000])('keeps both versions (padding %i)', async (padding) => {
    const { session, file, row } = await waiting(padding)
    const theirs = (await app.vault.read(file)) + line({ k: 'msg', ...row, content: 'other words' })
    await arrive(file, theirs)
    await session.approveToolCall()
    expect(ran).toHaveLength(1)
    expect(await app.vault.read(file)).toBe(theirs)
    expect(chatFiles()).toHaveLength(2)
    expect(contents(session)).toContain(row.content)
  })
})

describe('the order and the length of a conversation', () => {
  it('survives a rollback that arrives before a compaction', async () => {
    const start = conversation(3)
    const { session, file } = await open(
      serializeChat(start) +
        Array.from({ length: 40 }, (_, n) =>
          serializeMetadata({ ...start.metadata, recap: `recap ${n}` })
        ).join('')
    )
    await arrive(file, serializeChat(conversation(1)))
    await session.sendMessage('later')
    await session.flush()
    const disk = await parsedAt(session.currentChatFile.value!)
    expect(said(disk.messages)).toEqual([...said(start.messages), 'later', 'reply to later'])
    expect(model(disk.internalMessages)).toEqual([
      ...said(start.messages),
      'later',
      'reply to later',
    ])
  })

  it.each([0, 80_000])(
    'puts a turn lost from the middle back in the middle (padding %i)',
    async (padding) => {
      const start = conversation(3, padding)
      const { session, file } = await open(serializeChat(start))
      const lost = (id?: string) => id === 'u2' || id === 'a2'
      await arrive(
        file,
        serializeChat({
          ...start,
          messages: start.messages.filter((m) => !lost(m.id)),
          internalMessages: start.internalMessages.filter((m) => !lost(m.chatMessageId)),
        })
      )
      await session.sendMessage('later')
      await session.flush()
      const all = [...said(start.messages), 'later', 'reply to later']
      expect(model(held(session).allInternalMessages)).toEqual(all)
      const disk = await parsedAt(session.currentChatFile.value!)
      expect(said(disk.messages)).toEqual(all)
      expect(model(disk.internalMessages)).toEqual(all)
      expect(chatFiles()).toHaveLength(1)
    }
  )

  it('keeps two chats when nothing says which of two additions came first', async () => {
    const { session, file } = await open(serializeChat(conversation(2)))
    const cut = conversation(1)
    await arrive(
      file,
      serializeChat(cut) + line({ k: 'int', role: 'user', content: 'unplaced', timestamp: 9 })
    )
    await session.sendMessage('last')
    await session.flush()
    const files = await Promise.all(chatFiles().map(parsedAt))
    expect(files).toHaveLength(2)
    expect(files.some((f) => model(f.internalMessages).includes('unplaced'))).toBe(true)
    expect(
      files.some(
        (f) => said(f.messages).join().includes('question 2') && said(f.messages).includes('last')
      )
    ).toBe(true)
  })
})

/** A discussion stays with its file whatever happens to it, so its messages go beside it. */
async function discussion() {
  const start = conversation(2)
  Object.assign(start.metadata, {
    commentId: 'sample-comment',
    commentLocation: PATH,
    kind: 'comment',
    anchor: { note: 'Samples/Note.md', quote: 'sample' },
  })
  return open(serializeChat(start))
}

describe('the separate copy', () => {
  it('is written again when it was deleted while nothing else was saved', async () => {
    const { session, file } = await discussion()
    refuse((target) => target === file)
    await session.sendMessage('first')
    await session.save()
    const copy = chatFiles().find((f) => f !== file)!
    expect(session.losesUnsaved).toBe(false)
    await app.vault.delete(copy)
    expect(session.losesUnsaved).toBe(true)
    await session.save()
    const next = chatFiles().find((f) => f !== file)!
    expect(said((await parsedAt(next)).messages)).toContain('reply to first')
    expect(session.losesUnsaved).toBe(false)
  })

  it('takes what was added to it elsewhere and stays the only one', async () => {
    const { session, file } = await discussion()
    refuse((target) => target === file)
    await session.sendMessage('first')
    await session.save()
    const copy = chatFiles().find((f) => f !== file)!
    await arrive(
      copy,
      (await app.vault.read(copy)) + line({ k: 'msg', ...turn(9)[0], parentId: 'a1' })
    )
    await session.sendMessage('second')
    await session.save()
    expect(chatFiles()).toHaveLength(2)
    expect(said((await parsedAt(copy)).messages)).toEqual(
      expect.arrayContaining(['question 9', 'reply to first', 'reply to second'])
    )
  })

  it('is written again when an older version of it arrives', async () => {
    const { session, file } = await discussion()
    refuse((target) => target === file)
    await session.sendMessage('first')
    await session.save()
    const copy = chatFiles().find((f) => f !== file)!
    const old = await app.vault.read(copy)
    await session.sendMessage('second')
    await session.save()
    expect(session.losesUnsaved).toBe(false)
    await arrive(copy, old)
    expect(session.losesUnsaved).toBe(true)
    await session.save()
    expect(session.losesUnsaved).toBe(false)
    expect(chatFiles()).toHaveLength(2)
    expect(said((await parsedAt(copy)).messages).slice(-2)).toEqual(['second', 'reply to second'])
  })

  it('does not hold back a new chat', async () => {
    const { session, file } = await discussion()
    refuse((target) => target === file)
    await session.sendMessage('first')
    await session.reset()
    expect(contents(session)).toEqual([])
    expect(session.unsaved.value).toBeNull()
    expect(chatFiles()).toHaveLength(2)
    expect(said((await parsedAt(chatFiles().find((f) => f !== file)!)).messages)).toContain(
      'reply to first'
    )
  })

  it('does not hold back a tab being closed', async () => {
    Object.assign(app.workspace, { iterateAllLeaves: () => {} })
    const service = ChatService.getInstance()
    const { session, file } = await discussion()
    ;(service as unknown as { sessions: Map<string, ChatSession> }).sessions.set(
      session.id,
      session
    )
    refuse((target) => target === file)
    await session.sendMessage('first')
    expect(await service.releaseSession(session.id)).toBe(true)
    const copy = chatFiles().find((f) => f !== file)!
    expect(said((await parsedAt(copy)).messages)).toContain('reply to first')
  })

  it.each(['', '{"v":2,"k":"me'])(
    'is one, however often creating it fails (left %j)',
    async (left) => {
      const { session, file } = await open(serializeChat(conversation(2)))
      refuse((target) => target === file)
      const create = app.vault.create.bind(app.vault)
      const failing = vi.spyOn(app.vault, 'create').mockImplementation(async (path) => {
        await create(path, left)
        throw new Error('Sample disk is full')
      })
      await session.sendMessage('first')
      for (let n = 0; n < 5; n++) await session.save()
      expect(chatFiles().length).toBeLessThanOrEqual(2)
      failing.mockRestore()
      await session.save()
      expect(chatFiles()).toHaveLength(2)
      expect(said((await parsedAt(session.currentChatFile.value!)).messages)).toContain(
        'reply to first'
      )
      expect(session.currentChatFile.value).not.toBe(file)
    }
  )

  it('is one, however often its first reading fails', async () => {
    const { session, file } = await open(serializeChat(conversation(2)))
    refuse((target) => target === file)
    const check = vi
      .spyOn(storage(), 'prepareDiscussion')
      .mockRejectedValue(new Error('Sample read'))
    await session.sendMessage('first')
    for (let n = 0; n < 5; n++) await session.save()
    expect(chatFiles().length).toBeLessThanOrEqual(2)
    check.mockRestore()
    await session.save()
    expect(chatFiles()).toHaveLength(2)
    expect(session.unsaved.value).toBeNull()
  })

  it('is one, when it refuses too', async () => {
    const { session } = await open(serializeChat(conversation(2)))
    refuse(() => true)
    await session.sendMessage('first')
    for (const text of ['second', 'third', 'fourth']) {
      await session.sendMessage(text)
      await session.save()
    }
    expect(chatFiles()).toHaveLength(2)
    expect(session.unsaved.value).not.toBeNull()
    expect(contents(session)).toContain('reply to fourth')
  })
})

describe('closing', () => {
  it('keeps the conversation when it comes while the file is read again', async () => {
    const { session, file } = await open(serializeChat(conversation(2)))
    refuse((target) => target === file)
    let release = () => {}
    const reading = new Promise<void>((resolve) => (release = resolve))
    const load = storage().loadChat.bind(storage())
    let entered = () => {}
    const joining = new Promise<void>((resolve) => (entered = resolve))
    vi.spyOn(storage(), 'loadChat').mockImplementation(async (...args) => {
      entered()
      await reading
      return load(...args)
    })
    const sending = session.sendMessage('first')
    await joining
    const leaving = session.flush()
    session.destroy()
    release()
    await Promise.all([leaving, sending.catch(() => {})])
    const copy = chatFiles().find((f) => f !== file)
    expect(copy).toBeDefined()
    expect(said((await parsedAt(copy!)).messages)).toContain('first')
  })

  /** Closes the chat while a write is under way, with `gone` done to its file meanwhile. */
  async function closeDuringWrite(gone: (file: TFile) => Promise<void>, text?: string) {
    const { session, file } = await open(serializeChat(conversation(2)))
    let release = () => {}
    const slow = new Promise<void>((resolve) => (release = resolve))
    let entered = () => {}
    const writing = new Promise<void>((resolve) => (entered = resolve))
    vi.spyOn(app.vault, 'append').mockImplementationOnce(async () => {
      entered()
      await slow
      throw new Error('Sample missing file')
    })
    if (!text) session.recap.value = 'sample recap'
    const saving = text ? session.sendMessage(text) : session.save()
    await writing
    const leaving = session.flush()
    session.destroy()
    await gone(file)
    release()
    await Promise.all([leaving, saving.catch(() => {})])
    await session.flush()
  }

  it('keeps what was said since its file was deleted somewhere else', async () => {
    await closeDuringWrite((file) => app.vault.delete(file), 'first')
    expect(chatFiles()).toHaveLength(1)
    expect(said((await parsedAt(chatFiles()[0])).messages).slice(0, 5)).toEqual([
      ...said(conversation(2).messages),
      'first',
    ])
  })

  it('brings back no file deleted somewhere else with nothing said since', async () => {
    await closeDuringWrite((file) => app.vault.delete(file))
    expect(chatFiles()).toEqual([])
  })

  it('brings back no chat that was deleted here', async () => {
    Object.assign(app.fileManager, { trashFile: (file: TFile) => app.vault.delete(file) })
    await closeDuringWrite((file) => storage().deleteChat(file.path, file), 'first')
    expect(chatFiles()).toEqual([])
  })

  it('writes what was said while an earlier write was still going on', async () => {
    const { session, file } = await open(serializeChat(conversation(2)))
    let release = () => {}
    const slow = new Promise<void>((resolve) => (release = resolve))
    let entered = () => {}
    const writing = new Promise<void>((resolve) => (entered = resolve))
    const append = app.vault.append.bind(app.vault)
    vi.spyOn(app.vault, 'append').mockImplementationOnce(async (target, data) => {
      entered()
      await slow
      await append(target, data)
    })
    session.recap.value = 'sample recap'
    const saving = session.save()
    await writing
    held(session).updateChatMessage(
      (m) => m.id === 'a2',
      (m) => ({ ...m, content: 'answer 2, finished' })
    )
    session.markDirty()
    const leaving = session.flush()
    session.destroy()
    release()
    await Promise.all([saving, leaving])
    expect(said((await parsedAt(file)).messages)).toContain('answer 2, finished')
    expect(chatFiles()).toHaveLength(1)
  })
})

it('does not read a file again while it is the one already found to contradict the chat', async () => {
  const { session, file } = await discussion()
  await arrive(
    file,
    (await app.vault.read(file)) + line({ k: 'msg', ...turn(2)[1], content: 'other' })
  )
  held(session).updateChatMessage(
    (m) => m.id === 'a2',
    (m) => ({ ...m, content: 'mine' })
  )
  await session.save()
  const load = vi.spyOn(storage(), 'loadChat')
  await session.sendMessage('first')
  await session.save()
  expect(load.mock.calls.filter(([target]) => target === file)).toEqual([])
  expect(chatFiles()).toHaveLength(2)
  expect(session.losesUnsaved).toBe(false)
  // Once it changes again it is looked at again.
  await arrive(
    file,
    serializeChat(conversation(2)).replace(
      '"title":"Sample"',
      '"commentId":"sample-comment","commentLocation":"' + PATH + '","title":"Sample"'
    )
  )
  await session.save()
  expect(load.mock.calls.filter(([target]) => target === file)).not.toEqual([])
})

it('leaves a new blank chat clean when only a setting of the old one was refused', async () => {
  const { session } = await open(serializeChat(conversation(2)))
  session.customSystemPrompt.value = 'Sample instructions'
  const save = vi.spyOn(storage(), 'saveChat').mockRejectedValue(new Error('Sample failure'))
  await session.reset()
  expect(session.unsaved.value).toBeNull()
  expect(session.losesUnsaved).toBe(false)
  save.mockRestore()
  await session.sendMessage('new')
  expect(session.unsaved.value).toBeNull()
})

it('answers a call in a chat whose old replies are plain text', async () => {
  const start = conversation(2)
  for (const message of start.internalMessages)
    if (message.role === 'assistant') (message as { content: unknown }).content = 'plain answer'
  const { session } = await open(serializeChat(start))
  asks = [[ask('call-1')]]
  await session.sendMessage('go')
  expect(session.pendingToolCalls.value).toHaveLength(1)
  await session.approveToolCall()
  expect(ran).toHaveLength(1)
})

describe('renaming and moving on', () => {
  it('keeps everything through an automatic title, a rollback and a reload', async () => {
    const start = conversation(2)
    const { session, file } = await open(serializeChat(start))
    await session.sendMessage('first')
    await session.applyAutomaticTitle('Sample later title')
    await session.flush()
    expect(session.currentChatFile.value!.path).toContain('Sample later title')
    await arrive(session.currentChatFile.value!, serializeChat(conversation(1)))
    await session.sendMessage('second')
    const shown = contents(session)
    expect(file.path).toContain('Sample later title')
    const again = await afterReload(session)
    expect(contents(again)).toEqual(shown)
    // The replacement supplies metadata when the session has no pending rename.
    expect(again.chatTitle.value).toBe(start.metadata.title)
    expect(chatFiles()).toHaveLength(1)
  })
})

describe('the whole way of a conversation', () => {
  it('uses the held private row and leaves an unlinked arriving row alone', () => {
    const { messages, internalMessages } = conversation(2)
    const diskMessages = messages.filter(({ id }) => id !== 'u2')
    const diskHistory = internalMessages.filter(({ chatMessageId }) => chatMessageId !== 'u2')
    const exact: Message = {
      role: 'user',
      chatMessageId: 'u2',
      content: [{ type: 'text', text: 'Sample expanded input' }],
      timestamp: 3,
    }
    const recovered = recoverPagedTurns(messages, diskHistory, diskMessages, [exact])
    expect(recovered[2]).toBe(exact)
    const unlinked = [
      ...diskHistory.slice(0, 2),
      { ...exact, chatMessageId: undefined },
      diskHistory[2],
    ]
    expect(recoverPagedTurns(messages, unlinked, diskMessages, [exact])).toBe(unlinked)
  })

  it('keeps a compacted conversation in order after a rollback', async () => {
    const { session, file } = await open(serializeChat(conversation(4)))
    const early = await app.vault.read(file)
    await session.summarizer.compact()
    await session.flush()
    await session.sendMessage('after it')
    const before = model(held(session).allInternalMessages)
    expect(before.length).toBeGreaterThan(9)
    await arrive(file, early)
    await session.sendMessage('later')
    const shown = contents(session)
    const again = await afterReload(session)
    expect(contents(again)).toEqual(shown)
    expect(model(held(again).allInternalMessages).slice(0, before.length)).toEqual(before)
  })

  it('notices a rollback another reader of the file has already seen', async () => {
    const start = conversation(3, 80_000)
    const { session, file } = await open(serializeChat(start))
    await arrive(file, serializeChat(conversation(1, 80_000)))
    await storage().loadChat(file)
    await session.sendMessage('later')
    const again = await afterReload(session)
    expect(contents(again)).toEqual([...said(start.messages), 'later', 'reply to later'])
  })

  it('recovers model text when a paged chat saves over a shorter file', async () => {
    const start = conversation(3, 80_000)
    const reply = start.messages[3]
    reply.content = '[[answer 2]]'
    const revision = { chatId: 'sample-chat', messageId: reply.id, revisionId: 'sample-revision' }
    reply.decorationOperations = [
      {
        id: 'sample-operation',
        bindingId: 'sample-binding',
        anchorId: 'sample-anchor',
        captured: revision,
        resulting: revision,
        publishedContent: reply.content,
        targetPath: 'Sample.md',
        patch: {
          range: { space: 'source', start: 0, end: 8 },
          before: 'answer 2',
          after: reply.content,
        },
      },
    ]
    const expected = model(start.internalMessages)
    const { session, file } = await open(serializeChat(start))
    const paged = await afterReload(session, true)
    expect(paged.historyIsPaged).toBe(true)
    expect(held(paged).allInternalMessages).toEqual([])

    const shorter = {
      ...start,
      internalMessages: start.internalMessages.filter((row) => row.chatMessageId !== 'a2'),
      messages: start.messages.filter((row) => row.id !== 'a2'),
    }
    await arrive(file, serializeChat(shorter))
    paged.recap.value = 'Sample recap'
    await paged.save()
    expect(paged.unsaved.value).toBeNull()
    expect(model((await parsedAt(file)).internalMessages).slice(1)).toEqual(expected.slice(1))

    const whole = await afterReload(paged)
    expect(contents(whole)).toEqual(said(start.messages))
    expect(model(whole.getMessagesForModel()).filter((text) => expected.includes(text))).toEqual(
      expected
    )
    const reopened = await afterReload(whole, true)
    expect(reopened.historyIsPaged).toBe(true)
    await reopened.ensureCompleteHistory()
    expect(model(reopened.getMessagesForModel()).filter((text) => expected.includes(text))).toEqual(
      expected
    )
  })

  it.each([true, false])(
    'omits compacted rows and interrupted replies when the summary is on disk: %s',
    async (summaryOnDisk) => {
      const start = conversation(3, 80_000)
      start.messages.push({
        id: 'notice',
        parentId: 'a3',
        role: 'system',
        content: 'Sample interruption',
        timestamp: 7,
      })
      start.messages.push({ ...turn(4)[1], parentId: 'notice', incompleteReply: true })
      start.metadata.activeLeafId = 'a4'
      start.internalMessages.splice(4, 0, {
        role: 'system',
        chatMessageId: 'a2',
        content: `${ChatSummarizer.COMPACT_MARKER} Sample summary`,
        timestamp: 4,
      })
      const { session, file } = await open(serializeChat(start))
      const paged = await afterReload(session, true)
      expect(paged.historyIsPaged).toBe(true)
      const omitted = new Set(['a1', 'a3', 'a4'])
      await arrive(
        file,
        serializeChat({
          ...start,
          messages: start.messages.filter(({ id }) => !omitted.has(id)),
          internalMessages: start.internalMessages.filter(
            (row) =>
              !omitted.has(row.chatMessageId ?? '') && (summaryOnDisk || row.role !== 'system')
          ),
        })
      )
      paged.recap.value = 'Sample recap'
      await paged.save()
      const saved = await parsedAt(file)
      expect(saved.messages.map(({ id }) => id)).toEqual(start.messages.map(({ id }) => id))
      expect(saved.internalMessages.some((row) => omitted.has(row.chatMessageId ?? ''))).toBe(false)
      const reopened = await afterReload(paged)
      const context = model(reopened.getMessagesForModel())
      expect(context).not.toContain('answer 3')
      expect(context).not.toContain('answer 4')
    }
  )

  it('keeps already incomplete files and partly linked replies as recorded', async () => {
    const start = conversation(2)
    const other = { ...turn(3)[0], parentId: 'a1' }
    const tool = {
      id: 'tool',
      parentId: 'a2',
      role: 'tool-call' as const,
      content: 'Sample tool',
      toolCallId: 'sample-call',
      timestamp: 5,
    }
    const { session } = await open(
      serializeChat({
        metadata: { ...start.metadata, activeLeafId: tool.id },
        messages: [...start.messages, other, tool],
        internalMessages: [
          ...start.internalMessages
            .filter((row) => row.chatMessageId !== 'u2')
            .map((row) =>
              row.chatMessageId === 'a1' ? { ...row, chatMessageId: undefined } : row
            ),
          { role: 'user', content: 'Removed turn', timestamp: 6, chatMessageId: 'removed' },
        ],
      })
    )
    expect(model(session.getMessagesForModel())).toEqual(['question 1', 'answer 1', 'answer 2'])
    expect(
      session
        .getMessagesForModel()
        .some(
          (row) => row.role === 'assistant' && row.content.some((part) => part.type === 'toolCall')
        )
    ).toBe(false)
  })

  it('keeps every turn of a paged chat changed elsewhere', async () => {
    const start = conversation(300, 80_000)
    const first = (await open(serializeChat(start))).session
    const read = await afterReload(first)
    const file = read.currentChatFile.value!
    await storage().loadChat(file)
    const paged = newSession()
    await paged.load(file)
    read.destroy()
    expect(paged.historyIsPaged).toBe(true)
    await arrive(
      file,
      (await app.vault.read(file)) + line({ k: 'msg', ...turn(9000)[0], parentId: 'a300' })
    )
    // Pages are of one version of the file: the message is refused before it is taken, and goes
    // through once the chat is opened again.
    await expect(paged.sendMessage('later')).rejects.toThrow('changed elsewhere')
    expect(contents(paged)).not.toContain('later')
    const next = await afterReload(paged)
    await next.ensureCompleteHistory()
    await next.sendMessage('later')
    const last = await afterReload(next)
    await last.ensureCompleteHistory()
    expect(contents(last)).toEqual([...said(start.messages), 'later', 'reply to later'])
    expect(said(last.allMessages.value)).toContain('question 9000')
  })

  it('returns a discussion to its own file once that takes it again', async () => {
    const { session, file } = await discussion()
    const allow = refuse((target) => target === file)
    await session.sendMessage('first')
    await session.save()
    expect(session.unsaved.value?.copy).toBeTruthy()
    allow()
    await session.sendMessage('second')
    await session.save()
    expect(session.unsaved.value).toBeNull()
    const again = await afterReload(session)
    expect(contents(again).slice(-4)).toEqual([
      'first',
      'reply to first',
      'second',
      'reply to second',
    ])
  })

  /** Any order of everything that can happen to a chat file, a hundred short lives of one. */
  const raceBatches = [false, true].flatMap((paged) =>
    [0, 80_000].flatMap((padding) =>
      Array.from({ length: 5 }, (_, batch) => ({
        padding,
        paged,
        first: batch * 10 + 1,
        last: (batch + 1) * 10,
      }))
    )
  )
  async function runRace(range: (typeof raceBatches)[number]) {
    const { padding, paged, first, last } = range
    vi.spyOn(console, 'debug').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let fault = ''
    for (const name of ['append', 'process'] as const) {
      const real = app.vault[name].bind(app.vault) as (...args: unknown[]) => Promise<never>
      vi.spyOn(app.vault, name).mockImplementation(async (...args: unknown[]) => {
        const now = fault
        fault = ''
        if (now === 'fail') throw new Error('Sample interruption')
        const result = await real(...args)
        if (now === 'lands') throw new Error('Sample interruption')
        return result
      })
    }
    for (let seed = first; seed <= last; seed++) {
      fault = ''
      vi.stubGlobal('indexedDB', new IDBFactory())
      let state = seed * 7919
      const pick = (n: number) => (state = (state * 48271) % 2147483647) % n
      ChatStorage.destroy()
      for (const file of [...chatFiles()]) await app.vault.delete(file)
      const start = conversation(2, padding)
      let { session } = await open(serializeChat(start))
      const versions = [serializeChat(start)]
      const mine = said(start.messages)
      const steps: string[] = []
      let openedRevision = ''
      for (let n = 0; n < 10; n++) {
        const file = session.currentChatFile.value!
        const now = await app.vault.read(file)
        versions.push(now)
        const step = [
          'send',
          'send',
          'back',
          'middle',
          'foreign',
          'fail',
          'lands',
          'title',
          'reload',
        ][pick(9)]
        steps.push(step)
        if (step === 'send') {
          const text = `sent ${seed}-${n}`
          if (session.historyIsPaged && openedRevision !== `${file.stat.mtime}:${file.stat.size}`) {
            await expect(session.sendMessage(text)).rejects.toThrow('changed elsewhere')
            expect(contents(session)).not.toContain(text)
          } else {
            await session.sendMessage(text)
            mine.push(text, `reply to ${text}`)
          }
        } else if (step === 'back') await arrive(file, versions[pick(versions.length)])
        else if (step === 'middle') {
          const parsed = parseChat(now)
          const gone = parsed.messages[1 + pick(Math.max(parsed.messages.length - 1, 1))]?.id
          await arrive(
            file,
            serializeChat({
              metadata: parsed.metadata!,
              messages: parsed.messages.filter((m) => m.id !== gone),
              internalMessages: parsed.internalMessages.filter((m) => m.chatMessageId !== gone),
            })
          )
        } else if (step === 'foreign')
          await arrive(
            file,
            now +
              line({
                k: 'msg',
                ...turn(1)[0],
                id: `f${n}`,
                parentId: 'u1',
                content: `foreign ${n}`,
              })
          )
        else if (step === 'fail' || step === 'lands') {
          fault = step
          session.recap.value = `recap ${n}`
          await session.save()
        } else if (step === 'title') await session.applyAutomaticTitle(`Sample title ${n}`)
        else {
          // Only what the file has is read back: a rollback nobody has written over since is one.
          session.recap.value = `recap ${n}`
          await session.save()
          session = await afterReload(session, paged)
          openedRevision = `${file.stat.mtime}:${file.stat.size}`
          if (paged && padding && !session.historyIsPaged) {
            // The desktop cache only pages linear chats. Foreign siblings and missing
            // parent rows require a whole open so none of the tree is hidden.
            const { messages, metadata } = await parsedAt(session.currentChatFile.value!)
            const linear =
              (!metadata?.activeLeafId || metadata.activeLeafId === messages.at(-1)?.id) &&
              messages.every((row, index) => row.parentId === messages[index - 1]?.id)
            expect(linear, `seed ${seed}: ${steps.join(', ')}`).toBe(false)
          }
          if (!paged) await session.ensureCompleteHistory()
        }
      }
      session.recap.value = 'last recap'
      await session.save()
      await session.save()
      const where = `seed ${seed}: ${steps.join(', ')}`
      expect(session.unsaved.value, where).toBeNull()
      const again = await afterReload(session, paged)
      expect(contents(again), where).toEqual(mine)
      // A paged chat reads the model's part only when something is about to use it.
      await again.ensureCompleteHistory()
      expect(
        model(paged ? again.getMessagesForModel() : held(again).allInternalMessages).filter(
          (text) => mine.includes(text)
        ),
        where
      ).toEqual(mine)
      const ids = again.allMessages.value.map((m) => m.id)
      expect(new Set(ids).size, where).toBe(ids.length)
      again.destroy()
    }
  }

  it.each(raceBatches)(
    'paged $paged, padding $padding keeps order across seeds $first–$last',
    runRace,
    30_000
  )
})
