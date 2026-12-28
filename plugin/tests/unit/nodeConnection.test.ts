import { deferred } from '../helpers/deferred'
import { expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { NodeClientStore } from '@/node/NodeClientStore'
import { NodeConnection, NodeService } from '@/node/NodeService'
import { NodePathService } from '@/node/NodePathService'
import { NodePathModel } from '@/node/NodePathModel'
import { useVault } from '../helpers/testEnv'
import { ref } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { ChannelError } from '@abele/channel-protocol'
import { FrameCodec, LIMITS } from '@abele/channel-protocol'
import { RecordQueue } from '@abele/channel-client'
import { MemoryClientStore, NodeClient } from '@abele/node-client'
import { folderDebugReason } from '@/debugger/folderActions'
import { AgentsService } from '@/agents/AgentsService'
import { ChatService } from '@/ai/ChatService'

it('lets a debugger long poll finish without blocking foreground requests or expiring early', async () => {
  vi.useFakeTimers()
  const client = {
    target: {},
    connected: true,
    disconnect: vi.fn(async () => {}),
    request: vi.fn(async (method: string, params?: { timeout_ms: number }) => {
      if (method === 'debugger.v1.wait')
        await new Promise((resolve) => window.setTimeout(resolve, params!.timeout_ms))
      return { answered: method }
    }),
  }
  const connection = new NodeConnection(client as never, { close() {} } as never)
  try {
    const wait = client.request('debugger.v1.wait', { timeout_ms: 60000 })
    const result = expect(wait).resolves.toEqual({ answered: 'debugger.v1.wait' })
    for (let round = 0; round < 12; round++) {
      await expect(client.request('node.describe')).resolves.toEqual({ answered: 'node.describe' })
      await vi.advanceTimersByTimeAsync(5000)
      expect(connection.activity.slowSince.value).toBe(0)
    }
    await result
    expect(client.disconnect).not.toHaveBeenCalled()
  } finally {
    connection.destroy()
    vi.useRealTimers()
  }
})

it.each(['completed', 'failed', 'cancelled', 'unknown', 'stopped'])(
  'does no delegation restore for %s cards on an idle tick and wakes after a mailbox event',
  async (state) => {
    const memory = new MemoryClientStore()
    let event!: (event: { type: string; stream_id: string; data: unknown }) => void
    const chats = vi
      .spyOn(ChatService, 'getInstance')
      .mockReturnValue({ getAllSessions: () => [] } as never)
    const connection = new NodeConnection(
      {
        connected: true,
        disconnect: async () => {},
        onEvent: (listener: typeof event) => {
          event = listener
          return () => {}
        },
      } as never,
      {
        transaction: memory.transaction.bind(memory),
        read: memory.transaction.bind(memory),
        close() {},
      } as never
    )
    vi.spyOn(connection.delegation, 'snapshot').mockResolvedValue({
      'sample-parent': [{ state } as never],
    })
    try {
      await connection.refreshDelegations()
      const restore = vi.spyOn(connection.delegation, 'restore')
      await connection.refreshDelegations(false)
      expect(restore).not.toHaveBeenCalled()
      event({
        type: 'delegation.progress',
        stream_id: 'sample-mailbox',
        data: { delegation_id: 'sample-child' },
      })
      await connection.refreshDelegations(false)
      expect(restore).toHaveBeenCalledOnce()
    } finally {
      connection.destroy()
      chats.mockRestore()
    }
  }
)

it('approves a plain-root command without requiring a broader project grant', async () => {
  const chat = {
    delegationParentId: 'sample-parent',
    getToolMode: () => 'ask',
    overrides: ref({
      nodeScope: [
        {
          kind: 'target',
          node_id: 'sample-node',
          project_id: 'sample-project',
          access: 'run',
          target: { kind: 'workspace', workspace_id: 'sample-root' },
        },
      ],
    }),
  }
  const chats = vi
    .spyOn(ChatService, 'getInstance')
    .mockReturnValue({ getAllSessions: () => [chat] } as never)
  const client = {
    target: { expected_node_id: 'sample-node' },
    disconnect: async () => {},
    getProject: async () => ({ repository_path: null }),
    getWorkspace: vi.fn(async () => ({
      workspace_id: 'sample-root',
      project_id: 'sample-project',
      kind: 'root',
      state: 'ready',
    })),
  }
  const connection = new NodeConnection(client as never, { close() {} } as never)
  vi.spyOn(connection.manager, 'targetFor').mockResolvedValue({ project_id: 'sample-project' })
  const run = { session_id: 'sample-context', run_id: 'sample-run', method: 'command.v1.run' }
  try {
    const guard = await connection.manager.canApprove!('sample-parent', run as never)
    expect(typeof guard).toBe('function')
    client.getWorkspace.mockResolvedValueOnce({
      workspace_id: 'sample-root',
      project_id: 'sample-project',
      kind: 'root',
      state: 'unavailable',
    })
    expect(await connection.manager.canApprove!('sample-parent', run as never)).toBe(false)
    chat.overrides.value.nodeScope[0].access = 'edit'
    expect(await connection.manager.canApprove!('sample-parent', run as never)).toBe(false)
    chat.overrides.value.nodeScope = []
    expect(() => (guard as () => void)()).toThrow()
    expect(await connection.manager.canApprove!('sample-parent', run as never)).toBe(false)
  } finally {
    connection.destroy()
    chats.mockRestore()
  }
})

it('requires Run access and rechecks both worktree scopes for integration approval', async () => {
  const scope = (id: string, access = 'run') => ({
    kind: 'target',
    node_id: 'sample-node',
    project_id: 'sample-project',
    target: { kind: 'worktree', worktree_id: id },
    access,
  })
  const chat = {
    delegationParentId: 'sample-parent',
    getToolMode: () => 'ask',
    overrides: ref({ nodeScope: [scope('sample-tree'), scope('sample-source')] }),
  }
  const chats = vi
    .spyOn(ChatService, 'getInstance')
    .mockReturnValue({ getAllSessions: () => [chat] } as never)
  const client = {
    target: { expected_node_id: 'sample-node' },
    disconnect: async () => {},
    repository: {
      worktrees: async () => ({
        entries: [{ worktree_id: 'sample-tree' }, { worktree_id: 'sample-source' }],
      }),
    },
  }
  const connection = new NodeConnection(client as never, { close() {} } as never)
  vi.spyOn(connection.manager, 'targetFor').mockResolvedValue({ worktree_id: 'sample-tree' })
  const run = {
    session_id: 'sample-stream',
    run_id: 'sample-run',
    method: 'git.v1.integrate',
    approval: { input: { params: { source_worktree_id: 'sample-source' } } },
  }
  try {
    const guard = await connection.manager.canApprove!('sample-parent', run as never)
    expect(typeof guard).toBe('function')
    chat.overrides.value.nodeScope = [scope('sample-tree')]
    expect(() => (guard as () => void)()).toThrow()
    expect(await connection.manager.canApprove!('sample-parent', run as never)).toBe(false)
    chat.overrides.value.nodeScope = [scope('sample-tree', 'edit'), scope('sample-source')]
    expect(await connection.manager.canApprove!('sample-parent', run as never)).toBe(false)
  } finally {
    connection.destroy()
    chats.mockRestore()
  }
})

it('rechecks command approval scope after worktree metadata arrives', async () => {
  const chat = {
    delegationParentId: 'sample-parent',
    getToolMode: () => 'ask',
    overrides: ref({
      nodeScope: [
        {
          kind: 'target',
          node_id: 'sample-node',
          project_id: 'sample-project',
          target: { kind: 'worktree', worktree_id: 'sample-tree' },
          access: 'read',
        },
      ],
    }),
  }
  const chats = vi
    .spyOn(ChatService, 'getInstance')
    .mockReturnValue({ getAllSessions: () => [chat] } as never)
  const client = {
    target: { expected_node_id: 'sample-node' },
    disconnect: async () => {},
    repository: {
      worktrees: async () => {
        chat.overrides.value.nodeScope = []
        return { entries: [{ worktree_id: 'sample-tree' }] }
      },
    },
  }
  const connection = new NodeConnection(client as never, { close() {} } as never)
  vi.spyOn(connection.manager, 'targetFor').mockResolvedValue({ worktree_id: 'sample-tree' })
  try {
    await expect(
      connection.manager.canApprove!('sample-parent', {
        session_id: 'sample-stream',
        run_id: 'sample-run',
      } as never)
    ).resolves.toBe(false)
  } finally {
    chats.mockRestore()
    connection.destroy()
  }
})

vi.mock('@/debugger/register', () => ({}))
it('negotiates policy for an already authenticated connection before background reads', async () => {
  const memory = new MemoryClientStore()
  const events: string[] = []
  const client = {
    connected: true,
    target: {},
    describe: vi.fn(async () => ({
      capabilities: { capabilities: { 'execution.policy.v1': { status: 'supported' } } },
    })),
    request: async () => {
      events.push('enable')
      return { enabled: true }
    },
    check: async () => {
      events.push('health')
    },
    disconnect: async () => {},
  }
  const connection = new NodeConnection(
    client as never,
    { transaction: memory.transaction.bind(memory), close() {} } as never
  )
  const refresh = vi.spyOn(connection, 'refreshDelegations').mockImplementation(async () => {
    events.push('read')
  })
  try {
    connection.start()
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(events[0]).toBe('enable')
    expect(events.indexOf('read')).toBeGreaterThan(events.indexOf('enable'))
  } finally {
    connection.destroy()
  }
})
it.each([false, true])(
  'runs the SDK admission hook before replay and closes failed admission (%s)',
  async (refuse) => {
    const store = new MemoryClientStore()
    await store.transaction((s) => {
      s.cursors['sample-stream'] = 0
      s.outbox.push({
        operation_id: 'sample-operation',
        method: 'session.stop',
        params: { session_id: 'sample-stream' },
      })
    })
    const queue = new RecordQueue()
    const events: string[] = []
    const client = new NodeClient(
      { url: 'ws://127.0.0.1:12345/channel', profile: 'local-token-v1', token: 'sample-token' },
      store,
      {
        connect: async () => ({
          authority: { installation_id: 'sample-installation', profile: 'local-token-v1' },
          welcome: { node_id: 'sample-node', instance_id: 'sample-instance', limits: LIMITS },
          transport: {
            receive: () => queue,
            send: async (bytes: Uint8Array) => {
              const frame = FrameCodec.decode(bytes)
              if (frame.kind !== 'request') return
              events.push(frame.method)
              queue.push(
                FrameCodec.encode({
                  kind: 'response',
                  request_id: frame.request_id,
                  result: frame.method === 'stream.subscribe' ? { head_seq: 0 } : {},
                })
              )
            },
            close: async () => {
              queue.end()
            },
          },
        }),
      } as never
    )
    try {
      const connecting = client.connect(async () => {
        events.push('enable')
        if (refuse) throw Error('sample admission refused')
      })
      if (refuse) {
        await expect(connecting).rejects.toThrow('sample admission refused')
        expect(client.connected).toBe(false)
        expect(events).toEqual(['enable'])
      } else {
        await connecting
        expect(events).toEqual(['enable', 'stream.subscribe', 'session.stop'])
      }
    } finally {
      await client.disconnect()
    }
  }
)
it('enables execution policy before replay on every connection and skips older peers', async () => {
  const events: string[] = []
  let supported = true
  const client = {
    connected: false,
    target: {},
    describe: vi.fn(async () => {
      events.push('describe')
      return {
        capabilities: {
          capabilities: supported
            ? {
                'execution.policy.v1': { status: 'supported' },
                command_context_v1: { status: 'supported' },
                integration_context_v1: { status: 'supported' },
              }
            : {},
        },
      }
    }),
    request: vi.fn(async (method: string) => {
      events.push(
        method === 'command.context.v1.enable'
          ? 'context'
          : method === 'integration.context.v1.enable'
            ? 'integration'
            : 'enable'
      )
      return { enabled: true }
    }),
    connect: vi.fn(async (admit?: () => Promise<void>) => {
      client.connected = true
      await admit?.()
      events.push('replay')
    }),
    disconnect: vi.fn(async () => {
      client.connected = false
    }),
  }
  const request = client.request
  const connection = new NodeConnection(client as never, { close() {} } as never)
  try {
    await connection.connect()
    expect(events.indexOf('enable')).toBeGreaterThanOrEqual(0)
    expect(events.indexOf('enable')).toBeLessThan(events.indexOf('replay'))
    expect(request).toHaveBeenCalledWith('execution.policy.v1.enable', {})
    expect(request).toHaveBeenCalledWith('command.context.v1.enable', {})
    expect(request).toHaveBeenCalledWith('integration.context.v1.enable', {})
    expect(events.indexOf('integration')).toBeLessThan(events.indexOf('replay'))
    expect(events.indexOf('context')).toBeLessThan(events.indexOf('replay'))
    expect(events.filter((e) => e === 'describe').length).toBeGreaterThan(1)
    events.length = 0
    client.connected = false
    await connection.connect()
    expect(events.indexOf('enable')).toBeGreaterThanOrEqual(0)
    expect(events.indexOf('enable')).toBeLessThan(events.indexOf('replay'))
    expect(events.filter((e) => e === 'context')).toHaveLength(1)
    expect(events.filter((e) => e === 'integration')).toHaveLength(1)
    expect(events.indexOf('context')).toBeLessThan(events.indexOf('replay'))
    client.connected = false
    supported = false
    request.mockClear()
    await connection.connect()
    expect(request).not.toHaveBeenCalled()
  } finally {
    connection.destroy()
  }
})
it('keeps a live connection after one operation has an uncertain outcome', async () => {
  const client = {
    connected: true,
    request: vi.fn(async (_method: string, _params: unknown) => {
      throw new ChannelError('outcome_unknown')
    }),
    disconnect: vi.fn(async () => {}),
  }
  const connection = new NodeConnection(client as never, { close() {} } as never)
  connection.state.value = 'connected'
  try {
    const request = client.request('repository.diff', {})
    await expect(request).rejects.toThrow(/request may have completed/)
    await expect(request).rejects.toThrow(/^outcome_unknown:/)
    expect(client.disconnect).not.toHaveBeenCalled()
    expect(connection.state.value).toBe('connected')
  } finally {
    connection.destroy()
  }
})
it('publishes token-node attention using the identity learned at admission', async () => {
  const memory = new MemoryClientStore()
  await memory.transaction((s) => {
    s.node_id = 'sample-node'
  })
  const setDelegations = vi.fn()
  const agents = vi.spyOn(AgentsService, 'getInstance').mockReturnValue({ setDelegations } as never)
  const chats = vi
    .spyOn(ChatService, 'getInstance')
    .mockReturnValue({ getAllSessions: () => [] } as never)
  const client = { connected: true, target: {}, disconnect: async () => {} }
  const connection = new NodeConnection(
    client as never,
    {
      transaction: memory.transaction.bind(memory),
      read: memory.transaction.bind(memory),
      close() {},
    } as never
  )
  try {
    await connection.refreshDelegations()
    expect(setDelegations).toHaveBeenCalledWith('sample-node', {})
  } finally {
    connection.destroy()
    agents.mockRestore()
    chats.mockRestore()
  }
})

it('settles a folder menu on a silent transport and describes the replacement peer', async () => {
  vi.useFakeTimers()
  let silent = false
  let instance = 0
  const described: number[] = []
  const connector = {
    async connect() {
      const current = ++instance
      const queue = new RecordQueue()
      return {
        authority: { installation_id: 'sample-installation', profile: 'local-token-v1' },
        welcome: {
          node_id: 'sample-node',
          instance_id: `sample-instance-${current}`,
          limits: LIMITS,
        },
        transport: {
          receive: () => queue,
          async close() {
            queue.end()
          },
          async send(bytes: Uint8Array) {
            const frame = FrameCodec.decode(bytes)
            if (silent) return
            if (frame.kind === 'request') {
              if (frame.method === 'node.describe') described.push(current)
              queue.push(
                FrameCodec.encode({
                  kind: 'response',
                  request_id: frame.request_id,
                  result: { capabilities: { capabilities: {} } },
                })
              )
            } else if (frame.kind === 'ping') queue.push(FrameCodec.encode({ kind: 'pong' }))
          },
        },
      }
    },
  }
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:12345/channel', profile: 'local-token-v1', token: 'sample-token' },
    new MemoryClientStore(),
    connector as never
  )
  const connection = new NodeConnection(client, { close() {} } as never)
  vi.spyOn(connection, 'refreshDelegations').mockResolvedValue()
  try {
    await connection.connect()
    connection.start()
    await Promise.resolve()
    silent = true
    const reason = folderDebugReason({ connection } as never)
    await vi.advanceTimersByTimeAsync(5000)
    expect(await reason).toMatch(/no answer from the node/i)
    expect(connection.state.value).toBe('offline')
    silent = false
    await vi.advanceTimersByTimeAsync(4000)
    expect(connection.state.value).toBe('connected')
    expect(instance).toBe(2)
    expect(described).toContain(2)
  } finally {
    connection.destroy()
    await client.disconnect()
    vi.useRealTimers()
  }
})

it('bounds a silent peer and reconnects despite stalled delegation restore', async () => {
  vi.useFakeTimers()
  let silent = true
  const client = {
    connected: true,
    request: vi.fn(async (..._args: unknown[]) => (silent ? new Promise<unknown>(() => {}) : {})),
    describe() {
      return this.request('node.describe', {})
    },
    connect: vi.fn(async () => {
      client.connected = true
    }),
    disconnect: vi.fn(async () => {
      client.connected = false
    }),
  }
  const connection = new NodeConnection(client as never, { close() {} } as never)
  vi.spyOn(connection, 'refreshDelegations').mockImplementation(() => new Promise(() => {}))
  try {
    connection.start()
    const failed = expect(connection.client.describe()).rejects.toThrow(/no answer from the node/i)
    await vi.advanceTimersByTimeAsync(10000)
    await failed
    // The retry lifetime remains active while the peer is unreachable.
    expect(connection.state.value).toBe('connecting')
    silent = false
    await vi.advanceTimersByTimeAsync(2000)
    expect(client.connect).toHaveBeenCalled()
    expect(connection.state.value).toBe('connected')
  } finally {
    connection.destroy()
    vi.useRealTimers()
  }
})

it('refreshes paired authorization without stranding an open presenter or accepting a late old transport', async () => {
  const attach = deferred<void>()
  const replay = vi.fn()
  const client = {
    connected: false,
    connect: vi.fn(async (admit: () => Promise<void>) => {
      await attach.promise
      client.connected = true
      try {
        await admit()
      } catch (error) {
        await client.disconnect()
        throw error
      }
      replay()
    }),
    disconnect: vi.fn(async () => {
      client.connected = false
    }),
    describe: vi.fn(async () => ({})),
  }
  const store = { close: vi.fn() }
  const connection = new NodeConnection(client as never, store as never)
  const oldAttempt = connection.connect()
  const refreshed = connection.refreshAuthorization()
  expect(connection.state.value).toBe('offline')
  attach.resolve()
  await expect(oldAttempt).rejects.toMatchObject({ code: 'disconnected' })
  await refreshed
  expect(client.describe).not.toHaveBeenCalled()
  expect(replay).not.toHaveBeenCalled()
  expect(client.connected).toBe(false)
  expect(client.disconnect).toHaveBeenCalledTimes(2)
  expect(store.close).not.toHaveBeenCalled()
  expect(connection.client).toBe(client)
  client.connect.mockImplementation(async () => {
    client.connected = true
  })
  await connection.connect()
  expect(connection.state.value).toBe('connected')
  connection.destroy()
})

it('keeps an admitted node usable when a previously cached mailbox is revoked', async () => {
  const client = {
    connected: false,
    connect: vi.fn(async () => {
      client.connected = true
      throw new ChannelError('unauthorized')
    }),
    flush: vi.fn(async () => {}),
    subscribe: vi.fn(async (stream: string) => {
      if (stream === 'revoked') throw new ChannelError('unauthorized')
    }),
    disconnect: vi.fn(async () => {}),
  }
  const state = { cursors: { revoked: 1, healthy: 2 } as Record<string, number> }
  const store = {
    transaction: vi.fn(async (work: (s: typeof state) => unknown) => work(state)),
    close: vi.fn(),
  }
  const connection = new NodeConnection(client as never, store as never)
  await connection.connect()
  expect(connection.state.value).toBe('connected')
  expect(connection.error.value).toMatch(/saved.*stream/i)
  expect(client.flush).toHaveBeenCalledTimes(1)
  expect(client.subscribe).toHaveBeenCalledWith('healthy')
  expect(state.cursors).toEqual({ healthy: 2 })
  connection.destroy()
})

it.each([undefined, 'unauthorized'] as const)(
  'finishes the ordinary admission after a revoked mailbox (tools refused: %s)',
  async (refusal) => {
    const description = { node_version: '9.9.9', capabilities: {} }
    const client = {
      connected: false,
      connect: vi.fn(async () => {
        client.connected = true
        throw new ChannelError('unauthorized')
      }),
      describe: vi.fn(async () => description),
      flush: vi.fn(async () => {}),
      subscribe: vi.fn(async () => {
        throw new ChannelError('unauthorized')
      }),
      disconnect: vi.fn(async () => {}),
    }
    const state = { cursors: { revoked: 1 } as Record<string, number> }
    const connection = new NodeConnection(
      client as never,
      {
        transaction: async (work: (s: typeof state) => unknown) => work(state),
        close() {},
      } as never
    )
    const connectionChanged = vi.fn(async (_description: unknown) => {
      expect(connection.state.value).not.toBe('connected')
      if (refusal) throw new ChannelError(refusal)
    })
    connection.obsidian = { connectionChanged, destroy: async () => {} } as never
    try {
      await connection.connect()
      expect(connectionChanged).toHaveBeenCalledExactlyOnceWith(description)
      expect(connection.version.value).toBe('9.9.9')
      expect(connection.state.value).toBe('connected')
      expect(connection.error.value).toMatch(/saved.*stream/i)
    } finally {
      connection.destroy()
    }
  }
)

it('does not overwrite refreshed authorization with a late old admission failure', async () => {
  let fail!: (error: Error) => void
  const client = {
    connected: false,
    connect: vi.fn(
      () =>
        new Promise<void>((_, reject) => {
          fail = reject
        })
    ),
    disconnect: vi.fn(async () => {}),
  }
  const store = { close: vi.fn() }
  const connection = new NodeConnection(client as never, store as never)
  const pending = connection.connect()
  const refreshed = connection.refreshAuthorization()
  fail(new Error('old revoked key'))
  await expect(pending).rejects.toThrow('old revoked key')
  await refreshed
  expect(connection.error.value).toBe('')
  client.connect.mockImplementation(async () => {
    client.connected = true
  })
  await connection.connect()
  expect(connection.state.value).toBe('connected')
  expect(connection.client).toBe(client)
  connection.destroy()
})

it('clears an old reconnect error when an admitted socket recovers', async () => {
  const memory = new MemoryClientStore()
  const client = { connected: true, describe: async () => ({}), disconnect: async () => {} }
  const connection = new NodeConnection(
    client as never,
    { transaction: memory.transaction.bind(memory), close() {} } as never
  )
  try {
    connection.error.value = 'No answer from the node. Reconnecting'
    await connection.connect()
    expect(connection.state.value).toBe('connected')
    expect(connection.error.value).toBe('')
    expect(connection.healthEpoch.value).toBeGreaterThan(0)
  } finally {
    connection.destroy()
  }
})

it('retires a panel connection banner after a health probe without reloading the folder', async () => {
  useVault([])
  NodePathService.destroyCurrent()
  const connection = {
    state: ref('connected'),
    healthEpoch: ref(0),
    client: {},
    connect: async () => {},
  }
  const service = vi.spyOn(NodeService, 'getInstance').mockReturnValue({
    nodes: ref([{ id: 'sample-registration', expectedNodeId: 'sample-node' }]),
    connection: () => connection,
  } as never)
  const start = vi.spyOn(NodePathModel.prototype, 'start').mockResolvedValue()
  const reconnect = vi.spyOn(NodePathModel.prototype, 'reconnected').mockResolvedValue()
  try {
    const paths = NodePathService.getInstance()
    const model = paths.model('sample-registration')
    await paths.ready('sample-registration')
    model.report(new ChannelError('outcome_unknown', 'No answer from the node. Reconnecting'))
    ++connection.healthEpoch.value
    await flushPromises()
    expect(model.error.value).toBe('')
    expect(reconnect).not.toHaveBeenCalled()
    model.report(new Error('Sample action failed'))
    ++connection.healthEpoch.value
    await flushPromises()
    expect(model.error.value).toBe('Sample action failed')
  } finally {
    NodePathService.destroyCurrent()
    reconnect.mockRestore()
    start.mockRestore()
    service.mockRestore()
  }
})

it('ends an admission-only wait when the authenticated attempt fails', async () => {
  let fail!: (error: Error) => void
  const client = {
    connected: true,
    describe: () =>
      new Promise<never>((_, reject) => {
        fail = reject
      }),
    disconnect: async () => {},
  }
  const connection = new NodeConnection(client as never, { close() {} } as never)
  try {
    expect(connection.admissionInProgress).toBe(false)
    const attempt = connection.connect()
    const rejected = expect(attempt).rejects.toThrow('Sample handshake failed')
    expect(connection.admissionInProgress).toBe(true)
    const waiting = connection.waitUntilConnected(undefined, 30000, true)
    fail(new Error('Sample handshake failed'))
    await rejected
    expect(await waiting).toBe(false)
    expect(connection.admissionInProgress).toBe(false)
  } finally {
    connection.destroy()
  }
})

it('shares concurrent capability refreshes on an already admitted connection', async () => {
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const client = {
    connected: true,
    describe: vi.fn(async () => {
      await pending
      return {}
    }),
    disconnect: async () => {},
  }
  const connection = new NodeConnection(client as never, { close() {} } as never)
  try {
    const first = connection.connect()
    const second = connection.connect()
    expect(second).toBe(first)
    expect(client.describe).toHaveBeenCalledTimes(1)
    release()
    await Promise.all([first, second])
    // Initial policy discovery plus the fresh capability response, shared by both callers.
    expect(client.describe).toHaveBeenCalledTimes(2)
    await connection.connect()
    expect(client.describe).toHaveBeenCalledTimes(2)
  } finally {
    release()
    connection.destroy()
  }
})

it('keeps a connection banner until an already admitted peer answers again', async () => {
  const memory = new MemoryClientStore()
  const client = {
    connected: true,
    describe: vi.fn(async () => ({})),
    disconnect: async () => {},
  }
  const connection = new NodeConnection(
    client as never,
    { transaction: memory.transaction.bind(memory), close() {} } as never
  )
  try {
    await connection.connect()
    const epoch = connection.healthEpoch.value
    connection.error.value = 'No answer from the node. Reconnecting'
    client.describe.mockRejectedValueOnce(new ChannelError('outcome_unknown'))
    await expect(connection.connect()).rejects.toThrow()
    expect(connection.healthEpoch.value).toBe(epoch)
    expect(connection.error.value).toContain('No answer from the node')
    await connection.connect()
    expect(connection.error.value).toBe('')
    expect(connection.healthEpoch.value).toBeGreaterThan(epoch)
  } finally {
    connection.destroy()
  }
})

it('uses one committed snapshot for the connection card overview', async () => {
  const store = new NodeClientStore('sample-overview', new IDBFactory())
  const connection = new NodeConnection(
    { connected: true, disconnect: async () => {} } as never,
    store
  )
  vi.spyOn(connection.manager, 'restore').mockResolvedValue()
  vi.spyOn(connection.delegation, 'restore').mockResolvedValue()
  vi.spyOn(connection.manager, 'wakeDelivered').mockResolvedValue()
  vi.spyOn(connection.delegation, 'wakeDelivered').mockResolvedValue()
  const chats = vi
    .spyOn(ChatService, 'getInstance')
    .mockReturnValue({ getAllSessions: () => [] } as never)
  const read = vi.spyOn(store, 'read')
  try {
    await connection.refreshDelegations()
    expect(read).toHaveBeenCalledOnce()
    expect(connection.managerCards.value).toEqual({})
    expect(connection.delegationCards.value).toEqual({})
  } finally {
    connection.destroy()
    chats.mockRestore()
  }
})

it('does not republish identical node cards or invalidate their reactive identities on idle refresh', async () => {
  const store = new NodeClientStore('sample-idle-publication', new IDBFactory())
  await store.transaction((state) => {
    state.node_id = 'sample-node'
  })
  const connection = new NodeConnection(
    { connected: true, disconnect: async () => {} } as never,
    store
  )
  const publish = vi.fn()
  const agents = vi
    .spyOn(AgentsService, 'getInstance')
    .mockReturnValue({ setDelegations: publish } as never)
  const chats = vi
    .spyOn(ChatService, 'getInstance')
    .mockReturnValue({ getAllSessions: () => [] } as never)
  let title = 'sample title'
  vi.spyOn(connection.manager, 'restore').mockResolvedValue()
  vi.spyOn(connection.delegation, 'restore').mockResolvedValue()
  vi.spyOn(connection.manager, 'wakeDelivered').mockResolvedValue()
  vi.spyOn(connection.delegation, 'wakeDelivered').mockResolvedValue()
  vi.spyOn(connection.manager, 'cardsForParents').mockImplementation(async () => ({
    'sample-parent': [{ title, run: { state: 'running' } } as never],
  }))
  vi.spyOn(connection.delegation, 'snapshot').mockImplementation(async () => ({
    'sample-parent': [{ title, state: 'completed' } as never],
  }))
  try {
    await connection.refreshDelegations()
    const managerCards = connection.managerCards.value
    const delegationCards = connection.delegationCards.value
    await connection.refreshDelegations()
    expect(connection.managerCards.value).toBe(managerCards)
    expect(connection.delegationCards.value).toBe(delegationCards)
    expect(publish).toHaveBeenCalledOnce()
    title = 'changed title'
    await connection.refreshDelegations()
    expect(connection.managerCards.value).not.toBe(managerCards)
    expect(connection.delegationCards.value).not.toBe(delegationCards)
    expect(publish).toHaveBeenCalledTimes(2)
  } finally {
    connection.destroy()
    agents.mockRestore()
    chats.mockRestore()
  }
})

it('replaces a cached path model when the registration gets a new client', async () => {
  useVault([])
  NodePathService.destroyCurrent()
  const makeConnection = () => ({ state: ref('connected'), client: {}, connect: async () => {} })
  let current = makeConnection()
  const service = vi.spyOn(NodeService, 'getInstance').mockReturnValue({
    nodes: ref([{ id: 'sample-registration', expectedNodeId: 'sample-node' }]),
    connection: () => current,
  } as never)
  const start = vi.spyOn(NodePathModel.prototype, 'start').mockResolvedValue()
  try {
    const paths = NodePathService.getInstance()
    const first = paths.model('sample-registration')
    await paths.ready('sample-registration')
    const destroy = vi.spyOn(first, 'destroy')
    expect(paths.model('sample-registration')).toBe(first)
    current = makeConnection()
    const next = paths.model('sample-registration')
    expect(next).not.toBe(first)
    expect(Reflect.get(next.port, 'client')).toBe(current.client)
    expect(destroy).toHaveBeenCalledOnce()
    await paths.ready('sample-registration')
  } finally {
    NodePathService.destroyCurrent()
    start.mockRestore()
    service.mockRestore()
  }
})

const pathRegistration = 'sample-registration'
function pathFixture() {
  const connection = { state: ref('connected'), client: {}, connect: async () => {} }
  return {
    nodes: ref([{ id: pathRegistration, expectedNodeId: 'sample-node' }]),
    connection: () => connection,
  }
}

it.each(['old', 'current'])(
  'waits for the current catalogue when the %s load finishes first',
  async (first) => {
    useVault([])
    NodePathService.destroyCurrent()
    const nodes = pathFixture()
    const service = vi.spyOn(NodeService, 'getInstance').mockReturnValue(nodes as never)
    const old = deferred(),
      current = deferred()
    const start = vi
      .spyOn(NodePathModel.prototype, 'start')
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise)
    try {
      const paths = NodePathService.getInstance()
      const ready = vi.fn()
      const waiting = paths.ready(pathRegistration).then(ready)
      await flushPromises()
      nodes.connection = pathFixture().connection
      paths.model(pathRegistration)
      await flushPromises()
      expect(start).toHaveBeenCalledTimes(2)
      if (first === 'old') old.resolve()
      await flushPromises()
      expect(ready).not.toHaveBeenCalled()
      current.resolve()
      await flushPromises()
      expect(ready).toHaveBeenCalledOnce()
      await waiting
    } finally {
      old.resolve()
      current.resolve()
      NodePathService.destroyCurrent()
      start.mockRestore()
      service.mockRestore()
    }
  }
)

it('retires path watchers on removal from a recreated node service', async () => {
  useVault([])
  NodePathService.destroyCurrent()
  const old = pathFixture(),
    current = pathFixture()
  const service = vi.spyOn(NodeService, 'getInstance').mockReturnValue(old as never)
  const start = vi.spyOn(NodePathModel.prototype, 'start').mockResolvedValue()
  try {
    const paths = NodePathService.getInstance()
    await paths.ready(pathRegistration)
    service.mockReturnValue(current as never)
    const replacement = paths.model(pathRegistration)
    await paths.ready(pathRegistration)
    const destroy = vi.spyOn(replacement, 'destroy')
    current.nodes.value = []
    await flushPromises()
    expect(destroy).toHaveBeenCalledOnce()
    current.connection().state.value = 'offline'
    await flushPromises()
    expect(replacement.online.value).toBe(true)
  } finally {
    NodePathService.destroyCurrent()
    start.mockRestore()
    service.mockRestore()
  }
})

it('repeats a timed-out capability read while leaving negotiated writes single-shot', async () => {
  let reads = 0
  const request = vi.fn(async (method: string, _params: unknown) => {
    if (method === 'node.describe') {
      if (++reads === 2) throw new ChannelError('outcome_unknown')
      return { capabilities: { capabilities: { command_context_v1: { status: 'supported' } } } }
    }
    return {}
  })
  const client = {
    connected: true,
    target: {},
    request,
    describe() {
      return this.request('node.describe', {})
    },
    disconnect: vi.fn(async () => {
      client.connected = false
    }),
  }
  const connection = new NodeConnection(client as never, { close() {} } as never)
  try {
    await connection.connect()
    expect(connection.state.value).toBe('connected')
    expect(reads).toBe(3)
    expect(
      request.mock.calls.filter(([method]) => method === 'command.context.v1.enable')
    ).toHaveLength(1)
    expect(client.disconnect).not.toHaveBeenCalled()
  } finally {
    connection.destroy()
  }
})

it.each([false, true])(
  'does not publish an invalidated retried description (already connected=%s)',
  async (connected) => {
    const retry = deferred<unknown>()
    const started = deferred<void>()
    let reads = 0
    const client = {
      connected,
      target: {},
      request: async (_method: string, _params: unknown) => {
        if (++reads === 1) return {}
        if (reads === 2) throw new ChannelError('outcome_unknown')
        started.resolve()
        return retry.promise
      },
      describe() {
        return this.request('node.describe', {})
      },
      connect: async (admit: () => Promise<void>) => {
        client.connected = true
        await admit()
      },
      disconnect: async () => {
        client.connected = false
      },
    }
    const connection = new NodeConnection(client as never, { close() {} } as never)
    const connectionChanged = vi.fn(async () => {})
    connection.obsidian = { connectionChanged, destroy: async () => {} } as never
    try {
      const opening = connection.connect()
      await started.promise
      const repaired = connection.refreshAuthorization()
      retry.resolve({ node_version: '9.9.9' })
      await opening
      await repaired
      expect(connection.version.value).toBe('')
      expect(connection.described).toBeUndefined()
      expect(connectionChanged).not.toHaveBeenCalled()
    } finally {
      retry.resolve({})
      connection.destroy()
    }
  }
)

it.each(['dispose', 'drop', 'drop with caller', 're-pair', 'invalidation'] as const)(
  'handles %s during admission without publishing the old description',
  async (exit) => {
    const description = deferred<unknown>()
    const started = deferred<void>()
    let reads = 0
    const client = {
      connected: false,
      target: {},
      request: vi.fn(async (_method: string, _params: unknown) => {
        throw new ChannelError('disconnected')
      }),
      describe: vi.fn(async () => {
        if (++reads !== 2) return { node_version: '1.2.3' }
        started.resolve()
        return description.promise
      }),
      connect: vi.fn(async (admit: () => Promise<void>) => {
        client.connected = true
        await admit()
      }),
      disconnect: vi.fn(async () => {
        client.connected = false
      }),
    }
    const close = vi.fn()
    const connection = new NodeConnection(client as never, { close } as never)
    vi.spyOn(connection, 'refreshDelegations').mockResolvedValue()
    vi.useFakeTimers()
    try {
      const opening = connection.connect()
      await started.promise
      if (exit === 'dispose') {
        connection.destroy()
        expect(client.connected).toBe(false)
        await vi.advanceTimersByTimeAsync(0)
        expect(close).not.toHaveBeenCalled()
      }
      const recovers = exit === 'drop' || exit === 'drop with caller' || exit === 'invalidation'
      if (recovers) connection.start()
      if (exit === 'drop' || exit === 'drop with caller') client.connected = false
      if (exit === 'invalidation') {
        await expect(client.request('sample.read', {})).rejects.toThrow(/^disconnected:/)
      }
      if (exit === 'invalidation' || exit === 'drop with caller') {
        expect(connection.connect()).toBe(opening)
        expect(client.connect).toHaveBeenCalledOnce()
      }
      const refresh = exit === 're-pair' ? connection.refreshAuthorization() : undefined
      const duringRefresh = refresh
        ? expect(connection.connect()).rejects.toThrow(/authorization/i)
        : undefined
      description.resolve({ node_version: '9.9.9' })
      await opening
      await refresh
      await duringRefresh
      expect(connection.version.value).not.toBe('9.9.9')
      if (recovers) {
        await vi.advanceTimersByTimeAsync(2500)
        expect(client.connect).toHaveBeenCalledTimes(2)
        expect(connection.state.value).toBe('connected')
      } else {
        expect(client.connected).toBe(false)
        expect(connection.state.value).toBe('offline')
        if (exit === 'dispose') {
          await vi.advanceTimersByTimeAsync(0)
          expect(close).toHaveBeenCalledOnce()
          await vi.advanceTimersByTimeAsync(2500)
          expect(client.connect).toHaveBeenCalledOnce()
        }
        if (exit === 're-pair') {
          await connection.connect()
          expect(connection.state.value).toBe('connected')
        }
      }
    } finally {
      description.resolve({})
      if (exit !== 'dispose') connection.destroy()
      vi.useRealTimers()
    }
  }
)

it('does not repeat a job poll on a socket retiring during authorization refresh', async () => {
  const save = deferred<void>()
  const started = deferred<void>()
  const request = vi.fn(async (method: string, _params: unknown) => {
    if (method === 'job.get') throw new ChannelError('outcome_unknown')
    return {}
  })
  const client = {
    connected: true,
    target: {},
    request,
    describe() {
      return this.request('node.describe', {})
    },
    disconnect: vi.fn(async () => {
      client.connected = false
    }),
  }
  const connection = new NodeConnection(client as never, { close() {} } as never)
  connection.obsidian = {
    connectionChanged: async () => {
      started.resolve()
      await save.promise
    },
    destroy: async () => {},
  } as never
  const opening = connection.connect()
  await started.promise
  const refresh = connection.refreshAuthorization()
  try {
    await expect(client.request('job.get', {})).rejects.toThrow(/^outcome_unknown:/)
    expect(request.mock.calls.filter(([method]) => method === 'job.get')).toHaveLength(1)
    expect(client.connected).toBe(true)
  } finally {
    save.resolve()
    await opening
    await refresh
    connection.destroy()
  }
})
