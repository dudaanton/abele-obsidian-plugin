import { afterEach, expect, it, vi } from 'vitest'
import { Platform, type TFile } from 'obsidian'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { ChatStorage } from '@/ai/ChatStorage'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'
import { TaskCpu } from '../helpers/taskCpu'
import * as chatLog from '@/ai/ChatLog'

afterEach(() => {
  Object.assign(Platform, { isPhone: false })
  ChatService.getInstance().destroy()
  ChatStorage.destroy()
  vi.restoreAllMocks()
})

it('yields while reopening the saved history of fifty tool-heavy compactions', async () => {
  const rows: object[] = []
  let serial = 0,
    parentId: string | undefined
  const append = (role: string, content: string, extra = {}) => {
    const id = `sample-${serial++}`
    rows.push({ k: 'msg', id, parentId, role, content, timestamp: serial, ...extra })
    parentId = id
    return id
  }
  for (let compact = 0; compact < 50; compact++) {
    append('user', 'Inspect the sample project.')
    for (let tool = 0; tool < 500; tool++) {
      const callId = `call-${serial}`
      const result = 'Sample result. '.repeat(100)
      const id = append('tool-call', '', {
        toolName: 'node_read',
        toolCallId: callId,
        toolStatus: 'approved',
        toolParams: { path: 'Sample/file.ts' },
        toolResult: result,
      })
      rows.push({
        k: 'int',
        role: 'assistant',
        content: [
          {
            type: 'toolCall',
            id: callId,
            name: 'node_read',
            arguments: { path: 'Sample/file.ts' },
          },
        ],
        timestamp: serial,
        chatMessageId: id,
      })
      rows.push({
        k: 'int',
        role: 'toolResult',
        toolCallId: callId,
        toolName: 'node_read',
        content: [{ type: 'text', text: result }],
        timestamp: serial,
        chatMessageId: id,
      })
    }
    append('assistant', 'Sample answer.')
    append('system', 'Sample compaction summary.')
  }
  const path = 'SampleChats/Compacted.abchat'
  const app = useVault([
    {
      path,
      content:
        [
          JSON.stringify({ v: 2, k: 'meta', type: 'abele-chat', activeLeafId: parentId }),
          ...rows.map((row) => JSON.stringify(row)),
        ].join('\n') + '\n',
    },
  ])
  rows.length = 0
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    chatFolder: 'SampleChats',
    agents: [],
    defaultAgentId: '',
    chatHistory: [],
  }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  vi.spyOn(ChatService.getInstance(), 'saveTabs').mockImplementation(() => {})
  const session = new ChatSession(ChatService.getInstance())
  // A reopened conversation already has a history entry. Initialize the empty tab and its
  // timer diagnostics before measuring file restoration, without caching a transcript.
  await session.save()
  await ChatService.getInstance().folders.reload()
  const cpu = new TaskCpu()
  let count = 0
  try {
    await session.load(app.vault.getAbstractFileByPath(path) as TFile)
    count = session.messages.value.length
  } finally {
    cpu.stop()
    session.destroy()
  }
  console.info('COMPACTION_LOAD_CPU', {
    total: cpu.totalMs,
    longest: cpu.longestMs,
    tasks: cpu.tasks,
  })
  expect(count).toBe(25150)
  expect(cpu.longestMs).toBeLessThanOrEqual(50)
}, 30000)

it('does not reopen a session closed while its writer checkpoint is being prepared', async () => {
  const path = 'SampleChats/Closing.abchat'
  const app = useVault([
    {
      path,
      content: chatLog.serializeChat({
        metadata: { type: 'abele-chat' },
        messages: [{ id: 'sample', role: 'user', content: 'Sample question', timestamp: 1 }],
        internalMessages: [],
      }),
    },
  ])
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    agents: [],
    defaultAgentId: '',
    chatHistory: [],
  }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  vi.spyOn(ChatService.getInstance(), 'saveTabs').mockImplementation(() => {})
  let release!: () => void, entered!: () => void
  const paused = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  vi.spyOn(chatLog.ChatLogWriter.prototype, 'adoptCooperatively').mockImplementation(
    async function (this: chatLog.ChatLogWriter, parsed) {
      entered()
      await paused
      this.adopt(parsed)
    }
  )
  const session = new ChatSession(ChatService.getInstance())
  const loading = session.load(app.vault.getAbstractFileByPath(path) as TFile)
  try {
    await started
    session.destroy()
    release()
    await loading
    expect(session.currentChatFile.value).toBeNull()
    expect(session.messages.value).toEqual([])
  } finally {
    release()
    session.destroy()
  }
})

it.each([false, true])(
  'does not index stale bytes when the file changes while parsing (existing: %s)',
  async (existing) => {
    const content = (recap: string) =>
      chatLog.serializeChat({
        metadata: { type: 'abele-chat', title: 'Sample conversation', recap },
        messages: [{ id: 'sample', role: 'user', content: 'Sample question', timestamp: 1 }],
        internalMessages: [],
      })
    const path = 'SampleChats/Changing.abchat'
    const app = useVault([{ path, content: content('Earlier sample') }])
    AbeleConfig.getInstance().ai = {
      ...DEFAULT_AI_SETTINGS,
      chatFolder: 'SampleChats',
      chatHistory: [],
    }
    vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
    const storage = ChatStorage.getInstance()
    if (existing) await storage.refreshHistory()
    const file = app.vault.getAbstractFileByPath(path) as TFile
    const write = async (recap: string) => {
      const text = content(recap)
      await app.vault.modify(file, text)
      // The lightweight text fixture leaves stat updates to the test's simulated host.
      file.stat.mtime++
      file.stat.size = text.length
    }
    await write('Sample in flight')
    const parse = chatLog.parseChatMetadataCooperatively
    vi.spyOn(chatLog, 'parseChatMetadataCooperatively').mockImplementationOnce(async (raw) => {
      const metadata = await parse(raw)
      await write('Sample replacement with a different size')
      return metadata
    })
    await storage.refreshHistory()
    expect(storage.getHistory().find((entry) => entry.path === path)?.recap).not.toBe(
      'Sample in flight'
    )
    await storage.refreshHistory()
    expect(storage.getHistory().find((entry) => entry.path === path)?.recap).toBe(
      'Sample replacement with a different size'
    )
  }
)

it.each([false, true])(
  'shares the source with history while a cold display is parsing and releases it afterwards on phone=%s',
  async (isPhone) => {
    Object.assign(Platform, { isPhone })
    const path = 'SampleChats/Opening.abchat'
    const content = chatLog.serializeChat({
      metadata: { type: 'abele-chat', title: 'Sample' },
      messages: Array.from({ length: 501 }, (_, i) => ({
        id: String(i),
        parentId: i ? String(i - 1) : undefined,
        role: 'user',
        content: 'Sample text '.repeat(12),
        timestamp: i,
      })),
      internalMessages: [],
    })
    const app = useVault([{ path, content }])
    const file = app.vault.getAbstractFileByPath(path) as TFile
    file.stat.size = content.length
    AbeleConfig.getInstance().ai = {
      ...DEFAULT_AI_SETTINGS,
      chatFolder: 'SampleChats',
      chatHistory: [],
    }
    vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
    const storage = ChatStorage.getInstance()
    const read = vi.spyOn(app.vault, 'read')
    const parse = chatLog.parseColdChatDisplay
    vi.spyOn(chatLog, 'parseColdChatDisplay').mockImplementationOnce(async (source) => {
      await storage.refreshHistory()
      return parse(source)
    })
    expect((await storage.openDisplayPages(file))?.remaining).toBe(500)
    expect(storage.getHistory()[0]?.title).toBe('Sample')
    expect(read).toHaveBeenCalledOnce()
    await storage.readNavigationFile(file)
    expect(read).toHaveBeenCalledTimes(2)
  }
)

it('shares a pending cold read with concurrent inventory scans only until a modify event', async () => {
  const path = 'SampleChats/Concurrent.abchat'
  const content = (title: string) =>
    chatLog.serializeChat({
      metadata: { type: 'abele-chat', title },
      messages: Array.from({ length: 600 }, (_, index) => ({
        id: 'sample-' + index,
        parentId: index ? 'sample-' + (index - 1) : undefined,
        role: 'user',
        content: 'Sample message '.repeat(10),
        timestamp: index,
      })),
      internalMessages: [],
    })
  const original = content('First')
  const app = useVault([{ path, content: original }])
  const file = app.vault.getAbstractFileByPath(path) as TFile
  file.stat.size = original.length
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    chatFolder: 'SampleChats',
    chatHistory: [],
  }
  const storage = ChatStorage.getInstance()
  let release!: () => void
  const pause = new Promise<void>((resolve) => {
    release = resolve
  })
  const read = vi.spyOn(app.vault, 'read').mockImplementation(async () => {
    await pause
    return original
  })
  const opening = storage.openDisplayPages(file)
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
  const scans = [storage.refreshHistory(), storage.discussionFiles(), storage.refreshHistory()]
  await new Promise((resolve) => setTimeout(resolve, 0))
  const concurrent = read.mock.calls.length
  // Same size and timestamp, but the host has invalidated the in-flight bytes.
  const newer = content('Later')
  read.mockResolvedValue(newer)
  app.emit('vault', 'modify', file)
  const fresh = storage.openDisplayPages(file)
  release()
  await Promise.all(scans)
  expect(await opening).toBeNull()
  expect((await fresh)?.snapshot.metadata?.title).toBe('Later')
  expect(concurrent).toBe(1)
  await storage.refreshHistory()
  expect(storage.getHistory()[0]?.title).toBe('Later')
})
