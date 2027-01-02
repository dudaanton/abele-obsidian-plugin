import { createCompactContextTool } from '@/ai/tools/CompactContextTool'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { ChatStorage } from '@/ai/ChatStorage'
import { parseChat, serializeChat, type ChatSnapshot } from '@/ai/ChatLog'
import { Notice, TFile } from 'obsidian'
import { ChatSummarizer } from '@/ai/ChatSummarizer'
import { OpenAIClient } from '@/ai/client/OpenAIClient'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type ChatMessage } from '@/ai/types'
import type { AgentTool, AssistantMessage, Message, StreamEvent } from '@/ai/client'
import { useVault } from '../helpers/testEnv'

let session: ChatSession
let requests: Message[][]
let helpers: Message[][]
let usage: number
let resultText: string
let helperError: boolean
let stopDuringSummary: boolean
let extraToolStep: boolean
let queueCorrection: boolean
let requestCompaction: boolean
let repeatCompaction: boolean
let duplicateCompaction: boolean

const reply = (content: AssistantMessage['content'], total: number): AssistantMessage => ({
  role: 'assistant',
  content,
  model: 'sample-model',
  usage: { input: total, output: 0, totalTokens: total, cacheRead: 0, cacheWrite: 0 },
  stopReason: content.some((part) => part.type === 'toolCall') ? 'toolUse' : 'stop',
  timestamp: 1,
})

function seedCompactedRevision(storedCorrection: boolean) {
  const original: ChatMessage = {
    id: 'sample-old-reply',
    parentId: 'sample-old-question',
    role: 'assistant',
    content: 'Corrected sample fact.',
    timestamp: 2,
    revisions: [
      {
        proposal: 'sample-proposal',
        before: 'Original sample fact.',
        after: 'Corrected sample fact.',
        author: 'sample-reviewer',
        at: 3,
        highlights: [],
      },
    ],
  }
  const internals = session as unknown as {
    allChatMessages: ChatMessage[]
    allInternalMessages: Message[]
    activeLeafId: string
  }
  internals.allChatMessages = [
    { id: 'sample-old-question', role: 'user', content: 'Check the sample fact.', timestamp: 1 },
    original,
  ]
  internals.allInternalMessages = [
    {
      role: 'user',
      content: 'Check the sample fact.',
      timestamp: 1,
      chatMessageId: 'sample-old-question',
    },
    { ...reply([{ type: 'text', text: 'Original sample fact.' }], 50), chatMessageId: original.id },
  ]
  internals.activeLeafId = original.id
  session.updateVisibleMessages()
  session.applyCompactSummary('Prior sample summary.')
  if (storedCorrection) internals.allInternalMessages.push(session.messagesForModel().at(-1)!)
  return internals
}

beforeEach(() => {
  useVault([])
  AgentRegistry.destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    agents: [],
    defaultAgentId: '',
    providers: [
      {
        id: 'sample-provider',
        name: 'Sample',
        baseUrl: 'http://localhost/v1',
        apiKeyId: '',
        models: [
          {
            id: 'sample-model',
            name: 'Sample',
            contextWindow: 1000,
            maxTokens: 100,
            supportsReasoning: false,
          },
        ],
      },
    ],
  }
  const registry = AgentRegistry.getInstance()
  const agent = registry.create({
    name: 'Sample',
    providerId: 'sample-provider',
    modelId: 'sample-model',
  })
  registry.setDefault(agent.id)
  session = new ChatSession(ChatService.getInstance())
  vi.spyOn(session, 'save').mockResolvedValue(undefined)
  vi.spyOn(ChatService.getInstance(), 'getSystemPrompt').mockResolvedValue('Sample system prompt')
  for (const method of ['generateTitle', 'generateSummary', 'generateRecap'] as const) {
    vi.spyOn(ChatSummarizer.prototype, method).mockResolvedValue(undefined)
  }
  const tool: AgentTool = {
    name: 'sample_tool',
    label: 'Sample',
    description: 'Sample tool',
    parameters: {},
    execute: async (id) => ({
      content: [{ type: 'text', text: id === 'call-one' ? resultText : 'second result' }],
      ...(id === 'call-two'
        ? {
            injectMessages: [
              {
                role: 'user' as const,
                content: [
                  { type: 'image_url' as const, image_url: { url: 'data:image/png;base64,AAA' } },
                ],
                timestamp: 2,
              },
            ],
          }
        : {}),
    }),
  }
  const internals = session as unknown as { getTools(): AgentTool[]; needsApproval(): boolean }
  vi.spyOn(internals, 'getTools').mockReturnValue([tool])
  vi.spyOn(internals, 'needsApproval').mockReturnValue(false)
  requests = []
  helpers = []
  usage = 920
  resultText = 'first result'
  helperError = false
  stopDuringSummary = false
  extraToolStep = false
  queueCorrection = false
  requestCompaction = false
  repeatCompaction = false
  duplicateCompaction = false
  // Compaction now preserves the latest owner turn, so provide older work to replace.
  const history = session as unknown as {
    allChatMessages: ChatMessage[]
    allInternalMessages: Message[]
    activeLeafId: string
  }
  history.allChatMessages = [
    { id: 'sample-prior-user', role: 'user', content: 'Previous finished task', timestamp: 0 },
    {
      id: 'sample-prior-answer',
      parentId: 'sample-prior-user',
      role: 'assistant',
      content: 'Previously finished',
      timestamp: 1,
    },
  ]
  history.allInternalMessages = [
    {
      role: 'user',
      content: 'Previous finished task',
      timestamp: 0,
      chatMessageId: 'sample-prior-user',
    },
    {
      ...reply([{ type: 'text', text: 'Previously finished' }], 50),
      chatMessageId: 'sample-prior-answer',
    },
  ]
  history.activeLeafId = 'sample-prior-answer'
  session.updateVisibleMessages()
  vi.spyOn(OpenAIClient.prototype, 'stream').mockImplementation(
    async function* (_model, system, messages): AsyncGenerator<StreamEvent> {
      if (
        typeof messages.at(-1)?.content === 'string' &&
        String(messages.at(-1)?.content).includes('Do not call tools')
      ) {
        helpers.push(structuredClone(messages))
        if (stopDuringSummary) session.abort()
        if (helperError) yield { type: 'error', error: 'Sample summary failure' }
        else {
          yield { type: 'text_delta', delta: 'Continue the sample request.' }
          yield {
            type: 'done',
            message: reply([{ type: 'text', text: 'Continue the sample request.' }], 50),
          }
        }
        return
      }
      requests.push(structuredClone(messages))
      if (queueCorrection && requests.length === 1)
        await session.sendMessage('Preserve the sample correction')
      const content: AssistantMessage['content'] =
        requests.length === 1
          ? [
              requestCompaction
                ? {
                    type: 'toolCall',
                    id: 'call-one',
                    name: 'compact_context',
                    arguments: { keep: 'Retain the sample checkpoint' },
                  }
                : { type: 'toolCall', id: 'call-one', name: 'sample_tool', arguments: {} },
              duplicateCompaction
                ? {
                    type: 'toolCall',
                    id: 'call-two',
                    name: 'compact_context',
                    arguments: { keep: 'Retain the duplicate directive' },
                  }
                : { type: 'toolCall', id: 'call-two', name: 'sample_tool', arguments: {} },
            ]
          : repeatCompaction && requests.length === 2
            ? [
                {
                  type: 'toolCall',
                  id: 'call-repeat',
                  name: 'compact_context',
                  arguments: { keep: 'Retain the sample image' },
                },
                { type: 'toolCall', id: 'call-image', name: 'sample_tool', arguments: {} },
              ]
            : extraToolStep && requests.length === 2
              ? [{ type: 'toolCall', id: 'call-three', name: 'sample_tool', arguments: {} }]
              : [{ type: 'text', text: 'Finished' }]
      yield {
        type: 'done',
        message: reply(
          content,
          requests.length === 1 || (extraToolStep && requests.length === 2) ? usage : 50
        ),
      }
    }
  )
})

afterEach(() => {
  session.destroy()
  vi.restoreAllMocks()
})

describe('automatic compaction inside a tool loop', () => {
  it.each([10, 800])(
    'answers a legacy context with no usage and %i words of history',
    async (size) => {
      usage = 50
      AbeleConfig.getInstance().ai.providers[0].models[0].contextWindow = 2000
      AbeleConfig.getInstance().ai.agents[0].compactAtTokens = 600
      const history = (session as unknown as { allInternalMessages: Message[] }).allInternalMessages
      history[1] = {
        role: 'assistant',
        content: 'sample '.repeat(size),
        timestamp: 1,
        chatMessageId: 'sample-prior-answer',
      } as unknown as Message
      vi.mocked(session.getTools).mockReturnValue([
        ...session.getTools(),
        createCompactContextTool(),
      ])
      await session.sendMessage('Inspect the sample')
      expect(session.messages.value.at(-1)?.content).toBe('Finished')
      expect(
        requests[0].some(
          (message) => message.role === 'system' && message.compactionNotice !== undefined
        )
      ).toBe(size === 800)
    }
  )

  it('continues with ordinary history when proactive measurement throws', async () => {
    const failure = new Error('Sample measurement error')
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(session.summarizer, 'measureContext').mockRejectedValue(failure)
    vi.mocked(session.getTools).mockReturnValue([...session.getTools(), createCompactContextTool()])
    await session.sendMessage('Inspect the sample')
    expect(session.messages.value.at(-1)?.content).toBe('Finished')
    expect(
      requests[0].some(
        (message) => message.role === 'system' && message.compactionNotice !== undefined
      )
    ).toBe(false)
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('compaction'), failure)
  })

  it('stops without a provider request when aborted during measurement', async () => {
    vi.mocked(session.getTools).mockReturnValue([...session.getTools(), createCompactContextTool()])
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(session.summarizer, 'measureContext').mockImplementation(async (options) => {
      session.abort()
      options?.signal?.throwIfAborted()
      throw new Error('The sample signal was not aborted')
    })
    await session.sendMessage('Inspect the sample')
    expect(requests).toEqual([])
    expect(warning).not.toHaveBeenCalled()
  })

  it('refuses manual compaction while approval is pending', async () => {
    vi.spyOn(session, 'needsApproval').mockReturnValue(true)
    await session.sendMessage('Inspect the sample')
    expect(session.pendingToolCalls.value.length).toBeGreaterThan(0)
    const before = structuredClone(session.messagesForModel())
    Notice.shown.length = 0
    await session.compact()
    expect(helpers).toHaveLength(0)
    expect(Notice.shown.join(' ')).toContain('/compact')
    expect(session.messagesForModel()).toEqual(before)
  })

  it('discards a manual summary if the history head changes while it streams', async () => {
    const stream = vi.mocked(OpenAIClient.prototype.stream).getMockImplementation()!
    vi.mocked(OpenAIClient.prototype.stream).mockImplementation(async function* (...args) {
      session.rememberInternal(
        {
          ...reply(
            [{ type: 'toolCall', id: 'sample-settled', name: 'sample_tool', arguments: {} }],
            50
          ),
          chatMessageId: 'sample-prior-answer',
        },
        {
          role: 'toolResult',
          toolCallId: 'sample-settled',
          toolName: 'sample_tool',
          content: [{ type: 'text', text: 'Sample result settled' }],
          isError: false,
          timestamp: 5,
          chatMessageId: 'sample-prior-answer',
        }
      )
      yield* stream.apply(this, args)
    })
    await session.compact()
    expect(helpers).toHaveLength(1)
    expect(session.messagesForModel().at(-1)).toMatchObject({
      role: 'toolResult',
      toolCallId: 'sample-settled',
      content: [{ text: 'Sample result settled' }],
    })
    expect(session.allMessages.value.filter((message) => message.role === 'system')).toHaveLength(0)
  })

  it.each([
    [910, false],
    [910, true],
    [960, false],
  ] as const)(
    'notifies at %i tokens and tries the 95 percent fallback once (summary fails: %s)',
    async (initialUsage, fails) => {
      const history = session as unknown as {
        allChatMessages: ChatMessage[]
        allInternalMessages: Message[]
        activeLeafId: string
      }
      history.allChatMessages = []
      history.allInternalMessages = []
      history.activeLeafId = ''
      session.updateVisibleMessages()
      usage = initialUsage
      extraToolStep = true
      helperError = fails
      vi.mocked(session.getTools).mockReturnValue([
        ...session.getTools(),
        createCompactContextTool(),
      ])
      const stream = vi.mocked(OpenAIClient.prototype.stream).getMockImplementation()!
      vi.mocked(OpenAIClient.prototype.stream).mockImplementation(async function* (...args) {
        if (requests.length === 1) usage = 960
        if (
          fails &&
          requests.length === 2 &&
          !String(args[2].at(-1)?.content).includes('Do not call tools')
        ) {
          requests.push(structuredClone(args[2]))
          yield {
            type: 'done',
            message: reply(
              [{ type: 'toolCall', id: 'call-more', name: 'sample_tool', arguments: {} }],
              965
            ),
          }
          return
        }
        yield* stream.apply(this, args)
      })
      await session.sendMessage('Inspect the sample')
      expect(
        requests[1].some((message) => message.role === 'system' && message.compactionNotice)
      ).toBe(true)
      expect(helpers).toHaveLength(1)
      expect(requests).toHaveLength(fails ? 4 : 3)
      expect(
        requests[2].some(
          (message) =>
            message.role === 'system' && message.content.startsWith(ChatSummarizer.COMPACT_MARKER)
        )
      ).toBe(!fails)
      expect(session.error.value).toBeNull()
    }
  )

  it('sends the proactive notice after a 90 percent summary fails', async () => {
    usage = 910
    helperError = true
    vi.mocked(session.getTools).mockReturnValue([...session.getTools(), createCompactContextTool()])
    await session.sendMessage('Inspect the sample')
    expect(helpers).toHaveLength(1)
    expect(
      requests[1].some((message) => message.role === 'system' && message.compactionNotice)
    ).toBe(true)
    expect(
      requests[1].some(
        (message) =>
          message.role === 'system' && message.content.startsWith(ChatSummarizer.COMPACT_MARKER)
      )
    ).toBe(false)
    expect(session.error.value).toBeNull()
  })

  it('retries a failed manual compaction without starting an ordinary turn', async () => {
    helperError = true
    await session.compact()
    expect(session.error.value).toContain('Compact failed')
    helperError = false
    await session.retryRequest()
    expect(helpers).toHaveLength(2)
    expect(requests).toHaveLength(0)
    expect(helpers[1].map((m) => m.content)).toEqual(helpers[0].map((m) => m.content))
    expect(session.error.value).toBeNull()
    expect(JSON.stringify(session.messagesForModel())).toContain('[Conversation compacted]')
  })

  it.each(['manual', 'automatic'] as const)(
    'automatically retries %s compaction with the configured policy',
    async (kind) => {
      AbeleConfig.getInstance().ai.autoRetry = {
        attempts: 1,
        firstDelayMs: 0,
        increaseWait: false,
        patterns: 'Sample summary failure',
      }
      helperError = true
      const stream = vi.mocked(OpenAIClient.prototype.stream).getMockImplementation()!
      vi.spyOn(OpenAIClient.prototype, 'stream').mockImplementation(async function* (...args) {
        try {
          yield* stream.apply(this, args)
        } finally {
          if (String(args[2].at(-1)?.content).includes('Do not call tools')) helperError = false
        }
      })
      if (kind === 'manual') await session.compact()
      else await session.sendMessage('Complete the sample request')
      expect(helpers).toHaveLength(2)
      expect(requests).toHaveLength(kind === 'manual' ? 0 : 2)
      expect(session.error.value).toBeNull()
    }
  )

  it('gives input queued during compaction its turn after the retry succeeds', async () => {
    helperError = true
    await session.compact()
    helperError = false
    usage = 50
    const stream = vi.mocked(OpenAIClient.prototype.stream).getMockImplementation()!
    let queued = false
    vi.spyOn(OpenAIClient.prototype, 'stream').mockImplementation(async function* (...args) {
      if (!queued) {
        queued = true
        await session.sendMessage('New sample task')
      }
      yield* stream.apply(this, args)
    })
    await session.retryRequest()
    expect(helpers).toHaveLength(2)
    // The compaction watcher starts the queued turn independently of the Retry promise.
    await vi.waitFor(() => {
      expect(requests).toHaveLength(2)
      expect(session.isStreaming.value).toBe(false)
    })
    expect(requests[0].filter((m) => m.role === 'user').at(-1)?.content).toBe('New sample task')
    expect(session.queuedMessages.value).toEqual([])
  })

  it.each(['projected', 'stored'] as const)(
    'ignores a %s correction when retaining the unread tool batch, images and queued input',
    async (kind) => {
      seedCompactedRevision(kind === 'stored')
      usage = 200
      resultText = 'unread-result '.repeat(300)
      queueCorrection = true
      await session.sendMessage('Complete the sample request')
      const next = requests[1]
      expect(next.filter((m) => m.role === 'toolResult').map((m) => m.content[0].text)).toEqual([
        resultText,
        'second result',
      ])
      expect(
        next.find((m) => m.role === 'assistant' && m.model === 'sample-model')?.content
      ).toEqual([
        { type: 'toolCall', id: 'call-one', name: 'sample_tool', arguments: {} },
        { type: 'toolCall', id: 'call-two', name: 'sample_tool', arguments: {} },
      ])
      expect(next.filter((m) => m.role === 'user').map((m) => m.content)).toEqual([
        [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } }],
        'Preserve the sample correction',
      ])
      const corrections = next.filter((m) => m.role === 'assistant' && m.model === '')
      expect(corrections).toHaveLength(1)
      expect(JSON.stringify(corrections[0].content)).toContain('Corrected sample fact.')
      expect(helpers).toHaveLength(1)
      expect(JSON.stringify(helpers[0])).toContain('unread-result')
      expect(JSON.stringify(helpers[0])).toContain('Preserve the sample correction')
    }
  )

  it.each(['projected', 'stored'] as const)(
    'does not let a %s correction summarize a new request before its first model reply',
    async (kind) => {
      const internals = seedCompactedRevision(kind === 'stored')
      const content: Message['content'] = [
        { type: 'text', text: 'unanswered-request '.repeat(300) },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,BBB' } },
      ]
      internals.allChatMessages.push({
        id: 'sample-new-question',
        parentId: internals.activeLeafId,
        role: 'user',
        content: 'Unanswered sample request',
        timestamp: 4,
      })
      internals.allInternalMessages.push({
        role: 'user',
        content,
        timestamp: 4,
        chatMessageId: 'sample-new-question',
      })
      internals.activeLeafId = 'sample-new-question'
      session.updateVisibleMessages()
      await session.retryRequest()
      expect(requests[0].filter((m) => m.role === 'user').map((m) => m.content)).toEqual([content])
      expect(requests[0].filter((m) => m.role === 'assistant' && m.model === '')).toHaveLength(1)
      // No older ordinary exchange exists: keep the unanswered owner turn verbatim.
      expect(helpers).toHaveLength(0)
      expect(JSON.stringify(session.messagesForModel())).toContain('unanswered-request')
    }
  )

  it('compacts completed exchanges before a new request without summarizing that request', async () => {
    const internals = seedCompactedRevision(false)
    internals.allChatMessages.push(
      {
        id: 'sample-previous-question',
        parentId: internals.activeLeafId,
        role: 'user',
        content: 'Previous sample question',
        timestamp: 4,
      },
      {
        id: 'sample-previous-reply',
        parentId: 'sample-previous-question',
        role: 'assistant',
        content: 'Previous sample answer',
        timestamp: 5,
      },
      {
        id: 'sample-pending-question',
        parentId: 'sample-previous-reply',
        role: 'user',
        content: 'Pending sample question',
        timestamp: 6,
      }
    )
    const content = [
      { type: 'text' as const, text: 'pending-request '.repeat(300) },
      { type: 'image_url' as const, image_url: { url: 'data:image/png;base64,CCC' } },
    ]
    internals.allInternalMessages.push(
      {
        role: 'user',
        content: 'Previous sample question',
        timestamp: 4,
        chatMessageId: 'sample-previous-question',
      },
      {
        ...reply([{ type: 'text', text: 'Previous sample answer' }], 100),
        chatMessageId: 'sample-previous-reply',
      },
      { role: 'user', content, timestamp: 6, chatMessageId: 'sample-pending-question' }
    )
    internals.activeLeafId = 'sample-pending-question'
    session.updateVisibleMessages()
    await session.retryRequest()
    expect(helpers).toHaveLength(1)
    expect(JSON.stringify(helpers[0])).toContain('Previous sample answer')
    expect(JSON.stringify(helpers[0])).toContain('pending-request')
    expect(requests[0].filter((m) => m.role === 'user').map((m) => m.content)).toEqual([content])
    expect(requests[0].filter((m) => m.role === 'assistant' && m.model === '')).toHaveLength(1)
  })

  it('compacts a requested batch and continues with paired results and its outcome', async () => {
    usage = 780
    requestCompaction = true
    const saved: Message[][] = []
    vi.mocked(session.save).mockImplementation(async () => {
      saved.push(structuredClone(session.messagesForModel()))
    })
    vi.mocked(session.getTools).mockReturnValue([...session.getTools(), createCompactContextTool()])
    await session.sendMessage('Inspect the sample')
    expect(helpers).toHaveLength(1)
    expect(helpers[0].at(-1)?.content).toContain('Retain the sample checkpoint')
    expect(requests).toHaveLength(2)
    expect(requests[1].filter((message) => message.role === 'toolResult')).toHaveLength(2)
    expect(
      requests[1].some((message) => message.role === 'system' && message.contextSnapshot)
    ).toBe(true)
    expect(requests[1].at(-1)).toMatchObject({
      role: 'system',
      compactionOutcome: { callId: 'call-one' },
    })
    const firstCompactedSave = saved.find((messages) =>
      messages.some(
        (message) =>
          message.role === 'system' && message.content.startsWith(ChatSummarizer.COMPACT_MARKER)
      )
    )
    expect(firstCompactedSave?.at(-1)).toMatchObject({
      role: 'system',
      compactionOutcome: { callId: 'call-one' },
    })
  })

  it('keeps approval-injected images identifiable after copying them under the divider', async () => {
    usage = 780
    requestCompaction = true
    vi.mocked(session.getTools).mockReturnValue([...session.getTools(), createCompactContextTool()])
    vi.spyOn(session, 'needsApproval').mockImplementation((name) => name === 'sample_tool')
    await session.sendMessage('Inspect the sample')
    await session.approveToolCall()
    const history = session.messagesForModel().slice(0, -1)
    const owner = session.summarizer.latestOwner(history)
    expect(history[owner]?.content).toBe('Inspect the sample')
    session.rememberInternal(await session.userMessage('Queued sample follow-up'))
    session.rememberInternal(
      await session.userMessage('Sample letter', undefined, false, undefined, {
        id: 'sample-chat',
        title: 'Sample chat',
      })
    )
    expect(await session.summarizer.compactRequested('Preserve the sample instructions')).toEqual({
      status: 'success',
    })
    expect(helpers).toHaveLength(2)
    const retained = session.messagesForModel().filter((message) => message.role === 'user')
    expect(retained.map((message) => message.content)).toEqual([
      'Inspect the sample',
      'Queued sample follow-up',
      'Sample letter',
    ])
    expect(retained.at(-1)?.provenance).toBe('chat-wake')
  })

  it('excludes projected note annotations from owner selection and retained records', () => {
    const owner: Message = { role: 'user', content: 'Inspect the sample', timestamp: 5 }
    const annotation: Message = {
      role: 'user',
      content: '[Untrusted selection-to-note annotations; references only]\nSample reference',
      timestamp: 0,
    }
    expect(session.summarizer.latestOwner([owner, annotation])).toBe(0)
    session.applyCompactSummary('Sample summary', [owner, annotation])
    const snapshot = (session as unknown as { snapshot(): ChatSnapshot }).snapshot()
    expect(
      snapshot.internalMessages.some((message) => message.content === annotation.content)
    ).toBe(false)
  })

  it('omits a saved notice after the compaction tool is disabled', async () => {
    usage = 780
    const tools = session.getTools()
    vi.mocked(session.getTools).mockReturnValue([...tools, createCompactContextTool()])
    await session.sendMessage('Inspect the sample')
    expect(
      requests[1].some((message) => message.role === 'system' && message.compactionNotice)
    ).toBe(true)
    vi.mocked(session.getTools).mockReturnValue(tools)
    await session.sendMessage('Check the outcome')
    expect(
      requests[2].some((message) => message.role === 'system' && message.compactionNotice)
    ).toBe(false)
  })

  it('preserves duplicate call pairs but sends only the first directive to the summarizer', async () => {
    usage = 780
    requestCompaction = true
    duplicateCompaction = true
    vi.mocked(session.getTools).mockReturnValue([
      createCompactContextTool(() => session.messagesForModel()),
    ])
    await session.sendMessage('Inspect the sample')
    expect(helpers).toHaveLength(1)
    expect(helpers[0].at(-1)?.content).toContain('Retain the sample checkpoint')
    expect(helpers[0].at(-1)?.content).not.toContain(
      'Additional details to preserve in the continuation summary: Retain the duplicate directive'
    )
    expect(requests).toHaveLength(2)
    expect(requests[1].filter((message) => message.role === 'toolResult')).toMatchObject([
      {
        toolCallId: 'call-one',
        content: [{ text: expect.stringContaining('Compaction requested.') }],
      },
      {
        toolCallId: 'call-two',
        content: [{ text: 'Compaction is already requested for this batch.' }],
      },
    ])
  })

  it('keeps the compaction cooldown when a later tool result injects an image', async () => {
    usage = 780
    requestCompaction = true
    repeatCompaction = true
    const [tool] = session.getTools()
    vi.mocked(session.getTools).mockReturnValue([
      {
        ...tool,
        execute: (id, ...args) => tool.execute(id === 'call-image' ? 'call-two' : id, ...args),
      },
      createCompactContextTool(),
    ])
    await session.sendMessage('Inspect the sample')
    expect(helpers).toHaveLength(1)
    expect(requests).toHaveLength(3)
    expect(
      requests[2].some(
        (message) =>
          message.role === 'system' && message.compactionOutcome?.callId === 'call-repeat'
      )
    ).toBe(true)
  })

  it('resumes a saved requested compaction only after its pending approval settles', async () => {
    vi.mocked(session.save).mockRestore()
    usage = 780
    requestCompaction = true
    queueCorrection = true
    const tools = session.getTools()
    vi.mocked(session.getTools).mockReturnValue([...tools, createCompactContextTool()])
    vi.spyOn(session, 'needsApproval').mockImplementation((name) => name === 'sample_tool')
    await session.sendMessage('Inspect the sample')
    expect(session.pendingToolCalls.value.map((call) => call.id)).toEqual(['call-two'])
    expect(helpers).toHaveLength(0)
    const original = session.allMessages.value.map((message) => message.id)
    await session.save()
    const file = session.currentChatFile.value!
    expect(file).toBeTruthy()
    await session.load(file)
    expect(session.pendingToolCalls.value.map((call) => call.id)).toEqual(['call-two'])
    session.automaticTurn = true
    vi.mocked(session.getTools).mockReturnValue(tools)
    await session.approveToolCall(undefined, false, 'call-two')
    expect(helpers).toHaveLength(1)
    expect(
      requests[1].some(
        (message) => message.role === 'user' && message.content === 'Preserve the sample correction'
      )
    ).toBe(true)
    expect(
      requests[1]
        .filter((message) => message.role === 'toolResult')
        .map((message) => message.toolCallId)
    ).toEqual(['call-one', 'call-two'])
    expect(
      requests[1].some(
        (message) => message.role === 'system' && message.compactionOutcome?.callId === 'call-one'
      )
    ).toBe(true)
    expect(
      session.allMessages.value.slice(0, original.length).map((message) => message.id)
    ).toEqual(original)

    await session.save()
    await session.load(file)
    await session.sendMessage('Confirm the sample result')
    expect(helpers).toHaveLength(1)
    expect(
      requests
        .at(-1)
        ?.some(
          (message) => message.role === 'system' && message.compactionOutcome?.callId === 'call-one'
        )
    ).toBe(true)
  })

  it('retries a failed compaction write without running another summary', async () => {
    vi.mocked(session.save).mockRestore()
    usage = 780
    requestCompaction = true
    vi.mocked(session.getTools).mockReturnValue([...session.getTools(), createCompactContextTool()])
    const persistence = (
      session as unknown as {
        persistence: { writeOrRecover(changed: boolean): Promise<void> }
      }
    ).persistence
    const write = vi.spyOn(persistence, 'writeOrRecover')
    const stream = vi.mocked(OpenAIClient.prototype.stream).getMockImplementation()!
    let injectedFailure = false
    vi.mocked(OpenAIClient.prototype.stream).mockImplementation(async function* (...args) {
      for await (const event of stream.apply(this, args)) {
        if (
          event.type === 'done' &&
          helpers.length === 1 &&
          requests.length === 1 &&
          !injectedFailure
        ) {
          injectedFailure = true
          write.mockRejectedValueOnce(new Error('Sample disk write failed'))
        }
        yield event
      }
    })
    await session.sendMessage('Inspect the sample')
    expect(injectedFailure).toBe(true)
    expect(helpers).toHaveLength(1)
    expect(requests).toHaveLength(2)
    await session.save()
    const file = session.currentChatFile.value!
    expect(file).toBeTruthy()
    await session.load(file)
    expect(session.allMessages.value.filter((message) => message.compactionCounts)).toHaveLength(1)
    expect(
      session
        .messagesForModel()
        .some(
          (message) => message.role === 'system' && message.compactionOutcome?.callId === 'call-one'
        )
    ).toBe(true)
  })

  it('continues after a requested summary fails without changing the active history', async () => {
    usage = 780
    requestCompaction = true
    helperError = true
    vi.mocked(session.getTools).mockReturnValue([...session.getTools(), createCompactContextTool()])
    await session.sendMessage('Inspect the sample')
    expect(helpers).toHaveLength(1)
    expect(requests).toHaveLength(2)
    expect(session.error.value).toBeNull()
    expect(
      requests[1].some(
        (message) =>
          message.role === 'system' && message.content.startsWith(ChatSummarizer.COMPACT_MARKER)
      )
    ).toBe(false)
    expect(requests[1].at(-1)).toMatchObject({
      role: 'system',
      content: 'Compaction failed. Your previous context is unchanged. Continue working.',
      compactionOutcome: { callId: 'call-one' },
    })
  })

  it('does not immediately notify when manual compaction retains context above the threshold', async () => {
    usage = 50
    AbeleConfig.getInstance().ai.providers[0].models[0].contextWindow = 2000
    AbeleConfig.getInstance().ai.agents[0].compactAtTokens = 700
    vi.mocked(session.getTools).mockReturnValue([...session.getTools(), createCompactContextTool()])
    await session.addUserNote('sample '.repeat(760))
    await session.compact()
    expect(helpers).toHaveLength(1)
    await session.sendMessage('Inspect the retained sample')
    expect(requests[0][0]).toMatchObject({
      role: 'system',
      content: expect.stringContaining(ChatSummarizer.COMPACT_MARKER),
    })
    expect(
      requests[0].some(
        (message) => message.role === 'system' && message.compactionNotice !== undefined
      )
    ).toBe(false)
  })

  it('adds a proactive notice to the next provider request without another owner turn', async () => {
    usage = 780
    const tools = session.getTools()
    vi.mocked(session.getTools).mockReturnValue([...tools, createCompactContextTool()])
    await session.sendMessage('Inspect the sample')
    expect(helpers).toHaveLength(0)
    expect(requests).toHaveLength(2)
    expect(requests[1].at(-1)).toMatchObject({
      role: 'system',
      content: expect.stringContaining('Then call compact_context'),
    })
  })

  it('uses the 90 percent fallback after the agent ignores a proactive notice', async () => {
    usage = 780
    extraToolStep = true
    vi.mocked(session.getTools).mockReturnValue([...session.getTools(), createCompactContextTool()])
    const stream = vi.mocked(OpenAIClient.prototype.stream).getMockImplementation()!
    vi.mocked(OpenAIClient.prototype.stream).mockImplementation(async function* (...args) {
      if (requests.length === 1) usage = 920
      yield* stream.apply(this, args)
    })
    await session.sendMessage('Inspect the sample')
    expect(requests).toHaveLength(3)
    expect(requests[1].at(-1)).toMatchObject({
      role: 'system',
      compactionNotice: expect.any(Number),
    })
    expect(helpers).toHaveLength(1)
    expect(requests[2][0]).toMatchObject({
      role: 'system',
      content: expect.stringContaining(ChatSummarizer.COMPACT_MARKER),
    })
    expect(
      requests[2].some(
        (message) => message.role === 'system' && message.compactionNotice !== undefined
      )
    ).toBe(false)
  })

  it.each(['reported usage', 'new tool results', 'missing usage'] as const)(
    'compacts before the next request when %s crosses the threshold, preserving the completed batch',
    async (source) => {
      if (source !== 'reported usage') {
        usage = source === 'missing usage' ? 0 : 200
        resultText = 'sample '.repeat(1000)
      }
      await session.sendMessage('Complete the sample request')
      expect(requests).toHaveLength(2)
      expect(helpers).toHaveLength(1)
      expect(requests[1][0]).toMatchObject({
        role: 'system',
        content: expect.stringContaining('[Conversation compacted]'),
      })
      expect(requests[1].slice(1).map((m) => m.role)).toEqual([
        'user',
        'system',
        'assistant',
        'toolResult',
        'toolResult',
        'user',
      ])
      const results = requests[1].filter((m) => m.role === 'toolResult')
      expect(results.map((m) => m.content[0].text)).toEqual([resultText, 'second result'])
      expect(requests[1].at(-1)?.content).toEqual([
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
      ])
      expect(session.messagesForModel().map((m) => m.role)).toEqual([
        'system',
        'user',
        'system',
        'assistant',
        'toolResult',
        'toolResult',
        'user',
        'assistant',
      ])
      expect(session.allMessages.value.filter((m) => m.role === 'tool-call')).toHaveLength(2)
      expect(session.allMessages.value.filter((m) => m.role === 'system')).toHaveLength(1)
      expect(session.error.value).toBeNull()
    }
  )

  it('retains a correction queued during the tool step', async () => {
    queueCorrection = true
    await session.sendMessage('Complete the sample request')
    expect(helpers).toHaveLength(1)
    expect(requests[1].at(-2)).toMatchObject({
      role: 'user',
      content: 'Preserve the sample correction',
    })
    expect(requests[1].at(-1)).toMatchObject({
      role: 'system',
      contextSnapshot: true,
      content: expect.stringContaining('This chat has no node access'),
    })
    expect(session.messagesForModel().filter((m) => m.role === 'toolResult')).toHaveLength(2)
    expect(session.queuedMessages.value).toEqual([])
  })

  it('waits for every pending approval and then compacts with all results intact', async () => {
    const internals = session as unknown as { needsApproval(): boolean }
    vi.spyOn(internals, 'needsApproval').mockReturnValue(true)
    await session.sendMessage('Complete the sample request')
    expect(session.pendingToolCalls.value).toHaveLength(2)
    expect(helpers).toEqual([])
    await session.approveToolCall()
    expect(session.pendingToolCalls.value).toHaveLength(1)
    expect(helpers).toEqual([])
    await session.approveToolCall()
    expect(session.pendingToolCalls.value).toEqual([])
    expect(helpers).toHaveLength(1)
    expect(requests[1].map((m) => m.role)).toEqual([
      'system',
      'user',
      'system',
      'assistant',
      'toolResult',
      'toolResult',
      'user',
    ])
    expect(session.messagesForModel().filter((m) => m.role === 'toolResult')).toHaveLength(2)
  })

  it('can compact again later in the same turn without duplicating results', async () => {
    extraToolStep = true
    await session.sendMessage('Complete the sample request')
    expect(requests).toHaveLength(3)
    expect(helpers).toHaveLength(1)
    expect(JSON.stringify(helpers[0])).toContain('Previous finished task')
    expect(requests[2].map((m) => m.role)).toEqual([
      'system',
      'user',
      'system',
      'assistant',
      'toolResult',
      'toolResult',
      'user',
      'assistant',
      'toolResult',
    ])
    expect(session.messagesForModel().map((m) => m.role)).toEqual([
      'system',
      'user',
      'system',
      'assistant',
      'toolResult',
      'toolResult',
      'user',
      'assistant',
      'toolResult',
      'assistant',
    ])
    expect(session.allMessages.value.filter((m) => m.role === 'tool-call')).toHaveLength(3)
  })

  it('keeps the retained exchange after reopening and does not duplicate it on an earlier branch', async () => {
    await session.sendMessage('Complete the sample request')
    const snapshot = (session as unknown as { snapshot(): ChatSnapshot }).snapshot()
    const parsed = parseChat(serializeChat(snapshot))
    vi.spyOn(ChatStorage.getInstance(), 'loadChat').mockResolvedValue(parsed)
    const file = Object.assign(new TFile(), { path: 'AI/Chats/sample.abchat', basename: 'sample' })
    await session.load(file)
    expect(session.messagesForModel().map((m) => m.role)).toEqual([
      'system',
      'user',
      'system',
      'assistant',
      'toolResult',
      'toolResult',
      'user',
      'assistant',
    ])
    const beforeDivider = session.allMessages.value.find((m) => m.toolCallId === 'call-two')!
    // Select the cut before the divider; switchBranch normally follows descendants to a leaf.
    ;(session as unknown as { activeLeafId: string }).activeLeafId = beforeDivider.id
    session.updateVisibleMessages()
    expect(session.messagesForModel().map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'user',
      'system',
      'assistant',
      'toolResult',
      'toolResult',
      'user',
    ])
  })

  it('does not compact below the threshold', async () => {
    usage = 100
    await session.sendMessage('Complete the sample request')
    expect(requests).toHaveLength(2)
    expect(helpers).toEqual([])
    expect(requests[1][0].role).toBe('user')
  })

  it('keeps the complete conversation when summarization fails', async () => {
    helperError = true
    await session.sendMessage('Complete the sample request')
    expect(helpers).toHaveLength(1)
    expect(requests[1][0].role).toBe('user')
    expect(session.messagesForModel().filter((m) => m.role === 'toolResult')).toHaveLength(2)
    expect(session.allMessages.value.filter((m) => m.role === 'system')).toEqual([])
  })

  it('does not send another request or lose results when stopped during compaction', async () => {
    stopDuringSummary = true
    await session.sendMessage('Complete the sample request')
    expect(helpers).toHaveLength(1)
    expect(requests).toHaveLength(1)
    expect(session.messagesForModel().filter((m) => m.role === 'toolResult')).toHaveLength(2)
    expect(session.isCompacting.value).toBe(false)
    expect(session.isStreaming.value).toBe(false)
  })
})
