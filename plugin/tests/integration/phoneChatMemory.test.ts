import { RunStorage } from '@/ai/RunStorage'
import { IDBFactory } from 'fake-indexeddb'
import {
  startVaultBackgroundCommands,
  vaultBackgroundCommands,
} from '@/automations/VaultBackgroundCommands'
import { BoundedVaultIo } from '@/sync/boundedVaultIo'
import { startVaultFileTriggers, vaultFileTriggers } from '@/automations/VaultFileTriggers'
import { chatCopyPath } from '@/ai/chatCopy'
import { CommentService } from '@/ai/CommentService'
import { followChatBindingRename } from '@/ai/chatBindingRenames'
import { ChatSession } from '@/ai/ChatSession'
import { ChatLogWriter } from '@/ai/ChatLog'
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
it.each([true, false])('keeps large migration readable on phone=%s', async (isPhone) => {
  const { app, file } = fixture()
  Object.assign(Platform, { isPhone })
  const original =
    '{"v":2,"k":"meta","type":"abele-chat"}\n' +
    '{"k":"msg","id":"a","role":"user","content":"Sample","timestamp":1}\n' +
    '{"k":"msg","id":"b","role":"assistant","content":"Reply","timestamp":2}\n'
  await app.vault.modify(file, original)
  file.stat.size = 5000000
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

it('retains a file wake until the large phone chat opens', async () => {
  const { app, file, path } = fixture()
  AbeleConfig.getInstance().ai.enabled = true
  const chats = ChatService.getInstance()
  const open = vi.spyOn(chats, 'openChatFile').mockResolvedValue(undefined)
  vi.useFakeTimers()
  const stop = startVaultFileTriggers(app)
  try {
    vaultFileTriggers().add(path, ['Sample/'])
    vaultFileTriggers().receive({ kind: 'modified', path: 'Sample/item.md' }, [])
    await vi.advanceTimersByTimeAsync(1200)
    expect(open).not.toHaveBeenCalled()
    const wake = vi.fn(async () => [])
    vi.spyOn(chats, 'getSessionByFile').mockReturnValue({
      currentChatFile: { value: file },
      wakeForFileTriggers: wake,
    } as unknown as ChatSession)
    await vi.advanceTimersByTimeAsync(1500)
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
    const poll = vi.spyOn(service, 'getAllSessions')
    await vi.waitFor(() => expect(poll).toHaveBeenCalled(), { timeout: 3000 })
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

it.each([false, true])(
  'saves every change to an opened large phone chat across reopen (late stat %s)',
  async (late) => {
    const { app, file } = fixture()
    const original =
      '{"v":2,"k":"meta","type":"abele-chat"}\n' +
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
    try {
      await session.load(file)
      const append = async (message: import('@/ai/types').ChatMessage) => {
        session['appendChatMessage'](message)
        session['updateVisibleMessages']()
        await session.save()
      }
      await append({ role: 'user', id: 'send', content: 'Another question', timestamp: 2 })
      if (late) notify()
      const read = vi.spyOn(app.vault, 'read')
      await append({ role: 'assistant', id: 'reply', content: 'Partial answer', timestamp: 3 })
      expect(read.mock.calls.filter(([target]) => target.path === file.path)).toHaveLength(1)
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
      expect(read.mock.calls.filter(([target]) => target.path === file.path)).toHaveLength(4)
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
    internalMessages: [],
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
