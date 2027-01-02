import { mobileRangeCacheFixture } from '../helpers/mobileRangeCacheFixture'
import { probeResourceStream } from '@/sync/mobileResourceStream'
import { largeChatFixture } from '../e2e/helpers/largeChatFixture'
import { ChangeTracker } from '@/ai/rewind/ChangeTracker'
import { adapterInstallationEpoch, adapterPathGate } from '@/sync/vaultPathLinks'
import * as dialogs from '@/components/obsidian/dialogs'
import * as skills from '@/ai/tools/SkillTool'
import { copyFullChatLog } from '@/ai/chatOwnerExport'
import { AgentLoop } from '@/ai/client/AgentLoop'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { RunStorage } from '@/ai/RunStorage'
import { IDBFactory } from 'fake-indexeddb'
import {
  restartListener,
  startVaultBackgroundCommands,
  vaultBackgroundCommands,
} from '@/automations/VaultBackgroundCommands'
import { BoundedVaultIo } from '@/sync/boundedVaultIo'
import { startVaultFileTriggers, vaultFileTriggers } from '@/automations/VaultFileTriggers'
import { chatCopyPath } from '@/ai/chatCopy'
import { CommentService } from '@/ai/CommentService'
import { followChatBindingRename } from '@/ai/chatBindingRenames'
import { ChatSession } from '@/ai/ChatSession'
import { settleScope } from '@/ai/accessRenames'
import { followScopeRename } from '@/ai/scopeRenames'
import { conversationLines } from '@/ai/chatText'
import { ChatLogWriter, parseChat } from '@/ai/ChatLog'
import { afterEach, expect, it, vi } from 'vitest'
import { Platform, type App } from 'obsidian'
import type { LocalAttention } from '@/agents/attention'
import { ChatStorage } from '@/ai/ChatStorage'
import { ChatService } from '@/ai/ChatService'
import { AgentsService } from '@/agents/AgentsService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'

afterEach(() => {
  Object.assign(Platform, { isPhone: false })
  AgentsService.destroyCurrent()
  ChatService.getInstance().destroy()
  ChatStorage.destroy()
  vi.restoreAllMocks()
})

function fixture() {
  Object.assign(Platform, { isPhone: true })
  const path = 'SampleChats/Large.abchat'
  const app = useVault([{ path, content: '{"v":2,"k":"meta","type":"abele-chat"}\n' }])
  const file = app.vault.getFileByPath(path)!
  file.stat.size = 63_100_000
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    chatFolder: 'SampleChats',
    chatHistory: [],
  }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  return { app: app as typeof app & App, file, path }
}

it('defers whole phone inventory reads for missing and stale large chat entries', async () => {
  const { app, file, path } = fixture()
  const read = vi.spyOn(app.vault, 'read')
  const cached = vi.spyOn(app.vault, 'cachedRead')
  const storage = ChatStorage.getInstance()
  await storage.refreshHistory()
  AbeleConfig.getInstance().ai.chatHistory = [{ path, title: 'Sample', created: '', mtime: -1 }]
  await storage.refreshEntry(file)
  await ChatService.getInstance().folders.reload()
  await ChatService.getInstance().tree.refresh()
  await AgentsService.getInstance().refresh()
  expect(read.mock.calls.filter(([f]) => f.path === path)).toHaveLength(0)
  expect(cached.mock.calls.filter(([f]) => f.path === path)).toHaveLength(0)
  expect(storage.getHistory()[0]).toMatchObject({ title: 'Sample', mtime: -1 })
})
it('keeps desktop inventory reads for missing and stale large chat entries', async () => {
  const { app, file, path } = fixture()
  Object.assign(Platform, { isPhone: false })
  const read = vi.spyOn(app.vault, 'read')
  const cached = vi.spyOn(app.vault, 'cachedRead')
  const storage = ChatStorage.getInstance()
  await storage.refreshHistory()
  AbeleConfig.getInstance().ai.chatHistory = [{ path, title: 'Sample', created: '', mtime: -1 }]
  await storage.refreshEntry(file)
  await ChatService.getInstance().folders.reload()
  await ChatService.getInstance().tree.refresh()
  await AgentsService.getInstance().refresh()
  expect(read.mock.calls.filter(([f]) => f.path === path)).toHaveLength(5)
  expect(cached.mock.calls.filter(([f]) => f.path === path)).toHaveLength(0)
  expect(storage.getHistory()[0].mtime).toBe(file.stat.mtime)
})
function ranges({ app, file }: ReturnType<typeof fixture>, initial: string, late = false) {
  let bytes = Buffer.from(initial)
  let peak = 0
  let total = 0
  file.stat.size = bytes.length
  const notify = () => {
    file.stat.size = bytes.length
    file.stat.mtime++
    app.emit('vault', 'modify', file)
  }
  vi.spyOn(BoundedVaultIo.prototype, 'openRead').mockImplementation(async () => ({
    size: bytes.length,
    stamp: {
      size: bytes.length,
      mtime: file.stat.mtime + (bytes.length !== file.stat.size ? 0.75 : 0),
      generation: String(bytes.length),
    },
    async read(offset, length) {
      total += length
      peak = Math.max(peak, length)
      return new Uint8Array(bytes.subarray(offset, offset + length))
    },
    assertUnchanged: async () => {},
    close: async () => {},
  }))
  const append = app.vault.append.bind(app.vault)
  vi.spyOn(app.vault, 'append').mockImplementation(async (target, data) => {
    if (target.path === file.path) {
      if (late && file.stat.size !== bytes.length) notify()
      const delta = Buffer.from(data)
      const combined = Buffer.alloc(bytes.length + delta.length)
      combined.set(bytes)
      combined.set(delta, bytes.length)
      bytes = combined
      if (!late) {
        notify()
        notify()
      }
    }
    await append(target, data)
  })
  return {
    refresh: (raw: string) => {
      bytes = Buffer.from(raw)
      file.stat.size = bytes.length
    },
    notify,
    peak: () => peak,
    bytes: () => bytes,
    total: () => total,
  }
}

it('opens, scrolls, streams, saves tools and reopens a 60 MiB phone log using only ranges', async () => {
  const sample = fixture()
  const { app, file } = sample
  const line = (row: object) => JSON.stringify(row) + '\n'
  const original =
    line({ v: 2, k: 'meta', type: 'abele-chat', title: 'Sample' }) +
    line({ k: 'future', value: 1 }) +
    line({ k: 'int', role: 'user', content: 'x'.repeat(1024 * 1024) }).repeat(60) +
    Array.from({ length: 180 }, (_, i) =>
      line({
        k: 'msg',
        role: 'user',
        id: String(i),
        parentId: i ? String(i - 1) : undefined,
        content: 'Row ' + i,
        timestamp: i + 1,
      })
    ).join('') +
    line({
      k: 'int',
      role: 'system',
      content: '[Conversation compacted] summary',
      chatMessageId: '179',
      timestamp: 181,
    })
  const disk = ranges(sample, original)
  const reads = [
    vi.spyOn(app.vault, 'read'),
    vi.spyOn(app.vault, 'cachedRead'),
    vi.spyOn(app.vault, 'process'),
    vi.spyOn(app.vault, 'readBinary'),
  ]
  AbeleConfig.getInstance().ai.providers = [
    {
      id: 'sample',
      name: 'Sample',
      baseUrl: 'https://example.invalid',
      apiKeyId: 'key',
      models: [
        {
          id: 'test',
          name: 'Test',
          contextWindow: 100000,
          maxTokens: 100,
          supportsReasoning: false,
        },
      ],
    },
  ]
  const registry = AgentRegistry.getInstance()
  registry.setDefault(registry.create({ name: 'Sample', providerId: 'sample', modelId: 'test' }).id)
  const chats = ChatService.getInstance()
  vi.spyOn(chats, 'getSystemPrompt').mockResolvedValue('')
  const session = new ChatSession(chats)
  const again = new ChatSession(chats)
  vi.spyOn(session['summarizer'], 'generateTitle').mockResolvedValue(undefined)
  const loop = vi.spyOn(AgentLoop.prototype, 'run').mockImplementation(async (opts) => {
    session['handleAgentEvent']({
      type: 'stream_event',
      event: { type: 'text_delta', delta: 'Answer' },
    } as never)
    await session.save()
    const reply = {
      role: 'assistant',
      content: [{ type: 'text', text: 'Answer' }],
      stopReason: 'stop',
      timestamp: 183,
    } as const
    session['handleAgentEvent']({ type: 'message_end', message: reply } as never)
    return { messages: [...opts.messages, reply as never] }
  })
  try {
    await session.load(file)
    expect(app.vault.append).not.toHaveBeenCalled()
    expect(await session.loadOlderPage()).toBeGreaterThan(0)
    await CommentService.getInstance().handleConversationRename(file, 'SampleChats/Previous.abchat')
    await session.prepareBackgroundBranch()
    await session.saveForRelease()
    expect(app.vault.append).not.toHaveBeenCalled()
    session.noteAgentSwitch(registry.create({ name: 'Other' }).id)
    vi.spyOn(skills, 'loadSkillContent').mockResolvedValue('Sample instructions')
    await session.injectSkill('sample', 'Continue')
    expect(loop).toHaveBeenCalledOnce()
    const sent = JSON.stringify(loop.mock.calls[0][0].messages)
    expect(sent).toContain('summary')
    expect(sent).toContain('Sample instructions')
    expect(sent).not.toContain('Row ')
    expect(sent.length).toBeLessThan(10000)
    session['handleAgentEvent']({
      type: 'tool_start',
      toolName: 'sample',
      toolCallId: 'test',
      args: {},
    })
    await session.save()
    session['handleAgentEvent']({
      type: 'tool_end',
      toolName: 'sample',
      toolCallId: 'test',
      result: { content: [{ type: 'text', text: 'Output' }] },
      isError: false,
    })
    await session.saveForRelease()
    session.destroy()
    await again.load(file)
    expect(again.messages.value.slice(-5, -3).map((m) => m.content)).toEqual([
      'Agent: Other',
      'Skill loaded: sample',
    ])
    expect(again.messages.value.slice(-3).map((m) => m.content)).toEqual([
      'Continue',
      'Answer',
      'Calling sample',
    ])
    expect(again.messages.value.at(-1)?.toolResult).toBe('Output')
    expect(disk.peak()).toBeLessThanOrEqual(256 * 1024)
    for (const spy of reads)
      expect(spy.mock.calls.filter(([f]) => f.path === file.path)).toHaveLength(0)
    expect(disk.bytes().subarray(0, 128).toString()).toContain('"k":"future"')
    expect(again.messages.value.filter((m) => m.content === 'Continue')).toHaveLength(1)
    const writes = vi.mocked(app.vault.append).mock.calls.length
    disk.bytes().subarray(-10).fill(32)
    again['appendChatMessage']({ role: 'user', id: 'blocked', timestamp: 185, content: 'Conflict' })
    await expect(again.saveForRelease()).rejects.toThrow()
    expect(app.vault.append).toHaveBeenCalledTimes(writes)
  } finally {
    session.destroy()
    again.destroy()
  }
}, 60000)

it.each([true, false])('keeps large migration readable on phone=%s', async (isPhone) => {
  const { app, file } = fixture()
  Object.assign(Platform, { isPhone })
  const original =
    '{"v":2,"k":"meta","type":"abele-chat"}\n' +
    '{"k":"msg","id":"a","role":"user","content":"Sample","timestamp":1}\n' +
    '{"k":"msg","id":"b","role":"assistant","content":"Reply","timestamp":2}\n'
  await app.vault.modify(file, original)
  file.stat.size = 5000000
  if (isPhone) ranges({ app, file, path: file.path }, original.padEnd(4999999) + '\n')
  const session = new ChatSession(ChatService.getInstance())
  const save = vi.spyOn(ChatStorage.getInstance(), 'saveChat')
  try {
    await session.load(file)
    if (isPhone) expect(save).not.toHaveBeenCalled()
    else expect(save).toHaveBeenCalledOnce()
    if (isPhone) expect(await app.vault.read(file)).toEqual(original)
    expect(session.messages.value[1].parentId).toBe('a')
  } finally {
    session.destroy()
  }
})

it.each([true, false])('plans a write of an aged large log on phone=%s', async (isPhone) => {
  const { app, file } = fixture()
  Object.assign(Platform, { isPhone })
  const original =
    '{"v":2,"k":"meta","type":"abele-chat"}\n' +
    JSON.stringify({ k: 'msg', id: 'a', role: 'user', content: 'a'.repeat(5_000_000) }) +
    '\n' +
    '{"k":"msg","id":"a","role":"user","content":"Sample","timestamp":1}\n'
  await app.vault.modify(file, original)
  file.stat.size = original.length
  const writer = new ChatLogWriter()
  const parsed = await ChatStorage.getInstance().loadChat(file)
  await writer.adoptCooperatively(parsed)
  const plan = await writer.planCooperatively({
    metadata: { ...parsed.metadata!, title: 'Updated' },
    messages: parsed.messages,
    internalMessages: parsed.internalMessages,
  })
  expect(plan.kind).toBe(isPhone ? 'append' : 'rewrite')
  expect(await app.vault.read(file)).toEqual(original)
})

it.each([true, false])(
  'bounds cold services and interrupted recovery on phone=%s',
  async (isPhone) => {
    const { app, file, path } = fixture()
    Object.assign(Platform, { isPhone })
    const large =
      '{"v":2,"k":"meta","type":"abele-chat"}\n' +
      '{"k":"msg","id":"a","role":"user","content":"' +
      'x'.repeat(60 * 1024 * 1024) +
      '","timestamp":1}\n'
    await app.vault.modify(file, large)
    Object.assign(app.workspace, { iterateAllLeaves: vi.fn() })
    const discussion = ChatStorage.commentsFolder() + '/sample.abchat'
    await app.vault.create(
      discussion,
      JSON.stringify({
        v: 2,
        k: 'meta',
        type: 'abele-chat',
        kind: 'comment',
        commentId: 'sample',
        commentLocation: discussion,
        anchor: { note: 'Sample.md' },
      }) + '\n'
    )
    const torn = await app.vault.create('SampleChats/Torn.abchat', '{"v":2')
    const copy = chatCopyPath(app, torn.path)
    await app.vault.adapter.mkdir(copy.slice(0, copy.lastIndexOf('/')))
    await app.vault.adapter.write(copy, torn.path + '\n' + large)
    app.saveLocalStorage('abele-agent-tabs', {
      tabs: [{ chatFilePath: torn.path }],
      activeIndex: 0,
    })
    const reads = vi.spyOn(app.vault, 'read')
    const cached = vi.spyOn(app.vault, 'cachedRead')
    const raw = vi.spyOn(app.vault.adapter, 'read')
    const binary = vi.spyOn(app.vault.adapter, 'readBinary')
    const chats = ChatService.getInstance()
    const comments = CommentService.getInstance()
    try {
      await AgentsService.getInstance().start()
      await ChatStorage.getInstance().refreshHistory()
      await chats.restoreTabs()
      await comments.handleRename('Sample.md', 'Moved.md')
      await followChatBindingRename('Sample.md', 'Moved.md')
      const sizes = [...reads.mock.calls, ...cached.mock.calls].map(([f]) => f.stat.size)
      expect(sizes.some((n) => n > 1024 * 1024)).toBe(!isPhone)
      expect(raw.mock.calls.some(([p]) => p === copy)).toBe(!isPhone)
      if (isPhone) {
        expect(raw.mock.calls.some(([p]) => p === path)).toBe(false)
        expect(binary.mock.calls.filter(([p]) => p === copy || p === path)).toEqual([])
        expect(await app.vault.adapter.exists(copy)).toBe(true)
      }
    } finally {
      comments.destroy()
    }
  },
  30000
)

it('retains a file wake until the large phone chat opens and its watch resumes', async () => {
  const { app, file, path } = fixture()
  AbeleConfig.getInstance().ai.enabled = true
  const chats = ChatService.getInstance()
  const open = vi.spyOn(chats, 'openChatFile').mockResolvedValue(undefined)
  vi.useFakeTimers()
  const stop = startVaultFileTriggers(app)
  try {
    const { id } = vaultFileTriggers().add(path, ['Sample/'])
    vaultFileTriggers().receive({ kind: 'modified', path: 'Sample/item.md' }, [])
    await vi.advanceTimersByTimeAsync(1200)
    expect(open).not.toHaveBeenCalled()
    vaultFileTriggers().pauseChat(path)
    const wake = vi.fn(async () => [])
    vi.spyOn(chats, 'getSessionByFile').mockReturnValue({
      currentChatFile: { value: file },
      wakeForFileTriggers: wake,
    } as unknown as ChatSession)
    vi.spyOn(chats, 'isBackgroundChatOpen').mockReturnValue(true)
    await vi.advanceTimersByTimeAsync(1500)
    expect(wake).not.toHaveBeenCalled()
    vaultFileTriggers().resume(path, id)
    await vi.advanceTimersByTimeAsync(2500)
    expect(wake).toHaveBeenCalledOnce()
  } finally {
    stop()
    vi.useRealTimers()
  }
})

it('lists a large phone chat without range support and preserves prior facts', async () => {
  const { file, path } = fixture()
  const storage = ChatStorage.getInstance()
  await storage.refreshEntry(file)
  expect(storage.getHistory()).toMatchObject([{ path, title: 'Large' }])
  Object.assign(storage.getHistory()[0], { title: 'Known', agentId: 'saved' })
  await storage.refreshHistory()
  expect(storage.getHistory()).toMatchObject([{ path, title: 'Known', agentId: 'saved' }])
})

it('projects complete tail records for history and attention across a large gap', async () => {
  const { file, path } = fixture()
  const head = '{"v":2,"k":"meta","type":"abele-chat","title":"Old"}\n'
  const question: LocalAttention['question'] = {
    id: 'ask',
    at: 10,
    status: 'waiting',
    currentIndex: 0,
    answers: [],
    questions: [{ question: 'Sample?', options: [] }],
  }
  let tail =
    '\n' +
    JSON.stringify({
      v: 2,
      k: 'meta',
      type: 'abele-chat',
      title: 'New',
      agentId: 'sample',
      attention: { question },
      touched: [{ path: 'Sample.md' }],
    }) +
    '\n'
  const read = vi.fn(async (offset: number, length: number) => {
    const text = offset === 0 ? head.padEnd(length, 'x') : tail.padStart(length, 'x')
    return new TextEncoder().encode(text)
  })
  const close = vi.fn(async () => {})
  vi.spyOn(BoundedVaultIo.prototype, 'openRead').mockImplementation(async () => ({
    size: file.stat.size,
    read,
    close,
    assertUnchanged: async () => {},
    stamp: { generation: 'sample', size: file.stat.size, mtime: file.stat.mtime },
  }))
  const storage = ChatStorage.getInstance()
  const agents = AgentsService.getInstance()
  await storage.refreshHistory()
  await agents.refresh()
  expect(storage.getHistory()).toMatchObject([
    { path, title: 'New', agentId: 'sample', notes: [{ path: 'Sample.md' }] },
  ])
  expect(agents.rows.value[0]?.reasons).toMatchObject([{ id: 'ask' }])
  expect(agents.badge.value.attention).toBe(1)
  tail = '\n{"k":"msg","id":"b","role":"assistant","content":"Sample"}\n'
  file.stat.mtime++
  await agents.updateFile(file)
  expect(agents.rows.value[0]).toMatchObject({ title: 'New', reasons: [{ id: 'ask' }] })

  tail =
    '\n' +
    JSON.stringify({
      v: 2,
      k: 'meta-delta',
      delta: {
        set: { title: 'Updated', attention: { set: { resolved: ['ask'] }, remove: ['question'] } },
        remove: [],
      },
    }) +
    '\n'
  file.stat.mtime++
  await storage.refreshEntry(file)
  await agents.updateFile(file)
  expect(agents.rows.value).toHaveLength(0)
  expect(storage.getHistory()).toMatchObject([{ path, title: 'Updated', agentId: 'sample' }])
  expect(read.mock.calls.every(([, length]) => length <= 1024 * 1024)).toBe(true)
  expect(close).toHaveBeenCalled()
})

it('still resolves a small marker alongside an unreadable large chat', async () => {
  const { app } = fixture()
  const storage = ChatStorage.getInstance()
  const path = ChatStorage.commentsFolder() + '/marker.abchat'
  await app.vault.create(
    path,
    JSON.stringify({
      v: 2,
      k: 'meta',
      type: 'abele-chat',
      kind: 'comment',
      commentId: 'marker',
      commentLocation: path,
      anchor: { note: 'Sample.md' },
    }) + '\n'
  )
  expect((await storage.findDiscussion('marker', true))?.path).toBe(path)
})

it('does not hydrate a closed delegated transcript for an automatic preview', async () => {
  const { app } = fixture()
  const storage = RunStorage.getInstance()
  const file = await app.vault.create(
    storage.runPath('sample'),
    JSON.stringify({ type: 'abele-run', runId: 'sample', status: 'done', branches: [] })
  )
  file.stat.size = 60000000
  const reads = vi.spyOn(app.vault, 'read')
  expect(await storage.load('sample', { passive: true })).toBeNull()
  expect(reads).not.toHaveBeenCalled()
  expect(await storage.load('sample')).toMatchObject({ runId: 'sample' })
})

it('keeps command output pending until the large phone discussion has an owner', async () => {
  const { app, path } = fixture()
  AbeleConfig.getInstance().ai.enabled = true
  Object.assign(app.workspace, { containerEl: document.body })
  vi.stubGlobal('indexedDB', new IDBFactory())
  const service = ChatService.getInstance()
  const open = vi.spyOn(service, 'openChatFile').mockResolvedValue(undefined)
  const stop = startVaultBackgroundCommands(app)
  const comments = CommentService.getInstance()
  try {
    const tasks = vaultBackgroundCommands()
    await tasks.registerHttp(
      'task',
      'owner',
      { wake: 'output' },
      { path, node: '', nodeIdentity: '', stream: '', scriptTool: 'sample' }
    )
    await tasks.ingest('task', 0, 2, [
      { kind: 'stdout', text: 'Sample' },
      { kind: 'exit', code: 0 },
    ])
    await vi.waitFor(async () => expect((await tasks.commands())[0].wakePaused).toBe(true), {
      timeout: 3000,
    })
    expect(open).not.toHaveBeenCalled()
    expect((await tasks.commands())[0].hasPending).toBe(true)
    const wake = vi.fn(async () => true)
    vi.spyOn(comments, 'getSessionByFile').mockReturnValue({
      delegationParentId: 'owner',
      prepareBackgroundBranch: async () => {},
      ownsBackgroundBranch: () => true,
      getToolMode: () => 'auto',
      wakeForBackgroundTasks: wake,
    } as unknown as ChatSession)
    vi.spyOn(service, 'isBackgroundChatOpen').mockReturnValue(true)
    await tasks.resume('owner')
    await vi.waitFor(async () => expect((await tasks.commands())[0].hasPending).toBe(false), {
      timeout: 3500,
    })
    expect(wake).toHaveBeenCalledOnce()
  } finally {
    stop()
    comments.destroy()
    vi.unstubAllGlobals()
  }
}, 8000)

it('refuses the whole-file binary fallback below the vault reader fallback ceiling', async () => {
  const { app, file, path } = fixture()
  await app.vault.modify(file, 'x'.repeat(6 * 1024 * 1024))
  const binary = vi.spyOn(app.vault.adapter, 'readBinary')
  const storage = ChatStorage.getInstance()
  await storage.refreshHistory()
  expect(storage.getHistory()).toMatchObject([{ path, title: 'Large' }])
  expect(binary.mock.calls.some(([target]) => target === path)).toBe(false)
})

it('keeps the anchor navigable without reading a large phone parent', async () => {
  const { app, path } = fixture()
  const { discussionAnchor } = await import('@/ai/discussionAnchor')
  const cached = vi.spyOn(app.vault, 'cachedRead')
  const session = {
    anchor: { value: { note: path, message: 'sample', quote: 'Passage' } },
  } as unknown as ChatSession
  const view = await discussionAnchor(session)
  expect(cached).not.toHaveBeenCalled()
  expect(view?.source.open).toBeTypeOf('function')
  expect(view?.source.missing).toBeUndefined()
  Object.assign(Platform, { isPhone: false })
  await discussionAnchor(session)
  // Desktop reads the anchor and the root of its lineage.
  expect(cached.mock.calls.map(([file]) => file.path)).toEqual([path, path])
})

function previewFixture(metadata: object, end: object) {
  const sample = fixture()
  const record = (data: object) =>
    JSON.stringify({ v: 2, k: 'meta', type: 'abele-chat', ...data }) + '\n'
  const tail = '\n' + JSON.stringify(end) + '\n'
  vi.spyOn(BoundedVaultIo.prototype, 'openRead').mockImplementation(async () => ({
    size: sample.file.stat.size,
    read: async (offset, length) =>
      new TextEncoder().encode(
        offset === 0 ? record(metadata).padEnd(length, 'x') : tail.padStart(length, 'x')
      ),
    assertUnchanged: async () => {},
    close: async () => {},
  }))
  return sample
}

it('counts a waiting question in the compacted phone header with only messages at the end', async () => {
  const question: LocalAttention['question'] = {
    id: 'ask',
    at: 10,
    status: 'waiting',
    currentIndex: 0,
    answers: [],
    questions: [{ question: 'Sample?', options: [] }],
  }
  previewFixture(
    { attention: { question } },
    { k: 'msg', role: 'assistant', id: 'reply', content: 'Sample' }
  )
  const agents = AgentsService.getInstance()
  await agents.refresh()
  expect(agents.badge.value.attention).toBe(1)
  expect(agents.rows.value[0].reasons).toMatchObject([{ id: 'ask' }])
})

it('refuses a large nested phone run before trashing any delegated transcript', async () => {
  const { app } = fixture()
  const runs = RunStorage.getInstance()
  const parent = await app.vault.create(
    runs.runPath('outer'),
    JSON.stringify({
      type: 'abele-run',
      runId: 'outer',
      status: 'done',
      branches: [{ messages: [{ subAgentRun: { runId: 'inner' } }] }],
    })
  )
  const child = await app.vault.create(runs.runPath('inner'), '{}')
  child.stat.size = 60000000
  const trash = vi.spyOn(app.fileManager, 'trashFile')
  await expect(runs.deleteRuns(['outer'])).rejects.toThrow()
  expect(trash).not.toHaveBeenCalled()
  expect(app.vault.getFileByPath(parent.path)).toBe(parent)
  expect(app.vault.getFileByPath(child.path)).toBe(child)
})

it('keeps a renamed phone note link when the preview still names its old path', async () => {
  const { file } = previewFixture(
    {},
    { v: 2, k: 'meta', type: 'abele-chat', touched: [{ path: 'Before.md', at: '2030-01-01' }] }
  )
  const storage = ChatStorage.getInstance()
  vi.spyOn(AbeleConfig.getInstance(), 'saveChatIndex').mockResolvedValue(undefined)
  await storage.refreshHistory()
  await storage.handleNoteRename('Before.md', 'After.md')
  expect(storage.getHistory()[0].notes?.[0].path).toBe('After.md')
  await storage.refreshEntry(file)
  await storage.refreshHistory()
  expect(storage.getHistory()[0].notes?.[0].path).toBe('After.md')
})

it('uses preview folder membership on a cold phone reload', async () => {
  const { path } = previewFixture(
    { treeFolderId: 'sample-folder' },
    { k: 'msg', role: 'user', id: 'a', content: 'Sample' }
  )
  const folders = ChatService.getInstance().folders
  await folders.reload()
  expect(folders.membershipOf(path)).toBe('sample-folder')
})

function checkedWrites({ app, file }: ReturnType<typeof fixture>, late: boolean) {
  let pendingSize = 0
  const notify = () => {
    file.stat.size = pendingSize
    file.stat.mtime++
    app.emit('vault', 'modify', file)
  }
  const process = app.vault.process.bind(app.vault)
  vi.spyOn(app.vault, 'process').mockImplementation(async (target, edit) => {
    if (late && pendingSize && pendingSize !== file.stat.size) notify()
    const written = await process(target, edit)
    pendingSize = Buffer.byteLength(written)
    if (!late) {
      notify()
      notify()
    }
    return written
  })
  return { notify }
}
const padding = (JSON.stringify({ k: 'future', value: 'p'.repeat(1024 * 1024) }) + '\n').repeat(17)
const header = '{"v":2,"k":"meta","type":"abele-chat"}\n'
const row = '{"k":"msg","role":"user","id":"one","content":"Sample","timestamp":1}\n'
it.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true],
])(
  'saves every change to an opened large phone chat across reopen (late stat %s, paged %s)',
  async (late, paged) => {
    const { app, file } = fixture()
    const original =
      header +
      (paged ? padding : '') +
      JSON.stringify({
        k: 'msg',
        id: 'first',
        role: 'user',
        content: 'a'.repeat(5000000),
        timestamp: 1,
      }) +
      '\n'
    await app.vault.modify(file, original)
    file.stat.size = original.length
    const chats = ChatService.getInstance()
    const session = new ChatSession(chats)
    const reopened = new ChatSession(chats)
    const sample = { app, file, path: file.path }
    const { notify } = paged ? ranges(sample, original, late) : checkedWrites(sample, late)
    try {
      await session.load(file)
      expect(session.phoneHistoryPaged).toBe(paged)
      const append = async (message: import('@/ai/types').ChatMessage) => {
        session['appendChatMessage'](message)
        session['updateVisibleMessages']()
        await session.save()
      }
      await append({ role: 'user', id: 'send', content: 'Another question', timestamp: 2 })
      if (late) notify()
      const read = vi.spyOn(app.vault, 'read')
      await append({ role: 'assistant', id: 'reply', content: 'Partial answer', timestamp: 3 })
      if (paged)
        expect(read.mock.calls.filter(([target]) => target.path === file.path)).toHaveLength(0)
      else expect(read.mock.calls.filter(([target]) => target.path === file.path)).toHaveLength(1)
      session['updateChatMessage'](
        (m) => m.id === 'reply',
        (m) => ({ ...m, content: 'Finished answer' })
      )
      await session.save()
      if (late) notify()
      await append({
        role: 'tool-call',
        id: 'call',
        content: '',
        timestamp: 4,
        toolName: 'node_read',
        toolCallId: 'sample-result',
        toolStatus: 'approved',
      })
      session['updateChatMessage'](
        (m) => m.id === 'call',
        (m) => ({ ...m, toolResult: 'Sample output' })
      )
      await session.save()
      if (paged)
        expect(read.mock.calls.filter(([target]) => target.path === file.path)).toHaveLength(0)
      else expect(read.mock.calls.filter(([target]) => target.path === file.path)).toHaveLength(4)
      const saved = await app.vault.read(file)
      expect.soft(saved.includes('Finished answer')).toBe(true)
      expect.soft(saved.includes('Sample output')).toBe(true)
      session.destroy()
      await reopened.load(file)
      expect(reopened.messages.value.slice(-3).map((m) => m.id)).toEqual(['send', 'reply', 'call'])
      expect(reopened.messages.value.at(-2)?.content).toBe('Finished answer')
      expect(reopened.messages.value.at(-1)?.toolResult).toBe('Sample output')
    } finally {
      session.destroy()
      reopened.destroy()
    }
  },
  60000
)

it('saves a manual title change from the open phone session', async () => {
  const { app, file } = fixture()
  ranges(
    { app, file, path: file.path },
    header +
      padding +
      JSON.stringify({ k: 'msg', id: 'one', role: 'user', content: 'x'.repeat(5000000) }) +
      '\n'
  )
  AbeleConfig.getInstance().ai.chatFolder = 'SampleChats/{{name}}'
  const session = new ChatSession(ChatService.getInstance())
  try {
    await session.load(file)
    await session.renameChat('Updated')
    expect(file.path).toBe('SampleChats/Updated.abchat')
    expect(await app.vault.read(file)).toContain('Updated')
  } finally {
    session.destroy()
  }
})

it('discards the phone checkpoint after sync rolls back a confirmed append', async () => {
  const { app, file } = fixture()
  const original =
    '{"v":2,"k":"meta","type":"abele-chat"}\n' +
    JSON.stringify({ k: 'msg', role: 'user', id: 'first', content: 'x'.repeat(80000) }) +
    '\n'
  await app.vault.modify(file, original)
  file.stat.size = original.length
  const storage = ChatStorage.getInstance()
  const parsed = await storage.loadChat(file)
  const writer = new ChatLogWriter()
  writer.adopt(parsed)
  const snapshot = {
    metadata: parsed.metadata!,
    messages: [
      ...parsed.messages,
      { id: 'removed', role: 'user' as const, content: 'Removed', timestamp: 2 },
    ],
    internalMessages: [] as typeof parsed.internalMessages,
  }
  const read = app.vault.read.bind(app.vault)
  vi.spyOn(app.vault, 'read').mockImplementation(async (target) => {
    const text = await read(target)
    if (target.path === file.path && text.includes('Removed')) {
      app.emit('vault', 'modify', file)
      await app.vault.modify(file, original)
      file.stat.mtime++
      app.emit('vault', 'modify', file)
    }
    return text
  })
  await storage.saveChat(snapshot, writer.plan(snapshot), file)
  expect(await read(file)).toEqual(original)
  expect(storage['appendCheckpoints'].get(file)).toBeUndefined()
})

it('asks before loading legacy arrays and never moves a file on cancellation', async () => {
  const sample = fixture()
  const { file, app } = sample
  const original = JSON.stringify({
    metadata: { type: 'abele-chat' },
    attachments: [],
    messages: [{ id: 'one', role: 'user', content: 'Sample' }],
    internalMessages: [{ role: 'user', content: 'x'.repeat(17000000) }],
  })
  await app.vault.modify(file, original)
  ranges(sample, original)
  const session = new ChatSession(ChatService.getInstance())
  try {
    const ask = vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(false)
    AbeleConfig.getInstance().ai.chatFolder = 'SampleChats/{{name}}'
    await session.load(file)
    expect(ask).not.toHaveBeenCalled()
    expect(session.messages.value[0].content).toBe('Sample')
    await expect(session.ensureCompleteHistory()).rejects.toThrow()
    expect(ask).toHaveBeenCalledOnce()
    expect(file.path).toBe(sample.path)
    ask.mockResolvedValue(true)
    await session.ensureCompleteHistory()
    expect(session.messages.value[0].content).toBe('Sample')
    expect(await app.vault.read(file)).toEqual(original)
    await session.saveForRelease()
    expect(session.historyIsPaged).toBe(false)
    expect(app.vault.append).not.toHaveBeenCalled()
  } finally {
    session.destroy()
  }
})

it('refuses full phone export before saving or reading the log', async () => {
  const sample = fixture()
  const { file, app } = sample
  ranges(
    sample,
    header +
      padding +
      JSON.stringify({ k: 'msg', role: 'user', id: 'one', content: 'x'.repeat(5000000) }) +
      '\n'
  )
  const session = new ChatSession(ChatService.getInstance())
  try {
    await session.load(file)
    const read = vi.spyOn(app.vault, 'read')
    const ask = vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(false)
    await expect(copyFullChatLog(session, { writeText: vi.fn() })).rejects.toThrow()
    expect(ask).toHaveBeenCalledOnce()
    expect(read).not.toHaveBeenCalled()
    expect(app.vault.append).not.toHaveBeenCalled()
  } finally {
    session.destroy()
  }
})

it('takes the append fence from the opening scan and never replays an unacknowledged write', async () => {
  const sample = fixture()
  const { file, app } = sample
  const disk = ranges(
    sample,
    header +
      padding +
      JSON.stringify({ k: 'msg', role: 'user', id: 'one', content: 'x'.repeat(5000000) }) +
      '\n'
  )
  const session = new ChatSession(ChatService.getInstance())
  try {
    // Isolate the open from independent background attention previews.
    const pages = await ChatStorage.getInstance().openDisplayPages(file)
    expect.soft(disk.total()).toBe(file.stat.size)
    await session.load(file, undefined, pages)
    const append = vi.mocked(app.vault.append).getMockImplementation()!
    vi.mocked(app.vault.append).mockImplementationOnce(async (target, data) => {
      await append(target, data)
      throw Error('Missing acknowledgement')
    })
    session['appendChatMessage']({ role: 'user', id: 'second', timestamp: 2, content: 'Next' })
    await expect(session.saveForRelease()).rejects.toThrow()
    await expect(session.saveForRelease()).rejects.toThrow()
    expect(app.vault.append).toHaveBeenCalledOnce()
    expect(disk.bytes().subarray(-500).toString()).toContain('Next')
  } finally {
    session.destroy()
  }
})

it.each([false, true])(
  'searches cached public pages without scanning the phone log and obtains context before appending (late stat %s)',
  async (late) => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    const sample = fixture()
    const { file } = sample
    const messages = Array.from({ length: 1001 }, (_, i) => ({
      id: String(i),
      parentId: i ? String(i - 1) : undefined,
      role: 'user' as const,
      content: 'Row ' + i,
      timestamp: i,
    }))
    const metadata = {
      type: 'abele-chat' as const,
      providerId: 'sample',
      modelId: 'test',
      title: 'Sample',
      created: '2000-01-01',
      activeLeafId: '1000',
    }
    const line = (row: object) => JSON.stringify(row) + '\n'
    const original =
      line({ v: 2, k: 'meta', ...metadata }) +
      padding +
      messages.map((m) => line({ k: 'msg', ...m })).join('') +
      line({ k: 'int', role: 'user', content: 'x'.repeat(5000000) }) +
      line({
        k: 'int',
        role: 'system',
        chatMessageId: '999',
        content: '[Conversation compacted] Summary',
      })
    const disk = ranges(sample, original, late)
    const storage = ChatStorage.getInstance()
    const session = new ChatSession(ChatService.getInstance())
    try {
      await storage['cachePages'](file, { metadata, messages, internalMessages: [] })
      const pages = await storage.recentPages(file)
      expect(disk.total()).toBe(0)
      await session.load(file, undefined, pages)
      await session.prepareHistorySearch()
      expect(session.messages.value).toHaveLength(1001)
      await session.prepareBackgroundBranch()
      expect(session['getMessagesForModel']()[0]?.content).toContain('Summary')
      session['appendChatMessage']({ role: 'user', id: 'next', timestamp: 1002, content: 'Next' })
      await session.saveForRelease()
      if (late) {
        disk.notify()
        // Finish the head/tail attention preview triggered by the modify event
        // before measuring the independent reopen.
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      const total = disk.total()
      const next = await storage.recentPages(file)
      expect(disk.total()).toBe(total)
      expect(next?.phone?.prepare).toBeDefined()
      expect(next?.snapshot.messages.at(-1)?.id).toBe('next')
    } finally {
      session.destroy()
      vi.unstubAllGlobals()
    }
  }
)

it('opens exactly 16 MiB normally while passive inventory remains deferred', async () => {
  const sample = fixture()
  const log = header + row
  sample.file.stat.size = 16 * 1024 * 1024
  await sample.app.vault.modify(sample.file, log.padEnd(16 * 1024 * 1024 - 1) + '\n')
  const session = new ChatSession(ChatService.getInstance())
  try {
    expect(ChatStorage.getInstance().deferInventory(sample.file)).toBe(true)
    await session.load(sample.file)
    expect(session.historyIsPaged).toBe(false)
    expect(session.messages.value[0].content).toBe('Sample')
  } finally {
    session.destroy()
  }
})

it.each(['replacement', 'queue', 'identity', 'delete', 'confirm', 'metadata', 'rename'])(
  'protects paged %s',
  async (mode) => {
    const sample = fixture()
    const { file, app } = sample
    const log =
      header +
      row +
      padding +
      (mode === 'metadata' ? '{"v":2,"k":"meta-extension","value":1}\n' : '')
    await app.vault.modify(file, log)
    const disk = ranges(sample, log)
    const ask = vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(true)
    const session = new ChatSession(ChatService.getInstance())
    try {
      await session.load(file)
      const read = vi.spyOn(app.vault, 'read')
      if (mode === 'replacement') {
        disk.bytes()[log.indexOf('Sample')] = 65
        session['appendChatMessage']({ role: 'user', id: 'next', content: 'Next', timestamp: 2 })
        await expect(session.saveForRelease()).rejects.toThrow()
        expect(app.vault.append).not.toHaveBeenCalled()
      } else if (mode === 'identity') {
        expect(await session.ensureDelegationParentId()).toBeTruthy()
        expect(app.vault.append).toHaveBeenCalledOnce()
      } else if (mode === 'delete') {
        await ChatStorage.getInstance().deleteChat(file.path, file)
        expect(app.vault.getFileByPath(sample.path)).toBeNull()
      } else if (mode === 'confirm') {
        session['appendChatMessage']({ role: 'user', id: 'next', content: 'Next', timestamp: 2 })
        await session.saveForRelease()
        await session.ensureCompleteHistory()
        expect(ask).toHaveBeenCalledOnce()
        expect(session.historyIsPaged).toBe(false)
        expect(session['allChatMessages'].map((m) => m.id)).toEqual(['one', 'next'])
        return
      } else if (mode === 'queue') {
        session.isStreaming.value = true
        const append = vi.mocked(app.vault.append).getMockImplementation()!
        let follow: Promise<void>
        vi.mocked(app.vault.append).mockImplementationOnce(async (f, data) => {
          follow = session.sendMessage('Waiting')
          void follow.catch(() => {})
          await append(f, data)
        })
        session['appendChatMessage']({
          role: 'assistant',
          id: 'next',
          content: 'Next',
          timestamp: 2,
        })
        await session.save()
        await follow!
        await session.saveForRelease()
        expect(session.queuedMessages.value[0].content).toBe('Waiting')
      } else if (mode === 'rename') {
        AbeleConfig.getInstance().ai.chatFolder = 'SampleChats/{{name}}'
        app.emit('vault', 'modify', file)
        await expect(session.renameChat('Moved')).rejects.toThrow()
        expect(file.path).toBe(sample.path)
      } else expect(session.messages.value[0].content).toBe('Sample')
      expect(ask).not.toHaveBeenCalled()
      expect(read.mock.calls.filter(([target]) => target === file)).toHaveLength(0)
    } finally {
      session.destroy()
    }
  },
  30000
)

it('keeps pages already read when an archive search is cancelled', async () => {
  const sample = fixture()
  const rows = Array.from(
    { length: 400 },
    (_, i) =>
      JSON.stringify({
        k: 'msg',
        role: 'user',
        content: 'x'.repeat(49000),
        id: String(i),
        parentId: i ? String(i - 1) : undefined,
      }) + '\n'
  )
  ranges(sample, header + rows.join(''))
  vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(false)
  const session = new ChatSession(ChatService.getInstance())
  try {
    await session.load(sample.file)
    await expect(session.prepareHistorySearch()).rejects.toThrow()
    expect(session.messages.value).toHaveLength(240)
    expect(session.messages.value[0].id).toBe('160')
    expect(session.archivedMessageCount.value).toBe(160)
    expect(await session.loadOlderPage()).toBe(80)
    expect(await session.loadOlderPage()).toBe(80)
    expect(session.messages.value[0].id).toBe('0')
    expect(dialogs.confirmDialog).toHaveBeenCalledOnce()
  } finally {
    session.destroy()
  }
})

it.each([false, true])(
  'matches the ordinary model before and after scrolling (cached %s)',
  async (cached) => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    const sample = fixture()
    const { file, app } = sample
    const line = (o: object) => JSON.stringify(o) + '\n'
    const metadata = {
      type: 'abele-chat' as const,
      providerId: 'sample',
      modelId: 'test',
      title: 'Sample',
      created: '2000-01-01',
      activeLeafId: '1200',
    }
    const messages = Array.from({ length: 1201 }, (_, i) => ({
      id: String(i),
      parentId: i ? String(i - 1) : undefined,
      role: i === 0 ? 'user' : [2, 3, 1200].includes(i) ? 'tool-call' : 'assistant',
      timestamp: i,
      content: i === 1 ? '[[Sample]]' : 'Row ' + i,
      ...(i === 1
        ? {
            revisions: [{ at: 5 }],
            decorationOperations: [
              {
                publishedContent: '[[Sample]]',
                targetPath: 'Example.md',
                patch: { range: { start: 0 }, before: 'Sample', after: '[[Sample]]' },
              },
            ],
          }
        : {}),
      ...(i === 2
        ? { toolCallId: 'earlier', toolName: 'chat_letter', chatLetter: { reply: 'Earlier reply' } }
        : {}),
      ...(i === 3
        ? { toolCallId: 'missing', toolName: 'sample', toolExecution: 'interrupted' }
        : {}),
      ...(i === 1200
        ? { toolCallId: 'letter', toolName: 'chat_letter', chatLetter: { reply: 'Answer' } }
        : {}),
    }))
    const log =
      line({ v: 2, k: 'meta', ...metadata }) +
      padding +
      messages.map((m) => line({ k: 'msg', ...m })).join('') +
      line({ k: 'int', role: 'user', chatMessageId: '0', content: 'Old' }) +
      line({
        k: 'int',
        role: 'system',
        chatMessageId: '1198',
        content: '[Conversation compacted] Summary',
      }) +
      line({
        k: 'int',
        role: 'assistant',
        chatMessageId: '1199',
        content: ['earlier', 'letter', 'missing'].map((id) => ({
          type: 'toolCall',
          id,
          name: 'chat_letter',
          arguments: {},
        })),
      })
    await app.vault.modify(file, log)
    const storage = ChatStorage.getInstance()
    const ordinary = new ChatSession(ChatService.getInstance())
    const session = new ChatSession(ChatService.getInstance())
    try {
      const full = await storage.loadChat(file)
      await ordinary['restoreLoadedChat'](file, full, { readOnly: true })
      const expected = ordinary['getMessagesForModel']()
      for (const term of ['Owner-reviewed', 'Example.md', 'Answer', 'Earlier reply', 'interrupted'])
        expect(JSON.stringify(expected)).toContain(term)
      ranges(sample, log)
      if (cached)
        await storage['cachePages'](file, {
          metadata,
          messages: full.messages,
          internalMessages: [],
        })
      await session.load(file)
      await session.prepareBackgroundBranch()
      expect.soft(session['userMessageCount']).toBe(1)
      expect.soft(session['getMessagesForModel']()).toEqual(expected)
      await session.prepareHistorySearch()
      expect(session['getMessagesForModel']()).toEqual(expected)
    } finally {
      ordinary.destroy()
      session.destroy()
      vi.unstubAllGlobals()
    }
  },
  30000
)

it('reads identity and metadata deltas without loading history for selection links', async () => {
  const sample = fixture()
  const log =
    header +
    row +
    padding +
    '{"v":2,"k":"meta-delta","delta":{"set":{"title":"Updated","chatId":"sample-id"},"remove":[]}}\n'
  ranges(sample, log)
  const storage = ChatStorage.getInstance()
  const read = vi.spyOn(sample.app.vault, 'read')
  const pages = await storage.recentPages(sample.file)
  expect.soft(pages?.snapshot.metadata.title).toBe('Updated')
  expect(await storage.selectionIdentityIndex()).toEqual([
    { path: sample.path, chatId: 'sample-id' },
  ])
  expect(read).not.toHaveBeenCalled()
})

it('asks before reading a large recovery copy beside a small torn main file', async () => {
  const sample = fixture()
  const { app, file, path } = sample
  file.stat.size = 4
  const copy = chatCopyPath(app, path)
  await app.vault.adapter.mkdir(copy.slice(0, copy.lastIndexOf('/')))
  await app.vault.adapter.write(copy, path + '\n' + header + row + padding)
  const ask = vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(false)
  const read = vi.spyOn(app.vault.adapter, 'read')
  await expect(ChatStorage.getInstance().openDisplayPages(file)).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(ask).toHaveBeenCalledOnce()
  expect(read.mock.calls.some(([target]) => target === copy)).toBe(false)
})

it('holds the adapter gate over comparison, append and verification', async () => {
  const sample = fixture()
  const { app, file } = sample
  ranges(sample, header + row + padding)
  const session = new ChatSession(ChatService.getInstance())
  try {
    await session.load(file)
    const gate = adapterPathGate(app.vault.adapter)
    const open = vi.mocked(BoundedVaultIo.prototype.openRead)
    const real = open.getMockImplementation()!
    const states: boolean[] = []
    open.mockImplementation(async (...args) => {
      states.push(gate.snapshot().active.length === 1)
      return real(...args)
    })
    const append = vi.mocked(app.vault.append).getMockImplementation()!
    vi.mocked(app.vault.append).mockImplementationOnce(async (f, data) => {
      states.push(gate.snapshot().active.length === 1)
      await append(f, data)
    })
    session['appendChatMessage']({ role: 'user', id: 'next', content: 'Next', timestamp: 2 })
    await session.saveForRelease()
    expect(states.slice(0, 3)).toEqual([true, true, true])
    expect(gate.snapshot().active).toHaveLength(0)
  } finally {
    session.destroy()
  }
})

it('does not duplicate later private input when recovering an earlier letter before full load', async () => {
  const sample = fixture()
  const { file, app } = sample
  const line = (o: object) => JSON.stringify(o) + '\n'
  const original =
    header +
    padding +
    row +
    line({
      k: 'msg',
      role: 'tool-call',
      id: 'two',
      parentId: 'one',
      toolCallId: 'letter',
      content: '',
      timestamp: 2,
      chatLetter: { reply: 'Answer' },
    }) +
    line({ k: 'msg', role: 'user', id: 'three', parentId: 'two', content: 'Later', timestamp: 3 }) +
    line({
      k: 'int',
      role: 'assistant',
      chatMessageId: 'two',
      content: [{ type: 'toolCall', name: 'chat_letter', id: 'letter', arguments: {} }],
    }) +
    line({ k: 'int', role: 'user', content: 'Later', chatMessageId: 'three', timestamp: 3 })
  await app.vault.modify(file, original)
  ranges(sample, original)
  vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(true)
  const session = new ChatSession(ChatService.getInstance())
  try {
    await session.load(file)
    await session.saveForRelease()
    await session.ensureCompleteHistory()
    expect(session['getMessagesForModel']().map((m) => m.role)).toEqual([
      'assistant',
      'toolResult',
      'user',
    ])
  } finally {
    session.destroy()
  }
}, 30000)

it('recognizes archived background anchors and HTTP provenance on a linear chat', async () => {
  const sample = fixture()
  const log =
    header +
    padding +
    Array.from(
      { length: 120 },
      (_, i) =>
        JSON.stringify({
          k: 'msg',
          role: i === 1 ? 'tool-call' : 'assistant',
          id: String(i),
          parentId: i ? String(i - 1) : undefined,
          content: 'Row',
          timestamp: i,
          ...(i === 1
            ? {
                toolName: 'fetch',
                toolCallId: 'request',
                toolParams: { url: 'https://example.invalid/' },
              }
            : {}),
        }) + '\n'
    ).join('')
  ranges(sample, log)
  const session = new ChatSession(ChatService.getInstance())
  try {
    await session.load(sample.file)
    await session.prepareBackgroundBranch()
    expect.soft(session.ownsBackgroundBranch('0')).toBe(true)
    expect.soft(session.hasBackgroundRequestUrl('request', 'https://example.invalid/')).toBe(true)
    expect(session.ownsBackgroundBranch('unknown')).toBe(false)
    expect(session.hasBackgroundRequestUrl('request', 'https://other.invalid/')).toBe(false)
  } finally {
    session.destroy()
  }
})

interface TestAgent {
  resolveModel(): object
  runAgentLoop(auto: boolean, started: () => Promise<void>): Promise<void>
  afterTurn(): Promise<void>
}

async function reviewFixture(cached = false, oversized = false, listener = false) {
  vi.stubGlobal('indexedDB', new IDBFactory())
  const sample = fixture()
  const { app, file } = sample
  const line = (record: object) => JSON.stringify(record) + '\n'
  const metadata = {
    type: 'abele-chat' as const,
    providerId: 'sample',
    modelId: 'test',
    title: 'Sample',
    created: '2000-01-01',
    activeLeafId: '1000',
  }
  const messages = Array.from({ length: 1001 }, (_, i) => ({
    id: i === 2 ? 'background-wake-sample' : String(i),
    parentId: i === 3 ? 'background-wake-sample' : i ? String(i - 1) : undefined,
    role:
      i === 1 || i === 2 || (!listener && i === 999) ? ('user' as const) : ('assistant' as const),
    timestamp: i + 1,
    content: i === 1 ? 'Unsent draft' : 'Value ' + i,
    ...(i === 1 ? { draft: true } : {}),
    ...(i === 2
      ? {
          sessionMark: {
            kind: 'notice' as const,
            text: 'Wake',
            taskWake: { sequences: [1], ...(listener ? { external: true, started: true } : {}) },
          },
        }
      : {}),
  }))
  const original =
    line({ v: 2, k: 'meta', ...metadata }) +
    padding +
    messages.map((m) => line({ k: 'msg', ...m })).join('') +
    line({
      k: 'int',
      role: 'user',
      chatMessageId: 'background-wake-sample',
      content: 'Wake',
      timestamp: 3,
    }) +
    line({
      k: 'int',
      role: 'system',
      chatMessageId: '998',
      content: '[Conversation compacted] Summary',
      timestamp: 999,
    }) +
    line({ k: 'int', role: 'user', chatMessageId: '999', content: 'Value 999', timestamp: 1000 }) +
    (oversized ? line({ k: 'int', role: 'user', content: 'x'.repeat(1024 * 1024) }).repeat(13) : '')
  await app.vault.modify(file, original)
  const disk = ranges(sample, original)
  if (cached)
    await ChatStorage.getInstance()['cachePages'](file, {
      metadata,
      messages,
      internalMessages: [],
    })
  const ask = vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(false)
  const session = new ChatSession(ChatService.getInstance())
  const replace = async (from: string, to: string) => {
    const bytes = disk.bytes()
    const at = bytes.indexOf(from)
    expect(at).toBeGreaterThan(0)
    expect(from.length).toBe(to.length)
    bytes.write(to, at)
    await app.vault.modify(file, bytes.toString())
  }
  return { ...sample, session, original, disk, ask, replace }
}
it.each([false, true])(
  'preserves same-stamp disk edits during full load (cached %s)',
  async (cached) => {
    const { session, file, app, ask, replace } = await reviewFixture(cached)
    try {
      if (cached) await replace('Value 1000', 'Other 1000')
      await session.load(file)
      if (!cached) await replace('Value 1000', 'Other 1000')
      ask.mockResolvedValue(true)
      await session.ensureCompleteHistory()
      await session.saveForRelease()
      expect(session.findMessage('1000')?.content).toBe('Other 1000')
      expect(parseChat(await app.vault.read(file)).messages.at(-1)?.content).toBe('Other 1000')
    } finally {
      session.destroy()
      vi.unstubAllGlobals()
    }
  },
  30000
)

it('keeps a simultaneous archived draft edit on the conflict path', async () => {
  const { session, file, app, ask, replace } = await reviewFixture(true)
  try {
    await session.load(file)
    await session.prepareHistorySearch()
    session.updateDraftContent('1', 'Local')
    await replace('Unsent draft', 'Remote draft')
    ask.mockResolvedValue(true)
    await expect(session.ensureCompleteHistory()).rejects.toThrow('changed elsewhere')
    await expect(session.prepareBackgroundBranch()).rejects.toThrow('changed elsewhere')
    await expect(session.saveForRelease()).rejects.toThrow('unsaved changes')
    expect(session.findMessage('1')?.content).toBe('Local')
    expect(parseChat(await app.vault.read(file)).messages[1].content).toBe('Remote draft')
  } finally {
    session.destroy()
    vi.unstubAllGlobals()
  }
}, 30000)

it.each([false, true])(
  'saves an archived draft once and excludes it from summary (cached %s)',
  async (cached) => {
    const { session, file, app } = await reviewFixture(cached)
    try {
      await session.load(file)
      await session.prepareBackgroundBranch()
      expect
        .soft(conversationLines(session.summaryMessages()).some((m) => m.text === 'Unsent draft'))
        .toBe(false)
      await session.prepareHistorySearch()
      session.updateDraftContent('1', 'Edited')
      await session.saveForRelease()
      await session.saveForRelease()
      const log = await app.vault.read(file)
      expect.soft(parseChat(log).messages[1].content).toBe('Edited')
      expect(log.split('Edited')).toHaveLength(2)
    } finally {
      session.destroy()
      vi.unstubAllGlobals()
    }
  },
  30000
)

it('retries an archived wake without reparenting it or repeating private input', async () => {
  const { session, file, app } = await reviewFixture()
  try {
    await session.load(file)
    vi.spyOn(session, 'delegationParentId', 'get').mockReturnValue('owner')
    vi.spyOn(session as unknown as TestAgent, 'afterTurn').mockResolvedValue(undefined)
    vi.spyOn(session as unknown as TestAgent, 'resolveModel').mockReturnValue({})
    vi.spyOn(session as unknown as TestAgent, 'runAgentLoop').mockImplementation(
      async (_auto, started) => {
        await started()
      }
    )
    expect(
      await session.wakeForBackgroundTasks('owner', { id: 'sample', sequences: [1] }, () => true)
    ).toBe(true)
    const parsed = parseChat(await app.vault.read(file))
    expect(parsed.messages[2].parentId).toBe('1')
    expect(parsed.messages[2].sessionMark?.taskWake?.started).toBe(true)
    expect(
      parsed.internalMessages.filter((m) => m.chatMessageId === 'background-wake-sample')
    ).toHaveLength(1)
  } finally {
    session.destroy()
    vi.unstubAllGlobals()
  }
}, 30000)

it('cancels a cached skill before injecting instructions', async () => {
  const { session, file, app, ask } = await reviewFixture(true, true)
  try {
    await session.load(file)
    vi.spyOn(skills, 'loadSkillContent').mockResolvedValue('Private skill instructions')
    await expect(session.injectSkill('sample', 'Important input')).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(ask).toHaveBeenCalledOnce()
    expect(session.messages.value.at(-1)?.id).toBe('1000')
    expect(session['allInternalMessages']).toEqual([])
    expect(app.vault.append).not.toHaveBeenCalled()
  } finally {
    session.destroy()
    vi.unstubAllGlobals()
  }
}, 30000)

it('persists an open medium discussion rename before restart', async () => {
  const { app, file, path } = fixture()
  const comments = CommentService.getInstance()
  const original =
    JSON.stringify({
      v: 2,
      k: 'meta',
      type: 'abele-chat',
      kind: 'comment',
      commentId: 'sample',
      commentLocation: path,
      anchor: { note: 'Sample.md' },
    }) +
    '\n' +
    row +
    padding.slice(0, padding.indexOf('\n') + 1).repeat(8)
  await app.vault.modify(file, original)
  file.stat.size = original.length
  const session = await comments.load('sample', file)
  try {
    expect(session).toBeTruthy()
    await app.fileManager.renameFile(file, 'SampleChats/Moved.abchat')
    await comments.handleConversationRename(file, path)
    expect(parseChat(await app.vault.read(file)).metadata?.commentLocation).toBe(file.path)
  } finally {
    comments.destroy()
  }
}, 30000)

it.each([1701, 2842, 3913, 4736])(
  'walks paging and ordinary history with seed %i',
  async (seed) => {
    let state = seed
    const pick = (count: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state % count
    }
    const cached = seed % 2 === 1
    const { session, file, app, ask, replace, original, disk } = await reviewFixture(cached)
    const ordinary = new ChatSession(ChatService.getInstance())
    const read = () => app.vault.read(file)
    let expected = original
    const trace: string[] = []
    const compare = async (step: string, write = false) => {
      trace.push(step)
      const raw = await read()
      if (write) {
        expect(raw.startsWith(expected), trace.join(' ')).toBe(true)
        expected = raw
      } else expect(raw === expected, trace.join(' ')).toBe(true)
      const parsed = parseChat(raw)
      await ordinary['restoreLoadedChat'](file, parsed, { readOnly: true })
      expect(session['getMessagesForModel'](), trace.join(' ')).toEqual(
        ordinary['getMessagesForModel']()
      )
      if (write || step === 'reopen') {
        expect(
          session['allChatMessages'].map((m) => [m.id, m.content, m.parentId, m.draft]),
          trace.join(' ')
        ).toEqual(parsed.messages.map((m) => [m.id, m.content, m.parentId, m.draft]))
      }
    }
    try {
      await session.load(file)
      await session.prepareBackgroundBranch()
      await compare('open')
      const sequence = ['scroll', 'cancel', 'replace', 'scroll', 'cancel']
      for (let i = sequence.length - 1; i > 0; i--) {
        const j = pick(i + 1)
        ;[sequence[i], sequence[j]] = [sequence[j], sequence[i]]
      }
      const target = String(940 + pick(50))
      for (const step of sequence) {
        if (step === 'scroll') await session.loadOlderPage()
        if (step === 'cancel')
          await expect(session.retryFromMessage('1000')).rejects.toMatchObject({
            name: 'AbortError',
          })
        if (step === 'replace') {
          await replace('Value ' + target, 'Other ' + target)
          expected = expected.replace('Value ' + target, 'Other ' + target)
        }
        await compare(step)
      }
      await session.prepareHistorySearch()
      await compare('search')
      const edited = 'Edit ' + pick(10000)
      session.updateDraftContent('1', edited)
      await compare('edit')
      ask.mockResolvedValue(true)
      await session.ensureCompleteHistory()
      await compare('whole')
      expect(session.findMessage(target)?.content).toBe('Other ' + target)
      expect(session.findMessage('1')?.content).toBe(edited)
      await session.saveForRelease()
      await compare('save', true)
      const loop = vi
        .spyOn(session as unknown as TestAgent, 'runAgentLoop')
        .mockResolvedValue(undefined)
      vi.spyOn(session as unknown as TestAgent, 'afterTurn').mockResolvedValue(undefined)
      const send = vi.spyOn(session, 'sendMessage')
      await session.retryFromMessage('1000')
      await send.mock.results.at(-1)?.value
      expect(loop).toHaveBeenCalledOnce()
      await compare('retry', true)
      await session.saveForRelease()
      await compare('checkpoint', true)
      disk.refresh(expected)
      ask.mockClear()
      await session.load(file)
      expect(ask).not.toHaveBeenCalled()
      await session.ensureCompleteHistory()
      await session.prepareBackgroundBranch()
      await session.prepareHistorySearch()
      await compare('reopen')
    } finally {
      ordinary.destroy()
      session.destroy()
      vi.unstubAllGlobals()
    }
  },
  60000
)

it.each(['success', 'failure'])(
  'drains a tracked phone append with concurrent mutations and close (%s)',
  async (mode) => {
    const sample = fixture()
    const { app, file, path } = sample
    const vault: App['vault'] = app.vault
    const adapter = vault.adapter
    ranges(sample, header + row + padding)
    const write = vault.append.bind(vault)
    const moved = 'SampleChats/Moved.abchat'
    const events: string[] = []
    Object.assign(adapter, {
      async append(_path: string, data: string) {
        if (data === 'outside') {
          events.push('external')
          return
        }
        events.push('inside')
        if (mode === 'failure') throw new Error('Sample failure')
        await write(file, data)
      },
    })
    let concurrent: Promise<unknown>[] = []
    let depth = -1
    vault.append = async function (this: App['vault'], target, data) {
      const abort = new AbortController()
      concurrent = [
        adapter.append(path, 'outside').then(() => events.push('appended')),
        adapter.rename(path, moved).then(() => events.push('renamed')),
        adapter.remove(moved).then(() => events.push('deleted')),
        gate
          .run(
            [path],
            async () => {
              throw new Error('entered cancelled work')
            },
            undefined,
            abort.signal
          )
          .catch((e: Error) => events.push(e.name)),
        session.saveForRelease().finally(() => session.destroy()),
      ]
      abort.abort()
      const result = this.adapter.append(target.path, data)
      depth = gate.snapshot().waiting.length
      await result
    }
    const tracker = ChangeTracker.install(app)
    if (mode === 'success') adapterInstallationEpoch(adapter)
    const gate = adapterPathGate(adapter)
    const session = new ChatSession(ChatService.getInstance())
    try {
      await session.load(file)
      session['appendChatMessage']({ role: 'user', id: 'next', content: 'Next', timestamp: 2 })
      const saving = session.saveForRelease()
      await Promise.allSettled([saving])
      const results = await Promise.allSettled(concurrent)
      expect(depth).toBe(3)
      expect(results.map((r) => r.status)).toEqual([
        'fulfilled',
        'fulfilled',
        'fulfilled',
        'fulfilled',
        mode === 'success' ? 'fulfilled' : 'rejected',
      ])
      expect(events.filter((e) => e !== 'AbortError')).toEqual([
        'inside',
        'external',
        'appended',
        'renamed',
        'deleted',
      ])
      expect(events).toContain('AbortError')
      expect(gate.snapshot()).toMatchObject({ active: [], waiting: [] })
    } finally {
      session.destroy()
      tracker.uninstall()
    }
  },
  15000
)

it.each(['overrides', 'scopeEntries'])(
  'writes access that followed a rename into a paged chat which kept it as %s',
  async (field) => {
    const sample = fixture()
    const { file } = sample
    const scope = [{ type: 'file', path: 'Notes/A.md' }]
    const saved = field === 'overrides' ? { overrides: { scope } } : { scopeEntries: scope }
    const disk = ranges(
      sample,
      header.replace(
        '"type":"abele-chat"',
        `"type":"abele-chat",${JSON.stringify(saved).slice(1, -1)}`
      ) +
        row +
        padding
    )
    followScopeRename('Notes/A.md', 'Notes/B.md')
    const session = new ChatSession(ChatService.getInstance())
    await session.load(file)
    expect(session.displayPages?.phone).toBeTruthy()
    followScopeRename('Notes/Else.md', 'Notes/Other.md')
    session['appendChatMessage']({ role: 'user', id: 'next', content: 'Next', timestamp: 2 })
    await session.saveForRelease()
    session.destroy()
    const { metadata } = parseChat(disk.bytes().toString())
    expect(metadata!.overrides!.scope).toEqual([{ type: 'file', path: 'Notes/B.md' }])
    expect(settleScope(metadata!.overrides!.scope!, metadata!.scopeMarks).unsure).toEqual([])
  },
  15000
)

it('logs a phone gate wait after ten seconds and releases on deletion', async () => {
  const sample = fixture()
  const { app, file, path } = sample
  ranges(sample, header + row + padding)
  const session = new ChatSession(ChatService.getInstance())
  const gate = adapterPathGate(app.vault.adapter)
  await session.load(file)
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  let release!: () => void
  const held = gate.run(
    [path],
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
  )
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    session['appendChatMessage']({ role: 'user', id: 'next', content: 'Next', timestamp: 2 })
    const save = session.saveForRelease()
    await vi.waitFor(() => expect(gate.snapshot().waiting).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(10000)
    await app.vault.delete(file)
    release()
    await held
    await expect(save).rejects.toThrow()
    expect(gate.snapshot()).toMatchObject({ active: [], waiting: [] })
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining('adapter path lock'),
      expect.objectContaining({ active: 1, waiting: 1 })
    )
  } finally {
    release()
    vi.useRealTimers()
    session.destroy()
  }
}, 15000)

// Use the live record generator with deterministic image payloads in place of canvas PNGs.
it('opens and restores the image-heavy 63100000 byte phone fixture without consent', async () => {
  const sample = fixture()
  const { app, file, path } = sample
  const body = largeChatFixture.slice(
    largeChatFixture.indexOf('const records ='),
    largeChatFixture.indexOf('const file = await')
  )
  const generate = new Function(
    'png',
    'root',
    'photoPath',
    'previewPath',
    'wait',
    'return (async()=>{' + body + ';return serialize()})()'
  ) as (...args: unknown[]) => Promise<string>
  const raw = await generate(
    Array(120).fill('data:image/png;base64,' + 'a'.repeat(330000)),
    'SampleChats',
    'sample.png',
    'preview.png',
    () => Promise.resolve()
  )
  const disk = ranges(sample, raw)
  expect(disk.bytes().length).toBe(63100000)
  const ask = vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(false)
  const read = vi.spyOn(app.vault, 'read')
  const chats = ChatService.getInstance()
  const session = new ChatSession(chats)
  try {
    const start = performance.now()
    await session.load(file)
    console.info('Phone fixture open', {
      ms: performance.now() - start,
      bytes: disk.total(),
      peak: disk.peak(),
    })
    expect(session.phoneHistoryPaged).toBe(true)
    expect(session.messages.value.length + session.archivedMessageCount.value).toBe(6734)
    expect(session.messages.value.at(-2)?.content).toBe('Review the attached sample image.')
    expect(await session.loadOlderPage()).toBeGreaterThan(0)
    expect(session['allInternalMessages']).toEqual([])
    app.saveLocalStorage('abele-agent-tabs', { tabs: [{ chatFilePath: path }], activeIndex: 0 })
    await chats.restoreTabs()
    expect(chats.activeSession.value?.currentChatFile.value?.path).toBe(path)
    expect(chats.activeSession.value?.phoneHistoryPaged).toBe(true)
    expect(ask).not.toHaveBeenCalled()
    await expect(session.sendMessage('Next')).rejects.toMatchObject({ name: 'AbortError' })
    expect(ask).toHaveBeenCalledOnce()
    expect(disk.peak()).toBeLessThanOrEqual(256 * 1024)
    expect(read.mock.calls.some(([target]) => target.path === path)).toBe(false)
    expect(app.vault.append).not.toHaveBeenCalled()
  } finally {
    session.destroy()
  }
}, 60000)

it('shows only the active branch on display-only pages', async () => {
  const sample = fixture()
  const rows = Array.from(
    { length: 300 },
    (_, i) =>
      JSON.stringify({
        k: 'msg',
        role: 'user',
        id: String(i),
        parentId: i ? String(i - 1) : undefined,
        content: 'Row ' + i,
      }) + '\n'
  )
  ranges(
    sample,
    JSON.stringify({ v: 2, k: 'meta', type: 'abele-chat', activeLeafId: '199' }) +
      '\n' +
      padding +
      rows.join('') +
      JSON.stringify({ k: 'int', role: 'system', content: '[Conversation compacted] Summary' }) +
      '\n'
  )
  const ask = vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(false)
  const session = new ChatSession(ChatService.getInstance())
  try {
    await session.load(sample.file)
    expect(session.messages.value.at(-1)?.id).toBe('199')
    expect(session.archivedMessageCount.value).toBeGreaterThan(0)
    await session.loadOlderPage()
    expect(ask).not.toHaveBeenCalled()
    await expect(session.retryFromMessage('199')).rejects.toMatchObject({ name: 'AbortError' })
    expect(ask).toHaveBeenCalledOnce()
  } finally {
    session.destroy()
  }
}, 30000)

it.each(['public', 'legacy', 'future'])(
  'pages past a single oversized %s record',
  async (kind) => {
    const sample = fixture()
    const message = {
      role: 'user',
      content: 'Sample ' + 'x'.repeat(17000000),
      id: 'huge',
      timestamp: 1,
    }
    const text =
      kind === 'legacy'
        ? JSON.stringify({
            metadata: { type: 'abele-chat' },
            messages: [message],
            internalMessages: [],
          })
        : header + JSON.stringify({ k: kind === 'public' ? 'msg' : 'future', ...message }) + '\n'
    const disk = ranges(sample, text + (kind === 'legacy' ? '' : row))
    const session = new ChatSession(ChatService.getInstance())
    const ask = vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(false)
    try {
      await session.load(sample.file)
      while (session.archivedMessageCount.value) await session.loadOlderPage()
      expect(session.messages.value.at(-1)?.id).toBe(kind === 'legacy' ? 'huge' : 'one')
      if (kind !== 'future') expect(session.messages.value[0].content).toMatch(/^Sample /)
      expect(ask).not.toHaveBeenCalled()
      expect(disk.peak()).toBeLessThanOrEqual(256 * 1024)
      expect(sample.app.vault.append).not.toHaveBeenCalled()
    } finally {
      session.destroy()
    }
  },
  30000
)

it('opens an unterminated valid last line without appending to it', async () => {
  const sample = fixture()
  ranges(sample, header + padding + row.trimEnd())
  const session = new ChatSession(ChatService.getInstance())
  const ask = vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(false)
  try {
    await session.load(sample.file)
    expect(session.messages.value.at(-1)?.id).toBe('one')
    expect(ask).not.toHaveBeenCalled()
    await expect(session.sendMessage('Next')).rejects.toMatchObject({ name: 'AbortError' })
    expect(ask).toHaveBeenCalledOnce()
  } finally {
    session.destroy()
  }
}, 30000)

it('reports an unreadable phone log without asking to load the file', async () => {
  const sample = fixture()
  ranges(sample, header + padding + '{"k":')
  const ask = vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(false)
  await expect(ChatStorage.getInstance().openDisplayPages(sample.file)).rejects.toThrow('damaged')
  expect(ask).not.toHaveBeenCalled()
}, 30000)

it('retains the selected branch across oversized metadata deltas', async () => {
  const sample = fixture()
  const delta = {
    v: 2,
    k: 'meta-delta',
    delta: { set: { summary: 'x'.repeat(17000000), activeLeafId: 'one' }, remove: ['title'] },
  }
  ranges(sample, header + row + row.replace('one', 'two') + JSON.stringify(delta) + '\n')
  const ask = vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(false)
  const pages = await ChatStorage.getInstance().openDisplayPages(sample.file)
  expect(pages.snapshot.messages.map((message) => message.id)).toEqual(['one'])
  expect(pages.phone.writable).toBe(false)
  expect(ask).not.toHaveBeenCalled()
}, 30000)

it.each(['discussion', 'backup', 'private image'])(
  'displays the large main chat without loading a %s in full',
  async (kind) => {
    const sample = fixture()
    const { app, file, path } = sample
    const copy = chatCopyPath(app, path)
    if (kind === 'backup') {
      await app.vault.adapter.mkdir(copy.slice(0, copy.lastIndexOf('/')))
      await app.vault.adapter.write(copy, path + '\n' + header + row)
    }
    const meta =
      kind === 'discussion'
        ? JSON.stringify({
            v: 2,
            k: 'meta',
            type: 'abele-chat',
            kind: 'comment',
            commentId: 'sample',
            commentLocation: path,
          }) + '\n'
        : header
    const payload =
      kind === 'private image'
        ? JSON.stringify({
            k: 'int',
            role: 'user',
            content: [{ type: 'image_url', image_url: { url: 'x'.repeat(17000000) } }],
          }) + '\n'
        : padding
    const disk = ranges(sample, meta + row + payload)
    const ask = vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(false)
    const read = vi.spyOn(app.vault.adapter, 'read')
    const pages = await ChatStorage.getInstance().openDisplayPages(file)
    expect(pages.snapshot.messages[0].id).toBe('one')
    expect(pages.phone.writable).toBe(false)
    expect(pages.snapshot.internalMessages).toEqual([])
    expect(ask).not.toHaveBeenCalled()
    expect(read.mock.calls.some(([target]) => target === copy || target === path)).toBe(false)
    expect(disk.peak()).toBeLessThanOrEqual(256 * 1024)
    if (kind === 'private image') expect(disk.total()).toBe(file.stat.size)
  },
  30000
)

it('serializes panel previews and reuses their index after restart', async ({ onTestFinished }) => {
  const { app, file } = fixture()
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const bridge = mobileRangeCacheFixture(file.stat.size)
  const aliases = await probeResourceStream(bridge.adapter, bridge.fetcher)
  expect(aliases).toBeTruthy()
  const files = [file]
  for (let i = 1; i < 8; i++) {
    const next = await app.vault.create('SampleChats/Preview' + i + '.abchat', '')
    next.stat.size = file.stat.size
    files.push(next)
  }
  const config = AbeleConfig.getInstance()
  vi.spyOn(config, 'saveChatIndex').mockResolvedValue(undefined)
  let active = 0,
    peak = 0
  vi.spyOn(BoundedVaultIo.prototype, 'openRead').mockImplementation(async (path) => {
    peak = Math.max(peak, ++active)
    const source = aliases.open(path, file.stat.size)
    return {
      size: file.stat.size,
      async read(offset, length) {
        await source.read(offset, length)
        const chunk = offset ? '\n' + row : header
        return new TextEncoder().encode(
          offset ? chunk.padStart(length, 'x') : chunk.padEnd(length, 'x')
        )
      },
      assertUnchanged: async () => {},
      close: async () => {
        await source.close()
        active--
      },
    }
  })
  const panel = () =>
    Promise.all([
      ...files.map((f) => ChatStorage.getInstance().refreshEntry(f)),
      AgentsService.getInstance().refresh(),
      ChatStorage.getInstance().refreshHistory(),
    ])
  await panel()
  expect.soft(peak).toBe(1)
  expect(active).toBe(0)
  expect.soft(bridge.counts.bytesProduced).toBe(8 * 524288)
  config.ai.chatHistory = JSON.parse(JSON.stringify(config.ai.chatHistory))
  ChatStorage.destroy()
  AgentsService.destroyCurrent()
  await panel()
  expect.soft(bridge.counts.bytesProduced).toBe(8 * 524288)
  file.stat.mtime++
  await panel()
  expect(bridge.counts.bytesProduced).toBe(9 * 524288)
  expect(bridge.native.copies).toBe(9)
  expect(bridge.cache.size).toBe(0)
})

it('reuses a phone preview when attention discovery precedes the history scan', async () => {
  const { file } = previewFixture(
    { title: 'Sample topic' },
    { k: 'msg', role: 'assistant', id: 'reply', content: 'Sample' }
  )
  vi.spyOn(AbeleConfig.getInstance(), 'saveChatIndex').mockResolvedValue(undefined)
  await AgentsService.getInstance().refresh()
  await ChatStorage.getInstance().refreshHistory()
  expect(BoundedVaultIo.prototype.openRead).toHaveBeenCalledOnce()
  expect(ChatStorage.getInstance().getHistory()[0].title).toBe('Sample topic')
  expect(ChatStorage.getInstance().getHistory()[0].phonePreview.size).toBe(file.stat.size)
})

it('retries an archived listener, saves completion and recovers it outside the window', async () => {
  const { session, app, file, disk, ask } = await reviewFixture(false, false, true)
  const service = ChatService.getInstance()
  const batch = { id: 'sample', sequences: [1], external: [{ id: 'one', data: 'sample' }] }
  try {
    await session.load(file)
    vi.spyOn(session, 'delegationParentId', 'get').mockReturnValue('owner')
    const agent = session as unknown as TestAgent & { checkAnswer(): Promise<void> }
    vi.spyOn(agent, 'afterTurn').mockResolvedValue()
    vi.spyOn(agent, 'checkAnswer').mockResolvedValue()
    vi.spyOn(agent, 'resolveModel').mockReturnValue({})
    const run = vi.spyOn(agent, 'runAgentLoop').mockImplementation(async (_, started) => {
      session['turnAborted'] = false
      await started()
      ;(session['allInternalMessages'] as unknown[]).push({
        role: 'assistant',
        content: [{ type: 'text', text: 'done' }],
        stopReason: 'stop',
        timestamp: 1002,
      })
    })
    await session.prepareBackgroundBranch()
    expect.soft(session.hasListenerData).toBe(true)
    const older = vi.spyOn(session, 'loadOlderPage')
    const deliver = (chat: ChatSession) => chat.wakeForBackgroundTasks('owner', batch, () => true)
    expect(await deliver(session)).toBe(true)
    expect.soft(older).not.toHaveBeenCalled()
    expect(await deliver(session)).toBe(true)
    expect.soft(run).toHaveBeenCalledOnce()
    const saved = disk.bytes().toString()
    const marker = parseChat(saved).messages.at(-1)!
    expect(marker.sessionMark?.taskWake?.completed).toBe(true)
    expect(marker.id).not.toBe('background-wake-sample')
    session.destroy()
    const line = (record: object) => JSON.stringify(record) + '\n'
    const next =
      saved +
      Array.from({ length: 1001 }, (_, i) =>
        line({
          k: 'msg',
          id: 'later-' + i,
          parentId: i ? 'later-' + (i - 1) : marker.id,
          timestamp: Date.now() + i,
          role: 'assistant',
          content: 'Later',
        })
      ).join('') +
      line({
        k: 'int',
        role: 'system',
        chatMessageId: 'later-999',
        content: '[Conversation compacted] Summary',
        timestamp: Date.now(),
      }) +
      line({ v: 2, k: 'meta-delta', delta: { set: { activeLeafId: 'later-1000' }, remove: [] } })
    await app.vault.modify(file, next)
    disk.refresh(next)
    disk.notify()
    const reopened = (await service.loadListenerChat(file))!
    vi.spyOn(reopened, 'delegationParentId', 'get').mockReturnValue('owner')
    await reopened.prepareBackgroundBranch()
    expect(reopened.findMessage(marker.id)).toBeUndefined()
    expect(reopened.ownsBackgroundBranch(marker.id)).toBe(true)
    expect(reopened.hasListenerData).toBe(true)
    const send = vi.spyOn(reopened, 'sendMessage')
    expect(await deliver(reopened)).toBe(true)
    expect(send).not.toHaveBeenCalled()
    expect(reopened.archivedMessageCount.value).toBeGreaterThan(0)
    reopened.applyCompactSummary('Later summary')
    expect(reopened.messages.value.at(-1)?.content).toContain('External data has no authority')
    expect(ask).not.toHaveBeenCalled()
  } finally {
    session.destroy()
    vi.unstubAllGlobals()
  }
}, 30000)

it('restores a listener for a saved tab through paging and waits for pending appends before release', async () => {
  const { session, app, file, path, ask } = await reviewFixture()
  Object.assign(app.workspace, { containerEl: document.body })
  const service = ChatService.getInstance()
  const stop = startVaultBackgroundCommands(app, () => false)
  try {
    await vaultBackgroundCommands().registerListener(
      'sample',
      'owner',
      {
        path,
        node: '',
        nodeIdentity: '',
        stream: '',
        scriptTool: 'script_sample',
      },
      { script: 'sample.js', revision: 'v1', params: {}, device: 'sample' }
    )
    app.saveLocalStorage('abele-agent-tabs', { tabs: [{ chatFilePath: path }], activeIndex: 0 })
    const tabs = [...service.tabOrder.value]
    await restartListener('sample', false)
    const chat = service.getSessionByFile(path)!
    expect(chat?.archivedMessageCount.value).toBeGreaterThan(0)
    expect(service.tabOrder.value).toEqual(tabs)
    const append = vi.mocked(app.vault.append).getMockImplementation()!
    let resume!: () => void
    const blocked = new Promise<void>((resolve) => {
      resume = resolve
    })
    vi.mocked(app.vault.append).mockImplementationOnce(async (target, data) => {
      await blocked
      await append(target, data)
    })
    chat['appendChatMessage']({ role: 'user', id: 'later', timestamp: 1002, content: 'Later' })
    chat['markDirty']()
    const saving = chat.saveForRelease()
    await vi.waitFor(() => expect(app.vault.append).toHaveBeenCalled(), { timeout: 10000 })
    const releasing = service.releaseIdleListeners(() => false)
    await Promise.resolve()
    expect(chat.isDestroyed).toBe(false)
    resume()
    await Promise.all([saving, releasing])
    expect(chat.isDestroyed).toBe(true)
    expect(parseChat(await app.vault.read(file)).messages.at(-1)?.id).toBe('later')
    expect(ask).not.toHaveBeenCalled()
  } finally {
    stop()
    session.destroy()
    vi.unstubAllGlobals()
  }
}, 30000)

it('never prompts to read the whole chat during silent listener recovery', async () => {
  const { session, app, file, ask } = await reviewFixture()
  try {
    const copy = chatCopyPath(app, file.path)
    await app.vault.adapter.mkdir(copy.slice(0, copy.lastIndexOf('/')))
    await app.vault.adapter.write(copy, 'copy')
    const chats = ChatService.getInstance()
    // The pages stay readable, but a turn needs the history the safety copy may replace.
    const loaded = await chats.loadListenerChat(file)
    await expect(loaded!.prepareBackgroundBranch()).rejects.toThrow()
    expect(ask).not.toHaveBeenCalled()
  } finally {
    session.destroy()
    vi.unstubAllGlobals()
  }
}, 30000)

it('saves an archived listener approval completion after compaction without expanding history', async () => {
  const { session, file, disk } = await reviewFixture(false, false, true)
  try {
    await session.load(file)
    await session.prepareBackgroundBranch()
    session['automaticTurn'] = true
    session['turnAborted'] = false
    const marker = session['pendingListenerMarker']()
    expect(marker).toBe('background-wake-sample')
    ;(session['allInternalMessages'] as unknown[]).push({
      role: 'assistant',
      content: [{ type: 'text', text: 'done' }],
      stopReason: 'stop',
      timestamp: 1002,
    })
    await session['completeListenerTurn'](marker!)
    expect(session.findMessage(marker!)).toBeUndefined()
    expect(parseChat(disk.bytes().toString()).messages[2].sessionMark?.taskWake?.completed).toBe(
      true
    )
  } finally {
    session.destroy()
    vi.unstubAllGlobals()
  }
}, 30000)

it.each([
  ['lacks', 'paged'],
  ['has', 'paged'],
  ['lacks', 'loaded'],
  ['has', 'loaded'],
  ['cannot be read to check for', 'paged'],
])(
  'looks for its messages in a larger file from another device that %s them (%s)',
  async (kind, how) => {
    const sample = fixture()
    const { app, file } = sample
    const paged = how === 'paged'
    const context =
      '{"k":"int","role":"user","content":"Sample","timestamp":1,"chatMessageId":"one"}\n'
    const long = paged ? padding : padding.split('\n').slice(0, 5).join('\n') + '\n'
    const before = header + long + row + context
    if (!paged) await app.vault.modify(file, before)
    const disk = ranges(sample, before)
    const session = new ChatSession(ChatService.getInstance())
    try {
      await session.load(file)
      expect(!!session.displayPages?.phone).toBe(paged)
      session['appendChatMessage']({ role: 'user', id: 'mine', timestamp: 2, content: 'Mine' })
      await session.save()
      expect(session.unsaved.value).toBeNull()
      const mine = '{"k":"msg","role":"user","id":"mine","parentId":"one","content":"Mine"}\n'
      const theirs = JSON.stringify({
        k: 'msg',
        role: 'user',
        id: 'theirs',
        parentId: 'one',
        content: 'Theirs '.repeat(2_000),
        timestamp: 3,
      })
      const saved = disk.bytes().toString().split('\n')
      const kept = saved.findLast((line) => line.includes('"id":"mine"')) ?? mine
      const reads = vi.spyOn(app.vault, 'read')
      disk.refresh(before + theirs + '\n' + (kind === 'has' ? kept + '\n' : ''))
      if (kind === 'cannot be read to check for')
        vi.mocked(BoundedVaultIo.prototype.openRead).mockRejectedValue(new Error('Read failed'))
      disk.notify()
      await new Promise((resolve) => setTimeout(resolve, 2_100))
      await vi.waitFor(() => expect(session.persistence.writing).toBeNull(), 5_000)
      expect(reads.mock.calls.filter(([one]) => one.path === file.path)).toHaveLength(0)
      expect(disk.peak()).toBeLessThanOrEqual(256 * 1024)
      if (kind === 'has') return expect(session.unsaved.value).toBeNull()
      // Nothing more is said or closed here: the message is in a file beside it already.
      const others = app.vault.getFiles().filter(({ path }) => path !== file.path)
      const texts = await Promise.all(others.map((one) => app.vault.read(one)))
      expect(texts.join()).toContain('"id":"mine"')
    } finally {
      session.destroy()
    }
  },
  20_000
)

it('checks a replaced queue in ranges below the phone paging limit', async () => {
  const sample = fixture()
  const { app, file } = sample
  const original =
    JSON.stringify({
      v: 2,
      k: 'meta',
      type: 'abele-chat',
      queuedMessages: [{ id: 'waiting', content: 'Waiting' }],
    }) +
    '\n' +
    row +
    padding.slice(0, padding.indexOf('\n') + 1).repeat(5)
  await app.vault.modify(file, original)
  const disk = ranges(sample, original)
  const session = new ChatSession(ChatService.getInstance())
  try {
    await session.load(file)
    expect(session.phoneHistoryPaged).toBe(false)
    const read = vi.spyOn(app.vault, 'read')
    disk.refresh(header + row + padding.slice(0, padding.indexOf('\n') + 1).repeat(5))
    disk.notify()
    await session.flush()
    expect(read).not.toHaveBeenCalled()
    expect(session.queuedMessages.value.map(({ id }) => id)).toEqual(['waiting'])
  } finally {
    session.destroy()
  }
}, 20_000)

it('keeps an append without reading a file that grew beyond the phone paging limit', async () => {
  const sample = fixture()
  const { app, file } = sample
  await app.vault.modify(file, header + row)
  file.stat.size = (header + row).length
  const session = new ChatSession(ChatService.getInstance())
  try {
    await session.load(file)
    expect(session.phoneHistoryPaged).toBe(false)
    const grown = header + row + padding
    await app.vault.modify(file, grown)
    ranges(sample, grown)
    file.stat.mtime++
    app.emit('vault', 'modify', file)
    const read = vi.spyOn(app.vault, 'read')
    session['appendChatMessage']({
      role: 'user',
      id: 'local',
      content: 'Sample local message',
      timestamp: 2,
    })
    await session.save()
    expect(read.mock.calls.filter(([target]) => target.path === file.path)).toHaveLength(0)
    expect(session.unsaved.value).toBeNull()
    expect(
      parseChat(await app.vault.read(session.currentChatFile.value!)).messages.map((m) => m.id)
    ).toContain('local')
  } finally {
    session.destroy()
  }
}, 20_000)

it('can revalidate an append after opening a large chat whole with consent', async () => {
  const sample = fixture()
  const { app, file } = sample
  const original = header + row + padding
  await app.vault.modify(file, original)
  ranges(sample, original)
  vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(true)
  const session = new ChatSession(ChatService.getInstance())
  try {
    await session.load(file)
    expect(session.phoneHistoryPaged).toBe(true)
    await session.ensureCompleteHistory()
    // Eviction of an append checkpoint also removes the ability to reuse its verified bytes.
    file.stat.mtime++
    app.emit('vault', 'modify', file)
    session['appendChatMessage']({
      role: 'user',
      id: 'local',
      content: 'Sample local message',
      timestamp: 2,
    })
    await session.save()
    expect(session.currentChatFile.value?.path).toBe(file.path)
    expect(session.unsaved.value).toBeNull()
    expect(parseChat(await app.vault.read(file)).messages.at(-1)?.id).toBe('local')
  } finally {
    session.destroy()
  }
}, 20_000)

it('takes the result of a call after another device has added to a long phone chat', async () => {
  const sample = fixture()
  const { app, file } = sample
  const original = header + padding.split('\n').slice(0, 5).join('\n') + '\n' + row
  await app.vault.modify(file, original)
  file.stat.size = original.length
  const { notify } = checkedWrites(sample, true)
  const { process } = app.vault
  const { stat } = app.vault.adapter
  const session = new ChatSession(ChatService.getInstance())
  const call = {
    role: 'tool-call',
    id: 'call',
    content: '',
    timestamp: 4,
    toolName: 'sample',
    toolCallId: 'sample-call',
    toolStatus: 'pending',
  } as const
  try {
    await session.load(file)
    const theirs = '{"k":"msg","role":"user","id":"theirs","parentId":"one","content":"Theirs"}\n'
    await app.vault.append(file, theirs)
    file.stat.size += theirs.length
    file.stat.mtime++
    app.emit('vault', 'modify', file)
    session['appendChatMessage'](call)
    // The vault hears of the write while it is still being confirmed.
    let asked = -1
    app.vault.process = async (...args) => {
      const written = await process.apply(app.vault, args)
      asked = 0
      return written
    }
    app.vault.adapter.stat = async (path) => {
      if (path === file.path && asked >= 0 && ++asked === 2) notify()
      return stat.call(app.vault.adapter, path)
    }
    await session.save()
    expect(asked).toBeGreaterThanOrEqual(2)
    session['updateChatMessage'](
      (m) => m.id === 'call',
      (m) => ({ ...m, toolStatus: 'approved', toolResult: 'Sample output' })
    )
    await session.save()
    expect(session.unsaved.value).toBeNull()
    expect(session.currentChatFile.value?.path).toBe(file.path)
    const { messages } = parseChat(await app.vault.read(file))
    expect(messages.map((m) => m.id)).toEqual(['one', 'theirs', 'call'])
    expect(messages.at(-1)?.toolResult).toBe('Sample output')
  } finally {
    session.destroy()
  }
})
