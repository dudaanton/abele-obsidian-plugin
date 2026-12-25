import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { Notice, type TFile } from 'obsidian'
import { ChatSession } from '@/ai/ChatSession'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { ChatService } from '@/ai/ChatService'
import { ChatStorage } from '@/ai/ChatStorage'
import { ChatSummarizer } from '@/ai/ChatSummarizer'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { serializeChat, parseChat } from '@/ai/ChatLog'
import { browserChatPageDisk } from '@/ai/chatPages'
import type { ChatMessage } from '@/ai/types'
import type { Message } from '@/ai/client'
import { useVault } from '../helpers/testEnv'

afterEach(() => {
  ChatService.getInstance().destroy()
  ChatStorage.destroy()
  vi.restoreAllMocks()
})

async function openPagedFixture(
  name: string,
  last?: ChatMessage,
  internalMessages: Message[] = []
) {
  const path = `SampleChats/${name}.abchat`
  const messages: ChatMessage[] = Array.from({ length: 1001 }, (_, index) => ({
    id: `sample-${index}`,
    parentId: index ? `sample-${index - 1}` : undefined,
    role: 'user',
    content: `Sample question ${index}`,
    timestamp: index + 1,
  }))
  if (last) messages[1000] = { ...last, id: 'sample-1000', parentId: 'sample-999' }
  const app = useVault([
    {
      path,
      content: serializeChat({
        metadata: { type: 'abele-chat', activeLeafId: 'sample-1000' },
        messages,
        internalMessages,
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
  const file = app.vault.getAbstractFileByPath(path) as TFile
  await ChatStorage.getInstance().loadChat(file)
  const session = new ChatSession(ChatService.getInstance())
  await session.load(file)
  expect(session.historyIsPaged).toBe(true)
  return { file, session }
}

it('drops a send when New chat replaces its paged conversation during archive hydration', async () => {
  const { session } = await openPagedFixture('Interrupted-send')
  const storage = ChatStorage.getInstance()
  const loadChat = storage.loadChat.bind(storage)
  let releaseRead!: () => void
  const readHeld = new Promise<void>((resolve) => {
    releaseRead = resolve
  })
  let readStarted!: () => void
  const started = new Promise<void>((resolve) => {
    readStarted = resolve
  })
  vi.spyOn(storage, 'loadChat').mockImplementationOnce(async (file, prepared) => {
    readStarted()
    await readHeld
    return loadChat(file, prepared)
  })
  const run = vi
    .spyOn(session as never, 'runAgentLoop' as never)
    .mockResolvedValue(undefined as never)
  try {
    const generation = session.generation
    const sending = session.sendMessage('Old conversation request')
    await started
    const resetting = session.reset()
    await vi.waitFor(() => expect(session.generation).toBe(generation + 1))
    releaseRead()
    await Promise.all([sending, resetting])
    expect(session.messages.value).toEqual([])
    expect(session.messagesForModel()).toEqual([])
    expect(run).not.toHaveBeenCalled()
  } finally {
    releaseRead()
    session.destroy()
  }
}, 10_000)

it('recovers a saved letter reply when hydrating a paged transcript', async () => {
  const { session } = await openPagedFixture(
    'Interrupted-letter',
    {
      id: 'sample-1000',
      role: 'tool-call',
      content: '',
      timestamp: 1001,
      toolCallId: 'sample-letter',
      toolStatus: 'approved',
      chatLetter: { to: { id: 'sample-target', title: 'Sample target' }, reply: 'Saved reply' },
    },
    [
      {
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'sample-letter', name: 'node_read', arguments: {} }],
        timestamp: 1001,
        chatMessageId: 'sample-1000',
      },
    ]
  )
  try {
    await session.ensureCompleteHistory()
    expect(session.messagesForModel()).toContainEqual(
      expect.objectContaining({
        role: 'toolResult',
        toolCallId: 'sample-letter',
        content: [{ type: 'text', text: 'Saved reply' }],
      })
    )
    expect(session.messages.value.at(-1)?.toolResult).toBe('Saved reply')
  } finally {
    session.destroy()
  }
})

it.each([false, true])(
  'keeps paged history complete without eager transcript reads (attention: %s)',
  async (withAttention) => {
    const path = `SampleChats/Paged-${withAttention ? 'settled' : 'empty'}.abchat`
    const messages = Array.from({ length: 2050 }, (_, i) => ({
      id: `sample-${i}`,
      parentId: i ? `sample-${i - 1}` : undefined,
      role: 'user' as const,
      content: `Sample question ${i}`,
      timestamp: i + 1,
    }))
    const internalMessages = messages.map((message) => ({
      role: 'user' as const,
      content: message.content,
      timestamp: message.timestamp,
      chatMessageId: message.id,
    }))
    const app = useVault([
      {
        path,
        content: serializeChat({
          metadata: {
            type: 'abele-chat',
            activeLeafId: messages.at(-1)!.id,
            ...(withAttention
              ? {
                  attention: {
                    resolved: ['old-approval'],
                    tools: { 'old-approval': 'done' as const },
                  },
                }
              : {}),
          },
          messages,
          internalMessages,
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
    const file = app.vault.getAbstractFileByPath(path) as TFile
    const original = new ChatSession(ChatService.getInstance())
    await original.load(file)
    original.chatTitle.value = 'Sample paged conversation'
    await original.save()
    original.destroy()
    const reads = vi.spyOn(app.vault, 'read')
    const reopened = new ChatSession(ChatService.getInstance())
    try {
      await reopened.load(file)
      expect(reads.mock.calls.filter(([read]) => read === file)).toHaveLength(0)
      expect(reopened.messages.value).toHaveLength(50)
      expect(reopened.archivedMessageCount.value).toBe(2000)
      if (withAttention) {
        // A later disk attention scan may see the complete ledger. It must not restore
        // settled tool facts into the reactive view of an unopened archive.
        reopened.applyAttentionTruth({
          type: 'abele-chat',
          attention: {
            resolved: ['old-approval'],
            tools: { 'old-approval': 'done' },
          },
        })
        expect(reopened.attention.value.tools).toEqual({})
        expect(reopened.attention.value.resolved).toBeUndefined()
      }
      await new Promise((resolve) => setTimeout(resolve, 750))
      expect(reads.mock.calls.filter(([read]) => read === file)).toHaveLength(0)
      await reopened.reconcileForSelectionReturn()
      expect(reads.mock.calls.filter(([read]) => read === file)).toHaveLength(0)
      await reopened.saveForRelease()
      expect(reads.mock.calls.filter(([read]) => read === file)).toHaveLength(0)
      await reopened.loadOlderPage()
      expect(reopened.messages.value).toHaveLength(550)
      expect(reopened.messages.value[0].parentId).toBe('sample-1499')
      reopened.chatTitle.value = 'Edited sample title'
      const process = app.vault.process.bind(app.vault)
      vi.spyOn(app.vault, 'process').mockImplementationOnce(async (file, update) => {
        const written = await process(file, update)
        // An edit arriving during IO belongs to the next save, not to this revision's cache.
        reopened.messages.value.at(-1)!.content = 'Uncommitted sample edit'
        return written
      })
      await reopened.save()
      const saved = parseChat(await app.vault.read(file))
      expect(saved.messages).toEqual(messages)
      expect(saved.internalMessages).toEqual(internalMessages)
      if (withAttention) expect(saved.metadata?.attention?.resolved).toContain('old-approval')
      expect(saved.metadata?.title).toBe('Edited sample title')
      expect(reopened.archivedMessageCount.value).toBe(0)
      const cached = await ChatStorage.getInstance().recentPages(file)
      expect(cached!.snapshot.messages.at(-1)!.content).toBe(messages.at(-1)!.content)
      const viewer = new ChatSession(ChatService.getInstance())
      try {
        await viewer.load(file)
        expect(viewer.archivedMessageCount.value).toBe(2000)
        await browserChatPageDisk()!.removePrefix!(`${app.vault.getResourcePath(file)}/`)
        await viewer.prepareHistorySearch()
        expect(viewer.messages.value).toEqual(messages)
        expect(viewer.historyIsPaged).toBe(false)
      } finally {
        viewer.destroy()
      }
      const damagedViewer = new ChatSession(ChatService.getInstance())
      try {
        await damagedViewer.load(file)
        const disk = browserChatPageDisk()!
        const key = app.vault.getResourcePath(file)
        const head = JSON.parse((await disk.read(`${key}/head`))!)
        await disk.remove!(`${key}/${head.pages[0]}/0`)
        await damagedViewer.prepareHistorySearch()
        expect(damagedViewer.messages.value).toEqual(messages)
        const repaired = await ChatStorage.getInstance().recentPages(file)
        const archived = []
        while (repaired!.remaining) archived.unshift(...(await repaired!.older()))
        expect([...archived, ...repaired!.snapshot.messages]).toEqual(messages)
      } finally {
        damagedViewer.destroy()
      }
      const summaryViewer = new ChatSession(ChatService.getInstance())
      const recapViewer = new ChatSession(ChatService.getInstance())
      const summary = vi
        .spyOn(ChatSummarizer.prototype, 'generateSummary')
        .mockResolvedValue(undefined)
      const recap = vi.spyOn(ChatSummarizer.prototype, 'generateRecap').mockResolvedValue(undefined)
      try {
        await summaryViewer.load(file)
        await recapViewer.load(file)
        expect(summaryViewer.historyIsPaged).toBe(true)
        expect(recapViewer.historyIsPaged).toBe(true)
        recapViewer.touched.value = [{ path: 'SampleNotes/Changed.md', at: '2025-01-01T00:00:00Z' }]
        recapViewer.recap.value = ''
        await summaryViewer.generateSummary()
        recapViewer.recapIfMissing()
        await vi.waitFor(() => expect(recap).toHaveBeenCalledOnce())
        expect(summary).toHaveBeenCalledOnce()
        expect.soft(summaryViewer.messages.value).toHaveLength(messages.length)
        expect.soft(summaryViewer.messagesForModel()).toHaveLength(internalMessages.length)
        expect.soft(recapViewer.messages.value).toHaveLength(messages.length)
        expect.soft(recapViewer.messagesForModel()).toHaveLength(internalMessages.length)
      } finally {
        summaryViewer.destroy()
        recapViewer.destroy()
        summary.mockRestore()
        recap.mockRestore()
      }
    } finally {
      reopened.destroy()
    }
  }
)

it('reads the active source first on repeated restores with warm display pages', async () => {
  const paths = ['SampleChats/background.abchat', 'SampleChats/active.abchat']
  const app = useVault(
    paths.map((path) => ({
      path,
      content: serializeChat({
        metadata: { type: 'abele-chat' },
        messages: [
          {
            id: 'sample-question',
            role: 'user',
            content: 'Sample question',
            timestamp: 1,
          },
        ],
        internalMessages: [],
      }),
    }))
  )
  AgentRegistry.destroy()
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, enabled: true, agents: [] }
  ChatService.getInstance().destroy()
  const service = ChatService.getInstance()
  const load = vi.spyOn(ChatStorage.getInstance(), 'loadChat')
  for (let run = 0; run < 2; run++) {
    app.saveLocalStorage('abele-agent-tabs', {
      tabs: paths.map((chatFilePath) => ({ chatFilePath })),
      activeIndex: 1,
    })
    load.mockClear()
    await service.restoreTabs()
    expect(load.mock.calls[0]?.[0].path).toBe(paths[1])
    expect(service.activeSession.value?.currentChatFile.value?.path).toBe(paths[1])
    expect(
      service.tabOrder.value.map((id) => service.getSession(id)?.currentChatFile.value?.path)
    ).toEqual(paths)
  }
})

const moves: [string, (session: ChatSession) => unknown][] = [
  ['branching', (session) => session.createBranch('sample-500')],
  ['switching a branch', (session) => session.switchBranch('sample-500', false)],
  ['repeating a message', (session) => session.repeatMessage('sample-500')],
  [
    'answering again',
    async (session) => (await session.readWholeHistory()) && session.retryFromMessage('sample-500'),
  ],
]
it.each(moves)(
  'says so and changes nothing when %s cannot read the history, and works the next time',
  async (_name, move) => {
    const { session } = await openPagedFixture('Unread')
    vi.spyOn(session as never, 'runAgentLoop' as never).mockResolvedValue(undefined as never)
    const unhandled: unknown[] = []
    const listen = (reason: unknown) => void unhandled.push(reason)
    process.on('unhandledRejection', listen)
    const before = {
      leaf: session.branchLeafId,
      shown: session.messages.value.map((m) => m.id),
      paged: session.historyIsPaged,
    }
    Notice.shown.length = 0
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(ChatStorage.getInstance(), 'loadChat').mockRejectedValueOnce(
      new Error('Sample disk is busy')
    )
    try {
      await move(session)
      await vi.waitFor(() => expect(Notice.shown).toHaveLength(1))
      await new Promise((resolve) => setTimeout(resolve, 5))
      expect(unhandled).toEqual([])
      expect(JSON.stringify(Notice.shown)).toContain('Sample disk is busy')
      expect({
        leaf: session.branchLeafId,
        shown: session.messages.value.map((m) => m.id),
        paged: session.historyIsPaged,
      }).toEqual(before)

      await move(session)
      await vi.waitFor(() => expect(session.branchLeafId).not.toBe(before.leaf))
      expect(Notice.shown).toHaveLength(1)
    } finally {
      process.off('unhandledRejection', listen)
      // What the move changed is still being written: the next case, or the end, waits for it.
      await session.flush()
      session.destroy()
    }
  }
)
