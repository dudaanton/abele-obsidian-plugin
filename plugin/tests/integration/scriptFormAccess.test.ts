/**
 * Who may answer a form a script stopped on, and what becomes of one nobody answers: only the
 * conversation that started the run, and a form left alone ends as a dismissed dialog does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import { IDBFactory } from 'fake-indexeddb'
import type { JournalEvent } from '@abele/channel-protocol'
import { MemoryClientStore, type NodeClient } from '@abele/node-client'
import { NodeChatPresenter } from '@/node/NodeChatPresenter'
import { NodeClientStore } from '@/node/NodeClientStore'
import { NodeObsidianTools } from '@/node/NodeObsidianTools'
import type { NodeConnection } from '@/node/NodeService'
import { ChatService } from '@/ai/ChatService'
import { ChatSession } from '@/ai/ChatSession'
import { boundRunToParent } from '@/ai/DelegateRun'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import type { AgentTool } from '@/ai/client'
import { DEFAULT_AI_SETTINGS, type ToolMode } from '@/ai/types'
import { NodeObsidianAdapter } from '@/node/NodeObsidianAdapter'
import type { ObsidianInvocation } from '@/node/NodeObsidianExecutor'
import { closeComponentDialogs } from '@/modal/componentDialog'
// Keep lazy-component compilation outside the test's deadline.
import '@/components/ScriptFormModal.vue'
import { ScriptRuns } from '@/scripting/ScriptRuns'
import { ScriptService } from '@/scripting/ScriptService'
import type { ParsedScript } from '@/scripting/types'
import { AbeleConfig } from '@/services/AbeleConfig'
import { destroyChatsAfterEach } from '../helpers/chatTeardown'
import { scriptSource } from '../helpers/scriptSource'
import { useVault } from '../helpers/testEnv'

const HALF_HOUR = 30 * 60 * 1000
const ASKS = `
  const answers = await form([{ name: 'word', label: 'Word' }])
  return answers ? 'got ' + answers.word : 'nobody answered'
`

function useScript(code: string): void {
  scriptSource('Scripts/Card.js', `// @name Card\n${code}`)
  const script: ParsedScript = {
    path: 'Scripts/Card.js',
    meta: { name: 'Card', description: '', params: [], tool: true },
    code,
    commandId: 'abele-script-card',
  }
  const service = ScriptService.getInstance()
  ;(service as unknown as { scripts: Map<string, ParsedScript> }).scripts = new Map([
    [script.path, script],
  ])
  vi.spyOn(service, 'getEnabledToolScripts').mockReturnValue([script])
}

function agentWith(toolModes: Record<string, ToolMode>, extra = {}) {
  const registry = AgentRegistry.getInstance()
  const agent = registry.create({ name: 'Sample agent', toolModes, ...extra })
  registry.setDefault(agent.id)
  return agent
}

const toolsOf = (session: ChatSession) =>
  (session as unknown as { getTools(): AgentTool[] }).getTools()
const said = (result: { content: { type: string; text?: string }[] }) =>
  result.content.map((part) => part.text ?? '').join('')
const call = async (session: ChatSession, name: string, args = {}, signal?: AbortSignal) =>
  said(
    await toolsOf(session)
      .find((tool) => tool.name === name)!
      .execute('call', args, signal)
  )
const idIn = (text: string) => /run_id "([^"]+)"/.exec(text)?.[1] ?? ''
const ask = async (session: ChatSession, signal?: AbortSignal) =>
  idIn(await call(session, 'script_card', {}, signal))
const run = () => ScriptRuns.getInstance().runs.value[0]
const chat = () => new ChatSession(ChatService.getInstance())

destroyChatsAfterEach()
beforeEach(() => {
  useVault([])
  ScriptService.destroy()
  ScriptRuns.destroy()
  AgentRegistry.destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    agents: [],
    defaultAgentId: '',
    scriptsEnabled: true,
  }
  useScript(ASKS)
})
afterEach(async () => {
  vi.useRealTimers()
  ScriptRuns.getInstance().stopAll()
  await flushPromises()
  vi.restoreAllMocks()
})

describe('answering from a chat', () => {
  beforeEach(() => agentWith({ script_card: 'auto' }, { toolDiscovery: 'all-at-once' }))

  it('goes on with the values, or is told nobody answered on cancel', async () => {
    const session = chat()
    const first = await ask(session)
    expect(
      await call(session, 'answer_form', { run_id: first, values: '{"word":"apple"}' })
    ).toContain('got apple')
    const second = await ask(session)
    expect(await call(session, 'answer_form', { run_id: second, cancel: true })).toContain(
      'nobody answered'
    )
  })

  it('refuses the run of another chat and leaves it waiting', async () => {
    const mine = chat()
    const other = chat()
    const id = await ask(mine)
    expect(await call(other, 'answer_form', { run_id: id, values: '{"word":"x"}' })).toContain(
      'No run'
    )
    expect(await call(other, 'answer_form', { run_id: id, cancel: true })).toContain('No run')
    expect(run().status).toBe('running')
    expect(await call(mine, 'answer_form', { run_id: id, values: '{"word":"y"}' })).toContain(
      'got y'
    )
  })

  it('refuses the chat the run of its delegated agent', async () => {
    const parent = chat()
    const child = new ChatSession(ChatService.getInstance(), undefined, {
      kind: 'run',
      depth: 1,
      root: parent,
    })
    boundRunToParent(child, parent)
    const id = await ask(child)
    expect(await call(parent, 'answer_form', { run_id: id, cancel: true })).toContain('No run')
    expect(await call(child, 'answer_form', { run_id: id, cancel: true })).toContain(
      'nobody answered'
    )
  })

  it('stops the script when the answering call is stopped while it works', async () => {
    useScript(`await form([{ name: 'word', label: 'Word' }]); await new Promise(() => {})`)
    const session = chat()
    const id = await ask(session)
    const stop = new AbortController()
    const answering = call(session, 'answer_form', { run_id: id, values: '{}' }, stop.signal).catch(
      (error: unknown) => error
    )
    await flushPromises()
    expect(await call(session, 'answer_form', { run_id: id, values: '{}' })).toContain('already')
    stop.abort()
    await answering
    expect(run().status).toBe('stopped')
  })
})

describe('a form nobody answers', () => {
  beforeEach(() => agentWith({ script_card: 'auto' }, { toolDiscovery: 'all-at-once' }))
  const gone = async () => {
    await flushPromises()
    expect(run()).toMatchObject({ status: 'done', result: 'nobody answered' })
    expect(ScriptRuns.getInstance().running()).toEqual([])
  }

  it('keeps waiting once the turn is over', async () => {
    const turn = new AbortController()
    await ask(chat(), turn.signal)
    await flushPromises()
    expect(run().status).toBe('running')
  })

  it('is told so when Stop is pressed, and a later answer hears it', async () => {
    const session = chat()
    const turn = new AbortController()
    const id = await ask(session, turn.signal)
    session.abort()
    turn.abort()
    await gone()
    expect(await call(session, 'answer_form', { run_id: id, values: '{"word":"x"}' })).toMatch(
      /chat was stopped.*nobody is answering/s
    )
  })

  it('is told so when its chat is closed, and the chat opened again hears it', async () => {
    const session = chat()
    const id = await ask(session)
    session.destroy()
    await gone()
    expect(await call(chat(), 'answer_form', { run_id: id, values: '{"word":"x"}' })).toMatch(
      /chat was closed.*nobody is answering/s
    )
  })

  it('is told so when its tab is closed or its chat deleted', async () => {
    const service = ChatService.getInstance()
    const closed = service.getSession(service.createTab())!
    await ask(closed)
    await service.closeTab(closed.id)
    await gone()

    const deleted = service.getSession(service.createTab())!
    await ask(deleted)
    deleted.currentChatFile.value = { path: 'AI/Chats/sample.abchat', basename: 'sample' } as never
    await service.deleteChat(deleted.id).catch(() => {})
    await gone()
  })

  it('is told so after half an hour, and not before', async () => {
    const session = chat()
    vi.useFakeTimers()
    const id = await ask(session)
    await vi.advanceTimersByTimeAsync(HALF_HOUR - 1000)
    expect(run().status).toBe('running')
    await vi.advanceTimersByTimeAsync(1000)
    expect(run()).toMatchObject({ status: 'done', result: 'nobody answered' })
    vi.useRealTimers()
    expect(await call(session, 'answer_form', { run_id: id, values: '{"word":"x"}' })).toMatch(
      /30 minutes.*nobody is answering/s
    )
  })

  it('gives each question its own half hour', async () => {
    useScript(`await form([{ name: 'a', label: 'A' }]); const b = await form([{ name: 'b', label: 'B' }])
      return b ? 'both' : 'nobody answered'`)
    const session = chat()
    vi.useFakeTimers()
    const id = await ask(session)
    await vi.advanceTimersByTimeAsync(HALF_HOUR - 1000)
    await call(session, 'answer_form', { run_id: id, values: '{"a":"1"}' })
    await vi.advanceTimersByTimeAsync(HALF_HOUR - 1000)
    expect(run().status).toBe('running')
    await vi.advanceTimersByTimeAsync(1000)
    expect(run().status).toBe('done')
  })

  it('hears the same for a question it asks afterwards, and cannot ask for ever', async () => {
    useScript(`await form([{ name: 'a', label: 'A' }])
      return (await form([{ name: 'b', label: 'B' }])) ? 'answered' : 'nobody answered'`)
    const polite = chat()
    await ask(polite)
    polite.abort()
    await vi.waitFor(() => expect(run()).toMatchObject({ result: 'nobody answered' }))

    useScript(`while (!(await form([{ name: 'a', label: 'A' }]))) {}`)
    const stubborn = chat()
    await ask(stubborn)
    stubborn.abort()
    await vi.waitFor(() => expect(run().status).toBe('stopped'))
  })

  it('shows the person a form asked after the run is over, from a view it opened', async () => {
    useScript(`params.keep(form); return 'open'`)
    let later!: (fields: unknown[]) => Promise<unknown>
    const keep = (form: typeof later) => (later = form)
    const service = ScriptService.getInstance()
    await service.executeForAgent('Scripts/Card.js', { keep })
    const asked = later([{ name: 'word', label: 'Word' }])
    await vi.dynamicImportSettled()
    await vi.waitFor(() => expect(document.querySelector('.abele-script-form')).not.toBeNull())
    closeComponentDialogs()
    expect(await asked).toBeNull()
  })

  it('leaves the forms of other chats alone', async () => {
    const mine = chat()
    const other = chat()
    const id = await ask(mine)
    other.abort()
    other.destroy()
    await flushPromises()
    expect(await call(mine, 'answer_form', { run_id: id, values: '{"word":"y"}' })).toContain(
      'got y'
    )
  })

  it('says a run stopped from the list was stopped', async () => {
    const session = chat()
    const id = await ask(session)
    ScriptRuns.getInstance().stop(id)
    await flushPromises()
    expect(run().status).toBe('stopped')
    expect(await call(session, 'answer_form', { run_id: id, values: '{"word":"x"}' })).toContain(
      'was stopped'
    )
  })
})

describe('an agent on a node', () => {
  const invocation = (
    agent: string,
    session: string,
    tool_name: string,
    args = {}
  ): ObsidianInvocation => ({
    invocation_id: `sample-${tool_name}`,
    session_id: session,
    run_id: 'sample-run',
    call_id: 'sample-call',
    installation_id: 'sample-installation',
    vault_id: 'sample-vault',
    agent_id: agent,
    revision: 'revision-1',
    tool_name,
    arguments: args,
    state: 'ready',
    executor: null,
    created_at: 1,
    action: 'claim',
  })

  it('is offered the answer with a script and answers only its own session', async () => {
    const agent = agentWith(
      { script_card: 'auto', answer_form: 'off' },
      { node: { id: 'sample-node', provider: 'sample' }, fullVaultAccess: true }
    )
    const adapter = new NodeObsidianAdapter(agent.id, 'revision-1', async () => [])
    try {
      expect(adapter.tools().find((tool) => tool.name === 'answer_form')?.mode).toBe('auto')
      const execute = async (session: string, name: string, args = {}) =>
        said(
          (await adapter.execute(
            invocation(agent.id, session, name, args),
            false,
            new AbortController().signal
          )) as never
        )
      const id = idIn(await execute('session-a', 'script_card'))
      expect(await execute('session-b', 'answer_form', { run_id: id, cancel: true })).toContain(
        'No run'
      )
      expect(await execute('session-a', 'answer_form', { run_id: id, cancel: true })).toContain(
        'nobody answered'
      )
    } finally {
      adapter.destroy()
    }
  })

  const stopped = (type: string, at: string): JournalEvent => ({
    kind: 'event',
    node_id: 'sample-node',
    stream_id: 'session-a',
    seq: 1,
    at,
    actor: { kind: 'node' },
    type,
    data: {},
  })
  const parked = async (): Promise<string> => {
    const agent = agentWith(
      { script_card: 'auto' },
      { node: { id: 'sample-node', provider: 'sample' }, fullVaultAccess: true }
    )
    const adapter = new NodeObsidianAdapter(agent.id, 'revision-1', async () => [])
    try {
      return idIn(
        said(
          (await adapter.execute(
            invocation(agent.id, 'session-a', 'script_card'),
            false,
            new AbortController().signal
          )) as never
        )
      )
    } finally {
      adapter.destroy()
    }
  }

  it('leaves its form when Stop is pressed on any device, but not for an old Stop', async () => {
    let arrives!: (event: JournalEvent) => void
    const client = {
      onEvent: (listener: typeof arrives) => {
        arrives = listener
        return () => {}
      },
    } as unknown as NodeClient
    const store = new NodeClientStore('sample-form-stops', new IDBFactory())
    const runtime = new NodeObsidianTools(client, store, 'sample-node', 'Sample node')
    try {
      expect(await parked()).not.toBe('')
      arrives(stopped('turn.interrupt_requested', new Date(Date.now() - 60_000).toISOString()))
      await flushPromises()
      expect(run().status).toBe('running')
      arrives(stopped('turn.interrupt_requested', new Date(Date.now() + 1000).toISOString()))
      await flushPromises()
      expect(run()).toMatchObject({ status: 'done', result: 'nobody answered' })
    } finally {
      await runtime.destroy()
      store.close()
    }
  })

  const presenterOf = () =>
    new NodeChatPresenter(
      {
        kind: 'node-session',
        nodeId: 'sample-node',
        registrationId: 'sample-registration',
        sessionId: 'session-a',
        title: 'Sample chat',
      },
      {
        state: ref('connected'),
        client: {
          target: { expected_node_id: 'sample-node' },
          store: new MemoryClientStore(),
          connected: true,
          onEvent: () => () => {},
          interrupt: async () => {},
          stopSession: async () => ({}),
        },
      } as unknown as NodeConnection
    )

  it.each(['turn', 'session'])(
    'leaves its form at once when the %s is stopped here',
    async (what) => {
      const presenter = presenterOf()
      try {
        await parked()
        await (what === 'turn' ? presenter.interrupt('sample-run') : presenter.control.stop())
        await flushPromises()
        expect(run()).toMatchObject({ status: 'done', result: 'nobody answered' })
      } finally {
        presenter.destroy()
      }
    }
  )

  it('leaves its form when its tab is closed, unless a turn still runs on the node', async () => {
    const service = ChatService.getInstance()
    const tabs = (service as unknown as { nodeSessions: Map<string, NodeChatPresenter> })
      .nodeSessions
    const close = async (activeRuns: string[]) => {
      const presenter = presenterOf()
      presenter.projection.value = { ...presenter.projection.value, activeRuns }
      tabs.set(presenter.id, presenter)
      await service.closeTab(presenter.id)
      await flushPromises()
    }
    await parked()
    await close(['sample-run'])
    expect(run().status).toBe('running')
    await close([])
    expect(run()).toMatchObject({ status: 'done', result: 'nobody answered' })
  })
})
