import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import type { TFile } from 'obsidian'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { ChatStorage } from '@/ai/ChatStorage'
import { ChatSummarizer } from '@/ai/ChatSummarizer'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { serializeChat, parseChat } from '@/ai/ChatLog'
import { browserChatPageDisk } from '@/ai/chatPages'
import { useVault } from '../helpers/testEnv'

afterEach(() => {
  ChatService.getInstance().destroy()
  ChatStorage.destroy()
  vi.restoreAllMocks()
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
      const append = app.vault.append.bind(app.vault)
      vi.spyOn(app.vault, 'append').mockImplementationOnce(async (file, data) => {
        await append(file, data)
        // An edit arriving during IO belongs to the next save, not to this revision's cache.
        reopened.messages.value.at(-1)!.content = 'Uncommitted sample edit'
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
