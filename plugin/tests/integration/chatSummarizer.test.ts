/**
 * Title generation and compaction, driven through the narrow host interface rather than a
 * whole ChatSession. The point of the extraction is that these tasks need very little of a
 * chat; the fake below is that "very little", written out.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ref, shallowRef } from 'vue'
import type { TFile } from 'obsidian'
import { presentUiMessage, type UiMessage } from '@/i18n/streamBErrors'
import { initializeLocale } from '../helpers/i18n'
import { ChatSummarizer, type SummarizerHost } from '@/ai/ChatSummarizer'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type ChatMessage } from '@/ai/types'
import type { Message, ModelConfig, ToolCallContent, ToolDefinition } from '@/ai/client'

/** Whatever the stubbed client should emit as `text_delta` on the next call. */
let nextResponse = ''
/** Set to throw from the stream instead of yielding. */
let nextError: Error | null = null
let nextStreamError: string | null = null
let nextToolCall = false
let truncated = false
/** Every (systemPrompt, messages) pair the stub was called with. */
const calls: Array<{
  model: ModelConfig
  system: string
  messages: Message[]
  tools: ToolDefinition[]
}> = []

vi.mock('@/ai/client/OpenAIClient', () => {
  class OpenAIClient {
    async *stream(
      _model: ModelConfig,
      system: string,
      messages: Message[],
      tools: ToolDefinition[]
    ) {
      calls.push({ model: _model, system, messages, tools })
      if (nextError) throw nextError
      if (nextToolCall)
        yield { type: 'tool_call_start' as const, toolCallId: 'sample-call', toolName: 'read' }
      yield { type: 'text_delta' as const, delta: nextResponse }
      if (nextStreamError) yield { type: 'error' as const, error: nextStreamError }
      yield {
        type: 'done' as const,
        message: {
          ...modelAssistant(0),
          content: [{ type: 'text', text: nextResponse }],
          stopReason: truncated ? 'length' : 'stop',
        },
      }
    }
  }
  return { OpenAIClient }
})

const MODEL: ModelConfig = {
  id: 'aux',
  name: 'Aux',
  baseUrl: 'http://localhost/v1',
  apiKey: '',
  contextWindow: 1000,
  maxTokens: 100,
  supportsReasoning: false,
}

function buildHost(overrides: Partial<SummarizerHost> = {}) {
  const applied: string[] = []
  let saves = 0
  let dirties = 0

  const host: SummarizerHost = {
    messages: ref<ChatMessage[]>([]),
    chatTitle: ref(''),
    currentChatFile: shallowRef<TFile | null>(null),
    isGeneratingTitle: ref(false),
    isCompacting: ref(false),
    isStreaming: ref(false),
    error: ref<string | null>(null),
    pendingToolCalls: ref<ToolCallContent[]>([]),
    recap: ref(''),
    summary: ref(''),
    touchedNotes: () => ['Notes/A.md'],
    messagesForModel: () => [
      { role: 'user', content: 'earlier question', timestamp: 0 },
      modelAssistant(0),
      { role: 'user', content: 'question', timestamp: 1 },
      { role: 'user', content: 'another', timestamp: 2 },
      { role: 'user', content: 'third', timestamp: 3 },
      ...(overrides.messages?.value ?? [])
        .filter((m) => m.role === 'assistant' && m.usage)
        .map((m) => modelAssistant(m.usage!.total)),
    ],
    compactionContext: async () => ({
      systemPrompt: 'Sample system',
      promptCacheKey: 'sample-cache',
    }),
    toolDefs: () => [],
    hasInternalMessages: () => true,
    applyCompactSummary: (summary: string) => void applied.push(summary),
    backgroundSignal: () => new AbortController().signal,
    save: async () => void saves++,
    markDirty: () => void dirties++,
    auxiliaryModel: () => MODEL,
    activeModel: () => MODEL,
    ...overrides,
  }

  return { host, applied, saveCount: () => saves, dirtyCount: () => dirties }
}

function assistantMessage(total: number): ChatMessage {
  return {
    id: 'a1',
    role: 'assistant',
    content: 'answer',
    timestamp: 1,
    usage: { input: total, output: 0, total },
  }
}

function modelAssistant(total: number): Extract<Message, { role: 'assistant' }> {
  return {
    role: 'assistant',
    content: [{ type: 'text', text: 'answer' }],
    model: MODEL.id,
    usage: { input: total, output: 0, totalTokens: total, cacheRead: 0, cacheWrite: 0 },
    stopReason: 'stop',
    timestamp: 4,
  }
}

beforeEach(() => {
  nextResponse = ''
  nextError = null
  nextStreamError = null
  nextToolCall = false
  truncated = false
  calls.length = 0
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, agents: [], defaultAgentId: '' }
})

describe('ChatSummarizer.generateTitle', () => {
  it('never replaces a manual title, including a rename during generation', async () => {
    nextResponse = 'Automatic name'
    const manualTitle = ref(false)
    const { host } = buildHost({ manualTitle })
    const pending = new ChatSummarizer(host).generateTitle()
    host.chatTitle.value = 'Chosen name'
    manualTitle.value = true
    await pending
    expect(host.chatTitle.value).toBe('Chosen name')
    const count = calls.length
    await new ChatSummarizer(host).generateTitle()
    expect(calls).toHaveLength(count)
  })
  it('writes the generated title back to the chat', async () => {
    nextResponse = 'Refactoring the parser'
    const { host } = buildHost()

    await new ChatSummarizer(host).generateTitle()

    expect(host.chatTitle.value).toBe('Refactoring the parser')
    expect(host.isGeneratingTitle.value).toBe(false)
  })

  it('queues generated title metadata without starting another write', async () => {
    nextResponse = 'Sample garden plan'
    const { host, dirtyCount, saveCount } = buildHost()

    await new ChatSummarizer(host).generateTitle()

    expect(host.chatTitle.value).toBe('Sample garden plan')
    expect(dirtyCount()).toBe(1)
    expect(saveCount()).toBe(0)
  })

  it('strips quotes and characters a filename cannot carry', async () => {
    nextResponse = '"Fix: the/broken|thing"'
    const { host } = buildHost()

    await new ChatSummarizer(host).generateTitle()

    expect(host.chatTitle.value).toBe('Fix- the-broken-thing')
  })

  it('swallows a failed request instead of surfacing a chat error', async () => {
    // A title is a convenience. Failing one must never interrupt what the user is doing.
    nextError = new Error('offline')
    const { host } = buildHost()

    await new ChatSummarizer(host).generateTitle()

    expect(host.error.value).toBeNull()
    expect(host.chatTitle.value).toBe('')
    expect(host.isGeneratingTitle.value).toBe(false)
  })

  it('leaves the title alone when the model returns nothing', async () => {
    nextResponse = '   '
    const { host } = buildHost({ chatTitle: ref('Existing') })

    await new ChatSummarizer(host).generateTitle()

    expect(host.chatTitle.value).toBe('Existing')
  })
})

it('sends tools only to compaction, never to title, recap or summary requests', async () => {
  nextResponse = 'Sample summary'
  const tools = [{ name: 'sample_tool', description: 'Sample', parameters: { type: 'object' } }]
  const { host } = buildHost({
    messages: ref([assistantMessage(10)]),
    toolDefs: () => tools,
  })
  const summarizer = new ChatSummarizer(host)
  await summarizer.generateTitle()
  await summarizer.generateRecap()
  await summarizer.generateSummary()
  expect(calls).toHaveLength(3)
  expect(calls.map((c) => c.tools)).toEqual([[], [], []])
  await summarizer.compact()
  expect(calls.at(-1)?.tools).toEqual(tools)
})

describe('ChatSummarizer.compact', () => {
  it('rejects a tool-using summary without replacing or saving history', async () => {
    nextToolCall = true
    nextResponse = 'Incomplete summary'
    const { host, applied, saveCount } = buildHost()
    await new ChatSummarizer(host).compact()
    expect(host.error.value).toBe('Compact failed: Compaction must not call tools')
    expect(applied).toEqual([])
    expect(saveCount()).toBe(0)
    expect(host.isCompacting.value).toBe(false)
  })

  it('records a structured continuation sample returned by a fake provider', async () => {
    // This fixture tests the request/storage contract, not a real model's summarizing quality.
    nextResponse = `## Owner request and purpose
Fix the current parser regression without disturbing the reserved test device.
## Owner messages verbatim
1. “The export fix is released. Do not reopen it.”
2. “Fix the parser regression. Do not run live tests: the device is reserved.”
## Completed work and decisions
The export fix was released. A failing parser unit test was added; no live tests ran.
## Files, commands and errors
src/parser.ts; tests/parser.test.ts. A local unit test reproduced an empty-input failure.
## Current work
The parser regression is still in progress. The export task is finished.
## Next step
Latest instruction: “Fix the parser regression. Do not run live tests: the device is reserved.”
Fix the empty-input branch and rerun only the local parser unit test. Do not run live tests.`
    const history: Message[] = [
      { role: 'user', content: 'The export fix is released. Do not reopen it.', timestamp: 1 },
      modelAssistant(0),
      {
        role: 'user',
        content: 'Fix the parser regression. Do not run live tests: the device is reserved.',
        timestamp: 2,
      },
      modelAssistant(950),
    ]
    const { host, applied } = buildHost({ messagesForModel: () => history })
    await new ChatSummarizer(host).compact()
    expect(applied).toEqual([nextResponse])
    const instruction = calls[0].messages.at(-1)!.content as string
    for (const section of [
      'Owner request and purpose',
      'Owner messages verbatim',
      'Completed work and decisions',
      'Files, commands and errors',
      'Current work',
      'Next step',
    ])
      expect(instruction).toContain(section)
    expect(instruction).toContain('preserve EVERY owner message')
    expect(instruction).toContain('Never substitute an older task')
  })

  it('keeps the latest instruction and every following tool turn verbatim', async () => {
    nextResponse =
      'Older work completed. Continue only the current task; live tests are prohibited.'
    const history: Message[] = [
      { role: 'user', content: 'Old task is shipped.', timestamp: 0 },
      modelAssistant(10),
      { role: 'user', content: 'Fix current task. Do not run live tests.', timestamp: 5 },
      {
        ...modelAssistant(10),
        content: [{ type: 'toolCall', id: 'sample-call', name: 'read', arguments: {} }],
      },
      {
        role: 'toolResult',
        toolCallId: 'sample-call',
        toolName: 'read',
        content: [{ type: 'text', text: 'sample result' }],
        isError: false,
        timestamp: 6,
      },
      modelAssistant(20),
    ]
    const apply = vi.fn()
    const { host } = buildHost({ messagesForModel: () => history, applyCompactSummary: apply })
    await new ChatSummarizer(host).compact()
    expect(calls[0].messages.slice(0, history.length)).toEqual(history)
    expect(apply).toHaveBeenCalledWith(nextResponse, history.slice(2))
    expect(calls[0].system).toBe('Sample system')
    expect(calls[0].model).toEqual(host.activeModel())
  })

  it('does not duplicate the transcript in the default compaction instruction', async () => {
    nextResponse = 'Sample summary'
    const { host } = buildHost()
    await new ChatSummarizer(host).compact()
    const instruction = calls[0].messages.at(-1)!.content as string
    expect(instruction).not.toContain('[user]: earlier question')
    expect(calls[0].messages.slice(0, -1)).toEqual(host.messagesForModel())
  })

  it('retains an image-only owner turn and all subsequent messages', async () => {
    nextResponse = 'Sample summary'
    const history: Message[] = [
      { role: 'user', content: 'Old task finished.', timestamp: 0 },
      modelAssistant(0),
      {
        role: 'user',
        content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } }],
        timestamp: 1,
      },
      modelAssistant(0),
      modelAssistant(0),
    ]
    const apply = vi.fn()
    const { host } = buildHost({ messagesForModel: () => history, applyCompactSummary: apply })
    await new ChatSummarizer(host).compact()
    expect(apply).toHaveBeenCalledWith(nextResponse, history.slice(2))
  })

  it('honours a custom compact prompt and its transcript placeholder', async () => {
    AbeleConfig.getInstance().ai.prompts = {
      ...DEFAULT_AI_SETTINGS.prompts,
      compactPrompt: 'Custom record: {{messages}}',
    }
    nextResponse = 'Custom summary'
    const { host } = buildHost()
    await new ChatSummarizer(host).compact()
    const instruction = calls[0].messages.at(-1)!.content as string
    expect(instruction).toContain('Custom record: [user]: earlier question')
    expect(instruction).toContain('Do not call tools')
  })

  it('uses the primary provider for exact history, never the auxiliary provider', async () => {
    nextResponse = 'Sample summary'
    const primary = { ...MODEL, id: 'sample-primary' }
    const helper = vi.fn(() => ({
      ...MODEL,
      id: 'sample-helper',
      baseUrl: 'https://helper.example/v1',
    }))
    const { host } = buildHost({ activeModel: () => primary, auxiliaryModel: helper })
    await new ChatSummarizer(host).compact()
    expect(calls[0].model).toEqual(primary)
    expect(helper).not.toHaveBeenCalled()
  })

  it.each(['manual', 'automatic'] as const)(
    'reports a streamed failure during %s compaction without replacing history',
    async (kind) => {
      nextResponse = 'Partial summary'
      nextStreamError = 'Sample connection failure'
      const { host, applied, saveCount } = buildHost({ messages: ref([assistantMessage(999)]) })
      const summarizer = new ChatSummarizer(host)
      if (kind === 'manual') await summarizer.compact()
      else await summarizer.autoCompactIfNeeded()
      expect(host.error.value).toBe('Compact failed: Sample connection failure')
      expect(applied).toEqual([])
      expect(saveCount()).toBe(0)
    }
  )

  it.each(['manual', 'automatic', 'requested'] as const)(
    'handles a nonempty length-limited %s summary',
    async (kind) => {
      nextResponse = 'Partial summary'
      truncated = true
      const { host, applied, saveCount } = buildHost({ messages: ref([assistantMessage(999)]) })
      const summarizer = new ChatSummarizer(host)
      if (kind === 'manual') await summarizer.compact()
      else if (kind === 'automatic') await summarizer.autoCompactIfNeeded()
      else
        expect(await summarizer.compactRequested('Preserve the sample result')).toEqual({
          status: 'failure',
        })
      expect(calls).toHaveLength(1)
      expect(applied).toEqual(kind === 'requested' ? [] : ['Partial summary'])
      expect(saveCount()).toBe(kind === 'requested' ? 0 : 1)
    }
  )

  it('keeps the automatic fallback conservative when the new model cannot estimate images', async () => {
    nextResponse = 'Sample summary'
    const { host, applied } = buildHost({
      activeModel: () => ({ ...MODEL, id: 'sample-replacement' }),
      messagesForModel: () => [
        { role: 'user', content: 'Inspect images', timestamp: 0 },
        modelAssistant(950),
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Follow up' },
            ...Array.from({ length: 4 }, () => ({
              type: 'image_url' as const,
              image_url: { url: 'data:image/png;base64,AAA' },
            })),
          ],
          timestamp: 5,
        },
      ],
    })
    await new ChatSummarizer(host).autoCompactIfNeeded()
    expect(applied).toEqual(['Sample summary'])
  })

  it('hands the summary to the host and saves', async () => {
    nextResponse = 'They discussed the parser.'
    const { host, applied, saveCount } = buildHost()

    await new ChatSummarizer(host).compact()

    expect(applied).toEqual(['They discussed the parser.'])
    expect(saveCount()).toBe(1)
    expect(host.isCompacting.value).toBe(false)
  })

  it('refuses to run while the chat is streaming', async () => {
    nextResponse = 'summary'
    const { host, applied } = buildHost({ isStreaming: ref(true) })

    await new ChatSummarizer(host).compact()

    expect(applied).toEqual([])
    expect(calls).toHaveLength(0)
  })

  it('does nothing when there is no conversation to compact', async () => {
    nextResponse = 'summary'
    const { host, applied } = buildHost({ hasInternalMessages: () => false })

    await new ChatSummarizer(host).compact()

    expect(applied).toEqual([])
  })

  it('reports a failed compaction, unlike a failed title', async () => {
    // Compaction is user-visible work: the chat is about to overflow and did not get shorter.
    nextError = new Error('offline')
    const errorPresentation = ref<UiMessage | null>(null)
    const { host } = buildHost({ errorPresentation })

    await new ChatSummarizer(host).compact()

    expect(host.error.value).toBe('Compact failed: offline')
    expect(presentUiMessage(errorPresentation.value!)).toBe('Compact failed: offline')
    initializeLocale('ru')
    expect(presentUiMessage(errorPresentation.value!)).toBe('Не удалось сжать чат: offline')
    initializeLocale('en')
    expect(host.isCompacting.value).toBe(false)
  })
})

/**
 * A user turn carrying attachments has `content` as an array of parts rather than a string —
 * see `UserMessage` in `ai/client/types.ts`. The transcript handed to the summarising model
 * has to read the text out of those parts, the way the assistant branch already does. It used
 * to interpolate the array straight into a template string, so everything the user actually
 * typed reached the model as `[object Object]` and was summarised away.
 */
describe('the transcript a summary is made from', () => {
  beforeEach(() => {
    AbeleConfig.getInstance().ai.prompts = {
      ...DEFAULT_AI_SETTINGS.prompts,
      compactPrompt: 'Summarize this transcript:\n\n{{messages}}',
    }
  })
  const transcript = () =>
    (calls[0].messages.at(-1)!.content as string)
      .split('\n\n')
      .filter((l) => l.startsWith('[user]'))

  it('carries the text of a plain user turn', async () => {
    nextResponse = 'ok'
    const { host } = buildHost({
      messagesForModel: () => [{ role: 'user', content: 'what does the parser do', timestamp: 1 }],
    })

    await new ChatSummarizer(host).compact()

    expect(transcript()).toEqual(['[user]: what does the parser do'])
  })

  it('carries the text the user typed alongside an attachment', async () => {
    nextResponse = 'ok'
    const { host } = buildHost({
      messagesForModel: () => [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'what is in this screenshot' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
          ],
          timestamp: 1,
        },
      ],
    })

    await new ChatSummarizer(host).compact()

    expect(transcript()).toEqual(['[user]: what is in this screenshot'])
  })

  it('never lets a content part reach the model as [object Object]', async () => {
    nextResponse = 'ok'
    const { host } = buildHost({
      messagesForModel: () => [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'compare these' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
          ],
          timestamp: 1,
        },
      ],
    })

    await new ChatSummarizer(host).compact()

    expect(calls[0].messages[0].content as string).not.toContain('[object Object]')
  })

  it('drops a turn that carried no text at all, as it does for the assistant', async () => {
    nextResponse = 'ok'
    const { host } = buildHost({
      messagesForModel: () => [
        {
          role: 'user',
          content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } }],
          timestamp: 1,
        },
        { role: 'user', content: 'and this one', timestamp: 2 },
      ],
    })

    await new ChatSummarizer(host).compact()

    expect(transcript()).toEqual(['[user]: and this one'])
  })
})

describe('ChatSummarizer.autoCompactIfNeeded', () => {
  it('can compact while a title request is still running', async () => {
    nextResponse = 'summary'
    const { host, applied } = buildHost({
      messages: ref([assistantMessage(950)]),
      isGeneratingTitle: ref(true),
    })
    await new ChatSummarizer(host).autoCompactIfNeeded()
    expect(applied).toEqual(['summary'])
  })

  it('includes the preceding summary when compacting again', async () => {
    nextResponse = 'updated summary'
    const { host, applied } = buildHost({
      messagesForModel: () => [
        {
          role: 'system',
          content: '[Conversation compacted]\n\nKeep the sample goal.',
          timestamp: 1,
          chatMessageId: 'divider',
        },
        { role: 'user', content: 'Earlier', timestamp: 1 },
        modelAssistant(0),
        { role: 'user', content: 'Continue', timestamp: 2 },
        modelAssistant(950),
      ],
    })
    await new ChatSummarizer(host).autoCompactIfNeeded()
    expect(applied).toEqual(['updated summary'])
    expect(JSON.stringify(calls[0].messages)).toContain('Keep the sample goal.')
  })

  it('does not reuse usage from a reply omitted by a previous compaction', async () => {
    nextResponse = 'summary'
    const { host, applied } = buildHost({
      messages: ref([assistantMessage(999)]),
      messagesForModel: () => [
        { role: 'system', content: '[Conversation compacted]\n\nSample summary', timestamp: 1 },
        { role: 'user', content: 'Next question', timestamp: 2 },
        modelAssistant(0),
      ],
    })
    await new ChatSummarizer(host).autoCompactIfNeeded()
    expect(applied).toEqual([])
  })

  it.each(['compact', 'autoCompactIfNeeded'] as const)(
    'keeps the whole unread input batch in %s',
    async (method) => {
      const unread: Message[] = ['First unread', 'Second unread', 'Third unread'].map(
        (content, timestamp) => ({
          role: 'user',
          content,
          timestamp: timestamp + 10,
        })
      )
      const applyCompactSummary = vi.fn()
      const { host } = buildHost({
        messagesForModel: () => [
          { role: 'user', content: 'Old task', timestamp: 0 },
          modelAssistant(950),
          ...unread,
        ],
        applyCompactSummary,
      })
      nextResponse = 'Sample summary'
      await new ChatSummarizer(host)[method]()
      expect(applyCompactSummary).toHaveBeenCalledWith('Sample summary', unread)
    }
  )

  it('automatically compacts two successive stretches of wakes and letters', async () => {
    nextResponse = 'Sample summary'
    const owner: Message = { role: 'user', content: 'Keep monitoring', timestamp: 0 }
    let history: Message[] = [owner, modelAssistant(0)]
    const applyCompactSummary = vi.fn((_summary: string, retained: Message[]) => {
      history = [
        {
          role: 'system',
          content: ChatSummarizer.COMPACT_MARKER,
          timestamp: 0,
          chatMessageId: 'divider',
        },
        ...retained.map((message) => ({ ...message, chatMessageId: 'divider' })),
      ]
    })
    const { host } = buildHost({ messagesForModel: () => history, applyCompactSummary })
    const summarizer = new ChatSummarizer(host)
    for (let round = 0; round < 2; round++) {
      const inputs: Message[] = ['Wake one', 'Letter two', 'Wake three', 'Letter four'].map(
        (content, index) => ({
          role: 'user',
          provenance: 'chat-wake',
          content,
          timestamp: round * 10 + index,
        })
      )
      for (const input of inputs) history.push(input, modelAssistant(950))
      await summarizer.autoCompactIfNeeded()
      expect(applyCompactSummary).toHaveBeenCalledTimes(round + 1)
      expect(history.slice(1).map((message) => message.content)).toEqual([
        inputs.at(-1)?.content,
        modelAssistant(950).content,
      ])
    }
  })

  it.each([false, true])(
    'retains the owner and current incoming batch with queued inputs = %s',
    async (queued) => {
      const owner: Message = { role: 'user', content: 'Keep monitoring', timestamp: 0 }
      const letter: Message = {
        role: 'user',
        provenance: 'chat-wake',
        content: 'Sample letter',
        timestamp: 2,
      }
      const current: Message[] = queued
        ? [
            { role: 'user', content: 'Check the first result', timestamp: 3 },
            { role: 'user', content: 'Check the second result', timestamp: 4 },
          ]
        : []
      const unread: Message[] = [
        { role: 'user', content: 'Unread sample one', timestamp: 6 },
        { role: 'user', content: 'Unread sample two', timestamp: 7 },
      ]
      const latest: Message = {
        ...modelAssistant(50),
        content: [{ type: 'toolCall', id: 'sample-verify', name: 'read', arguments: {} }],
        stopReason: 'toolUse',
      }
      const result: Message = {
        role: 'toolResult',
        toolCallId: 'sample-verify',
        toolName: 'read',
        content: [{ type: 'text', text: 'Sample verification' }],
        timestamp: 5,
        isError: false,
      }
      const applyCompactSummary = vi.fn()
      const { host } = buildHost({
        messagesForModel: () => [
          owner,
          modelAssistant(0),
          letter,
          ...current,
          modelAssistant(0),
          latest,
          result,
          ...unread,
        ],
        applyCompactSummary,
      })
      nextResponse = 'Sample summary'
      await new ChatSummarizer(host).compactRequested('Keep the sample work')
      expect(calls[0].messages.at(-1)?.content).toContain(
        'Everything else must be covered by the summary'
      )
      expect(calls[0].messages.at(-1)?.content).not.toContain('messages will also remain unchanged')
      expect(applyCompactSummary).toHaveBeenCalledWith('Sample summary', [
        ...(queued ? [] : [owner]),
        letter,
        ...current,
        latest,
        result,
        ...unread,
      ])
    }
  )

  it('compacts older replies within one owner turn and keeps the instruction', async () => {
    const owner: Message = { role: 'user', content: 'Inspect the sample', timestamp: 1 }
    const newest = modelAssistant(0)
    const applyCompactSummary = vi.fn()
    const { host } = buildHost({
      messagesForModel: () => [owner, modelAssistant(0), newest],
      applyCompactSummary,
    })
    nextResponse = 'Sample inspected'

    expect(await new ChatSummarizer(host).compactRequested('Keep the finding')).toEqual({
      status: 'success',
    })
    expect(applyCompactSummary).toHaveBeenCalledWith('Sample inspected', [owner, newest])
    expect(calls[0].messages.at(-1)?.content).toContain(
      'Additional details to preserve in the continuation summary: Keep the finding'
    )
  })

  it.each([undefined, NaN, Infinity, -Infinity])(
    'estimates instead of using unreported usage %s',
    async (totalTokens) => {
      const stored = {
        ...modelAssistant(50),
        usage:
          totalTokens === undefined
            ? undefined
            : {
                ...modelAssistant(50).usage,
                totalTokens,
              },
      } as Message
      const { host } = buildHost({ messagesForModel: () => [stored] })
      const result = await new ChatSummarizer(host).measureContext()
      expect(result.estimated).toBe(true)
      expect(result.fallbackTokens).toBe(result.tokens)
      expect(Number.isFinite(result.tokens)).toBe(true)
    }
  )

  it('estimates usage after switching models and still measures without a known window', async () => {
    const { host } = buildHost({
      activeModel: () => ({ ...MODEL, id: 'sample-replacement', contextWindow: 0 }),
      messagesForModel: () => [modelAssistant(200_000)],
    })
    const measurement = await new ChatSummarizer(host).measureContext({ systemPrompt: 'Sample' })
    expect(measurement).toMatchObject({ window: undefined, estimated: true })
    expect(measurement.tokens).toBeLessThan(100)
  })

  it('counts prompt and tool definitions when usage is missing', async () => {
    nextResponse = 'summary'
    const { host, applied } = buildHost()
    await new ChatSummarizer(host).autoCompactIfNeeded({ systemPrompt: 'sample '.repeat(1000) })
    expect(applied).toEqual(['summary'])
  })

  it('compacts once reported usage crosses 90% of the context window', async () => {
    nextResponse = 'summary'
    const { host, applied } = buildHost({ messages: ref([assistantMessage(950)]) })

    await new ChatSummarizer(host).autoCompactIfNeeded()

    expect(applied).toHaveLength(1)
  })

  it('leaves the chat alone below the threshold', async () => {
    nextResponse = 'summary'
    const { host, applied } = buildHost({ messages: ref([assistantMessage(500)]) })

    await new ChatSummarizer(host).autoCompactIfNeeded()

    expect(applied).toEqual([])
  })

  it('waits rather than compacting mid tool call', async () => {
    nextResponse = 'summary'
    const { host, applied } = buildHost({
      messages: ref([assistantMessage(950)]),
      pendingToolCalls: ref([
        { type: 'toolCall', id: 't1', name: 'read', arguments: {} },
      ] as ToolCallContent[]),
    })

    await new ChatSummarizer(host).autoCompactIfNeeded()

    expect(applied).toEqual([])
  })

  it('does nothing when the chat model cannot be resolved', async () => {
    nextResponse = 'summary'
    const { host, applied } = buildHost({
      messages: ref([assistantMessage(950)]),
      activeModel: () => null,
    })

    await new ChatSummarizer(host).autoCompactIfNeeded()

    expect(applied).toEqual([])
  })
})

describe('ChatSummarizer.generateRecap', () => {
  it('records the sentence and saves it', async () => {
    nextResponse = 'Tidied the Arashiyama note and checked its links.'
    const { host, saveCount } = buildHost()

    await new ChatSummarizer(host).generateRecap()

    expect(host.recap.value).toBe('Tidied the Arashiyama note and checked its links.')
    expect(saveCount()).toBe(1)
  })

  it('names the notes that were written, alongside the conversation', async () => {
    nextResponse = 'ok'
    const { host } = buildHost({ touchedNotes: () => ['Notes/A.md', 'Notes/B.md'] })

    await new ChatSummarizer(host).generateRecap()

    const sent = calls[0].messages[0].content as string
    expect(sent).toContain('Notes/A.md')
    expect(sent).toContain('Notes/B.md')
    expect(sent).toContain('[user]: question')
  })

  it('uses the prompt the settings hold rather than the built-in one', async () => {
    nextResponse = 'ok'
    AbeleConfig.getInstance().ai.prompts = {
      ...DEFAULT_AI_SETTINGS.prompts,
      recapPrompt: 'MY OWN PROMPT\n\n{{messages}}',
    }
    const { host } = buildHost()

    await new ChatSummarizer(host).generateRecap()

    expect(calls[0].messages[0].content as string).toContain('MY OWN PROMPT')
  })

  /** A recap runs after every writing turn, so a whole transcript per turn is the wrong cost. */
  it('sends a bounded window of the conversation, not all of it', async () => {
    nextResponse = 'ok'
    const long = 'x'.repeat(5000)
    const { host } = buildHost({
      messagesForModel: () =>
        Array.from({ length: 40 }, (_, i) => ({
          role: 'user' as const,
          content: `${i}: ${long}`,
          timestamp: i,
        })),
    })

    await new ChatSummarizer(host).generateRecap()

    const sent = calls[0].messages[0].content as string
    expect(sent.length).toBeLessThan(6000)
    // The end of the conversation is what the work was, so that is the end that is kept.
    expect(sent).toContain('39: ')
    expect(sent).not.toContain('0: ')
  })

  it('does not ask again while the same notes are the ones that were written', async () => {
    nextResponse = 'Tidied A.'
    const { host } = buildHost()
    const summarizer = new ChatSummarizer(host)

    await summarizer.generateRecap()
    await summarizer.generateRecap()

    expect(calls).toHaveLength(1)
  })

  /**
   * The summarizer outlives the conversation: one tab, one `ChatSummarizer`, and a new chat
   * started in it through `reset()`. Without forgetting, a second chat over the same notes
   * would silently never get a sentence.
   */
  it('asks again for the same notes once the tab has been given a new chat', async () => {
    nextResponse = 'Tidied A.'
    const { host } = buildHost()
    const summarizer = new ChatSummarizer(host)

    await summarizer.generateRecap()
    summarizer.forgetRecap()
    await summarizer.generateRecap()

    expect(calls).toHaveLength(2)
  })

  it('asks again once another note has been written', async () => {
    nextResponse = 'Tidied A.'
    let notes = ['Notes/A.md']
    const { host } = buildHost({ touchedNotes: () => notes })
    const summarizer = new ChatSummarizer(host)

    await summarizer.generateRecap()
    notes = ['Notes/A.md', 'Notes/B.md']
    await summarizer.generateRecap()

    expect(calls).toHaveLength(2)
  })

  it('asks nothing when the chat has written to nothing', async () => {
    nextResponse = 'ok'
    const { host } = buildHost({ touchedNotes: () => [] })

    await new ChatSummarizer(host).generateRecap()

    expect(calls).toHaveLength(0)
  })

  it('leaves the recap alone when the request fails, and reports nothing', async () => {
    nextError = new Error('offline')
    const { host } = buildHost({ recap: ref('What it said before') })

    await new ChatSummarizer(host).generateRecap()

    expect(host.recap.value).toBe('What it said before')
    expect(host.error.value).toBeNull()
  })

  it('strips the quotes a model puts round a sentence, and cuts a long one', async () => {
    nextResponse = `"${'word '.repeat(80)}"`
    const { host } = buildHost()

    await new ChatSummarizer(host).generateRecap()

    expect(host.recap.value.startsWith('"')).toBe(false)
    expect(host.recap.value.length).toBeLessThanOrEqual(200)
  })
})

describe('location results in helper-model requests', () => {
  // Invented device data. The helper can be a different provider from the approved chat model.
  const locationText = JSON.stringify({
    latitude: 12.345,
    longitude: 67.89,
    accuracy: 24,
    timestamp: 1234567890000,
    device: 'sample-device-token',
  })
  const locationResult = {
    role: 'toolResult' as const,
    toolCallId: 'sample-location-call',
    toolName: 'current_location',
    content: [
      { type: 'text' as const, text: locationText },
      { type: 'text' as const, text: 'sample-location-extra' },
    ],
    timestamp: 2,
    isError: false,
  }

  it.each(['generateRecap', 'compact', 'autoCompactIfNeeded'] as const)(
    '%s never forwards location results to an unapproved helper provider',
    async (operation) => {
      nextResponse = 'A sample summary.'
      const messages: Message[] = [
        { role: 'user', content: 'Previous finished task', timestamp: 0 },
        modelAssistant(0),
        { role: 'user', content: 'Find a nearby place', timestamp: 1 },
        locationResult,
        {
          role: 'toolResult',
          toolCallId: 'sample-read-call',
          toolName: 'read',
          content: [{ type: 'text', text: 'ordinary sample tool answer' }],
          timestamp: 3,
          isError: false,
        },
        { ...modelAssistant(950), model: 'sample-primary' },
      ]
      const before = structuredClone(messages)
      const helper: ModelConfig = {
        ...MODEL,
        id: 'sample-helper',
        baseUrl: 'https://helper.example/v1',
      }
      const { host } = buildHost({
        messages: ref([assistantMessage(950)]),
        messagesForModel: () => messages,
        auxiliaryModel: () => helper,
        activeModel: () => ({ ...MODEL, id: 'sample-primary', baseUrl: 'http://localhost/v1' }),
      })
      await new ChatSummarizer(host)[operation]()
      expect(calls).toHaveLength(1)
      const sent = JSON.stringify(calls[0].messages)
      if (operation !== 'generateRecap') {
        expect(calls[0].model).toEqual(host.activeModel())
        expect(calls[0].messages.slice(0, messages.length)).toEqual(before)
        expect(sent).toContain('sample-device-token')
        expect(messages).toEqual(before)
        return
      }
      expect(calls[0].model).toEqual(helper)
      expect(sent).toContain('[tool current_location]: [Location result redacted]')
      for (const secret of [
        '12.345',
        '67.89',
        '1234567890000',
        'sample-device-token',
        'sample-location-extra',
      ]) {
        expect(sent).not.toContain(secret)
      }
      expect(sent).toContain('ordinary sample tool answer')
      // Only the helper's rendering is redacted, not the main model's history or stored result.
      expect(messages).toEqual(before)
    }
  )
})

describe('ChatSummarizer.generateSummary', () => {
  const SECRET = 'SECRET-FROM-A-TOOL'

  function conversation(): ChatMessage[] {
    return [
      { id: 'u', role: 'user', content: 'Plan my trip to Rome', timestamp: 1 },
      {
        id: 't',
        role: 'tool-call',
        content: 'Calling read',
        toolName: 'read',
        toolParams: { path: SECRET },
        toolResult: SECRET,
        timestamp: 2,
      },
      {
        id: 'a',
        role: 'assistant',
        content: 'Here is a three-day plan.',
        thinking: SECRET,
        timestamp: 3,
      },
    ]
  }

  it('writes the summary and asks for it to be saved with the next write', async () => {
    nextResponse = '"Planning a three-day trip to Rome."'
    const { host, saveCount, dirtyCount } = buildHost({ messages: ref(conversation()) })

    await new ChatSummarizer(host).generateSummary()

    expect(host.summary.value).toBe('Planning a three-day trip to Rome.')
    expect(dirtyCount()).toBe(1)
    expect(saveCount()).toBe(0)
  })

  it('asks from the conversation text alone, never from tools or reasoning', async () => {
    nextResponse = 'A trip'
    const { host } = buildHost({ messages: ref(conversation()) })

    await new ChatSummarizer(host).generateSummary()

    const sent = JSON.stringify(calls[0].messages)
    expect(sent).toContain('Plan my trip to Rome')
    expect(sent).toContain('Here is a three-day plan.')
    expect(sent).not.toContain(SECRET)
  })

  it('asks for nothing before the agent has answered', async () => {
    const { host } = buildHost({
      messages: ref<ChatMessage[]>([{ id: 'u', role: 'user', content: 'hi', timestamp: 1 }]),
    })

    await new ChatSummarizer(host).generateSummary()

    expect(calls).toHaveLength(0)
    expect(host.summary.value).toBe('')
  })

  it('keeps the summary it had when the request fails', async () => {
    nextError = new Error('offline')
    const { host } = buildHost({ messages: ref(conversation()), summary: ref('Old one') })

    await new ChatSummarizer(host).generateSummary()

    expect(host.summary.value).toBe('Old one')
    expect(host.error.value).toBeNull()
  })
})

it('recounts only new or changed text when provider usage is missing across tool rounds', async () => {
  const tokens = await import('@/ai/tokens')
  const estimate = vi.spyOn(tokens, 'estimateTokens')
  const history: Message[] = Array.from({ length: 128 }, (_, index) => ({
    role: 'user',
    timestamp: index,
    content: 'Sample output records one result per step. '.repeat(400) + index,
  }))
  const { host, applied } = buildHost({
    messagesForModel: () => history,
    activeModel: () => ({ ...MODEL, contextWindow: 10_000_000 }),
  })
  const summarizer = new ChatSummarizer(host)
  try {
    await summarizer.autoCompactIfNeeded()
    estimate.mockClear()
    history[0].content = 'Amended text. '.repeat(900)
    history.push({ role: 'user', timestamp: 129, content: 'New text. '.repeat(1100) })
    const start = performance.now()
    await summarizer.autoCompactIfNeeded()
    const historicalScans = estimate.mock.calls.filter(([text]) => text.length > 10_000).length
    console.info('PROVIDER_FALLBACK_TOKEN_SCANS', {
      historicalScans,
      ms: performance.now() - start,
    })
    expect(applied).toEqual([])
    expect(historicalScans).toBe(2)
  } finally {
    estimate.mockRestore()
  }
})
