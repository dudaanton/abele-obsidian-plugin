import { FrameCodec, LIMITS } from '@abele/channel-protocol'
import { RecordQueue } from '@abele/channel-client'
import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { NodeClient, MemoryClientStore } from '@abele/node-client'
import { ChatService } from '@/ai/ChatService'
import type { NodeClientState } from '@/node/NodeClientStore'
import { NodeChatPresenter } from '@/node/NodeChatPresenter'
import { NodeService, type NodeConnection } from '@/node/NodeService'
import { newChatMenu } from '@/node/openSession'
import { useVault } from '../helpers/testEnv'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'

const reference = {
  kind: 'node-session' as const,
  nodeId: 'sample-node',
  registrationId: 'sample-registration',
  sessionId: 'sample-session',
  title: 'Sample session',
}

it('retains an unanswered node approval when its presenter closes and reopens', async () => {
  const store = new MemoryClientStore()
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:7777/channel', profile: 'local-token-v1', token: 'sample-token' },
    store
  )
  const prompt = {
    kind: 'permission',
    prompt_id: 'sample-retained',
    session_id: reference.sessionId,
    run_id: 'sample-run',
    revision: 1,
    action_digest: 'a'.repeat(64),
    expires_at: 1999999999999,
    state: 'pending',
    choice: null,
    installation_id: null,
    delivered: false,
  }
  await store.transaction((state) => {
    state.events[reference.sessionId] = [
      {
        kind: 'event',
        node_id: reference.nodeId,
        stream_id: reference.sessionId,
        seq: 1,
        at: '2025-01-01T00:00:00.000Z',
        actor: { kind: 'node' },
        type: 'prompt.opened',
        data: prompt,
      },
    ]
  })
  const interrupt = vi.spyOn(client, 'interrupt')
  const answer = vi.spyOn(client, 'answerPrompt')
  const connection = { client, state: ref('offline') } as unknown as NodeConnection
  const first = new NodeChatPresenter(reference, connection)
  await first.refresh()
  first.destroy()
  const reopened = new NodeChatPresenter(reference, connection)
  try {
    await reopened.refresh()
    expect(reopened.projection.value.prompts).toEqual([prompt])
    expect(await client.pending()).toEqual([])
    expect(interrupt).not.toHaveBeenCalled()
    expect(answer).not.toHaveBeenCalled()
  } finally {
    reopened.destroy()
  }
})
afterEach(() => {
  ChatService.getInstance().destroy()
  vi.restoreAllMocks()
})

it('passes a node file path and line range separately to the resource-opening adapter', () => {
  useVault([])
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:7777/channel', profile: 'local-token-v1', token: 'sample-token' },
    new MemoryClientStore()
  )
  const presenter = new NodeChatPresenter(reference, {
    client,
    state: ref('offline'),
  } as unknown as NodeConnection)
  presenter.projection.value.session = {
    session_id: reference.sessionId,
    title: reference.title,
    provider: 'fake',
    created_at: '2026-01-01T00:00:00Z',
    workspace_id: 'sample-workspace',
  }
  const open = vi.fn()
  presenter.setFilesOpener(open)
  presenter.openResource('src/sample.ts#L12-L20')
  expect(open).toHaveBeenCalledWith(
    expect.objectContaining({ workspaceId: 'sample-workspace' }),
    'src/sample.ts',
    { start: 12, end: 20 }
  )
  presenter.destroy()
})
it('hydrates large normalized output through artifact reads without appending final snapshots twice', async () => {
  const store = new MemoryClientStore()
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:7777/channel', profile: 'local-token-v1', token: 'sample-token' },
    store
  )
  await store.transaction((s) => {
    s.events['sample-session'] = [
      {
        kind: 'event',
        node_id: 'sample-node',
        stream_id: 'sample-session',
        seq: 1,
        at: '2025-01-01T00:00:00.000Z',
        actor: { kind: 'node' },
        type: 'claude.message.final',
        data: { run_id: 'r', artifact_id: 'a', size: 9000 },
      },
    ]
  })
  vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  const data = {
    message_id: 'm',
    role: 'assistant',
    content: [{ type: 'text', text: 'Large **answer**' }],
  }
  const bytes = new TextEncoder().encode(JSON.stringify(data))
  vi.spyOn(client, 'request').mockResolvedValue({
    offset: 0,
    total: bytes.length,
    base64: btoa(String.fromCharCode(...bytes)),
  })
  const presenter = new NodeChatPresenter(reference, {
    client,
    state: ref('connected'),
  } as unknown as NodeConnection)
  await presenter.refresh()
  await presenter.refresh()
  expect(presenter.messages.value.map((m) => m.content)).toEqual(['Large **answer**'])
  expect(client.request).toHaveBeenCalledOnce()
  vi.spyOn(client, 'connected', 'get').mockReturnValue(false)
  const restored = new NodeChatPresenter(reference, {
    client,
    state: ref('offline'),
  } as unknown as NodeConnection)
  await restored.refresh()
  expect(restored.messages.value.map((m) => m.content)).toEqual(['Large **answer**'])
  presenter.destroy()
  restored.destroy()
})

it('keeps a bounded number of tool outputs, never dropping one the chat shows', async () => {
  const f = await normalizedArtifact()
  try {
    await f.store.transaction((raw) => {
      ;(raw as NodeClientState).artifactData = Object.fromEntries(
        Array.from({ length: 300 }, (_, i) => ['sample-' + i, { index: i }])
      )
      raw.events[reference.sessionId].push({
        ...raw.events[reference.sessionId][0],
        seq: 2,
        type: 'sample.unknown',
        data: { artifact_id: 'sample-0' },
      })
    })
    await f.presenter.refresh()
    const ids = Object.keys(
      (await f.store.transaction((raw) => (raw as NodeClientState).artifactData))!
    )
    expect(ids).toHaveLength(256)
    expect(ids).toEqual(expect.arrayContaining(['artifact', 'sample-0', 'sample-299']))
    expect(ids).not.toContain('sample-1')
    f.request.mockClear()
    await f.presenter.refresh()
    expect(f.request).not.toHaveBeenCalled()
  } finally {
    f.presenter.destroy()
  }
})

it('does not read an output again when another chat pushed it out of the device cache', async () => {
  const f = await normalizedArtifact()
  try {
    await f.presenter.refresh()
    expect(f.request).toHaveBeenCalledOnce()
    await f.store.transaction((raw) => {
      ;(raw as NodeClientState).artifactData = { 'sample-other': { index: 1 } }
    })
    await f.presenter.refresh()
    await f.presenter.refresh()
    expect(f.request).toHaveBeenCalledOnce()
    expect(f.presenter.messages.value.map((m) => m.content)).toEqual(['Recovered answer'])
  } finally {
    f.presenter.destroy()
  }
})

async function normalizedArtifact() {
  const store = new MemoryClientStore()
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:7777/channel', profile: 'local-token-v1', token: 'sample-token' },
    store
  )
  await store.transaction((s) => {
    s.events[reference.sessionId] = [
      {
        kind: 'event',
        node_id: reference.nodeId,
        stream_id: reference.sessionId,
        seq: 1,
        at: '2025-01-01T00:00:00.000Z',
        actor: { kind: 'node' },
        type: 'claude.message.final',
        data: { run_id: 'run', artifact_id: 'artifact', size: 9000 },
      },
    ]
  })
  const connected = vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  const state = ref('connected')
  vi.spyOn(client, 'subscribe').mockResolvedValue({})
  const response = (text: string) => {
    const bytes = new TextEncoder().encode(text)
    return { offset: 0, total: bytes.length, base64: btoa(String.fromCharCode(...bytes)) }
  }
  const valid = response(
    JSON.stringify({
      message_id: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'Recovered answer' }],
    })
  )
  const request = vi.spyOn(client, 'request').mockResolvedValue(valid)
  const presenter = new NodeChatPresenter(reference, { client, state } as unknown as NodeConnection)
  return { store, client, presenter, state, connected, request, response, valid }
}

it.each(['disconnected', 'request timeout'])(
  'retries transient artifact reads on refresh (%s)',
  async (error) => {
    const f = await normalizedArtifact()
    try {
      f.request.mockRejectedValueOnce(new Error(error))
      await f.presenter.refresh()
      expect(f.presenter.messages.value).toEqual([])
      await f.presenter.refresh()
      expect(f.presenter.messages.value.map((m) => m.content)).toEqual(['Recovered answer'])
      expect(f.request).toHaveBeenCalledTimes(2)
    } finally {
      f.presenter.destroy()
    }
  }
)

it('excludes invalid artifact encodings from automatic retry', async () => {
  const f = await normalizedArtifact()
  try {
    f.request.mockResolvedValue({ offset: 0, total: 2, base64: '%%%' })
    await f.presenter.refresh()
    await f.presenter.refresh()
    expect(f.request).toHaveBeenCalledOnce()
    expect(f.presenter.messages.value).toEqual([])
  } finally {
    f.presenter.destroy()
  }
})

it('retries a failed payload cache commit rather than treating it as unusable content', async () => {
  const f = await normalizedArtifact()
  try {
    f.request.mockImplementationOnce(async () => {
      f.store.fault = () => {
        f.store.fault = undefined
        throw new Error('Sample storage failure')
      }
      return f.valid
    })
    await f.presenter.refresh()
    expect(f.presenter.messages.value).toEqual([])
    await f.presenter.refresh()
    expect(f.presenter.messages.value.map((m) => m.content)).toEqual(['Recovered answer'])
    expect(f.request).toHaveBeenCalledTimes(2)
  } finally {
    f.presenter.destroy()
  }
})

it('retries a disconnected artifact when the connection returns', async () => {
  const f = await normalizedArtifact()
  try {
    f.request.mockRejectedValueOnce(new Error('disconnected'))
    await f.presenter.refresh()
    f.connected.mockReturnValue(false)
    f.state.value = 'offline'
    await f.presenter.refresh()
    f.connected.mockReturnValue(true)
    f.state.value = 'connected'
    await vi.waitFor(() =>
      expect(f.presenter.messages.value.map((m) => m.content)).toEqual(['Recovered answer'])
    )
    // Reconnecting also asks where the journal ends; the artifact is read twice, no more.
    expect(f.request.mock.calls.filter(([method]) => method === 'artifact.read')).toHaveLength(2)
  } finally {
    f.presenter.destroy()
  }
})

it('excludes unusable payloads from automatic retry, but a successful manual read repairs the cached projection', async () => {
  const f = await normalizedArtifact()
  try {
    f.request.mockResolvedValue(f.response('{invalid json'))
    await f.presenter.refresh()
    await f.presenter.refresh()
    expect(f.request).toHaveBeenCalledOnce()
    expect(f.presenter.messages.value).toEqual([])
    f.request.mockResolvedValue(f.valid)
    await f.presenter.artifact('artifact')
    expect(f.presenter.error.value).toBe('')
    expect(f.presenter.messages.value.map((m) => m.content)).toEqual(['Recovered answer'])
    await f.presenter.refresh()
    expect(f.request).toHaveBeenCalledTimes(2)
  } finally {
    f.presenter.destroy()
  }
})

it('keeps the local new-chat action usable when node preferences cannot be read', () => {
  useVault([])
  vi.spyOn(NodeService, 'getInstance').mockImplementation(() => {
    throw new Error('Sample damaged node preferences')
  })
  const local = vi.fn()
  expect(() => newChatMenu(local, { x: 0, y: 0 })).not.toThrow()
  expect(local).toHaveBeenCalledOnce()
})

it('does not subscribe a presenter closed while connection admission is pending', async () => {
  let release!: () => void
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:7777/channel', profile: 'local-token-v1', token: 'sample-token' },
    new MemoryClientStore()
  )
  const subscribe = vi.spyOn(client, 'subscribe').mockResolvedValue({})
  const connection = {
    client,
    state: ref('offline'),
    connect: () =>
      new Promise<void>((resolve) => {
        release = resolve
      }),
  } as unknown as NodeConnection
  const presenter = new NodeChatPresenter(reference, connection)
  const loading = presenter.load()
  for (let i = 0; i < 20 && !release; i++) await Promise.resolve()
  presenter.destroy()
  release()
  await loading
  expect(subscribe).not.toHaveBeenCalled()
})

it('keeps the entered text when local persistence fails before enqueueing', async () => {
  const store = new MemoryClientStore()
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:7777/channel', profile: 'local-token-v1', token: 'sample-token' },
    store
  )
  const connection = { client, state: ref('offline') } as unknown as NodeConnection
  const presenter = new NodeChatPresenter(reference, connection)
  vi.spyOn(store, 'transaction').mockRejectedValueOnce(new Error('Sample storage unavailable'))
  await expect(presenter.send('Sample unsent input')).resolves.toBeUndefined()
  expect(presenter.draft.value.text).toBe('Sample unsent input')
  expect(presenter.error.value).toContain('Sample storage unavailable')
  expect(await client.pending()).toHaveLength(0)
  presenter.destroy()
})

it('waits briefly for a transient connection state before admitting a turn exactly once', async () => {
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:7777/channel', profile: 'local-token-v1', token: 'sample-token' },
    new MemoryClientStore()
  )
  const state = ref('connected')
  let recover!: (ready: boolean) => void
  const recovery = new Promise<boolean>((resolve) => (recover = resolve))
  const waitUntilConnected = vi.fn(() => recovery)
  const presenter = new NodeChatPresenter(reference, {
    client,
    state,
    waitUntilConnected,
  } as unknown as NodeConnection)
  const connected = vi.spyOn(client, 'connected', 'get').mockReturnValue(false)
  const flush = vi.spyOn(client, 'flush').mockResolvedValue(undefined)
  vi.spyOn(client, 'cursor').mockResolvedValue(0)
  vi.spyOn(client, 'operationResult').mockResolvedValue(undefined)
  try {
    const sending = presenter.send('Sample input during reconnect')
    await new Promise((resolve) => window.setTimeout(resolve, 30))
    expect(waitUntilConnected).toHaveBeenCalledOnce()
    expect(flush).not.toHaveBeenCalled()
    expect(await client.pending()).toHaveLength(0)
    connected.mockReturnValue(true)
    state.value = 'connected'
    recover(true)
    await sending
    expect(presenter.error.value).toBe('')
    expect(flush).toHaveBeenCalledOnce()
    expect(
      (await client.pending()).filter((entry) => entry.method === 'session.send')
    ).toHaveLength(1)
  } finally {
    presenter.destroy()
  }
})

it('keeps a terminally rejected input as a draft rather than an accepted message', async () => {
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:7777/channel', profile: 'local-token-v1', token: 'sample-token' },
    new MemoryClientStore()
  )
  const presenter = new NodeChatPresenter(reference, {
    client,
    state: ref('connected'),
  } as unknown as NodeConnection)
  vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  vi.spyOn(client, 'flush').mockResolvedValue(undefined)
  vi.spyOn(client, 'operationResult').mockResolvedValue({ error: 'not_found' })
  await presenter.send('Sample rejected input')
  expect(presenter.draft.value.text).toBe('Sample rejected input')
  expect(presenter.error.value).toContain('Not accepted')
  expect(presenter.messages.value).toEqual([])
  presenter.destroy()
})

it('restores discriminated node tabs without instantiating local execution or vault chat files', async () => {
  const app = useVault([])
  AgentRegistry.destroy()
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, agents: [] }
  ChatService.getInstance().destroy()
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:7777/channel', profile: 'local-token-v1', token: 'sample-token' },
    new MemoryClientStore()
  )
  const connection = {
    client,
    state: ref('offline'),
    connect: vi.fn().mockRejectedValue(new Error('offline')),
  } as unknown as NodeConnection
  vi.spyOn(NodeService, 'getInstance').mockReturnValue({
    connection: () => connection,
    destroy: () => {},
  } as unknown as NodeService)
  app.saveLocalStorage('abele-agent-tabs', {
    tabs: [{ kind: 'local-chat', chatFilePath: null }, reference],
    activeIndex: 1,
  })
  const chats = ChatService.getInstance()
  await chats.restoreTabs()
  expect(chats.tabOrder.value).toHaveLength(2)
  const node = chats.getNodeSession(chats.activeTabId.value!)
  expect(node).toBeInstanceOf(NodeChatPresenter)
  expect(node?.reference).toEqual(reference)
  expect(chats.activeSession.value).toBeNull()
  expect(chats.getAllSessions()).toHaveLength(1)
  expect(node?.capabilities).toMatchObject({
    branches: false,
    rewind: false,
    editHistory: false,
    attachments: false,
  })
  chats.saveTabs()
  expect(app.loadLocalStorage('abele-agent-tabs')).toMatchObject({
    tabs: [{ kind: 'local-chat', chatFilePath: null }, reference],
    activeIndex: 1,
  })
  await chats.closeTab(node!.id)
  expect(chats.tabOrder.value).toHaveLength(1)
  expect(chats.activeSession.value).not.toBeNull()
  const blank = chats.activeSession.value
  await chats.closeTab(node!.id)
  expect(chats.activeSession.value).toBe(blank)
  expect(chats.tabOrder.value).toEqual([blank!.id])
})

it('shows streamed words after a lost subscription reply on the same connection', async () => {
  vi.useFakeTimers()
  const records = new RecordQueue()
  let subscriptions = 0
  let started!: () => void
  const firstSubscription = new Promise<void>((resolve) => {
    started = resolve
  })
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:7777/channel', profile: 'local-token-v1', token: 'sample-token' },
    new MemoryClientStore(),
    {
      connect: async () => ({
        authority: { installation_id: 'sample-installation', profile: 'local-token-v1' },
        welcome: {
          node_id: reference.nodeId,
          instance_id: 'sample-instance',
          limits: LIMITS,
          methods: [],
          capabilities: {},
        },
        transport: {
          receive: () => records,
          close: async () => records.end(),
          send: async (bytes: Uint8Array) => {
            const frame = FrameCodec.decode(bytes)
            if (frame.kind === 'ping') records.push(FrameCodec.encode({ kind: 'pong' }))
            if (frame.kind !== 'request') return
            if (frame.method === 'stream.subscribe' && ++subscriptions === 1) {
              started()
              return
            }
            records.push(
              FrameCodec.encode({
                kind: 'response',
                request_id: frame.request_id,
                result: { head_seq: 0 },
              })
            )
            if (frame.method === 'stream.subscribe')
              records.push(
                FrameCodec.encode({
                  kind: 'event',
                  node_id: reference.nodeId,
                  stream_id: reference.sessionId,
                  seq: 1,
                  at: '2025-01-01T00:00:00.000Z',
                  actor: { kind: 'node' },
                  type: 'pi.message.delta',
                  data: {
                    run_id: 'sample-run',
                    runtime_generation: 1,
                    message_id: 'sample-message',
                    delta: { type: 'text_delta', contentIndex: 0, delta: 'Sample streamed reply' },
                  },
                })
              )
          },
        },
      }),
    } as never
  )
  const presenter = new NodeChatPresenter(reference, {
    client,
    state: ref('connected'),
    connect: () => Promise.resolve(),
  } as unknown as NodeConnection)
  try {
    await client.connect()
    const loading = presenter.load()
    await firstSubscription
    await vi.advanceTimersByTimeAsync(5000)
    await loading
    await vi.advanceTimersByTimeAsync(100)
    expect(client.connected).toBe(true)
    expect(subscriptions).toBe(2)
    expect(
      presenter.messages.value.some((message) => message.content === 'Sample streamed reply')
    ).toBe(true)
  } finally {
    presenter.destroy()
    await client.disconnect()
    vi.useRealTimers()
  }
})
