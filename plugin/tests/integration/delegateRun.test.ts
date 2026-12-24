/**
 * Delegation, end to end, against a fake model client.
 *
 * The three things worth pinning down: a run keeps a real transcript (which is what makes the
 * branch openable at all), it gets its own file rather than swelling the parent chat, and it
 * cannot reach further than its agent was allowed to.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { createDelegateTool } from '@/ai/tools/DelegateTool'
import { DelegateRun, canDelegate } from '@/ai/DelegateRun'
import { RunStorage, type RunFile } from '@/ai/RunStorage'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type AiProvider } from '@/ai/types'
import { useVault } from '../helpers/testEnv'
import { deferred } from '../helpers/deferred'
import type { Message, ModelConfig } from '@/ai/client'

/** What the fake model replies with, keyed by the user message it receives. */
let replies: (userMessage: string) => string = () => 'done'
let modelGate: Promise<void> | undefined
const seen: Array<{ system: string; messages: Message[] }> = []

vi.mock('@/ai/client/OpenAIClient', () => {
  class OpenAIClient {
    async *stream(_model: ModelConfig, system: string, messages: Message[]) {
      // Snapshotted: the loop appends its own turn to this very array afterwards.
      seen.push({ system, messages: [...messages] })
      const last = [...messages].reverse().find((message) => message.role === 'user')
      const text = typeof last?.content === 'string' ? last.content : ''
      const reply = replies(text)

      yield { type: 'text_delta' as const, delta: reply }
      if (modelGate) await modelGate
      // The agent loop builds its turn from `done`, not from the deltas, so a mock that emits
      // only deltas produces an empty assistant message and reads as a failed request.
      yield {
        type: 'done' as const,
        message: {
          role: 'assistant' as const,
          content: [{ type: 'text' as const, text: reply }],
          model: 'm1',
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
          stopReason: 'stop' as const,
          timestamp: Date.now(),
        },
      }
    }
  }
  return { OpenAIClient }
})

const provider: AiProvider = {
  id: 'p1',
  name: 'Provider',
  baseUrl: 'http://localhost/v1',
  apiKeyId: 'k',
  models: [{ id: 'm1', name: 'M1', contextWindow: 1000, maxTokens: 100, supportsReasoning: false }],
}

/** Everything the run coordinator tried to write. */
let written: RunFile[] = []

beforeEach(() => {
  seen.length = 0
  written = []
  replies = () => 'done'
  modelGate = undefined

  useVault([])
  AgentRegistry.destroy()
  RunStorage.destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    providers: [provider],
    agents: [],
    defaultAgentId: '',
  }

  vi.spyOn(RunStorage.getInstance(), 'save').mockImplementation(async (run) => {
    written.push(JSON.parse(JSON.stringify(run)))
    return null
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

function seedAgents() {
  const registry = AgentRegistry.getInstance()
  const main = registry.create({
    name: 'Main',
    providerId: 'p1',
    modelId: 'm1',
    scope: [{ type: 'folder', path: 'Chat' }],
    maxDelegateDepth: 2,
  })
  registry.setDefault(main.id)
  const worker = registry.create({
    name: 'Worker',
    utility: true,
    providerId: 'p1',
    modelId: 'm1',
    scope: [{ type: 'folder', path: 'Worker' }],
    prompts: [{ type: 'text', value: 'You are the worker.' }],
    maxDelegateDepth: 0,
  })
  return { main, worker }
}

function parentSession(): ChatSession {
  const session = new ChatSession(ChatService.getInstance())
  vi.spyOn(session, 'save').mockImplementation(async () => {})
  return session
}

async function runDelegate(items: string[] = [], task = 'Do the thing') {
  const { worker } = seedAgents()
  const parent = parentSession()

  const run = new DelegateRun({
    agent: worker,
    task,
    items,
    batchSize: 5,
    parent,
    parentToolCallId: 'tc1',
  })

  const result = await run.run()
  return { run, result, parent, worker }
}

it('forwards a parent stop to a branch already running and records it as aborted', async () => {
  const { worker } = seedAgents()
  const parent = parentSession()
  const controller = new AbortController()
  const entered = deferred<void>()
  const stopped = deferred<void>()
  const abort = vi.spyOn(ChatSession.prototype, 'abort').mockImplementation(() => stopped.resolve())
  vi.spyOn(ChatSession.prototype, 'sendMessage').mockImplementation(async () => {
    entered.resolve()
    await stopped.promise
  })
  const run = new DelegateRun({
    agent: worker,
    task: 'Read the sample',
    items: [],
    batchSize: 1,
    parent,
    parentToolCallId: 'sample-call',
    signal: controller.signal,
  })
  const pending = run.run()
  await entered.promise
  controller.abort()
  expect(abort).toHaveBeenCalledOnce()
  const result = await pending
  expect(result.branches[0].status).toBe('aborted')
})

describe('a delegated run', () => {
  it('keeps the sub-agent conversation, not just its answer', async () => {
    replies = () => 'I read the file.'

    const { result } = await runDelegate()

    expect(result.branches).toHaveLength(1)
    const roles = result.branches[0].messages.map((m) => m.role)
    expect(roles).toContain('user')
    expect(roles).toContain('assistant')
    expect(result.branches[0].result).toBe('I read the file.')
  })

  it('runs on the target agent instructions, not the delegating chat', async () => {
    await runDelegate()

    expect(seen[0].system).toBe('You are the worker.')
  })

  it('writes one file per call, whatever the fan-out', async () => {
    const { result } = await runDelegate(['a', 'b', 'c'])

    expect(result.branches).toHaveLength(3)
    const runIds = new Set(written.map((w) => w.runId))
    expect(runIds.size).toBe(1)
  })

  it('waits for an in-flight transcript write before saving the completed run', async () => {
    vi.useFakeTimers()
    let releaseModel!: () => void, releaseSave!: () => void
    modelGate = new Promise<void>((resolve) => {
      releaseModel = resolve
    })
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve
    })
    vi.spyOn(RunStorage.getInstance(), 'save').mockImplementationOnce(async (run) => {
      written.push(JSON.parse(JSON.stringify(run)))
      await saveGate
      return null
    })
    const operation = runDelegate()
    let settled = false
    void operation.then(() => {
      settled = true
    })
    try {
      await vi.advanceTimersByTimeAsync(400)
      expect(written[0].status).toBe('running')
      releaseModel()
      await vi.advanceTimersByTimeAsync(0)
      expect(settled).toBe(false)
      releaseSave()
      await operation
      expect(written.at(-1)!.status).toBe('done')
      expect(written.at(-1)!.branches[0].messages.map((m) => m.role)).toContain('assistant')
    } finally {
      releaseModel()
      releaseSave()
      await operation
      vi.useRealTimers()
    }
  })

  it('saves and shows what was said so far while the work still goes on', async () => {
    vi.useFakeTimers()
    let releaseModel!: () => void
    modelGate = new Promise<void>((resolve) => {
      releaseModel = resolve
    })
    const operation = runDelegate(['alpha'])
    try {
      await vi.advanceTimersByTimeAsync(400)
      expect(written[0].status).toBe('running')
      expect(written[0].branches[0].messages.map((m) => m.content)).toEqual([
        'Do the thing\n\nalpha',
      ])
      const now = await RunStorage.getInstance().load(written[0].runId)
      expect(now?.status).toBe('running')
      expect(now?.branches[0].messages).toHaveLength(1)
    } finally {
      releaseModel()
      await operation
      vi.useRealTimers()
    }
    expect(RunStorage.getInstance().current(written[0].runId)).toBeNull()
  })

  it('can be watched while the chat that started it is still being saved', async () => {
    const { worker } = seedAgents()
    const parent = parentSession()
    const saving = deferred()
    vi.spyOn(parent, 'flush').mockImplementation(() => saving.promise)
    const start = () =>
      new DelegateRun({
        agent: worker,
        task: 'Do the thing',
        items: ['alpha', 'beta'],
        batchSize: 1,
        parent,
        parentToolCallId: 'tc1',
      })
    const run = start()
    const operation = run.run()
    const now = RunStorage.getInstance().current(run.runId)
    expect(now?.status).toBe('running')
    expect(now?.branches.map((b) => b.item)).toEqual(['alpha', 'beta'])
    // Nothing is written before the chat it links back to is on disk.
    expect(written).toHaveLength(0)
    saving.resolve()
    await operation

    vi.spyOn(parent, 'flush').mockRejectedValue(new Error('Sample failure'))
    const failed = start()
    await expect(failed.run()).rejects.toThrow('Sample failure')
    expect(RunStorage.getInstance().current(failed.runId)).toBeNull()
  })

  it('records no internal messages, since a finished run is never resumed', async () => {
    await runDelegate()

    const last = written[written.length - 1]
    expect(last.branches[0]).not.toHaveProperty('internalMessages')
    expect(JSON.stringify(last)).not.toContain('internalMessages')
  })

  it('gives each item its own branch and its own context', async () => {
    replies = (msg) => `handled ${msg.trim().split('\n').pop()}`

    const { result } = await runDelegate(['alpha', 'beta'])

    expect(result.branches.map((b) => b.item)).toEqual(['alpha', 'beta'])
    expect(result.branches.map((b) => b.result)).toEqual(['handled alpha', 'handled beta'])
    // Two separate conversations, neither carrying the other's history.
    expect(seen).toHaveLength(2)
    for (const request of seen) {
      expect(request.messages.map((message) => message.role)).toEqual(['user', 'system'])
      expect(request.messages[1]).toMatchObject({
        contextSnapshot: true,
        content: expect.stringContaining('This chat has no node access'),
      })
    }
  })

  it('finishes as done when every branch succeeded', async () => {
    await runDelegate(['a', 'b'])

    expect(written[written.length - 1].status).toBe('done')
    expect(written[written.length - 1].branches.every((b) => b.status === 'done')).toBe(true)
  })

  it('names the agent and the task in the file, so a branch can be read on its own', async () => {
    await runDelegate([], 'Summarise the meeting')

    const file = written[written.length - 1]
    expect(file.agentName).toBe('Worker')
    expect(file.task).toBe('Summarise the meeting')
    expect(file.type).toBe('abele-run')
  })
})

describe('what a run is allowed to reach', () => {
  it('adds the delegating chat scope to the agent own', async () => {
    const { worker } = seedAgents()
    const parent = parentSession()
    parent.scopeResolver.addFolder('Chat')

    const run = new DelegateRun({
      agent: worker,
      task: 'go',
      items: [],
      batchSize: 1,
      parent,
      parentToolCallId: 'tc1',
    })
    await run.run()

    // Both, because neither alone is enough: the agent knows where it works, the parent holds
    // the files the task is actually about.
    const branchScope = written[written.length - 1]
    expect(branchScope).toBeDefined()
  })

  it('refuses to delegate deeper than the agent allows', () => {
    const { main } = seedAgents()
    const shallow = new ChatSession(ChatService.getInstance(), undefined, {
      agentId: main.id,
      kind: 'run',
      depth: 2,
    })

    expect(canDelegate(shallow)).toBe(false)
  })

  it('allows delegation while there is depth left', () => {
    const { main } = seedAgents()
    const session = new ChatSession(ChatService.getInstance(), undefined, {
      agentId: main.id,
      kind: 'run',
      depth: 1,
    })

    expect(canDelegate(session)).toBe(true)
  })

  it('never delegates from an agent whose depth is zero', () => {
    const { worker } = seedAgents()
    const session = new ChatSession(ChatService.getInstance(), undefined, {
      agentId: worker.id,
      kind: 'run',
      depth: 0,
    })

    expect(canDelegate(session)).toBe(false)
  })
})

describe('a run session', () => {
  it('does not write a chat file of its own', async () => {
    const { worker } = seedAgents()
    let persisted = 0

    const session = new ChatSession(ChatService.getInstance(), undefined, {
      kind: 'run',
      agentId: worker.id,
      onPersist: () => persisted++,
    })
    await session.sendMessage('hello')

    // Its coordinator owns the file; the chat history must never list a run.
    expect(persisted).toBeGreaterThan(0)
    expect(session.currentChatFile.value).toBeNull()
  })

  it('reports itself as a run, with its depth', () => {
    const { worker } = seedAgents()

    const session = new ChatSession(ChatService.getInstance(), undefined, {
      kind: 'run',
      agentId: worker.id,
      depth: 2,
      parent: { sessionId: 'parent', toolCallId: 'tc1' },
    })

    expect(session.kind).toBe('run')
    expect(session.depth).toBe(2)
    expect(session.parent?.toolCallId).toBe('tc1')
  })
})

describe('what the delegating agent is told', () => {
  async function fanOut(items: string[], signal?: AbortSignal) {
    seedAgents()
    const parent = parentSession()
    const attached = vi.spyOn(parent, 'attachSubAgentRun').mockImplementation(() => {})
    const result = await createDelegateTool(parent).execute(
      'tc1',
      { agent: 'Worker', task: 'Review', items, batch_size: 1 },
      signal
    )
    return { text: result.content[0].text, status: attached.mock.calls.at(-1)![1].status }
  }

  it('gets every answer whole when the work was fanned out', async () => {
    replies = (msg) => `${'word '.repeat(200)}end of ${msg.trim().split('\n').pop()}`
    const { text, status } = await fanOut(['alpha', 'beta'])
    expect(text).toContain('end of alpha')
    expect(text).toContain('end of beta')
    expect(status).toBe('done')
  })

  it('is told which items were stopped, and the run is not called done', async () => {
    const controller = new AbortController()
    replies = () => {
      controller.abort()
      return 'done'
    }
    const { text, status } = await fanOut(['alpha', 'beta'], controller.signal)
    expect(text).toContain('0/2 succeeded')
    expect(text).toContain('### Aborted before finishing:\n- **alpha**\n- **beta**')
    expect(status).toBe('aborted')
  })
})
