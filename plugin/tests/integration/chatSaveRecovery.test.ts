/**
 * A chat goes on being saved after one of its saves went wrong.
 *
 * One failed or contradicted write used to leave a state that refused every later one until the
 * app was reloaded, and the reload then showed the file as it was days before. Whatever happens
 * to one save, every message of the session has to be there after a reload.
 *
 * The session and the storage are real, over an in-memory vault; only the model is a stand-in.
 */
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Notice, TFile, type App } from 'obsidian'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { ChatStorage } from '@/ai/ChatStorage'
import { AgentsService } from '@/agents/AgentsService'
import { chatCopyPath } from '@/ai/chatCopy'
import { encodeRewriteCopy } from '@/ai/chatRewriteIdentity'
import { parseChat, serializeChat, type ChatSnapshot } from '@/ai/ChatLog'
import { ChatSummarizer } from '@/ai/ChatSummarizer'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { unresolvedMcpPermissionKey } from '@/ai/mcp/permissions'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type ChatMessage } from '@/ai/types'
import type { AgentTool, Message, ModelConfig, ToolCallContent } from '@/ai/client'
import type { FakeApp } from '../helpers/fakeVault'
import { useVault } from '../helpers/testEnv'
import { destroyChatsAfterEach } from '../helpers/chatTeardown'

/** Tool calls the model asks for, one response each; with none left it answers in words. */
let asks: ToolCallContent[][]
let beforeModelReply: (() => void) | undefined

vi.mock('@/ai/client/OpenAIClient', () => ({
  OpenAIClient: class {
    async *stream(_model: ModelConfig, _system: string, messages: Message[]) {
      const last = messages.findLast((message) => message.role === 'user')
      const text = `reply to ${typeof last?.content === 'string' ? last.content : ''}`
      const calls = asks.shift()
      if (calls) beforeModelReply?.()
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
  beforeModelReply = undefined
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
  ChatService.getInstance().destroy()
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
async function afterReload(session: ChatSession): Promise<ChatSession> {
  // As the plugin does when it goes away: whatever the coalescing timer still held is written.
  await session.flush()
  const file = session.currentChatFile.value!
  session.destroy()
  file.stat.size = Buffer.byteLength(await app.vault.read(file))
  ChatStorage.destroy()
  const again = newSession()
  await again.load(file)
  return again
}

const contents = (session: ChatSession) => session.messages.value.map((m) => m.content)
const chatFiles = () => app.vault.getFiles().filter((file) => file.extension === 'abchat')
const retained = async () => {
  const folder = chatCopyPath(app as unknown as App, PATH).replace(/\/[^/]*$/, '')
  if (!(await app.vault.adapter.exists(folder))) return []
  return (await app.vault.adapter.list(folder)).files.filter((path) => path.endsWith('.retained'))
}

/** Three more turns, and everything said in them, still there once the app is started again. */
async function keepsEverything(session: ChatSession, before: string[]) {
  for (const text of ['later one', 'later two', 'later three']) await session.sendMessage(text)
  const again = await afterReload(session)
  expect(contents(again)).toEqual([
    ...before,
    'later one',
    'reply to later one',
    'later two',
    'reply to later two',
    'later three',
    'reply to later three',
  ])
  return again
}

describe('after one failed save', () => {
  it('goes on saving a long chat whose safety copy was left behind', async () => {
    const start = conversation(2, 80_000)
    const { session } = await open(serializeChat(start))
    const read = app.vault.read.bind(app.vault)
    const process = app.vault.process.bind(app.vault)
    // Something reads the file as changed between the write and its confirmation, once.
    vi.spyOn(app.vault, 'process').mockImplementationOnce(async (file, update) => {
      const result = await process(file, update)
      vi.spyOn(app.vault, 'read').mockImplementationOnce(
        async (target) => (await read(target)) + ' '
      )
      return result
    })
    await session.sendMessage('first')
    await keepsEverything(session, [
      ...start.messages.map((m) => m.content),
      'first',
      'reply to first',
    ])
  })

  it('goes on saving beside a safety copy nobody settled', async () => {
    const start = conversation(2, 80_000)
    const { session } = await open(serializeChat(start))
    const copy = chatCopyPath(app as unknown as App, PATH)
    const other = serializeChat(conversation(5))
    await app.vault.adapter.mkdir(copy.slice(0, copy.lastIndexOf('/')))
    await app.vault.adapter.write(copy, (await encodeRewriteCopy(PATH, other, other + '\n')).raw)
    await keepsEverything(
      session,
      start.messages.map((m) => m.content)
    )
    // Whatever that copy held is set aside, not thrown away.
    const kept = await Promise.all((await retained()).map((path) => app.vault.adapter.read(path)))
    expect(kept.some((text) => text.includes('question 5'))).toBe(true)
  })

  it('goes on saving after a link write whose outcome is unknown', async () => {
    const start = conversation(2)
    const { session } = await open(serializeChat(start))
    const process = app.vault.process.bind(app.vault)
    vi.spyOn(app.vault, 'process').mockImplementationOnce(async (file, update) => {
      await process(file, update)
      throw new Error('Sample interruption')
    })
    await expect(
      session.changeBindings(async (state) => ({
        message: { ...state.messages[1], content: 'answer 1, linked' },
        recovery: state.recovery,
        result: undefined,
      }))
    ).rejects.toThrow()
    await keepsEverything(session, ['question 1', 'answer 1, linked', 'question 2', 'answer 2'])
  })

  it('goes on saving a torn chat beside a safety copy of something else', async () => {
    const start = conversation(2, 80_000)
    const { session, file } = await open(serializeChat(start))
    await app.vault.modify(file, (await app.vault.read(file)) + '{"k":"msg","id":"cut')
    app.emit('vault', 'modify', file)
    const copy = chatCopyPath(app as unknown as App, PATH)
    await app.vault.adapter.mkdir(copy.slice(0, copy.lastIndexOf('/')))
    await app.vault.adapter.write(copy, 'Samples/Other.abchat\nsample')
    await keepsEverything(
      session,
      start.messages.map((m) => m.content)
    )
    expect(await retained()).toHaveLength(1)
  })

  it('goes on saving after a write that was cut short', async () => {
    const start = conversation(2)
    const { session } = await open(serializeChat(start))
    const append = app.vault.append.bind(app.vault)
    vi.spyOn(app.vault, 'append').mockImplementationOnce(async (file, data) => {
      await append(file, data.slice(0, Math.floor(data.length / 2)))
      throw new Error('Sample interruption')
    })
    await session.sendMessage('first')
    await keepsEverything(session, [
      ...start.messages.map((m) => m.content),
      'first',
      'reply to first',
    ])
  })
})

describe('when the file was changed elsewhere', () => {
  it.each([0, 80_000])(
    'puts back what an older version of it lost (padding %i)',
    async (padding) => {
      const start = conversation(3, padding)
      const { session, file } = await open(serializeChat(start))
      await session.sendMessage('first')
      // File sync brings back the version from before the last turns.
      await app.vault.modify(file, serializeChat(conversation(1, padding)))
      app.emit('vault', 'modify', file)
      await keepsEverything(session, [
        ...start.messages.map((m) => m.content),
        'first',
        'reply to first',
      ])
    }
  )

  it('keeps a turn added on another device beside its own', async () => {
    const start = conversation(2, 80_000)
    const { session, file } = await open(serializeChat(start))
    const foreign =
      turn(3)
        .map((m) => JSON.stringify({ k: 'msg', ...m }))
        .join('\n') + '\n'
    await app.vault.modify(file, (await app.vault.read(file)) + foreign)
    app.emit('vault', 'modify', file)
    const again = await keepsEverything(
      session,
      start.messages.map((m) => m.content)
    )
    expect(again.allMessages.value.map((m) => m.content)).toEqual(
      expect.arrayContaining(['question 3', 'answer 3'])
    )
  })

  it('goes on saving after the file was replaced by another one at the same path', async () => {
    const start = conversation(2, 80_000)
    const { session, file } = await open(serializeChat(start))
    const content = await app.vault.read(file)
    await app.vault.delete(file)
    const replaced = await app.vault.create(PATH, content)
    replaced.stat.size = Buffer.byteLength(content)
    await keepsEverything(
      session,
      start.messages.map((m) => m.content)
    )
    expect(chatFiles()).toHaveLength(1)
  })

  it('keeps both versions when they contradict each other, and says so once', async () => {
    const start = conversation(2, 80_000)
    const { session, file } = await open(serializeChat(start))
    asks = [[{ type: 'toolCall', id: 'call-1', name: 'script_sample', arguments: {} }]]
    await session.sendMessage('first')
    const row = session.messages.value.find((m) => m.toolCallId === 'call-1')!
    const theirs =
      (await app.vault.read(file)) +
      JSON.stringify({ k: 'msg', ...row, toolStatus: 'rejected', toolResult: 'other device' }) +
      '\n'
    await app.vault.modify(file, theirs)
    app.emit('vault', 'modify', file)

    await session.approveToolCall()
    // The other device refused this call, and its answer stands in both files.
    expect(ran).toEqual([])
    await session.sendMessage('second')

    expect(await app.vault.read(file)).toBe(theirs)
    const moved = session.currentChatFile.value!
    expect(moved.path).not.toBe(PATH)
    expect(moved.parent?.path ?? moved.path.split('/')[0]).toBe('Samples')
    expect(Notice.shown.filter((text) => text.includes(moved.path))).toHaveLength(1)
    const shown = contents(session)
    expect(shown.at(-1)).toBe('reply to second')
    expect(contents(await afterReload(session))).toEqual(shown)
    expect(chatFiles()).toHaveLength(2)
  })
})

it('moves to a file beside it when the chat file keeps refusing to be written', async () => {
  const start = conversation(2)
  const { session, file } = await open(serializeChat(start))
  const original = await app.vault.read(file)
  const append = app.vault.append.bind(app.vault)
  vi.spyOn(app.vault, 'append').mockImplementation(async (target, data) => {
    if (target.path === PATH) throw new Error('Sample read-only file')
    await append(target, data)
  })
  const process = app.vault.process.bind(app.vault)
  vi.spyOn(app.vault, 'process').mockImplementation(async (target, update) => {
    if (target.path === PATH) throw new Error('Sample read-only file')
    return process(target, update)
  })
  await session.sendMessage('first')
  await session.save()
  await keepsEverything(session, [
    ...start.messages.map((m) => m.content),
    'first',
    'reply to first',
  ])
  expect(await app.vault.read(file)).toBe(original)
})

it('does not bring back a chat deleted while its tab is open', async () => {
  const { session, file } = await open(serializeChat(conversation(2)))
  await app.vault.delete(file)
  session.chatTitle.value = 'Sample later title'
  await session.save()
  await session.save()
  expect(chatFiles()).toEqual([])
})

it('shows that a chat is unsaved for as long as it is, and why', async () => {
  const { session } = await open(serializeChat(conversation(2)))
  const save = vi
    .spyOn(ChatStorage.getInstance(), 'saveChat')
    .mockRejectedValue(new Error('Sample disk is full'))
  await session.sendMessage('first')
  await session.save()
  expect(session.unsaved.value?.reason).toContain('Sample disk is full')
  save.mockRestore()
  await session.save()
  expect(session.unsaved.value).toBeNull()
})

it('keeps the window open once for messages no file holds', async () => {
  const service = ChatService.getInstance()
  const { session } = await open(serializeChat(conversation(2)))
  ;(service as unknown as { sessions: Map<string, ChatSession> }).sessions.set(session.id, session)
  expect(service.holdsWindow()).toBe(false)
  const save = vi
    .spyOn(ChatStorage.getInstance(), 'saveChat')
    .mockRejectedValue(new Error('Sample failure'))
  await session.sendMessage('first')
  expect(service.holdsWindow()).toBe(true)
  expect(service.holdsWindow()).toBe(false)
  save.mockRestore()
  const path = await session.saveCopy()
  expect(session.unsaved.value).toBeNull()
  expect(
    parseChat(await app.vault.read(app.vault.getFileByPath(path)!)).messages.at(-1)
  ).toMatchObject({ content: 'reply to first' })
})

it('refuses to start a new chat over one that could not be saved', async () => {
  const { session } = await open(serializeChat(conversation(2)))
  vi.spyOn(ChatStorage.getInstance(), 'saveChat').mockRejectedValue(new Error('Sample failure'))
  await session.sendMessage('first')
  await expect(session.reset()).rejects.toThrow()
  expect(contents(session)).toContain('first')
})

describe('opening a chat whose safety copy is still there', () => {
  async function openBeside(main: string, original: string, target: string) {
    const file = await app.vault.create(PATH, main)
    const copy = chatCopyPath(app as unknown as App, PATH)
    await app.vault.adapter.mkdir(copy.slice(0, copy.lastIndexOf('/')))
    await app.vault.adapter.write(copy, (await encodeRewriteCopy(PATH, original, target)).raw)
    const session = newSession()
    await session.load(file)
    return session
  }
  const short = serializeChat(conversation(2))
  const long = serializeChat(conversation(6))

  it('takes the longer version when the write never started', async () => {
    expect(contents(await openBeside(short, short, long))).toContain('answer 6')
  })
  it('takes the longer version when the write was cut short', async () => {
    const cut = long.slice(0, Math.floor(long.length / 2))
    expect(contents(await openBeside(cut, short, long))).toContain('answer 6')
  })
  it('keeps the longer original when a shorter version was being written', async () => {
    const cut = short.slice(0, Math.floor(short.length / 2))
    expect(contents(await openBeside(cut, long, short))).toContain('answer 6')
  })
  const rows = (messages: Partial<ChatMessage>[]) =>
    messages.map((m) => JSON.stringify({ k: 'msg', ...m }) + '\n').join('')
  const onlyHere = rows([
    { id: 'x1', parentId: 'a2', role: 'user', content: 'said only here', timestamp: 9 },
  ])

  it('takes the longer version where both have a line nobody can read', async () => {
    const torn = short + '{"k":"msg","id":"cut\n'
    const session = await openBeside(torn, torn, torn + rows(turn(3)))
    expect(session.allMessages.value.map((m) => m.content)).toContain('answer 3')
  })
  it.each([
    ['that a write cut short never wrote', -20, 'answer 3'],
    ['beside the one already in the chat', 0, 'said only here'],
  ])('keeps the copy for a message %s', async (_name, cut, last) => {
    // The write was replacing one answer with another, so neither version has them all.
    const target = short + onlyHere + rows(turn(4))
    const written = (short + onlyHere).slice(0, cut || undefined)
    const session = await openBeside(written, short + rows(turn(3)), target)
    expect(session.allMessages.value.map((m) => m.content)).toContain(last)
    const texts = await Promise.all((await retained()).map((path) => app.vault.adapter.read(path)))
    expect(texts.join()).toContain('question 4')
    expect(texts.join()).toContain('answer 3')
  })
  it('keeps both and says so when the file has moved on since', async () => {
    const other = serializeChat({
      ...conversation(3),
      metadata: { type: 'abele-chat', title: 'x' },
    })
    expect(contents(await openBeside(other, short, long))).toContain('answer 3')
    const [path] = await retained()
    expect(await app.vault.adapter.read(path)).toContain('answer 6')
    expect(Notice.shown.join()).toContain(path)
  })
})

describe('Allow', () => {
  const ask = (id: string, args: Record<string, unknown> = {}): ToolCallContent => ({
    type: 'toolCall',
    id,
    name: 'script_sample',
    arguments: args,
  })

  it('asks about and runs a second call that repeats the id of a finished one', async () => {
    const session = newSession()
    asks = [[ask('call_0', { n: 1 })], [ask('call_0', { n: 2 })]]
    await session.sendMessage('go')
    await session.approveToolCall()
    expect(ran).toEqual([{ n: 1 }])
    expect(session.pendingToolCalls.value).toHaveLength(1)
    await session.approveToolCall()
    expect(ran).toEqual([{ n: 1 }, { n: 2 }])
    expect(session.pendingToolCalls.value).toEqual([])
    const rows = session.messages.value.filter((m) => m.role === 'tool-call')
    expect(new Set(rows.map((m) => m.toolCallId)).size).toBe(2)
    expect(rows.map((m) => m.toolParams)).toEqual([{ n: 1 }, { n: 2 }])
    expect(contents(session).at(-1)).toBe('reply to go')
  })

  it.each([0, 80_000])(
    'runs once after an attempt recorded as interrupted (padding %i)',
    async (padding) => {
      const { session } = await open(serializeChat(conversation(2, padding)))
      asks = [[ask('call-1', { url: 'https://sample.invalid', force: true })]]
      await session.sendMessage('go')
      const internal = session as unknown as { committedAttention: { tools?: object } }
      session.attention.value = { ...session.attention.value, tools: { 'call-1': 'interrupted' } }
      await session.save()
      expect(internal.committedAttention.tools).toEqual({ 'call-1': 'interrupted' })

      await session.approveToolCall()
      expect(ran).toHaveLength(1)
      expect(contents(session).at(-1)).toBe('reply to go')
    }
  )

  it('runs once in a chat opened again with the call still waiting', async () => {
    const first = (await open(serializeChat(conversation(2, 80_000)))).session
    asks = [[ask('call-1')]]
    await first.sendMessage('go')
    const again = await afterReload(first)
    expect(again.pendingToolCalls.value.map((call) => call.id)).toEqual(['call-1'])
    await again.approveToolCall()
    expect(ran).toHaveLength(1)
    expect(contents(again).at(-1)).toBe('reply to go')
  })

  it('runs once in a paged chat, after an attempt recorded as interrupted', async () => {
    const first = (await open(serializeChat(conversation(300, 80_000)))).session
    asks = [[ask('call-1')]]
    await first.sendMessage('go')
    // Read whole once, which is what leaves its pages for the next opening.
    const read = await afterReload(first)
    await ChatStorage.getInstance().loadChat(read.currentChatFile.value!)
    const again = newSession()
    await again.load(read.currentChatFile.value!)
    read.destroy()
    expect(again.historyIsPaged).toBe(true)
    again.attention.value = { ...again.attention.value, tools: { 'call-1': 'interrupted' } }
    await again.approveToolCall()
    expect(ran).toHaveLength(1)
    expect(contents(again).at(-1)).toBe('reply to go')
    const shown = contents(again)
    expect(shown).toHaveLength(604)
    const last = await afterReload(again)
    await last.ensureCompleteHistory()
    expect(contents(last)).toEqual(shown)
  })

  it('never offers a call that may have started before the app went away', async () => {
    const { session } = await open(serializeChat(conversation(2)))
    asks = [[ask('call-1')]]
    await session.sendMessage('go')
    session.attention.value = { ...session.attention.value, tools: { 'call-1': 'executing' } }
    await session.save()
    const again = await afterReload(session)
    expect(again.pendingToolCalls.value).toEqual([])
    expect(ran).toEqual([])
  })

  it('does not ask again about a call refused before its file could say so', async () => {
    const { session, file } = await open(serializeChat(conversation(2)))
    asks = [[ask('call-1')]]
    await session.sendMessage('first')
    const { metadata } = parseChat(await app.vault.read(file))
    expect(metadata?.pendingToolCalls).toHaveLength(1)
    await session.rejectToolCall()
    // The file as it was while the call still waited, read once more.
    session.attention.value = {}
    session.attentionState.applyAttentionTruth(metadata!)
    expect(session.pendingToolCalls.value).toEqual([])
  })

  it('leaves the call unrun and gives the reason while nothing can be saved', async () => {
    const { session } = await open(serializeChat(conversation(2)))
    asks = [[ask('call-1')]]
    await session.sendMessage('go')
    const save = vi
      .spyOn(ChatStorage.getInstance(), 'saveChat')
      .mockRejectedValue(new Error('Sample disk is full'))
    await expect(session.approveToolCall()).rejects.toThrow()
    expect(ran).toEqual([])
    expect(session.approvalFailure.value).toMatchObject({ call: 'call-1' })
    expect(session.approvalFailure.value?.reason).toContain('Sample disk is full')
    save.mockRestore()
    await session.approveToolCall()
    expect(ran).toHaveLength(1)
    expect(session.approvalFailure.value).toBeNull()
  })

  // The reason leads to a button that goes with the unsaved line, so it goes with it too.
  it.each(['a later save', 'a copy saved by hand'])(
    'takes the reason off the card once %s has gone through',
    async (way) => {
      const { session, file } = await open(serializeChat(conversation(2)))
      asks = [[ask('call-1')]]
      await session.sendMessage('go')
      const append = app.vault.append.bind(app.vault)
      const refused = vi.spyOn(app.vault, 'append').mockImplementation(async (target, data) => {
        if (target === file) throw new Error('Sample read-only file')
        await append(target, data)
      })
      await expect(session.approveToolCall()).rejects.toThrow()
      expect(session.approvalFailure.value).toMatchObject({ call: 'call-1' })
      if (way === 'a later save') {
        refused.mockRestore()
        await session.save()
      } else await session.saveCopy()
      expect(session.unsaved.value).toBeNull()
      expect(session.approvalFailure.value).toBeNull()
      expect(session.pendingToolCalls.value.map((call) => call.id)).toEqual(['call-1'])
      await session.approveToolCall()
      expect(ran).toHaveLength(1)
    }
  )
})

/** The app knows the size of a file as soon as it is written, and long chats are saved by it. */
describe('in a file just made that is long already', () => {
  beforeEach(() => {
    const { append, process, create } = app.vault
    const sized = async (file: TFile) => {
      file.stat.size = Buffer.byteLength(await app.vault.read(file))
      file.stat.mtime++
    }
    app.vault.create = async (path, content) => {
      const file = await create.call(app.vault, path, content)
      await sized(file)
      return file
    }
    app.vault.append = async (file, data) => {
      await append.call(app.vault, file, data)
      await sized(file)
    }
    app.vault.process = async (file, change) => {
      const text = await process.call(app.vault, file, change)
      await sized(file)
      return text
    }
  })
  const call = (): ToolCallContent => ({
    type: 'toolCall',
    id: 'call-1',
    name: 'script_sample',
    arguments: {},
  })

  it('runs a call allowed right after a copy was saved by hand', async () => {
    const { session, file } = await open(serializeChat(conversation(2, 80_000)))
    asks = [[call()]]
    await session.sendMessage('go')
    const process = app.vault.process.bind(app.vault)
    vi.spyOn(app.vault, 'process').mockImplementation(async (target, change) => {
      if (target === file) throw new Error('Sample read-only file')
      return process(target, change)
    })
    await expect(session.approveToolCall()).rejects.toThrow()
    await session.saveCopy()
    await session.approveToolCall()
    expect(ran).toHaveLength(1)
    await session.save()
    expect(session.unsaved.value).toBeNull()
    expect(contents(session).at(-1)).toBe('reply to go')
    expect(chatFiles()).toHaveLength(2)
  })

  it('runs a call allowed in a new chat whose first turn was long', async () => {
    const session = newSession()
    asks = [[call()]]
    await session.sendMessage('x'.repeat(80_000))
    await session.save()
    await session.approveToolCall()
    expect(ran).toHaveLength(1)
    await session.save()
    expect(session.unsaved.value).toBeNull()
    expect(chatFiles()).toHaveLength(1)
  })
})

describe('a file changed under an open chat, with nothing more said in it', () => {
  /** Somebody else's version of the file, and the moment it takes this chat to look at it. */
  async function changedElsewhere(file: TFile, text: string) {
    await app.vault.modify(file, text)
    file.stat = { ...file.stat, mtime: file.stat.mtime + 1, size: Buffer.byteLength(text) }
    app.emit('vault', 'modify', file)
    await new Promise((resolve) => setTimeout(resolve, 2_100))
    await vi.waitFor(() => expect(looking()).toBe(false))
  }
  let session: ChatSession
  const looking = () => session.persistence.writing !== null
  const said = async (file: TFile) =>
    parseChat(await app.vault.read(file)).messages.map((m) => m.content)

  it.each([0, 80_000])(
    'gives back what an older version of it lacks (padding %i)',
    async (padding) => {
      const start = serializeChat(conversation(2, padding))
      const opened = await open(start)
      session = opened.session
      await session.sendMessage('first')
      expect(session.unsaved.value).toBeNull()
      await changedElsewhere(opened.file, start)
      expect((await said(opened.file)).slice(-2)).toEqual(['first', 'reply to first'])
    }
  )

  it('gives back a row it lost where another took its place', async () => {
    const opened = await open(serializeChat(conversation(2)))
    session = opened.session
    await session.sendMessage('first')
    const lines = (await app.vault.read(opened.file)).trimEnd().split('\n')
    const last = lines.findLastIndex((line) => line.startsWith('{"k":"int"'))
    const [lost] = lines.splice(last, 1)
    const row = { role: 'user', content: 'question 3', timestamp: 9, chatMessageId: 'u3' }
    lines.push(JSON.stringify({ k: 'msg', ...turn(3)[0] }), JSON.stringify({ k: 'int', ...row }))
    await changedElsewhere(opened.file, lines.join('\n') + '\n')
    const text = await app.vault.read(opened.file)
    expect(text.split('\n').filter((line) => line === lost)).toHaveLength(1)
  })

  it('gets back what it lost once from two tabs of the chat', async () => {
    const start = serializeChat(conversation(2))
    const opened = await open(start)
    session = opened.session
    await session.sendMessage('first')
    await newSession().load(opened.file)
    await changedElsewhere(opened.file, start)
    const rows = parseChat(await app.vault.read(opened.file)).internalMessages.map((row) =>
      JSON.stringify(row)
    )
    expect(rows.join()).toContain('reply to first')
    expect(rows).toHaveLength(new Set(rows).size)
  })

  it('leaves alone a file that only has more', async () => {
    const opened = await open(serializeChat(conversation(2)))
    session = opened.session
    const more = serializeChat(conversation(3))
    await changedElsewhere(opened.file, more)
    expect(await app.vault.read(opened.file)).toBe(more)
  })
})

describe('a call whose result is gone from its file', () => {
  it('keeps the result, though other rows were added there since', async () => {
    const { session, file } = await open(serializeChat(conversation(2)))
    asks = [[{ type: 'toolCall', id: 'call-1', name: 'script_sample', arguments: {} }]]
    await session.sendMessage('first')
    await session.approveToolCall()
    await session.save()
    // Another device put its own rows where the record of the result was.
    const lines = (await app.vault.read(file)).trimEnd().split('\n')
    const at = lines.findIndex((line) => /^{"k":"msg".*"toolResult":"sample result"/.test(line))
    expect(at).toBeGreaterThan(0)
    lines.splice(at, 1, ...turn(3).map((m) => JSON.stringify({ k: 'msg', ...m })))
    await app.vault.modify(file, lines.join('\n') + '\n')
    file.stat = { ...file.stat, mtime: file.stat.mtime + 1 }
    app.emit('vault', 'modify', file)
    await session.sendMessage('second')
    const again = await afterReload(session)
    const row = again.allMessages.value.find((m) => m.toolCallId === 'call-1')
    expect(row?.toolResult).toBe('sample result')
  })
})

describe('a line nobody can read', () => {
  const withTornLine = (padding: number) =>
    serializeChat(conversation(2, padding)) + '{"k":"msg","id":"cut\n'

  it('does not refuse the messages that come after it', async () => {
    const { session, file } = await open(serializeChat(conversation(2, 80_000)))
    await session.sendMessage('first')
    await app.vault.append(file, '{"k":"msg","id":"cut\n')
    file.stat.size = Buffer.byteLength(await app.vault.read(file))
    await session.sendMessage('second')
    await session.sendMessage('third')
    expect(session.unsaved.value).toBeNull()
    expect(session.currentChatFile.value?.path).toBe(PATH)
    expect(chatFiles()).toHaveLength(1)
  })

  it('does not refuse the result of a call', async () => {
    const { session } = await open(withTornLine(80_000))
    asks = [[{ type: 'toolCall', id: 'call-1', name: 'script_sample', arguments: {} }]]
    await session.sendMessage('first')
    await session.approveToolCall()
    expect(ran).toHaveLength(1)
    expect(session.unsaved.value).toBeNull()
    expect(chatFiles()).toHaveLength(1)
  })
})

it('takes back an append that landed on another version of the file', async () => {
  const start = conversation(2)
  const { session, file } = await open(serializeChat(start))
  await session.sendMessage('first')
  const append = app.vault.append.bind(app.vault)
  const older = serializeChat(start)
  // File sync puts the older version in place between the check of the file and the append.
  vi.spyOn(app.vault, 'append').mockImplementationOnce(async (target, data) => {
    await app.vault.modify(target, older)
    await append(target, data)
  })
  await session.sendMessage('second')
  await session.save()
  const { messages, internalMessages } = parseChat(await app.vault.read(file))
  expect(messages.slice(-4).map((m) => m.content)).toEqual([
    'first',
    'reply to first',
    'second',
    'reply to second',
  ])
  const rows = internalMessages
    .filter((row) => row.role !== 'system')
    .map((row) => row.chatMessageId)
  expect(rows).toEqual(messages.map((m) => m.id))
})

it('does not count an append to a file cut in its first line as saved', async () => {
  const start = conversation(2)
  const { session } = await open(serializeChat(start))
  const append = app.vault.append.bind(app.vault)
  vi.spyOn(app.vault, 'append').mockImplementationOnce(async (target, data) => {
    await app.vault.modify(target, (await app.vault.read(target)).slice(0, 40))
    await append(target, data)
  })
  await session.sendMessage('first')
  expect(session.unsaved.value).toBeNull()
  expect(contents(await afterReload(session))).toEqual([
    ...start.messages.map((m) => m.content),
    'first',
    'reply to first',
  ])
})

it('goes on in another file when the separate one was changed beyond joining', async () => {
  const { session, file } = await open(serializeChat(conversation(2)))
  const append = app.vault.append.bind(app.vault)
  vi.spyOn(app.vault, 'append').mockImplementation(async (target, data) => {
    if (target.path === PATH) throw new Error('Sample read-only file')
    await append(target, data)
  })
  const process = app.vault.process.bind(app.vault)
  vi.spyOn(app.vault, 'process').mockImplementation(async (target, update) => {
    if (target.path === PATH) throw new Error('Sample read-only file')
    return process(target, update)
  })
  asks = [[{ type: 'toolCall', id: 'call-1', name: 'script_sample', arguments: {} }]]
  await session.sendMessage('first')
  await session.save()
  const moved = session.currentChatFile.value!
  expect(moved.path).not.toBe(file.path)
  const row = session.messages.value.find((m) => m.toolCallId === 'call-1')!
  const theirs = { k: 'msg', ...row, toolStatus: 'rejected', toolResult: 'other device' }
  await append(moved, JSON.stringify(theirs) + '\n')
  moved.stat = { ...moved.stat, mtime: moved.stat.mtime + 1 }
  await session.rejectToolCall()
  await session.sendMessage('second')
  await session.save()
  expect(session.unsaved.value).toBeNull()
  expect(contents(await afterReload(session))).toContain('second')
  // What the other device said in it stays there.
  expect(await app.vault.read(moved)).toContain('other device')
})

it('saves a highlight whose own write failed, with nothing more said', async () => {
  const { session, file } = await open(serializeChat(conversation(2)))
  const process = app.vault.process.bind(app.vault)
  vi.spyOn(app.vault, 'process').mockImplementationOnce(async (target, update) => {
    await process(target, update)
    throw new Error('Sample interruption')
  })
  await session.highlightReply('a2', 'answer', 0).catch(() => {})
  expect(session.persistence.dirty).toBe(true)
  await vi.waitFor(() => expect(session.persistence.dirty).toBe(false), 3_000)
  expect(session.unsaved.value).toBeNull()
  expect(parseChat(await app.vault.read(file)).messages).toHaveLength(4)
})

it('gives two tabs of a chat separate files of their own', async () => {
  const { session, file } = await open(serializeChat(conversation(2)))
  const other = newSession()
  await other.load(file)
  await app.vault.delete(file)
  const create = app.vault.create.bind(app.vault)
  vi.spyOn(app.vault, 'create').mockImplementation(async (path, content) => {
    if (await app.vault.adapter.exists(path)) throw new Error('Sample file already exists')
    const made = await create(path, content)
    // The file is there some time before whoever asked for it hears so.
    await new Promise((resolve) => setTimeout(resolve, 20))
    return made
  })
  await Promise.all([session.sendMessage('said here'), other.sendMessage('said there')])
  await Promise.all([session.save(), other.save()])
  const texts = await Promise.all(chatFiles().map((one) => app.vault.read(one)))
  expect(texts.join()).toContain('said here')
  expect(texts.join()).toContain('said there')
  expect(session.currentChatFile.value?.path).not.toBe(other.currentChatFile.value?.path)
})

it('keeps a highlight that reached the disk though its write reported an error', async () => {
  const { session } = await open(serializeChat(conversation(2)))
  const process = app.vault.process.bind(app.vault)
  vi.spyOn(app.vault, 'process').mockImplementationOnce(async (target, update) => {
    await process(target, update)
    throw new Error('Sample interruption')
  })
  await session.highlightReply('a2', 'answer', 0, 'green').catch(() => {})
  await session.save()
  const again = await afterReload(session)
  expect(again.allMessages.value.find((m) => m.id === 'a2')?.highlights).toMatchObject([
    { quote: 'answer', start: 0, color: 'green' },
  ])
})

it('keeps a record that an append was glued to', async () => {
  const { session, file } = await open(serializeChat(conversation(2)))
  const append = app.vault.append.bind(app.vault)
  const row = JSON.stringify({ k: 'msg', ...turn(3)[0], content: 'other device' })
  vi.spyOn(app.vault, 'append').mockImplementationOnce(async (target, data) => {
    await app.vault.modify(target, (await app.vault.read(target)) + row)
    await append(target, data)
  })
  await session.sendMessage('first')
  await session.save()
  expect(session.unsaved.value).toBeNull()
  const parsed = parseChat(await app.vault.read(file))
  expect(parsed.damaged).toBe(0)
  const said = parsed.messages.map((m) => m.content)
  expect(said).toContain('other device')
  expect(said.filter((text) => text === 'first')).toHaveLength(1)
})

it('leaves what one tab said in a file whose creation reported an error', async () => {
  const { session, file } = await open(serializeChat(conversation(2)))
  const other = newSession()
  await other.load(file)
  await app.vault.delete(file)
  const create = app.vault.create.bind(app.vault)
  vi.spyOn(app.vault, 'create').mockImplementationOnce(async (path, content) => {
    await create(path, content)
    throw new Error('Sample interruption')
  })
  await session.sendMessage('said here')
  // Before the first tab tries again, which may never be: the app can be closed by then.
  await other.sendMessage('said there')
  await other.save()
  const texts = await Promise.all(chatFiles().map((one) => app.vault.read(one)))
  expect(texts.join()).toContain('said here')
  expect(texts.join()).toContain('said there')
})

/** The file as somebody else left it, which the app hears of at once. */
async function replaced(file: TFile, text: string) {
  await app.vault.modify(file, text)
  file.stat = { ...file.stat, mtime: file.stat.mtime + 1, size: Buffer.byteLength(text) }
  app.emit('vault', 'modify', file)
}

/** The app keeps the size and the time of a file in step with what is written to it. */
function stampWrites() {
  const { append, process } = app.vault
  const sized = async (file: TFile) => {
    const size = Buffer.byteLength(await app.vault.read(file))
    file.stat = { ...file.stat, size, mtime: file.stat.mtime + 1 }
    app.emit('vault', 'modify', file)
  }
  app.vault.append = async (file, data) => {
    await append.call(app.vault, file, data)
    await sized(file)
  }
  app.vault.process = async (file, change) => {
    const text = await process.call(app.vault, file, change)
    await sized(file)
    return text
  }
}

it('does not take a replacement of the same length for its own write', async () => {
  const start = serializeChat(conversation(2))
  const { session, file } = await open(start)
  stampWrites()
  const { saveChat } = ChatStorage.prototype
  vi.spyOn(ChatStorage.prototype, 'saveChat').mockImplementationOnce(async function (
    this: ChatStorage,
    ...args
  ) {
    const saved = await saveChat.apply(this, args)
    // The write is confirmed, and before anybody asks what it left another version is there.
    const size = Buffer.byteLength(await app.vault.read(file))
    const row = { k: 'msg', ...turn(3)[0], content: '' }
    const other = start + JSON.stringify(row) + '\n'
    row.content = 'y'.repeat(size - Buffer.byteLength(other))
    await replaced(file, start + JSON.stringify(row) + '\n')
    expect(file.stat.size).toBe(size)
    return saved
  })
  const content = 'mine '.repeat(100)
  session['appendChatMessage']({ role: 'user', id: 'mine', content, timestamp: 9 })
  await session.save()
  await new Promise((resolve) => setTimeout(resolve, 2_100))
  await vi.waitFor(() => expect(session.persistence.writing).toBeNull())
  const ids = parseChat(await app.vault.read(file)).messages.map((m) => m.id)
  expect(ids).toContain('mine')
  expect(ids).toContain('u3')
})

it('does not read a long chat whole for every save of another tab', async () => {
  const { session, file } = await open(serializeChat(conversation(2, 80_000)))
  stampWrites()
  const idle = newSession()
  await idle.load(file)
  const looks = vi.spyOn(idle, 'readChatFile')
  const look = async (text: string) => {
    await session.sendMessage(text)
    await session.save()
    await vi.waitFor(() => expect(idle.persistence['fileCheck']).toBeNull(), 4_000)
    await vi.waitFor(() => expect(idle.persistence.writing).toBeNull())
  }
  await look('said 1')
  const firstReads = looks.mock.calls.length
  for (let n = 2; n <= 4; n++) await look(`said ${n}`)
  expect(looks.mock.calls).toHaveLength(firstReads)
  // A change nobody here made is looked at all the same, and what it lacks is given back.
  await replaced(file, serializeChat(conversation(2, 80_000)))
  await vi.waitFor(async () => expect(await app.vault.read(file)).toContain('said 4'), 8_000)
  expect(looks.mock.calls.length).toBeGreaterThan(firstReads)
}, 30_000)

it('keeps peer comment additions and deletions when a stale tab adds a comment', async () => {
  const start = conversation(2)
  const removed = { id: 'sample-removed', message: 'a1' }
  const peer = { id: 'sample-peer', message: 'a1' }
  const local = { id: 'sample-local', message: 'a2' }
  const { session, file } = await open(
    serializeChat({ ...start, metadata: { ...start.metadata, comments: [removed] } })
  )
  await app.vault.delete(file)
  const replacement = await app.vault.create(
    PATH,
    serializeChat({ ...start, metadata: { ...start.metadata, comments: [peer] } })
  )
  await session.addMessageComment(local)
  expect(parseChat(await app.vault.read(replacement)).metadata?.comments).toEqual([peer, local])
})

it('rejoins a second replacement before publishing a recovered append', async () => {
  const start = conversation(2)
  start.metadata.manualTitle = true
  const { session, file } = await open(serializeChat(start))
  const folders = session.chatService.folders
  await folders.create('', 'Sample peer folder')
  const member = await app.vault.create(
    'Samples/Sample folder member.abchat',
    serializeChat({ ...start, metadata: { ...start.metadata, chatId: 'sample-folder-member' } })
  )
  await folders.move(member.path, 'Sample peer folder')
  await folders.setNodeScope('Sample peer folder', [
    { kind: 'node', node_id: 'sample-peer-node', access: 'read' },
  ])
  const peerFolder = folders.membershipOf(member.path)!
  const peer = (turns: number) => {
    const snapshot = conversation(turns)
    return serializeChat({
      ...snapshot,
      metadata: {
        ...snapshot.metadata,
        title: 'Sample peer title',
        manualTitle: true,
        treeFolderId: peerFolder,
      },
    })
  }
  await app.vault.delete(file)
  const replacement = await app.vault.create(PATH, peer(3))
  const storage = ChatStorage.getInstance()
  const load = vi.spyOn(storage, 'loadChat')
  const save = storage.saveChat.bind(storage)
  let attempts = 0
  vi.spyOn(storage, 'saveChat').mockImplementation(async (...args) => {
    if (++attempts === 2) await replaced(replacement, peer(4))
    return save(...args)
  })
  await session.addMessageComment({ id: 'sample-recovered', message: 'a1' })
  expect(load).toHaveBeenCalledTimes(2)
  const saved = parseChat(await app.vault.read(replacement))
  expect(saved.messages.map(({ id }) => id)).toContain('u4')
  expect(saved.metadata?.comments?.map(({ id }) => id)).toEqual(['sample-recovered'])
  expect(saved.metadata?.title).toBe('Sample peer title')
  expect(saved.metadata?.treeFolderId).toBe(peerFolder)
  // The folder index can refresh independently of the session's transcript.
  folders.noteFile(replacement, peerFolder)
  expect(folders.nodeScopesFor(replacement.path)[0]?.entries[0].node_id).toBe('sample-peer-node')
  expect(session.effectiveNodeScope).toEqual([])
})

it('keeps joined access on disk across later saves without giving it to the running session', async () => {
  const start = conversation(2)
  const { session, file } = await open(serializeChat(start))
  const permission = session.permissionMode.value
  await app.vault.delete(file)
  const replacement = await app.vault.create(
    PATH,
    serializeChat({
      ...start,
      metadata: { ...start.metadata, overrides: { permissionMode: 'allow-all' } },
    })
  )
  await session.addMessageComment({ id: 'sample-join', message: 'a1' })
  expect(session.permissionMode.value).toBe(permission)
  session.setGeneratedSummary('Sample later save')
  await session.save()
  expect(parseChat(await app.vault.read(replacement)).metadata).toMatchObject({
    comments: [{ id: 'sample-join', message: 'a1' }],
    summary: 'Sample later save',
    overrides: { permissionMode: 'allow-all' },
  })
})

it.each([false, true])(
  'keeps a new chat at its original access folder (empty creation %s)',
  async (empty) => {
    const session = newSession()
    if (empty) await session.persistence.createInDirectory('Samples')
    else await session.addUserNote('Sample question')
    const file = session.currentChatFile.value!
    const folders = session.chatService.folders
    await folders.create('', 'Sample peer folder')
    const member = await app.vault.create(
      'Samples/Sample folder member.abchat',
      serializeChat(conversation(1))
    )
    await folders.move(member.path, 'Sample peer folder')
    await folders.setNodeScope('Sample peer folder', [
      { kind: 'node', node_id: 'sample-peer-node', access: 'read' },
    ])
    const folder = folders.membershipOf(member.path)!
    const original = parseChat(await app.vault.read(file))
    await replaced(
      file,
      serializeChat({ ...original, metadata: { ...original.metadata!, treeFolderId: folder } })
    )
    session.setPromptField('customSystemPrompt', 'Sample prompt')
    await session.save()
    folders.noteFile(file, folder)
    expect(parseChat(await app.vault.read(file)).metadata?.treeFolderId).toBe(folder)
    expect(folders.nodeScopesFor(file.path)[0]?.entries[0].node_id).toBe('sample-peer-node')
    expect(session.effectiveNodeScope).toEqual([])
  }
)

it('keeps new-agent settings when an old tab edits its prompt and title', async () => {
  const start = conversation(2)
  const { session, file } = await open(serializeChat(start))
  const other = AgentRegistry.getInstance().create({ name: 'Sample peer agent' })
  const reviewer = {
    id: 'sample-peer-review',
    agentId: other.id,
    script: '',
    checks: 'message' as const,
    pattern: '',
    replyOnly: false,
    contextDepth: 0,
    enabled: true,
  }
  session.interceptor.setEntries([
    { ...reviewer, id: 'sample-local-review', agentId: session.agentId.value },
  ])
  session.setPromptField('customSystemPrompt', 'Sample old-agent prompt')
  session.inheritToolSections(['notes'])
  session.persistence.setTitle('Sample local title', true)
  await replaced(
    file,
    serializeChat({
      ...start,
      metadata: {
        ...start.metadata,
        agentId: other.id,
        customSystemPrompt: 'Sample peer prompt',
        interceptors: [reviewer],
        openToolSections: ['search'],
        toolModes: { fetch: 'off' },
      },
    })
  )
  await session.save()
  const saved = parseChat(await app.vault.read(file)).metadata
  expect(saved).toMatchObject({
    agentId: other.id,
    customSystemPrompt: 'Sample peer prompt',
    title: 'Sample local title',
    interceptors: [reviewer],
    openToolSections: ['search'],
    toolModes: { fetch: 'off' },
  })
  expect(saved?.overrides).toBeUndefined()
})

it('clears scope and full vault access together when a peer widened access', async () => {
  const start = conversation(2)
  const scope = [{ type: 'file' as const, path: 'Sample selected.md' }]
  const { session, file } = await open(
    serializeChat({ ...start, metadata: { ...start.metadata, overrides: { scope } } })
  )
  await app.vault.modify(
    file,
    serializeChat({
      ...start,
      metadata: { ...start.metadata, overrides: { scope, fullVaultAccess: true } },
    })
  )
  session.clearOverride('scope')
  await session.save()
  expect(parseChat(await app.vault.read(file)).metadata?.overrides).toEqual({})
})

it('normalizes joined legacy access before writing it and reopening the chat', async () => {
  const start = conversation(2)
  const { session, file } = await open(serializeChat(start))
  const nodeScope = [{ kind: 'node' as const, node_id: 'sample-node', access: 'read' as const }]
  const alias = 'mcp_sample_lookup'
  await app.vault.modify(
    file,
    serializeChat({
      ...start,
      metadata: { ...start.metadata, overrides: { nodeScope, toolModes: { [alias]: 'auto' } } },
    })
  )
  await session.addMessageComment({ id: 'sample-legacy-join', message: 'a1' })
  const overrides = parseChat(await app.vault.read(file)).metadata?.overrides
  expect(overrides).toEqual({
    nodeScope,
    nodeAccessVersion: 1,
    toolModes: { [unresolvedMcpPermissionKey(alias)]: 'ask' },
  })
  expect(session.overrides.value.nodeScope).toBeUndefined()
  const reopened = newSession()
  await reopened.load(file)
  expect(reopened.overrides.value).toEqual(overrides)
})

it('keeps a peer override when the local session clears a different key', async () => {
  const start = conversation(2)
  const { session, file } = await open(
    serializeChat({
      ...start,
      metadata: { ...start.metadata, overrides: { modelId: 'sample-old', reasoningEffort: 'low' } },
    })
  )
  await app.vault.delete(file)
  const replacement = await app.vault.create(
    PATH,
    serializeChat({
      ...start,
      metadata: {
        ...start.metadata,
        overrides: { modelId: 'sample-peer', reasoningEffort: 'low' },
      },
    })
  )
  session.clearOverride('reasoningEffort')
  await session.save()
  expect(parseChat(await app.vault.read(replacement)).metadata?.overrides).toEqual({
    modelId: 'sample-peer',
  })
})

it('keeps a peer manual title when recovering an automatic title save', async () => {
  const start = conversation(2)
  const { session, file } = await open(serializeChat(start))
  await app.vault.delete(file)
  const replacement = await app.vault.create(
    PATH,
    serializeChat({
      ...start,
      metadata: { ...start.metadata, title: 'Sample peer', manualTitle: true },
    })
  )
  await session.applyAutomaticTitle('Sample generated')
  await session.save()
  expect(parseChat(await app.vault.read(replacement)).metadata).toMatchObject({
    title: 'Sample peer',
    manualTitle: true,
  })
})

it('adopts the peer branch when this tab saves an unrelated comment', async () => {
  const start = conversation(2)
  const { session, file } = await open(serializeChat(start))
  await app.vault.delete(file)
  const replacement = await app.vault.create(
    PATH,
    serializeChat({ ...start, metadata: { ...start.metadata, activeLeafId: 'a1' } })
  )
  await session.addMessageComment({ id: 'sample-branch-comment', message: 'a1' })
  expect(session.activeLeafId).toBe('a1')
  expect(parseChat(await app.vault.read(replacement)).metadata?.activeLeafId).toBe('a1')
})

it('keeps the peer summary through recovery and a subsequent save', async () => {
  const start = conversation(2)
  const { session, file } = await open(
    serializeChat({ ...start, metadata: { ...start.metadata, summary: 'Sample old summary' } })
  )
  await app.vault.delete(file)
  const replacement = await app.vault.create(
    PATH,
    serializeChat({ ...start, metadata: { ...start.metadata, summary: 'Sample peer summary' } })
  )
  await session.addMessageComment({ id: 'sample-summary-comment', message: 'a1' })
  await session.addMessageComment({ id: 'sample-followup-comment', message: 'a2' })
  expect(session.summary.value).toBe('Sample peer summary')
  expect(parseChat(await app.vault.read(replacement)).metadata?.summary).toBe('Sample peer summary')
})

it('keeps in-flight comment edits through another replacement and an unrelated save', async () => {
  const start = conversation(2)
  const { session, file } = await open(serializeChat(start))
  await app.vault.delete(file)
  const peer = { id: 'sample-peer-first', message: 'a1' }
  const newer = { id: 'sample-peer-second', message: 'a1' }
  const latest = { id: 'sample-peer-third', message: 'a1' }
  const first = { id: 'sample-local-first', message: 'a2' }
  const second = { id: 'sample-local-second', message: 'a2' }
  const peerVersion = (comments: typeof start.metadata.comments) =>
    serializeChat({ ...start, metadata: { ...start.metadata, comments } })
  const replacement = await app.vault.create(PATH, peerVersion([peer]))
  const storage = ChatStorage.getInstance()
  const save = storage.saveChat.bind(storage)
  let attempts = 0
  let inFlight: Promise<void> | undefined
  vi.spyOn(storage, 'saveChat').mockImplementation(async (...args) => {
    if (++attempts === 2) {
      inFlight = session.addMessageComment(second)
      await replaced(replacement, peerVersion([newer]))
    }
    return save(...args)
  })
  await session.addMessageComment(first)
  await inFlight
  expect(parseChat(await app.vault.read(replacement)).metadata?.comments).toEqual([
    newer,
    first,
    second,
  ])
  await app.vault.modify(replacement, peerVersion([latest, first, second]))
  session.setGeneratedSummary('Sample unrelated summary')
  await session.save()
  expect(parseChat(await app.vault.read(replacement)).metadata?.comments).toEqual([
    latest,
    first,
    second,
  ])
  // The next edit uses the comments from the last confirmed save.
  await session.removeMessageComment(first.id)
  expect(parseChat(await app.vault.read(replacement)).metadata?.comments).toEqual([latest, second])
})

it('protects a title the peer made manual without changing its text', async () => {
  const start = conversation(2)
  const { session, file } = await open(serializeChat(start))
  await app.vault.modify(
    file,
    serializeChat({ ...start, metadata: { ...start.metadata, manualTitle: true } })
  )
  await session.applyAutomaticTitle('Sample generated')
  await session.save()
  expect(parseChat(await app.vault.read(file)).metadata).toMatchObject({
    title: start.metadata.title,
    manualTitle: true,
  })
})

it('retains the joined metadata after the recovery write is refused', async () => {
  const start = conversation(2)
  const { session, file } = await open(serializeChat(start))
  await app.vault.delete(file)
  const peer = { id: 'sample-peer-retained', message: 'a1' }
  const local = { id: 'sample-local-retained', message: 'a2' }
  const replacement = await app.vault.create(
    PATH,
    serializeChat({ ...start, metadata: { ...start.metadata, comments: [peer] } })
  )
  const storage = ChatStorage.getInstance()
  const save = storage.saveChat.bind(storage)
  let attempts = 0
  vi.spyOn(storage, 'saveChat').mockImplementation(async (...args) => {
    if (++attempts === 2) throw new Error('Sample transient failure')
    return save(...args)
  })
  await session.addMessageComment(local)
  await session.flush()
  expect(parseChat(await app.vault.read(replacement)).metadata?.comments).toEqual([peer, local])
})

it('preserves a scope rename when recovering over an older scope', async () => {
  const start = conversation(2)
  const scope = [{ type: 'file' as const, path: 'Sample old.md' }]
  const metadata = { ...start.metadata, overrides: { scope } }
  const { session, file } = await open(serializeChat({ ...start, metadata }))
  session.followScopeRename('Sample old.md', 'Sample new.md')
  await app.vault.delete(file)
  const replacement = await app.vault.create(
    PATH,
    serializeChat({ ...start, metadata: { ...metadata, summary: 'Sample peer summary' } })
  )
  await session.save()
  expect(parseChat(await app.vault.read(replacement)).metadata?.overrides?.scope).toEqual([
    { type: 'file', path: 'Sample new.md' },
  ])
})

it.each([false, true])(
  'keeps a renamed scope entry removed (remove first %s)',
  async (removeFirst) => {
    const start = conversation(2)
    const old = { type: 'file' as const, path: 'Sample old.md' }
    const metadata = { ...start.metadata, overrides: { scope: [old] } }
    const { session, file } = await open(serializeChat({ ...start, metadata }))
    if (!removeFirst) session.followScopeRename(old.path, 'Sample new.md')
    session.editOverrides({ ...session.overrides.value, scope: [] })
    if (removeFirst) session.followScopeRename(old.path, 'Sample new.md')
    await replaced(
      file,
      serializeChat({
        ...start,
        metadata: {
          ...metadata,
          overrides: { scope: [removeFirst ? { ...old, path: 'Sample new.md' } : old] },
          summary: 'Sample peer summary',
        },
      })
    )
    await session.save()
    expect(parseChat(await app.vault.read(file)).metadata?.overrides?.scope).toEqual([])
  }
)

it('keeps peer comments delivered just before the vault append', async () => {
  const start = conversation(2)
  const { session, file } = await open(serializeChat(start))
  const peer = { id: 'sample-peer-during-append', message: 'a1' }
  const local = { id: 'sample-local-during-append', message: 'a2' }
  const append = app.vault.append.bind(app.vault)
  vi.spyOn(app.vault, 'append').mockImplementationOnce(async (target, data) => {
    await app.vault.modify(
      file,
      serializeChat({ ...start, metadata: { ...start.metadata, comments: [peer] } })
    )
    await append(target, data)
  })
  await session.addMessageComment(local)
  expect(parseChat(await app.vault.read(file)).metadata?.comments).toEqual([peer, local])
})

it('does not move the file when a peer made its title manual', async () => {
  const start = conversation(2)
  const { session, file } = await open(serializeChat(start))
  await app.vault.modify(
    file,
    serializeChat({ ...start, metadata: { ...start.metadata, manualTitle: true } })
  )
  await session.applyAutomaticTitle('Sample rejected filename')
  await session.save()
  expect(file.path).toBe(PATH)
  expect(parseChat(await app.vault.read(file)).metadata?.manualTitle).toBe(true)
})

it('allows a generated title over the stored first-turn fallback after a peer edit', async () => {
  const session = newSession()
  await session.sendMessage('Sample fallback question')
  await session.flush()
  const file = session.currentChatFile.value!
  const start = parseChat(await app.vault.read(file))
  const peer = { id: 'sample-fallback-peer', message: start.messages[1].id }
  await app.vault.modify(
    file,
    serializeChat({ ...start, metadata: { ...start.metadata!, comments: [peer] } })
  )
  vi.spyOn(ChatStorage.getInstance(), 'saveChat').mockRejectedValueOnce(
    new Error('Sample initial append refusal')
  )
  await session.applyAutomaticTitle('Sample generated first title')
  await session.save()
  const saved = parseChat(await app.vault.read(session.currentChatFile.value!)).metadata
  expect(saved?.title).toBe('Sample generated first title')
  expect(saved?.comments).toEqual([peer])
  expect(file.path).toBe('Samples/Sample generated first title.abchat')
})

it('follows a scope rename without restoring an entry the peer removed', async () => {
  const start = conversation(2)
  const old = { type: 'file' as const, path: 'Sample old.md' }
  const removed = { type: 'file' as const, path: 'Sample removed.md' }
  const { session, file } = await open(
    serializeChat({
      ...start,
      metadata: { ...start.metadata, overrides: { scope: [old, removed] } },
    })
  )
  session.followScopeRename(old.path, 'Sample new.md')
  await app.vault.delete(file)
  const replacement = await app.vault.create(
    PATH,
    serializeChat({ ...start, metadata: { ...start.metadata, overrides: { scope: [old] } } })
  )
  await session.save()
  expect(parseChat(await app.vault.read(replacement)).metadata?.overrides?.scope).toEqual([
    { ...old, path: 'Sample new.md' },
  ])
})

it('finishes the generated filename after unrelated metadata interrupts confirmation', async () => {
  const start = conversation(2)
  const { session, file } = await open(serializeChat(start))
  const peer = { id: 'sample-title-peer', message: 'a1' }
  const append = app.vault.append.bind(app.vault)
  vi.spyOn(app.vault, 'append').mockImplementationOnce(async (target, data) => {
    await app.vault.modify(
      file,
      serializeChat({ ...start, metadata: { ...start.metadata, comments: [peer] } })
    )
    await append(target, data)
  })
  await session.applyAutomaticTitle('Sample pending filename')
  await session.flush()
  expect(parseChat(await app.vault.read(file)).metadata).toMatchObject({
    title: 'Sample pending filename',
    comments: [peer],
  })
  await session.save()
  expect(file.path).toBe('Samples/Sample pending filename.abchat')
})

it('keeps joined comments when closing during a refused recovery write', async () => {
  const start = conversation(2)
  const { session, file } = await open(serializeChat(start))
  await app.vault.delete(file)
  const peer = { id: 'sample-closing-peer', message: 'a1' }
  const local = { id: 'sample-closing-local', message: 'a2' }
  const replacement = await app.vault.create(
    PATH,
    serializeChat({ ...start, metadata: { ...start.metadata, comments: [peer] } })
  )
  const storage = ChatStorage.getInstance()
  const save = storage.saveChat.bind(storage)
  let attempts = 0
  vi.spyOn(storage, 'saveChat').mockImplementation(async (...args) => {
    if (++attempts === 2) {
      session.destroy()
      throw new Error('Sample recovery refusal during unload')
    }
    return save(...args)
  })
  await session.addMessageComment(local)
  expect(parseChat(await app.vault.read(replacement)).metadata?.comments).toEqual([peer, local])
})

it('replays confirmed scope rename chains over a late peer revision', async () => {
  const start = conversation(2)
  const old = { type: 'file' as const, path: 'Sample old.md' }
  const removed = { type: 'file' as const, path: 'Sample removed.md' }
  const { session, file } = await open(
    serializeChat({
      ...start,
      metadata: { ...start.metadata, overrides: { scope: [old, removed] } },
    })
  )
  session.followScopeRename(old.path, 'Sample middle.md')
  await session.save()
  expect(parseChat(await app.vault.read(file)).metadata?.overrides?.scope?.[0].path).toBe(
    'Sample middle.md'
  )
  session.followScopeRename('Sample middle.md', 'Sample new.md')
  await replaced(
    file,
    serializeChat({
      ...start,
      metadata: {
        ...start.metadata,
        overrides: { scope: [old] },
        comments: [{ id: 'sample-late-peer', message: 'a1' }],
      },
    })
  )
  await session.save()
  expect(parseChat(await app.vault.read(file)).metadata?.overrides?.scope).toEqual([
    { ...old, path: 'Sample new.md' },
  ])
})

it('moves to an accepted generated title when append confirmation fails', async () => {
  const initial = conversation(2)
  const { session, file } = await open(
    serializeChat({
      ...initial,
      metadata: { ...initial.metadata, overrides: { providerId: 'p1', modelId: 'm1' } },
    })
  )
  session.recap.value = 'Sample confirmed recap'
  await session.save()
  const start = parseChat(await app.vault.read(file))
  const saves = vi.spyOn(ChatStorage.getInstance(), 'saveChat')
  const peer = { id: 'sample-title-confirmation-peer', message: 'a1' }
  const append = app.vault.append.bind(app.vault)
  vi.spyOn(app.vault, 'append').mockImplementationOnce(async (target, data) => {
    await app.vault.modify(
      file,
      serializeChat({ ...start, metadata: { ...start.metadata!, comments: [peer] } })
    )
    await append(target, data)
    vi.spyOn(app.vault, 'read').mockRejectedValueOnce(new Error('Sample readback refusal'))
  })
  await session.applyAutomaticTitle('Sample recovered filename')
  await session.flush()
  expect(saves.mock.calls.slice(1).map(([, plan]) => plan)).toEqual([])
  expect(parseChat(await app.vault.read(file)).metadata).toMatchObject({
    title: 'Sample recovered filename',
    comments: [peer],
  })
  expect(file.path).toBe('Samples/Sample recovered filename.abchat')
})

it('ends a confirmed scope rename when its original path is selected again', async () => {
  const start = conversation(2)
  const old = { type: 'file' as const, path: 'Sample original.md' }
  const { session, file } = await open(
    serializeChat({ ...start, metadata: { ...start.metadata, overrides: { scope: [old] } } })
  )
  session.followScopeRename(old.path, 'Sample moved.md')
  await session.save()
  session['editOverrides']({ ...session.overrides.value, scope: [old] })
  await session.save()
  const selected = parseChat(await app.vault.read(file))
  expect(session.recoveredOverrides(selected.metadata!).scope).toEqual([old])
  await replaced(
    file,
    serializeChat({
      ...selected,
      metadata: { ...selected.metadata!, comments: [{ id: 'sample-peer', message: 'a1' }] },
    })
  )
  await session.save()
  expect(parseChat(await app.vault.read(file)).metadata?.overrides?.scope).toEqual([old])
})

it('replays a scope rename across a reused path only before confirmation', async () => {
  const start = conversation(2)
  const old = { type: 'file' as const, path: 'Sample reused.md' }
  const moved = { ...old, path: 'Sample moved.md' }
  const metadata = { ...start.metadata, overrides: { scope: [old] } }
  const { session } = await open(serializeChat({ ...start, metadata }))
  session.followScopeRename(old.path, moved.path)
  const replacement = await app.vault.create(old.path, 'Sample replacement')
  expect(session.recoveredOverrides(metadata).scope).toEqual([moved])
  await session.save()
  expect(session.recoveredOverrides(metadata).scope).toEqual([old])
  await app.vault.delete(replacement)
  expect(session.recoveredOverrides(metadata).scope).toEqual([moved])
})

it.each([false, true])(
  'adopts joined restrictions with a deleted binding (peer first %s)',
  async (peerFirst) => {
    const start = conversation(2)
    const metadata = {
      ...start.metadata,
      agentId: 'sample-deleted-agent',
      overrides: {
        permissionMode: 'allow-all' as const,
        fullVaultAccess: true,
        toolModes: { fetch: 'auto' as const },
        nodeAccessVersion: 1 as const,
        nodeScope: [{ kind: 'node' as const, node_id: 'sample-node', access: 'run' as const }],
      },
    }
    const { session, file } = await open(serializeChat({ ...start, metadata }))
    const edit = () =>
      session.editOverrides({ ...session.overrides.value, modelId: 'sample-local' })
    if (!peerFirst) edit()
    await replaced(
      file,
      serializeChat({
        ...start,
        metadata: {
          ...metadata,
          overrides: {
            permissionMode: 'confirm-all',
            fullVaultAccess: false,
            scope: [{ type: 'folder', path: 'Sample scope' }],
            toolModes: { fetch: 'off' },
            nodeAccessVersion: 1,
            nodeScope: [{ kind: 'node', node_id: 'sample-node', access: 'read' }],
          },
        },
      })
    )
    expect(await session.persistence.checkQueueOnDisk()).toBe(true)
    expect(session.permissionMode.value).toBe('confirm-all')
    if (peerFirst) edit()
    await session.addMessageComment({ id: 'sample-local-comment', message: 'a1' })
    expect(parseChat(await app.vault.read(file)).metadata?.overrides?.modelId).toBe('sample-local')
    expect(session.permissionMode.value).toBe('confirm-all')
    expect(session.scopeResolver.fullVaultAccess.value).toBe(false)
    expect(session.scopeResolver.entries.value).toContainEqual({
      type: 'folder',
      path: 'Sample scope',
    })
    expect(session.getToolMode('fetch')).toBe('off')
    expect(session.effectiveNodeScope).toEqual([
      { kind: 'node', node_id: 'sample-node', access: 'read' },
    ])
  }
)

it.each([false, true])(
  'uses only shared folder grants after a peer move (peer first %s)',
  async (peerFirst) => {
    const start = conversation(2)
    const { session, file } = await open(serializeChat(start))
    const folders = session.chatService.folders
    await folders.create('', 'Sample original')
    await folders.create('', 'Sample destination')
    await folders.setAccess('Sample original', { fetch: 'auto', download: 'auto' })
    await folders.setAccess('Sample destination', { fetch: 'ask' })
    await folders.setNodeScope('Sample original', [
      { kind: 'node', node_id: 'sample-shared', access: 'run' },
      { kind: 'node', node_id: 'sample-original', access: 'run' },
    ])
    await folders.setNodeScope('Sample destination', [
      { kind: 'node', node_id: 'sample-shared', access: 'read' },
      { kind: 'node', node_id: 'sample-destination', access: 'run' },
    ])
    await folders.move(file.path, 'Sample original')
    session.setAccessFolder(folders.membershipOf(file.path))
    expect(session.getToolMode('fetch')).toBe('auto')

    const edit = () =>
      session.editOverrides({ ...session.overrides.value, modelId: 'sample-local' })
    if (!peerFirst) edit()
    await folders.move(file.path, 'Sample destination')
    if (peerFirst) edit()
    expect(session.folderToolFloor.value).toEqual({ fetch: 'ask' })
    expect(session.effectiveNodeScope).toEqual([
      { kind: 'node', node_id: 'sample-shared', access: 'read' },
    ])
    session.setAccessFolder(folders.membershipOf(file.path))
    expect(session.effectiveNodeScope.map((entry) => entry.node_id)).toContain('sample-destination')
  }
)

it('waits for the access check already in flight before judging a tool call', async () => {
  const { session } = await open(serializeChat(conversation(2)))
  vi.spyOn(session, 'needsApproval').mockImplementation(
    () => session.permissionMode.value === 'confirm-all'
  )
  session.permissionMode.value = 'allow-all'
  let finish!: () => void
  const checked = new Promise<boolean>((resolve) => {
    finish = () => {
      session.permissionMode.value = 'confirm-all'
      resolve(true)
    }
  })
  beforeModelReply = () => {
    session.persistence['queueCheck'] = checked
    setTimeout(finish, 1_000)
  }
  asks = [[{ type: 'toolCall', id: 'sample-check', name: 'script_sample', arguments: {} }]]
  const turn = session.sendMessage('go')
  await turn
  expect(ran).toEqual([])
  expect(session.pendingToolCalls.value).toHaveLength(1)
})

it('waits only for an existing check and stops waiting on failure or timeout', async () => {
  const { session } = await open(serializeChat(conversation(2)))
  const persistence = session.persistence
  expect(persistence.waitForAccessCheck()).toBeUndefined()
  persistence['queueCheck'] = Promise.reject(new Error('Sample check failed'))
  await expect(persistence.waitForAccessCheck()).resolves.toBeUndefined()
  vi.useFakeTimers()
  try {
    persistence['queueCheck'] = new Promise(() => {})
    const waiting = persistence.waitForAccessCheck()
    await vi.runAllTimersAsync()
    await expect(waiting).resolves.toBeUndefined()
  } finally {
    persistence['queueCheck'] = undefined
    vi.useRealTimers()
  }
})

it('applies the restrictions of a different saved agent to the active chat', async () => {
  const start = conversation(2)
  const { session } = await open(
    serializeChat({
      ...start,
      metadata: {
        ...start.metadata,
        overrides: { permissionMode: 'allow-all', fullVaultAccess: true },
      },
    })
  )
  const original = session.agentId.value
  const registry = AgentRegistry.getInstance()
  const other = registry.create({ name: 'Sample restricted agent' })
  registry.update(other.id, { permissionMode: 'confirm-all', fullVaultAccess: false })
  session.isStreaming.value = true
  session.adoptJoinedOverrides({ ...start.metadata, agentId: other.id, overrides: {} }, true)
  expect(session.agentId.value).toBe(original)
  expect(session.permissionMode.value).toBe('confirm-all')
  expect(session.scopeResolver.fullVaultAccess.value).toBe(false)
  session.isStreaming.value = false
  await vi.waitFor(() => expect(session.agentId.value).toBe(other.id))
})

it('keeps a later local choice after displaying a joined restriction', async () => {
  const start = conversation(2)
  const { session } = await open(
    serializeChat({
      ...start,
      metadata: { ...start.metadata, overrides: { permissionMode: 'allow-all' } },
    })
  )
  const peer = { ...start.metadata, overrides: { permissionMode: 'confirm-all' as const } }
  session.permissionMode.value = 'allow-edit'
  session.adoptJoinedOverrides(peer, true)
  expect(session.permissionMode.value).toBe('confirm-all')
  session.permissionMode.value = 'allow-all'
  expect(session.recoveredOverrides(peer).permissionMode).toBe('allow-all')
})
