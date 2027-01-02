/**
 * Messages typed while the agent is working.
 *
 * Sending was refused outright while a turn was running: the call returned, the text was
 * gone, and a correction thought of halfway through an answer had to be held by the person
 * until the agent stopped. Now it waits, and the loop picks it up at its next iteration —
 * before the next reply or tool call — rather than after the whole turn.
 *
 * The agent loop is faked because none of this is about a model. What matters is which
 * messages the loop is handed and when, so the fake is written as a script of iterations.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import { ChatSession } from '@/ai/ChatSession'
import { TFile } from 'obsidian'
import * as triggerHost from '@/automations/VaultFileTriggers'
import { FileTriggers } from '@/automations/FileTriggers'
import { ChatService } from '@/ai/ChatService'
import type { ChatSending } from '@/ai/session/ChatSending'
import { AgentLoop } from '@/ai/client/AgentLoop'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type AiProvider } from '@/ai/types'
import type { Message } from '@/ai/client'
import { useVault } from '../helpers/testEnv'
import { initializeLocale } from '../helpers/i18n'
import { chat as german } from '@/i18n/locales/de/chat'

const provider: AiProvider = {
  id: 'p1',
  name: 'Provider',
  baseUrl: 'http://localhost/v1',
  apiKeyId: 'k',
  models: [{ id: 'big', name: 'Big', contextWindow: 100, maxTokens: 10, supportsReasoning: false }],
}

/** An assistant message with nothing to call, which ends a turn. */
const reply = (text: string): Message =>
  ({
    role: 'assistant',
    content: [{ type: 'text', text }],
    stopReason: 'stop',
    timestamp: 1,
  }) as unknown as Message

let session: ChatSession

/**
 * Runs the fake loop, letting the test act between iterations.
 *
 * `script` is called once per iteration with the messages injected before it; returning false
 * ends the turn. This is the shape of the real loop reduced to the only part these tests care
 * about: `beforeIteration` runs before every request to the model.
 */
function fakeLoop(script: (injected: Message[], iteration: number) => boolean | void) {
  return vi.spyOn(AgentLoop.prototype, 'run').mockImplementation(async (opts) => {
    const messages = [...opts.messages]
    for (let iteration = 1; iteration <= 10; iteration++) {
      const injected = opts.beforeIteration ? await opts.beforeIteration() : []
      messages.push(...injected)
      const again = script(injected, iteration)
      messages.push(reply(`answer ${iteration}`))
      if (!again) break
    }
    return { messages }
  })
}

beforeEach(() => {
  useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, providers: [provider] }

  const registry = AgentRegistry.getInstance()
  const agent = registry.create({ name: 'Default', providerId: 'p1', modelId: 'big' })
  registry.setDefault(agent.id)

  session = new ChatSession(ChatService.getInstance())
  vi.spyOn(session, 'save').mockResolvedValue(undefined)

  // A finished turn also names the chat and considers compacting it. Both talk to a model,
  // and neither has anything to do with what is queued.
  const summarizer = (session as unknown as { summarizer: Record<string, () => Promise<void>> })
    .summarizer
  vi.spyOn(summarizer, 'generateTitle').mockResolvedValue(undefined)
  vi.spyOn(summarizer, 'autoCompactIfNeeded').mockResolvedValue(undefined)
  vi.spyOn(ChatService.getInstance(), 'getSystemPrompt').mockResolvedValue('')
})

afterEach(() => session.destroy())

/** What the person sees in the conversation. */
const bubbles = () =>
  session.allMessages.value.filter((m) => m.role === 'user').map((m) => m.content)

it('is unsaved from the moment it is in the conversation', async () => {
  fakeLoop(() => false)
  let read = () => {}
  const model = vi
    .spyOn((session as unknown as { sending: ChatSending }).sending, 'modelMessage')
    .mockImplementationOnce(async (bubble) => {
      await new Promise<void>((resolve) => (read = resolve))
      return { role: 'user', content: bubble.content, timestamp: 1 }
    })
  session.persistence.dirty = false
  const sent = session.sendMessage('with a slow attachment')
  await vi.waitFor(() => expect(model).toHaveBeenCalled())
  expect(bubbles()).toEqual(['with a slow attachment'])
  expect(session.persistence.dirty).toBe(true)
  read()
  await sent
})

describe('sending while the agent is working', () => {
  it('waits instead of being thrown away', async () => {
    session.isStreaming.value = true

    await session.sendMessage('and also check the dates')

    expect(session.queuedMessages.value.map((q) => q.content)).toEqual(['and also check the dates'])
  })

  it('is not in the conversation until the agent is given it', async () => {
    session.isStreaming.value = true

    await session.sendMessage('and also check the dates')

    expect(bubbles()).toEqual([])
  })

  it('reaches the loop at its next iteration, not after the turn', async () => {
    const seen: string[][] = []
    fakeLoop((injected, iteration) => {
      seen.push(injected.map((m) => String(m.content)))
      // Typed while the model was answering the first time.
      if (iteration === 1) void session.sendMessage('and also check the dates')
      return iteration < 3
    })

    await session.sendMessage('summarise these notes')

    expect(seen).toEqual([[], ['and also check the dates'], []])
  })

  it('delivers queued images, files and notes exactly like an ordinary message', async () => {
    useVault([
      { path: 'sample-image.png', content: 'Sample image' },
      { path: 'sample-file.txt', content: 'Sample file body' },
      { path: 'sample-note.md', content: 'Sample note body' },
    ])
    const attachments = ['sample-image.png', 'sample-file.txt', 'sample-note.md']
    let ordinary: Message | undefined
    vi.spyOn(AgentLoop.prototype, 'run').mockImplementation(async (opts) => {
      ordinary = opts.messages.at(-1)
      return { messages: [...opts.messages, reply('done')] }
    })
    await session.sendMessage('Describe these', attachments)
    let deferred: Message | undefined
    fakeLoop((injected, iteration) => {
      if (iteration === 1) void session.sendMessage('Describe these', attachments)
      else deferred = injected[0]
      return iteration < 2
    })
    await session.sendMessage('Start a turn')
    expect(deferred?.content).toEqual(ordinary?.content)
    expect(deferred?.reads?.map(({ path, hash, via }) => ({ path, hash, via }))).toEqual(
      ordinary?.reads?.map(({ path, hash, via }) => ({ path, hash, via }))
    )
    expect(
      session.allMessages.value.find((m) => m.id === deferred?.chatMessageId)?.attachments
    ).toEqual(attachments)
    expect(session.queuedMessages.value).toEqual([])
  })

  it('joins the conversation when it goes in, in the order it was sent', async () => {
    fakeLoop((_injected, iteration) => {
      if (iteration === 1) {
        void session.sendMessage('first correction')
        void session.sendMessage('second correction')
      }
      return iteration < 2
    })

    await session.sendMessage('summarise these notes')

    expect(bubbles()).toEqual(['summarise these notes', 'first correction', 'second correction'])
  })

  it('gets a turn of its own when the loop had already finished with it', async () => {
    const turns: string[] = []
    vi.spyOn(AgentLoop.prototype, 'run').mockImplementation(async (opts) => {
      const last = opts.messages[opts.messages.length - 1]
      turns.push(String(last.content))
      // Nothing is injected: this stands for a message typed after the loop's last iteration.
      if (turns.length === 1) {
        session.isStreaming.value = true
        await session.sendMessage('one more thing')
        session.isStreaming.value = false
      }
      return { messages: [...opts.messages, reply('done')] }
    })

    await session.sendMessage('summarise these notes')

    expect(turns).toEqual(['summarise these notes', 'one more thing'])
    expect(session.queuedMessages.value).toEqual([])
  })
})

describe('sending while the chat is being compacted', () => {
  /** The turn each call to the loop was started for. */
  let turns: string[]

  /**
   * Compaction as it actually runs: the turn that starts it does not wait for it, so by the
   * time the person types into it that turn is over and there is no loop to hand it to. Only
   * the first turn crosses the threshold, as only one of them does in a real chat.
   */
  function compactionThatOutlivesTheTurn() {
    const summarizer = (
      session as unknown as { summarizer: { autoCompactIfNeeded: () => unknown } }
    ).summarizer
    let due = true
    vi.spyOn(summarizer, 'autoCompactIfNeeded').mockImplementation(async () => {
      if (!due) return
      due = false
      session.isCompacting.value = true
    })
  }

  /** Compaction finishing, the watch that reacts to it running, and the turns it starts. */
  async function compactionEnds() {
    session.isCompacting.value = false
    await nextTick()
    await flushPromises()
  }

  beforeEach(() => {
    turns = []
    vi.spyOn(AgentLoop.prototype, 'run').mockImplementation(async (opts) => {
      turns.push(String(opts.messages[opts.messages.length - 1].content))
      return { messages: [...opts.messages, reply('done')] }
    })
    compactionThatOutlivesTheTurn()
  })

  it('waits rather than being sent into a chat that is busy summarising itself', async () => {
    await session.sendMessage('summarise these notes')

    await session.sendMessage('and also check the dates')

    expect(session.queuedMessages.value.map((q) => q.content)).toEqual(['and also check the dates'])
    expect(turns).toEqual(['summarise these notes'])
  })

  it('goes on waiting when the chat could not take it', async () => {
    fakeLoop(() => false)
    session.isCompacting.value = true
    await session.sendMessage('keep this')
    vi.spyOn(session, 'sendMessage').mockRejectedValueOnce(new Error('Sample unread history'))
    session.isCompacting.value = false
    await flushPromises()
    expect(session.queuedMessages.value.map((q) => q.content)).toEqual(['keep this'])
    expect(bubbles()).toEqual([])

    await session.drainQueue()
    expect(session.queuedMessages.value).toEqual([])
    expect(bubbles()).toEqual(['keep this'])
  })

  it('gets its turn when the compaction ends, rather than sitting there until the next message', async () => {
    await session.sendMessage('summarise these notes')
    await session.sendMessage('and also check the dates')

    await compactionEnds()

    expect(turns).toEqual(['summarise these notes', 'and also check the dates'])
    expect(session.queuedMessages.value).toEqual([])
  })

  it('takes everything queued, in the order it was typed', async () => {
    await session.sendMessage('summarise these notes')
    await session.sendMessage('first correction')
    await session.sendMessage('second correction')

    await compactionEnds()

    expect(turns).toEqual(['summarise these notes', 'first correction', 'second correction'])
  })

  it('is not sent into a compaction that began before the turn could drain it', async () => {
    // Typed while the loop was running, so it is still queued when the turn ends — and by
    // then compaction has begun, since it starts running the moment it is called.
    vi.spyOn(AgentLoop.prototype, 'run').mockImplementation(async (opts) => {
      turns.push(String(opts.messages[opts.messages.length - 1].content))
      if (turns.length === 1) {
        session.isStreaming.value = true
        await session.sendMessage('and also check the dates')
        await session.sendMessage('and the totals')
        session.isStreaming.value = false
      }
      return { messages: [...opts.messages, reply('done')] }
    })

    await session.sendMessage('summarise these notes')

    expect(turns).toEqual(['summarise these notes'])
    expect(session.isCompacting.value).toBe(true)
    // Untouched, and in the order they were typed: taking one out only to put it back would
    // send it to the end of the queue, behind the message that came after it.
    expect(session.queuedMessages.value.map((q) => q.content)).toEqual([
      'and also check the dates',
      'and the totals',
    ])
  })

  it('is left alone while a tool is waiting to be approved', async () => {
    await session.sendMessage('summarise these notes')
    await session.sendMessage('and also check the dates')
    // The loop is paused on a tool call: it resumes when the person answers, and takes the
    // queue with it — starting a turn now would send the message into the middle of that.
    session.pendingToolCalls.value = [{ id: 't1', name: 'write' }] as never

    await compactionEnds()

    expect(session.queuedMessages.value.map((q) => q.content)).toEqual(['and also check the dates'])
  })

  it('is emptied by a compaction that was started by hand, not only an automatic one', async () => {
    session.isCompacting.value = true
    await session.sendMessage('and also check the dates')

    await compactionEnds()

    expect(turns).toEqual(['and also check the dates'])
  })
})

describe('a queue that is no longer wanted', () => {
  it('is dropped when the agent is stopped, and handed back rather than lost', async () => {
    session.isStreaming.value = true
    await session.sendMessage('and also check the dates')

    const taken = session.takeQueuedMessages()
    session.abort()

    expect(taken.map((q) => q.content)).toEqual(['and also check the dates'])
    expect(session.queuedMessages.value).toEqual([])
  })

  it('is emptied by stopping even when nobody took it', async () => {
    session.isStreaming.value = true
    await session.sendMessage('and also check the dates')

    session.abort()

    expect(session.queuedMessages.value).toEqual([])
  })

  it('loses only the message that was withdrawn', async () => {
    session.isStreaming.value = true
    await session.sendMessage('keep this')
    await session.sendMessage('drop this')

    const dropped = session.queuedMessages.value[1]
    session.removeQueuedMessage(dropped.id)

    expect(session.queuedMessages.value.map((q) => q.content)).toEqual(['keep this'])
  })
})

it('delivers batched file changes in a new turn after this chat becomes idle', async () => {
  const calls = fakeLoop(() => false)
  const send = vi.spyOn(session, 'sendMessage')
  session.scopeResolver.addFile('Sample/note.md')
  session.isStreaming.value = true

  vi.useFakeTimers()
  const triggers = new FileTriggers(
    [],
    () => {},
    (_chat, changes, batch) => session.wakeForFileTriggers(changes, batch)
  )
  try {
    const visible = triggers.add('sample-chat', ['Sample/note.md'])
    const hidden = triggers.add('sample-chat', ['Sample/hidden.md'])
    triggers.receive({ kind: 'created', path: 'Sample/note.md' })
    triggers.receive({ kind: 'modified', path: 'Sample/hidden.md' })
    await vi.advanceTimersByTimeAsync(500)
    expect(send).not.toHaveBeenCalled()

    triggers.receive({ kind: 'modified', path: 'Sample/note.md' })
    session.isStreaming.value = false
    await vi.advanceTimersByTimeAsync(500)
    await send.mock.results[0]?.value
    expect(calls).toHaveBeenCalledTimes(1)
    expect(triggers.list('sample-chat').find(({ id }) => id === visible.id)?.lastFired).toBeTypeOf(
      'number'
    )
    expect(
      triggers.list('sample-chat').find(({ id }) => id === hidden.id)?.lastFired
    ).toBeUndefined()
    const changes = JSON.stringify([
      { kind: 'created', path: 'Sample/note.md' },
      { kind: 'modified', path: 'Sample/note.md' },
    ])
    expect(calls.mock.calls[0][0].messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'user', content: expect.stringContaining(changes) }),
      ])
    )
    expect(session.allMessages.value).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'system', content: expect.stringContaining(changes) }),
      ])
    )
  } finally {
    triggers.stop()
    vi.useRealTimers()
  }
})

it('delivers promptly after a chat has refused several file wakes', async () => {
  const calls = fakeLoop(() => false)
  const send = vi.spyOn(session, 'sendMessage')
  const wake = vi.spyOn(session, 'wakeForFileTriggers')
  const path = 'Sample/note.md'
  session.scopeResolver.addFile(path)
  session.isStreaming.value = true

  vi.useFakeTimers()
  const triggers = new FileTriggers(
    [],
    () => {},
    (_chat, changes, batch) => session.wakeForFileTriggers(changes, batch)
  )
  try {
    triggers.add('sample-chat', [path])
    triggers.receive({ kind: 'modified', path })
    await vi.advanceTimersByTimeAsync(7500)
    expect(wake).toHaveBeenCalledTimes(4)
    expect(send).not.toHaveBeenCalled()

    session.isStreaming.value = false
    await vi.advanceTimersByTimeAsync(200)
    await send.mock.results[0]?.value
    expect(calls).toHaveBeenCalledTimes(1)
    expect(triggers.list('sample-chat')[0].lastFired).toBeTypeOf('number')
  } finally {
    triggers.stop()
    vi.useRealTimers()
  }
})

it('defers a file wake until the current turn finishes saving', async () => {
  const calls = fakeLoop(() => false)
  const change = { kind: 'modified', path: 'Sample/note.md' } as const
  session.scopeResolver.addFile(change.path)
  let release!: () => void
  let started!: () => void
  const saving = new Promise<void>((resolve) => {
    started = resolve
  })
  vi.mocked(session.save).mockImplementationOnce(() => {
    started()
    return new Promise<void>((resolve) => {
      release = resolve
    })
  })

  const turn = session.sendMessage('Current turn')
  await saving
  try {
    expect(await session.wakeForFileTriggers([change])).toBe(false)
    expect(calls).toHaveBeenCalledTimes(1)
  } finally {
    release()
    await turn
  }
})

it('limits paths in the wake and counts the remaining scoped events by kind', async () => {
  fakeLoop(() => false)
  const send = vi.spyOn(session, 'sendMessage')
  session.scopeResolver.addFolder('Sample')
  const events = Array.from({ length: 53 }, (_, index) => {
    const path = `Sample/note-${index}.md`
    session.scopeResolver.addFile(path)
    return { kind: 'modified' as const, path }
  })
  expect(await session.wakeForFileTriggers(events)).toEqual(events)
  await send.mock.results[0]?.value
  expect(send.mock.calls[0][0]).toContain('"additional":{"modified":3}')
  expect(send.mock.calls[0][0]).not.toContain('note-50.md')
})

it('resets the watch rate when an interceptor releases the user message', async () => {
  fakeLoop(() => false)
  const reset = vi.spyOn(triggerHost, 'resetFileTriggerRate')
  session.currentChatFile.value = Object.assign(new TFile(), { path: 'Sample.abchat' })
  try {
    await Reflect.apply(Reflect.get(session, 'runTurnFor'), session, [
      {
        id: 'draft',
        role: 'user',
        content: 'Sample input',
        timestamp: 1,
      },
    ])
    expect(reset).toHaveBeenCalledWith('Sample.abchat')
  } finally {
    reset.mockRestore()
  }
})

it('wakes the model about changed files in English while the row speaks the interface language', async () => {
  const calls = fakeLoop(() => false)
  session.scopeResolver.addFile('Sample/note.md')
  const change = { kind: 'modified' as const, path: 'Sample/note.md' }
  const send = vi.spyOn(session, 'sendMessage')
  initializeLocale('de')
  try {
    expect(await session.wakeForFileTriggers([change])).toEqual([change])
    await send.mock.results[0]?.value
    const words = `Watched vault files changed. Changes: ${JSON.stringify([change])}`
    expect(calls.mock.calls[0][0].messages).toEqual(
      expect.arrayContaining([expect.objectContaining({ role: 'user', content: words })])
    )
    expect(session.allMessages.value.find((message) => message.sessionMark)).toMatchObject({
      sessionMark: { kind: 'notice', text: german['chat.fileTriggers'], fileWake: {} },
    })
  } finally {
    initializeLocale('en')
  }
})

it('does not dispatch a queued message owned by another installation', async () => {
  const calls = fakeLoop(() => false)
  session.queuedMessages.value = [
    { id: 'foreign-message', ownerDeviceId: 'sample-other-device', content: 'Keep waiting' },
  ]
  await session.drainQueue()
  expect(calls).not.toHaveBeenCalled()
  expect(session.queuedMessages.value).toHaveLength(1)
})
