/**
 * What a chat holds is not lost when its tab, or the plugin, goes away under it.
 *
 * The service, the sessions and the storage are real, over an in-memory vault; only the model
 * is a stand-in, held open so a test can act in the middle of a reply.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { Notice, TFile } from 'obsidian'
import { ChatService } from '@/ai/ChatService'
import { ChatSession } from '@/ai/ChatSession'
import { ChatStorage } from '@/ai/ChatStorage'
import { ChatSummarizer } from '@/ai/ChatSummarizer'
import { closeActiveTab } from '@/ai/chatTabKeys'
import { parseChat, serializeChat } from '@/ai/ChatLog'
import { OpenAIClient } from '@/ai/client/OpenAIClient'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import type { FakeApp } from '../helpers/fakeVault'
import { useVault } from '../helpers/testEnv'
import { destroyChatsAfterEach } from '../helpers/chatTeardown'
import { deferred } from '../helpers/deferred'

const OTHER = 'Samples/Chats/other-sample.abchat'
const STOPPED = 'Stopped by you'

let app: FakeApp
let service: ChatService
let requests: number

destroyChatsAfterEach()

beforeEach(() => {
  app = useVault([
    {
      path: OTHER,
      content: serializeChat({
        metadata: { type: 'abele-chat', title: 'Other sample', created: '2026-01-01' },
        messages: [{ id: 'other-1', role: 'user', content: 'Other question', timestamp: 1 }],
        internalMessages: [
          { role: 'user', content: 'Other question', timestamp: 1, chatMessageId: 'other-1' },
        ],
      }),
    },
  ])
  AgentRegistry.destroy()
  ChatStorage.destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    enabled: true,
    agents: [],
    defaultAgentId: '',
    chatHistory: [],
    chatFolder: 'Samples/Chats/{{name}}',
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
  }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  const agents = AgentRegistry.getInstance()
  agents.setDefault(agents.create({ name: 'Sample', providerId: 'p1', modelId: 'm1' }).id)
  ;(ChatService as unknown as { instance: ChatService | null }).instance = null
  service = ChatService.getInstance()
  vi.spyOn(service, 'getSystemPrompt').mockResolvedValue('')
  for (const key of [
    'generateTitle',
    'generateSummary',
    'generateRecap',
    'autoCompactIfNeeded',
  ] as const)
    vi.spyOn(ChatSummarizer.prototype, key).mockResolvedValue(undefined)
  requests = 0
  Notice.shown.length = 0
})

afterEach(() => {
  service.destroy()
  ChatStorage.destroy()
  vi.restoreAllMocks()
})

/** A model that shows some text and then waits to be released, or stopped. */
function heldReply(text = 'Partial answer') {
  const gate = deferred<void>()
  vi.spyOn(OpenAIClient.prototype, 'stream').mockImplementation(
    async function* (_model, _prompt, _messages, _tools, options) {
      requests++
      yield { type: 'text_delta', delta: text }
      const stopped = new Promise<void>((resolve) =>
        options?.signal?.addEventListener('abort', () => resolve(), { once: true })
      )
      await Promise.race([gate.promise, stopped])
      if (options?.signal?.aborted) return
      yield {
        type: 'done',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text }],
          model: 'm1',
          stopReason: 'stop',
          timestamp: 1,
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
        },
      }
    }
  )
  return gate
}

const other = () => app.vault.getAbstractFileByPath(OTHER) as TFile
const chatFiles = () => app.vault.getFiles().filter((file) => file.extension === 'abchat')
const read = async (path: string) =>
  parseChat(await app.vault.read(app.vault.getAbstractFileByPath(path) as TFile))
const streaming = (session: ChatSession, text = 'Partial answer') =>
  vi.waitFor(() => expect(session.streamingContent.value).toBe(text))

describe('opening another chat from the history', () => {
  it('leaves a working chat in its own tab', async () => {
    const gate = heldReply()
    const tab = service.createTab()
    const working = service.getSession(tab)!
    const turn = working.sendMessage('Sample question')
    await streaming(working)

    await service.openChatInTab(tab, other())

    expect(service.getSession(tab)).toBe(working)
    expect(working.isStreaming.value).toBe(true)
    expect(service.activeSession.value).not.toBe(working)
    expect(service.activeSession.value?.currentChatFile.value?.path).toBe(OTHER)
    gate.resolve()
    await turn
    expect(working.messages.value.at(-1)?.content).toBe('Partial answer')
    expect(
      service.activeSession.value?.messages.value.some((m) => m.content.startsWith(STOPPED))
    ).toBe(false)
  })

  it('leaves an unsent draft in its own tab', async () => {
    const tab = service.createTab()
    const holder = service.getSession(tab)!
    holder.draft.value.text = 'Sample unsent words'
    await service.openChatInTab(tab, other())
    expect(service.getSession(tab)).toBe(holder)
    expect(holder.draft.value.text).toBe('Sample unsent words')
    expect(holder.currentChatFile.value).toBeNull()
  })

  it('still reuses an idle tab', async () => {
    const tab = service.createTab()
    const before = service.tabOrder.value.length
    await service.openChatInTab(tab, other())
    expect(service.tabOrder.value).toHaveLength(before)
    expect(service.getSession(tab)!.currentChatFile.value?.path).toBe(OTHER)
  })
})

it('does not put the stop of a replaced conversation into the new one', async () => {
  heldReply()
  const session = service.getSession(service.createTab())!
  const turn = session.sendMessage('Sample question')
  await streaming(session)
  await session.reset()
  await turn
  await flushPromises()
  expect(session.messages.value).toEqual([])
})

it('writes unsaved changes to the same file when the plugin unloads', async () => {
  heldReply('Sample answer').resolve()
  const session = service.getSession(service.createTab())!
  await session.sendMessage('Sample question')
  await session.flush()
  const path = session.currentChatFile.value!.path
  const before = chatFiles().length

  session.chatTitle.value = 'Sample later title'
  session.markDirty()
  service.destroy()

  await vi.waitFor(async () =>
    expect((await read(path)).metadata?.title).toBe('Sample later title')
  )
  await flushPromises()
  expect(chatFiles()).toHaveLength(before)
})

it('keeps the text already shown, and the queue, when the tab closes during a reply', async () => {
  heldReply()
  const tab = service.createTab()
  const session = service.getSession(tab)!
  void session.sendMessage('Sample question')
  await streaming(session)
  await session.sendMessage('Sample follow-up')
  await session.flush()
  const path = session.currentChatFile.value!.path

  await service.closeTab(tab)
  await flushPromises()

  expect(service.getSession(tab)).toBeNull()
  const saved = await read(path)
  const contents = saved.messages.map((m) => m.content)
  expect(contents).toContain('Partial answer')
  expect(contents.at(-1)).toContain(STOPPED)
  expect(saved.metadata?.queuedMessages?.map((q) => q.content)).toEqual(['Sample follow-up'])
  expect(requests).toBe(1)
})

it('adds files to a held draft beside the ones it already has', () => {
  const session = service.getSession(service.createTab())!
  ;(session as unknown as { appendChatMessage(m: unknown): void }).appendChatMessage({
    id: 'sample-draft',
    role: 'user',
    content: 'Sample draft',
    attachments: ['sample-first.png'],
    draft: true,
    timestamp: 1,
  })
  session.updateDraftContent('sample-draft', 'Edited', undefined, ['sample-image.png'])
  expect(session.allMessages.value.find((m) => m.id === 'sample-draft')).toMatchObject({
    content: 'Edited',
    attachments: ['sample-first.png', 'sample-image.png'],
  })
})

it.each(['reply', 'approval'])('does not accept a skill during a pending %s', async (state) => {
  const session = service.getSession(service.createTab())!
  if (state === 'reply') session.isStreaming.value = true
  else
    session.pendingToolCalls.value = [
      { type: 'toolCall', id: 'sample-call', name: 'sample_action', arguments: {} },
    ]
  const accepted = vi.fn()
  await session.injectSkill('sample-skill', 'do this', accepted)
  expect(accepted).not.toHaveBeenCalled()
  expect(session.messages.value).toEqual([])
  expect(Notice.shown.join(' ')).toContain('busy')
})

describe('a chat that cannot be saved', () => {
  const unsaved = () => Notice.shown.filter((text) => text.includes('unsaved changes')).length

  it('says so once until a save succeeds again', async () => {
    heldReply('Sample answer').resolve()
    const save = vi
      .spyOn(ChatStorage.getInstance(), 'saveChat')
      .mockRejectedValue(new Error('Sample disk failure'))
    const session = service.getSession(service.createTab())!
    await session.sendMessage('Sample question')
    await session.save()
    expect(unsaved()).toBe(1)

    save.mockRestore()
    await session.save()
    vi.spyOn(ChatStorage.getInstance(), 'saveChat').mockRejectedValue(new Error('Sample again'))
    session.chatTitle.value = 'Sample later title'
    await session.save()
    expect(unsaved()).toBe(2)
  })

  it('says why the tab stays when the close key is pressed', async () => {
    const tab = service.createTab()
    vi.spyOn(service.getSession(tab)!, 'saveForRelease').mockRejectedValue(
      new Error('Sample save failure')
    )
    service.createTab()
    service.switchTab(tab)
    closeActiveTab(service)
    await vi.waitFor(() => expect(Notice.shown.join()).toContain('Sample save failure'))
    expect(service.tabOrder.value).toContain(tab)
  })
})
