import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChatService } from '@/ai/ChatService'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { OpenAIClient } from '@/ai/client/OpenAIClient'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { chatsOf } from '@/chats/chatTree'
import { createAgentTools } from '@/ai/tools'
import { parseChat } from '@/ai/ChatLog'
import { useVault } from '../helpers/testEnv'

let service: ChatService
let titleReady: Promise<void>
let releaseTitle: () => void
beforeEach(() => {
  titleReady = Promise.resolve()
  useVault([])
  AgentRegistry.destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    enabled: true,
    sequentialAuxiliary: true,
    agents: [],
    chatHistory: [],
    providers: [
      {
        id: 'sample',
        name: 'Sample',
        baseUrl: 'http://localhost/v1',
        apiKeyId: '',
        models: [
          {
            id: 'sample-model',
            name: 'Sample',
            contextWindow: 100000,
            maxTokens: 100,
            supportsReasoning: false,
          },
        ],
      },
    ],
  }
  const registry = AgentRegistry.getInstance()
  const agent = registry.create({ name: 'Sample', providerId: 'sample', modelId: 'sample-model' })
  registry.setDefault(agent.id)
  service = ChatService.getInstance()
  vi.spyOn(service, 'getSystemPrompt').mockResolvedValue('Sample assistant')
  vi.spyOn(OpenAIClient.prototype, 'stream').mockImplementation(async function* (model, system) {
    if (system.includes('chat titles')) await titleReady
    const text = system.includes('chat titles') ? 'Sample garden plan' : 'Use seasonal plants.'
    yield { type: 'text_delta', delta: text }
    yield {
      type: 'done',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text }],
        model: model.id,
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
        stopReason: 'stop',
        timestamp: 1,
      },
    }
  })
})

it('persists a title that finishes after the other background work', async () => {
  AbeleConfig.getInstance().ai.sequentialAuxiliary = false
  titleReady = new Promise((resolve) => {
    releaseTitle = resolve
  })
  const id = service.createTab()
  const session = service.getSession(id)!
  await session.sendMessage('Plan a small garden')
  await vi.waitFor(() => expect(session.summary.value).toBe('Use seasonal plants.'))
  await session.flush()
  releaseTitle()
  await vi.waitFor(() => expect(session.isGeneratingTitle.value).toBe(false))
  await session.flush()
  const file = session.currentChatFile.value!
  expect(parseChat(await GlobalStore.getInstance().app.vault.read(file)).metadata?.title).toBe(
    'Sample garden plan'
  )
  await service.tree.refresh()
  expect(chatsOf(service.tree.root.value).find((chat) => chat.id === id)?.title).toBe(
    'Sample garden plan'
  )
  await session.load(file)
  expect(service.listOpenChats().find((chat) => chat.id === id)?.title).toBe('Sample garden plan')
})

it('keeps a title chosen through the tree before the first exchange', async () => {
  const id = service.createTab()
  const session = service.getSession(id)!
  service.tree.rename(id, 'Chosen garden title')
  await vi.waitFor(() => expect(session.manualTitle.value).toBe(true))
  await session.sendMessage('Plan a small garden')
  await session.flush()
  expect(session.chatTitle.value).toBe('Chosen garden title')
  expect(service.listOpenChats().find((chat) => chat.id === id)?.title).toBe('Chosen garden title')
  expect(chatsOf(service.tree.root.value).find((chat) => chat.id === id)?.title).toBe(
    'Chosen garden title'
  )
  const file = session.currentChatFile.value!
  await session.load(file)
  expect(session.chatTitle.value).toBe('Chosen garden title')
  expect(session.manualTitle.value).toBe(true)
})
afterEach(() => service.destroy())

it('names the first exchange in the tab and tree and retains it on reopen', async () => {
  const id = service.createTab()
  const session = service.getSession(id)!
  await session.sendMessage('Plan a small garden')
  expect(session.chatTitle.value).toBe('Sample garden plan')
  expect(service.listOpenChats().find((chat) => chat.id === id)?.title).toBe('Sample garden plan')
  expect(chatsOf(service.tree.root.value).find((chat) => chat.id === id)?.title).toBe(
    'Sample garden plan'
  )
  await session.flush()
  const file = session.currentChatFile.value!
  const saved = parseChat(await GlobalStore.getInstance().app.vault.read(file))
  expect(saved.metadata?.title).toBe('Sample garden plan')
  await session.load(file)
  expect(service.listOpenChats().find((chat) => chat.id === id)?.title).toBe('Sample garden plan')
})

it('renames only the owning chat and persists later appends to the renamed file', async () => {
  const other = service.getSession(service.createTab())!
  other.chatTitle.value = 'Sample occupied'
  await other.createInDirectory('Sample chats')
  const session = service.getSession(service.createTab())!
  session.chatTitle.value = 'Sample opening'
  await session.createInDirectory('Sample chats')
  await session.addUserNote('Opening note')
  const tool = createAgentTools({ session }).find(({ name }) => name === 'rename_chat')!
  expect(session.needsApproval(tool.name)).toBe(true)
  await Promise.all([session.save(), tool.execute('sample', { title: ' Sample revised ' })])
  await session.addUserNote('Next note')
  await session.saveForRelease()
  const { vault } = GlobalStore.getInstance().app
  const files = vault.getFiles().filter(({ extension }) => extension === 'abchat')
  expect(files).toHaveLength(2)
  expect(other.manualTitle.value).toBe(false)
  const file = session.currentChatFile.value!
  expect(file.path).toBe('Sample chats/Sample revised.abchat')
  const saved = parseChat(await vault.read(file))
  expect(saved.metadata).toMatchObject({ title: 'Sample revised', manualTitle: true })
  expect(saved.messages.map(({ content }) => content)).toEqual(['Opening note', 'Next note'])
  await expect(tool.execute('sample', { title: 'Sample revised' })).rejects.toThrow('already')
  for (const title of ['', '   ', 'first\nsecond', 'x'.repeat(181)]) {
    await expect(tool.execute('sample', { title })).rejects.toThrow()
  }
  await tool.execute('sample', { title: 'Sample occupied' })
  expect(session.currentChatFile.value?.basename).toBe('Sample occupied 2')
  expect(other.currentChatFile.value?.basename).toBe('Sample occupied')
  await tool.execute('sample', { title: 'Sample / revised' })
  expect(session.currentChatFile.value?.basename).toBe('Sample - revised')
  session.kind = 'comment'
  expect(createAgentTools({ session }).some(({ name }) => name === 'rename_chat')).toBe(false)
  session.kind = 'run'
  expect(createAgentTools({ session }).some(({ name }) => name === 'rename_chat')).toBe(false)
})

it('renames the display title when manual renames preserve a fixed filename', async () => {
  AbeleConfig.getInstance().ai.chatFolder = 'Sample chats/Fixed'
  const session = service.getSession(service.createTab())!
  await session.createInDirectory('Sample chats')
  const file = session.currentChatFile.value!
  const originalPath = file.path
  const tool = createAgentTools({ session }).find(({ name }) => name === 'rename_chat')!
  await tool.execute('sample', { title: 'Sample display title' })
  expect(file.path).toBe(originalPath)
  const { vault } = GlobalStore.getInstance().app
  expect(parseChat(await vault.read(file)).metadata).toMatchObject({
    title: 'Sample display title',
    manualTitle: true,
  })
})

it.each([false, true])(
  'handles a streamed rename request (background wake: %s)',
  async (background) => {
    const session = service.getSession(service.createTab())!
    session.chatTitle.value = 'Sample opening'
    await session.createInDirectory('Sample chats')
    let callSent = false
    vi.mocked(OpenAIClient.prototype.stream).mockImplementation(async function* (model, system) {
      const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 }
      if (system === 'Sample assistant' && !callSent) {
        callSent = true
        yield {
          type: 'done',
          message: {
            role: 'assistant',
            content: [
              {
                type: 'toolCall',
                id: 'sample-rename',
                name: 'rename_chat',
                arguments: { title: 'Sample finished' },
              },
            ],
            model: model.id,
            usage,
            stopReason: 'toolUse',
            timestamp: 1,
          },
        }
        return
      }
      const text = system === 'Sample assistant' ? 'Sample continuation' : 'Auxiliary response'
      yield { type: 'text_delta', delta: text }
      yield {
        type: 'done',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text }],
          model: model.id,
          usage,
          stopReason: 'stop',
          timestamp: 2,
        },
      }
    })

    if (background) {
      const rename = vi.spyOn(session, 'renameChat')
      const owner = await session.ensureDelegationParentId()
      expect(
        await session.wakeForBackgroundTasks(owner, { id: 'sample', sequences: [1] }, () => true)
      ).toBe(true)
      expect(callSent).toBe(true)
      expect(session.pendingToolCalls.value).toHaveLength(0)
      expect(rename).not.toHaveBeenCalled()
      return
    }
    await session.sendMessage('Rename this conversation')
    expect(session.pendingToolCalls.value[0]?.name).toBe('rename_chat')
    await session.approveToolCall()
    await session.sendMessage('Next turn')
    await session.saveForRelease()
    const { vault } = GlobalStore.getInstance().app
    const files = vault.getFiles().filter(({ extension }) => extension === 'abchat')
    expect(files.map(({ basename }) => basename)).toEqual(['Sample finished'])
    const saved = parseChat(await vault.read(files[0]))
    expect(saved.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          toolName: 'rename_chat',
          toolResult: expect.stringContaining('Chat renamed.'),
        }),
        expect.objectContaining({ content: 'Sample continuation' }),
        expect.objectContaining({ content: 'Next turn' }),
      ])
    )
  }
)
