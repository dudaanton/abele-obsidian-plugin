/**
 * Whether the chat looks busy while it is busy.
 *
 * A turn that stops for approval hands the reader a queue of calls, not one: the model asks
 * for several at a time, and "allow all" lets the rest of them through without another word.
 * Only the call approved by hand was ever marked as running, so everything that followed it
 * ran with the composer showing its idle buttons — no spinner, a greyed send arrow where the
 * stop square belongs, and no way at all to call off a script that had decided to take its
 * time. The agent was working; the chat said it was waiting.
 *
 * The loop is faked because none of this is about a model: what matters is a turn that pauses
 * with more than one call queued behind it.
 */
import { TFile } from 'obsidian'
import { DraftImports } from '@/ai/draftImports'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { AgentLoop } from '@/ai/client/AgentLoop'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import { DEFAULT_AI_SETTINGS, type AiProvider, type ChatMetadata } from '@/ai/types'
import type { AgentTool, Message, ToolCallContent } from '@/ai/client'
import { useVault } from '../helpers/testEnv'
import { destroyChatsAfterEach } from '../helpers/chatTeardown'

const provider: AiProvider = {
  id: 'p1',
  name: 'Provider',
  baseUrl: 'http://localhost/v1',
  apiKeyId: 'k',
  models: [{ id: 'big', name: 'Big', contextWindow: 100, maxTokens: 10, supportsReasoning: false }],
}

const reply = (text: string): Message =>
  ({
    role: 'assistant',
    content: [{ type: 'text', text }],
    stopReason: 'stop',
    timestamp: 1,
  }) as unknown as Message

const call = (id: string): ToolCallContent => ({
  type: 'toolCall',
  id,
  name: 'demo',
  arguments: { n: id },
})

let session: ChatSession

/** What the composer reads to decide between a stop square and its idle buttons. */
const looksBusy = () => session.isStreaming.value || session.isExecutingTool.value

/** Recorded once per call the tool runs: how the chat looked while it was running. */
let whileRunning: { id: string; busy: boolean; stoppable: boolean }[]

const demoTool = (): AgentTool => ({
  name: 'demo',
  label: 'Demo',
  description: 'A tool that does nothing, slowly enough to be looked at.',
  parameters: {},
  execute: async (_id, params, signal) => {
    whileRunning.push({
      id: String(params.n),
      busy: looksBusy(),
      stoppable: Boolean(signal),
    })
    return { content: [{ type: 'text' as const, text: 'done' }] }
  },
})

/**
 * The loop gives a repeated call id a new one, and a start is recorded by id, so an id met twice
 * comes only from a chat whose first call ran before starts were recorded on this device.
 */
const ranBeforeStartsWereRecorded = () =>
  GlobalStore.getInstance().app.saveLocalStorage('abele-started-calls-v1', null)

/** Turns taken by the model, so a queue that runs out can be seen going back to it. */
let turns: ReturnType<typeof vi.spyOn>

/** A turn that asks for several calls at once and then, once they are answered, says its piece. */
const loopPausingWith = (...ids: string[]) => {
  let turn = 0
  turns = vi.spyOn(AgentLoop.prototype, 'run').mockImplementation(async (opts) => {
    turn++
    if (turn === 1) return { messages: [...opts.messages], pausedAt: ids.map(call) }
    return { messages: [...opts.messages, reply('all done')] }
  })
}

destroyChatsAfterEach()

beforeEach(() => {
  useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, providers: [provider] }

  const registry = AgentRegistry.getInstance()
  const agent = registry.create({ name: 'Default', providerId: 'p1', modelId: 'big' })
  registry.setDefault(agent.id)

  session = new ChatSession(ChatService.getInstance())
  vi.spyOn(session, 'save').mockResolvedValue(undefined)
  vi.spyOn(session as unknown as { getTools: () => AgentTool[] }, 'getTools').mockReturnValue([
    demoTool(),
  ])

  const summarizer = (session as unknown as { summarizer: Record<string, () => Promise<void>> })
    .summarizer
  vi.spyOn(summarizer, 'generateTitle').mockResolvedValue(undefined)
  vi.spyOn(summarizer, 'autoCompactIfNeeded').mockResolvedValue(undefined)
  vi.spyOn(ChatService.getInstance(), 'getSystemPrompt').mockResolvedValue('')

  whileRunning = []
})

it('always asks the owner separately for a node edit proposal, including under automatic tool policy', async () => {
  session.permissionMode.value = 'allow-all'
  session.toolModes.value.node_propose_edit = 'auto'
  expect(session.needsApproval('node_propose_edit', { path: 'sample.ts' })).toBe(true)
  const internal = session as unknown as {
    policyFor(id: string, name: string, args: Record<string, unknown>): Promise<{ kind: string }>
  }
  expect(
    (await internal.policyFor('sample', 'node_propose_edit', { path: 'sample.ts' })).kind
  ).toBe('ask')
})

it('keeps Word write approval independent of general file write permissions', () => {
  session.permissionMode.value = 'allow-all'
  session.toolModes.value.docx_edit = 'ask'
  expect(session.needsApproval('docx_edit', { path: 'sample.docx' })).toBe(true)
  session.toolModes.value.docx_edit = 'auto'
  expect(session.needsApproval('docx_edit', { path: 'sample.docx' })).toBe(false)
})

it('keeps workbook write approval independent of general file write permissions', () => {
  session.permissionMode.value = 'allow-all'
  session.toolModes.value.xlsx_write = 'ask'
  expect(session.needsApproval('xlsx_write', { path: 'sample.xlsx' })).toBe(true)
  session.toolModes.value.xlsx_write = 'auto'
  expect(session.needsApproval('xlsx_write', { path: 'sample.xlsx' })).toBe(false)
})

it('keeps deck tool modes and write permissions as separate gates', () => {
  for (const name of ['deck_create', 'deck_edit']) {
    session.scopeResolver.setFullVaultAccess(true)
    session.permissionMode.value = 'allow-all'
    session.toolModes.value[name] = 'ask'
    expect(session.needsApproval(name, { path: 'sample-deck.md' })).toBe(true)
    session.toolModes.value[name] = 'auto'
    expect(session.needsApproval(name, { path: 'sample-deck.md' })).toBe(false)
    session.permissionMode.value = 'confirm-all'
    expect(session.needsApproval(name, { path: 'sample-deck.md' })).toBe(true)
  }
})

/** Gets the chat as far as the first call waiting to be approved. */
const askedAbout = async (...ids: string[]) => {
  loopPausingWith(...ids)
  await session.sendMessage('add the cards')
  expect(session.pendingToolCalls.value.map((c) => c.id)).toEqual(ids)
  expect(looksBusy()).toBe(false)
}

describe('stopping from an approval', () => {
  it('retains hidden files without a note extension in the chat change list', () => {
    session.noteTouched('Sample/.sample-config')
    expect(session.touched.value.map((note) => note.path)).toContain('Sample/.sample-config')
  })
  it('leaves a visible stop marker without starting another model turn', async () => {
    await askedAbout('one')
    session.stopFromApproval('one')
    expect(
      session.messages.value.some(
        (m) => m.role === 'system' && m.content.includes('Stopped by you')
      )
    ).toBe(true)
    expect(turns).toHaveBeenCalledTimes(1)
  })
  it('tells the model not to retry an unchanged denied action', async () => {
    await askedAbout('one')
    await session.rejectToolCall()
    expect(JSON.stringify(turns.mock.calls.at(-1)![0].messages)).toContain(
      'Do not retry this action unchanged'
    )
  })

  it('tells the model the exact arguments approved after editing', async () => {
    await askedAbout('one')
    await session.approveToolCall({ n: 'revised content' })
    expect(JSON.stringify(turns.mock.calls.at(-1)![0].messages)).toContain('revised content')
    expect(JSON.stringify(turns.mock.calls.at(-1)![0].messages)).toContain('edited')
    expect(session.messages.value.find((message) => message.toolCallId === 'one')?.toolResult).toBe(
      'done'
    )
  })
  it('rejects every pending call without tools or another model turn, and stays settled', async () => {
    await askedAbout('one', 'two', 'three')
    session.isStreaming.value = true
    await session.sendMessage('Unsent follow-up')
    session.isStreaming.value = false
    session.draft.value.text = 'Draft text'

    session.stopFromApproval('one')
    await session.approveToolCall()
    await session.rejectToolCall()

    expect(session.pendingToolCalls.value).toEqual([])
    expect(whileRunning).toEqual([])
    expect(turns).toHaveBeenCalledTimes(1)
    expect(looksBusy()).toBe(false)
    expect(session.queuedMessages.value).toEqual([])
    expect(session.draft.value.text).toBe('Unsent follow-up\nDraft text')
    expect(session.messages.value.filter((m) => m.role === 'tool-call')).toEqual(
      expect.arrayContaining(
        ['one', 'two', 'three'].map((toolCallId) =>
          expect.objectContaining({
            toolCallId,
            toolStatus: 'rejected',
            toolExecution: 'not-run',
            toolResult: undefined,
          })
        )
      )
    )
  })

  it('leaves a photo still being imported to arrive in the draft', async () => {
    await askedAbout('one')
    session.isStreaming.value = true
    await session.sendMessage('Unsent follow-up')
    session.isStreaming.value = false
    const imports = new DraftImports(session.draft.value)
    session.draft.value.imports = imports
    const done = imports.begin('sample-image.png')

    await session.stopFromApproval('one')
    const photo = Object.assign(new TFile(), { path: 'sample-image.png' })
    session.draft.value.imports!.target.attachments = [photo]
    done?.()

    expect(session.draft.value.text).toBe('Unsent follow-up')
    expect(session.draft.value.attachments.map((file) => file.path)).toEqual(['sample-image.png'])
  })

  it('keeps one result for an approved call that is rejected while it runs', async () => {
    let finish!: () => void
    const running = new Promise<void>((resolve) => {
      finish = resolve
    })
    vi.spyOn(session as unknown as { getTools: () => AgentTool[] }, 'getTools').mockReturnValue([
      {
        ...demoTool(),
        execute: async () => {
          await running
          return { content: [{ type: 'text' as const, text: 'done' }] }
        },
      },
    ])
    await askedAbout('one')
    const approved = session.approveToolCall()
    await vi.waitFor(() => expect(session.attention.value.tools?.one).toBe('executing'))

    await session.rejectToolCall()
    expect(session.pendingToolCalls.value.map((c) => c.id)).toEqual(['one'])
    finish()
    await approved

    const results = session
      .messagesForModel()
      .filter((m) => m.role === 'toolResult' && m.toolCallId === 'one')
    expect(results).toEqual([expect.objectContaining({ isError: false })])
    expect(turns).toHaveBeenCalledTimes(2)
  })

  it('rejects a waiting call whose reused id still reads as executing from an earlier save', async () => {
    let turn = 0
    turns = vi.spyOn(AgentLoop.prototype, 'run').mockImplementation(async (opts) => {
      turn++
      if (turn === 1) return { messages: [...opts.messages], pausedAt: [call('one')] }
      if (turn === 2) {
        ranBeforeStartsWereRecorded()
        // A save during the continued turn brings back the state committed while the call ran.
        session.applyAttentionTruth(
          { attention: { tools: { one: 'executing' } } } as unknown as ChatMetadata,
          false
        )
        return { messages: [...opts.messages], pausedAt: [call('one')] }
      }
      return { messages: [...opts.messages, reply('all done')] }
    })
    await session.sendMessage('add the cards')
    await session.approveToolCall()
    expect(session.pendingToolCalls.value.map((c) => c.id)).toEqual(['one'])
    expect(session.attention.value.tools?.one).toBe('executing')
    expect(looksBusy()).toBe(false)

    await session.rejectToolCall()

    expect(session.pendingToolCalls.value).toEqual([])
    expect(whileRunning.map((r) => r.id)).toEqual(['one'])
    expect(turns).toHaveBeenCalledTimes(3)
    expect(JSON.stringify(turns.mock.calls.at(-1)![0].messages)).toContain(
      'User rejected this action'
    )
  })

  it('does not let a stale request stop a different pending run', async () => {
    await askedAbout('new-call')
    session.stopFromApproval('old-call')
    expect(session.pendingToolCalls.value.map((c) => c.id)).toEqual(['new-call'])
  })
})

describe('the calls that follow the one that was approved', () => {
  it('leave the chat looking busy while they run', async () => {
    await askedAbout('one', 'two', 'three')

    // "Allow all": this tool stops being asked about, and the first call goes through.
    session.toolModes.value = { demo: 'auto' }
    await session.approveToolCall()

    expect(whileRunning.map((r) => r.id)).toEqual(['one', 'two', 'three'])
    expect(whileRunning.filter((r) => !r.busy)).toEqual([])
  })

  it('can be stopped, like the one that was approved by hand', async () => {
    await askedAbout('one', 'two')

    session.toolModes.value = { demo: 'auto' }
    await session.approveToolCall()

    expect(whileRunning.filter((r) => !r.stoppable)).toEqual([])
  })
})

describe('a queue that runs itself out', () => {
  it('leaves the chat idle once the agent has finished with it', async () => {
    await askedAbout('one', 'two')

    session.toolModes.value = { demo: 'auto' }
    await session.approveToolCall()

    expect(looksBusy()).toBe(false)
    expect(session.pendingToolCalls.value).toEqual([])
  })

  it('goes back to the model rather than stopping at the last call', async () => {
    await askedAbout('one', 'two')
    expect(turns).toHaveBeenCalledTimes(1)

    session.toolModes.value = { demo: 'auto' }
    await session.approveToolCall()

    expect(turns).toHaveBeenCalledTimes(2)
  })
})

describe('a call still waiting to be asked about', () => {
  it('holds the queue rather than being run behind the reader', async () => {
    await askedAbout('one', 'two')

    // Approving one call is not approving the next: the mode still says ask.
    await session.approveToolCall()

    expect(whileRunning.map((r) => r.id)).toEqual(['one'])
    expect(session.pendingToolCalls.value.map((c) => c.id)).toEqual(['two'])
    expect(looksBusy()).toBe(false)
  })
})

describe('a call id the provider gives again on another branch', () => {
  const missing = () =>
    vi.spyOn(session as unknown as { getTools: () => AgentTool[] }, 'getTools').mockReturnValue([])

  /** The same request answered twice, each answer stopping on a call with the same id. */
  const branches = async (answer: () => unknown) => {
    let turn = 0
    turns = vi
      .spyOn(AgentLoop.prototype, 'run')
      .mockImplementation(async (opts) =>
        ++turn % 2
          ? { messages: [...opts.messages], pausedAt: [call('same')] }
          : { messages: [...opts.messages, reply('all done')] }
      )
    await session.sendMessage('add the cards')
    await answer()
    ranBeforeStartsWereRecorded()
    const first = session.messages.value.find((m) => m.toolCallId === 'same')!
    session.repeatMessage(session.messages.value.find((m) => m.role === 'user')!.id)
    await vi.waitFor(() => expect(session.pendingToolCalls.value).toHaveLength(1))
    await vi.waitFor(() => expect(looksBusy()).toBe(false))
    await answer()
    const second = session.messages.value.find((m) => m.toolCallId === 'same')!
    expect(second.id).not.toBe(first.id)
    const sent = turns.mock.calls.at(-1)![0].messages as (Message & { chatMessageId?: string })[]
    expect(sent.filter((m) => m.role === 'toolResult').map((m) => m.chatMessageId)).toEqual([
      second.id,
    ])
  }

  it('keeps the result of an approved call with the branch it ran on', () =>
    branches(() => session.approveToolCall()))
  it('keeps the refusal with the branch it was given on', () =>
    branches(() => session.rejectToolCall()))
  it('keeps the word of a missing tool with the branch it was called on', () => {
    missing()
    return branches(() => session.approveToolCall())
  })
})
