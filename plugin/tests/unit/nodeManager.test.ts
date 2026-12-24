import { expect, it, vi } from 'vitest'
import { NodeManagerController } from '@/node/NodeManagerController'
import type { NodeClient } from '@abele/node-client'
import { NodeClientStore } from '@/node/NodeClientStore'
import { frozen, plain, storeDraft } from '@/node/storeDraft'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
const receipt = {
  run_id: 'sample-run',
  prompt_id: 'sample-prompt',
  session_id: 'sample-session',
  method: 'command.v1.run',
  state: 'pending_approval',
  stdout: '',
  stderr: '',
  stdout_truncated: false,
  stderr_truncated: false,
}

it('reuses parsed receipts through unchanged transaction drafts during status polling', async () => {
  const inspect = vi.fn(() => receipt)
  const state = frozen({
    cursors: {},
    events: {},
    outbox: [],
    results: {
      'sample-operation': {
        get result() {
          return inspect()
        },
      },
    },
    managerOperations: {
      'sample-operation': { parent: 'sample-parent', method: 'command.v1.run', params: {} },
    },
  })
  const store = {
    read: vi.fn(async (look: (value: unknown) => unknown) => look(state)),
    transaction: async (work: (value: unknown) => unknown) => work(storeDraft(state).value),
  }
  const controller = new NodeManagerController(
    { connected: true, request: async () => receipt } as never,
    store as never
  )
  await controller.cards('sample-parent')
  inspect.mockClear()
  store.read.mockClear()
  await controller.status('sample-parent', receipt.session_id, receipt.run_id)
  await controller.status('sample-parent', receipt.session_id, receipt.run_id)
  expect(inspect).not.toHaveBeenCalled()
  expect(store.read).toHaveBeenCalledTimes(2)
})

it('indexes execution-answer history instead of revisiting it for every card refresh', async () => {
  const inspect = vi.fn(() => ({
    parent_chat_id: 'sample-other',
    run_id: 'sample-other-run',
    choice: 'allow',
  }))
  const state = frozen({
    cursors: {},
    events: {},
    outbox: [],
    results: { 'sample-operation': { result: receipt } },
    managerOperations: {
      'sample-operation': { parent: 'sample-parent', method: 'command.v1.run', params: {} },
    },
    operationRequests: Object.fromEntries(
      Array.from({ length: 3000 }, (_, i) => [
        'sample-request-' + i,
        {
          method: 'command.context.v1.execute',
          get params() {
            return inspect()
          },
        },
      ])
    ),
  })
  const controller = new NodeManagerController(
    {} as never,
    {
      read: async (look: (value: unknown) => unknown) => look(state),
    } as never
  )
  await controller.cards('sample-parent')
  inspect.mockClear()
  await controller.cards('sample-parent')
  expect(inspect).not.toHaveBeenCalled()
})

it.each([false, true])(
  'reuses unchanged journal projections (run update: %s)',
  async (updateRun) => {
    const inspect = vi.fn(() => (updateRun ? 'command.updated' : 'sample.unknown'))
    const state = frozen({
      cursors: {},
      outbox: [],
      events: {
        'sample-session': [
          {
            seq: 1,
            stream_id: 'sample-session',
            actor: { kind: 'node' },
            at: '2028-01-01T00:00:00Z',
            data: updateRun ? receipt : {},
            get type() {
              return inspect()
            },
          },
        ],
      },
      results: { 'sample-operation': { result: receipt } },
      managerOperations: {
        'sample-operation': { parent: 'sample-parent', method: 'command.v1.run', params: {} },
      },
    })
    const controller = new NodeManagerController(
      {} as never,
      {
        read: async (look: (value: unknown) => unknown) => look(state),
      } as never
    )
    await controller.cards('sample-parent')
    expect(inspect).toHaveBeenCalled()
    inspect.mockClear()
    await controller.cards('sample-parent')
    expect(inspect).not.toHaveBeenCalled()
  }
)

it('does not rewrite an unchanged manager status response', async () => {
  const f = fixture()
  try {
    await f.store.transaction((state) => {
      state.managerOperations = {
        'sample-operation': { parent: 'sample-parent', method: 'command.v1.run', params: {} },
      }
      state.results['sample-operation'] = { result: receipt }
    })
    f.client.request.mockResolvedValue(receipt)
    await f.controller.status('sample-parent', receipt.session_id, receipt.run_id)
    const put = vi.spyOn(IDBObjectStore.prototype, 'put')
    const stringify = vi.spyOn(JSON, 'stringify')
    try {
      await f.controller.status('sample-parent', receipt.session_id, receipt.run_id)
      expect(put.mock.calls.length).toBe(0)
      expect(stringify.mock.calls.length).toBe(0)
    } finally {
      put.mockRestore()
      stringify.mockRestore()
    }
  } finally {
    f.store.close()
  }
})

it('marks a known refusal delivered so failed admissions can be retained within the history limit', async () => {
  const f = fixture()
  f.client.flush.mockImplementationOnce(async () =>
    f.store.transaction((s) => {
      for (const entry of s.outbox) s.results[entry.operation_id] = { error: 'resource_busy' }
      s.outbox = []
    })
  )
  try {
    await expect(
      f.controller.mutate(
        'sample-parent',
        'command.v1.run',
        {
          session_id: 'sample-session',
          project_id: 'sample-project',
          argv: ['pwd'],
        },
        'sample-refused'
      )
    ).rejects.toThrow(/resource_busy/)
    expect(await f.store.read((s) => s.managerOperations!['sample-refused'].notified)).toBe(true)
  } finally {
    f.store.close()
  }
})

it('reports a retained developer worktree only after its integration succeeds, without removing it', async () => {
  const f = fixture()
  try {
    await f.store.transaction((state) => {
      state.results['sample-integration'] = { result: { ...receipt, method: 'git.v1.integrate' } }
      state.managerOperations = {
        'sample-integration': {
          parent: 'sample-parent',
          method: 'git.v1.integrate',
          params: {
            project_id: 'sample-project',
            source_worktree_id: 'sample-source',
            source_branch: 'work/sample',
          },
          run: { ...receipt, method: 'git.v1.integrate', state: 'running' } as never,
        },
      }
    })
    expect(await f.controller.cleanupFor('sample-parent', 'sample-run')).toBeUndefined()
    await f.store.transaction((state) => {
      state.managerOperations!['sample-integration'].run!.state = 'applied'
    })
    expect(await f.controller.cleanupFor('sample-parent', 'sample-run')).toMatchObject({
      worktree_id: 'sample-source',
      owner_approval_required: true,
    })
    expect(await f.controller.cleanupFor('other-parent', 'sample-run')).toBeUndefined()
    expect(f.client.request).not.toHaveBeenCalled()
  } finally {
    f.store.close()
  }
})
function fixture(supported = true) {
  const namespace = crypto.randomUUID(),
    factory = new IDBFactory()
  const store = new NodeClientStore(namespace, factory)
  const client = {
    connected: true,
    store,
    describe: async () => ({
      capabilities: {
        capabilities: { command_run_v1: { status: supported ? 'supported' : 'unsupported' } },
      },
    }),
    subscribe: vi.fn(async () => {}),
    request: vi.fn(),
    flush: vi.fn(async () =>
      store.transaction((s) => {
        for (const entry of s.outbox)
          s.results[entry.operation_id] = { result: receipt, request: entry }
        s.outbox = []
      })
    ),
  }
  return {
    namespace,
    factory,
    store,
    client,
    controller: new NodeManagerController(client as unknown as NodeClient, store),
  }
}
it('recovers an exact retry from retained terminal evidence after manager history eviction', async () => {
  const f = fixture()
  const params = { session_id: 'sample-session', project_id: 'sample-project', argv: ['pwd'] }
  try {
    await f.controller.mutate('sample-parent', 'command.v1.run', params, 'sample-oldest')
    await f.store.transaction((s) => {
      const original = s.managerOperations!['sample-oldest']
      original.notified = true
      original.run = { ...receipt, state: 'exited', exit_code: 0 } as never
      for (let i = 0; i < 200; i++) {
        const id = 'sample-newer-' + i
        s.managerOperations![id] = structuredClone(plain(original))
        s.results[id] = { result: original.run }
      }
    })
    expect(await f.store.read((s) => s.managerOperations?.['sample-oldest'])).toBeUndefined()
    const reopened = new NodeClientStore(f.namespace, f.factory)
    try {
      const controller = new NodeManagerController(f.client as unknown as NodeClient, reopened)
      expect(
        await controller.mutate('sample-parent', 'command.v1.run', params, 'sample-oldest')
      ).toMatchObject({ state: 'exited', exit_code: 0 })
    } finally {
      reopened.close()
    }
    expect(await f.store.read((s) => s.outbox)).toEqual([])
    await expect(
      f.controller.mutate('other-parent', 'command.v1.run', params, 'sample-oldest')
    ).rejects.toThrow(/idempotency_mismatch/)
    await f.store.transaction((s) => {
      const terminal = Object.values(s.managerOperations!)[0]
      for (let i = 0; i < 200; i++) {
        const id = 'sample-later-manager-' + i
        s.managerOperations![id] = structuredClone(plain(terminal))
        s.results[id] = { result: terminal.run }
      }
      for (let i = 0; i < 1100; i++) s.results['sample-later-' + i] = { result: 'settled' }
    })
    expect(await f.store.read((s) => s.results['sample-oldest'])).toBeUndefined()
  } finally {
    f.store.close()
  }
})

it('marks a successful cancellation delivered without a parent wake', async () => {
  const f = fixture()
  const cancelled = { ...receipt, state: 'cancelled' }
  vi.spyOn(f.controller, 'status').mockResolvedValue(cancelled as never)
  f.client.flush.mockImplementationOnce(async () =>
    f.store.transaction((s) => {
      for (const entry of s.outbox) s.results[entry.operation_id] = { result: cancelled }
      s.outbox = []
    })
  )
  try {
    await f.controller.mutate(
      'sample-parent',
      'command.v1.cancel',
      { session_id: 'sample-session', run_id: 'sample-run' },
      'sample-cancel'
    )
    expect(await f.store.read((s) => s.managerOperations!['sample-cancel'].notified)).toBe(true)
  } finally {
    f.store.close()
  }
})
it('cancels a command past a slow entry of the queue', async () => {
  const f = fixture()
  const request = vi.fn(async (method: string) =>
    method === 'command.v1.cancel'
      ? { ...receipt, state: 'cancelled' }
      : new Promise<never>(() => {})
  )
  vi.spyOn(f.controller, 'status').mockResolvedValue(receipt as never)
  f.client.flush.mockImplementation(() => new Promise<never>(() => {}))
  Object.assign(f.client, {
    channel: { request },
  })
  try {
    await f.store.transaction((s) => {
      s.outbox.push({
        operation_id: 'sample-slow',
        method: 'workspace.remove',
        params: { workspace_id: 'sample-workspace' },
      })
    })
    await expect(
      f.controller.mutate(
        'sample-parent',
        'command.v1.cancel',
        { session_id: 'sample-session', run_id: 'sample-run' },
        'sample-cancel'
      )
    ).resolves.toMatchObject({ state: 'cancelled' })
    expect(request.mock.calls.map(([method]) => method)).toEqual(['command.v1.cancel'])
    expect(await f.store.read((s) => s.outbox.map((e) => e.operation_id))).toEqual(['sample-slow'])
  } finally {
    f.store.close()
  }
})
it('reuses an admitted legacy ID only for its original chat and exact action after upgrade', async () => {
  const f = fixture()
  const params = { session_id: 'sample-session', project_id: 'sample-project', argv: ['pwd'] }
  try {
    await f.controller.mutate('sample-parent', 'command.v1.run', params, 'old-alias')
    await f.controller.mutate(
      'sample-parent',
      'command.v1.run',
      params,
      'new-scoped-id',
      'old-alias'
    )
    expect(await f.store.read((s) => Object.keys(s.managerOperations!))).toEqual(['old-alias'])
    await f.controller.mutate(
      'other-parent',
      'command.v1.run',
      params,
      'other-scoped-id',
      'old-alias'
    )
    expect(await f.store.read((s) => Object.keys(s.managerOperations!))).toEqual([
      'old-alias',
      'other-scoped-id',
    ])
  } finally {
    f.store.close()
  }
})
it('reads command cards without rewriting the entire node store', async () => {
  const f = fixture()
  const write = vi.spyOn(f.store, 'transaction')
  try {
    expect(await f.controller.cards('sample-parent')).toEqual([])
    expect(write).not.toHaveBeenCalled()
  } finally {
    f.store.close()
  }
})
it('wakes the parent once after a command ends and persists delivery across reload', async () => {
  const f = fixture()
  await f.controller.mutate(
    'sample-parent',
    'command.v1.run',
    {
      session_id: 'sample-session',
      project_id: 'sample-project',
      argv: ['pwd'],
    },
    'sample-operation'
  )
  const wake = vi.fn(() => true)
  await f.controller.wakeDelivered(wake)
  expect(wake).not.toHaveBeenCalled()
  await f.store.transaction((s) => {
    s.managerOperations!['sample-operation'].run = {
      ...receipt,
      state: 'exited',
      exit_code: 0,
    } as never
  })
  await f.controller.wakeDelivered(wake)
  const restored = new NodeManagerController(f.client as never, f.store)
  await restored.wakeDelivered(wake)
  expect(wake).toHaveBeenCalledTimes(1)
  expect((wake.mock.calls[0] as unknown as string[])[1]).not.toContain('sample-run')
  expect(wake.mock.calls[0]).toEqual([
    'sample-parent',
    expect.stringContaining('node_command_status'),
  ])
  f.store.close()
})
it('explains invalid command input before enqueueing rather than exposing raw validation JSON', async () => {
  const f = fixture()
  await expect(
    f.controller.mutate(
      'sample-parent',
      'command.v1.run',
      {
        session_id: 'sample-session',
        project_id: 'sample-project',
        argv: ['pwd'],
        command: 'pwd',
      },
      'sample-operation'
    )
  ).rejects.toThrow(/invalid_params:.*argv.*command/)
  expect(f.client.flush).not.toHaveBeenCalled()
  f.store.close()
})
it('returns an accepted command receipt even when subscribing to its updates is busy', async () => {
  const f = fixture()
  f.client.subscribe.mockRejectedValueOnce(new Error('resource_busy'))
  try {
    expect(
      await f.controller.mutate(
        'sample-parent',
        'command.v1.run',
        {
          session_id: 'sample-session',
          project_id: 'sample-project',
          argv: ['pwd'],
        },
        'sample-operation'
      )
    ).toEqual(receipt)
  } finally {
    f.store.close()
  }
})
it('retains exact operations and never answers owner prompts', async () => {
  const f = fixture()
  const params = {
    session_id: 'sample-session',
    project_id: 'sample-project',
    argv: ['npm', 'test'],
  }
  expect(
    await f.controller.mutate('sample-parent', 'command.v1.run', params, 'sample-operation')
  ).toEqual(receipt)
  await f.controller.mutate('sample-parent', 'command.v1.run', params, 'sample-operation')
  await expect(
    f.controller.mutate(
      'sample-parent',
      'command.v1.run',
      { ...params, argv: ['pwd'] },
      'sample-operation'
    )
  ).rejects.toThrow('idempotency_mismatch')
  expect(f.client.request).not.toHaveBeenCalled()
  f.store.close()
})
it('refuses unsupported commands before queueing', async () => {
  const f = fixture(false)
  await expect(
    f.controller.mutate(
      'sample-parent',
      'command.v1.run',
      { session_id: 'sample-session', project_id: 'sample-project', command: 'pwd' },
      'sample-operation'
    )
  ).rejects.toThrow('unsupported_method')
  expect(f.client.flush).not.toHaveBeenCalled()
  f.store.close()
})
it('projects final unknown outcomes without replaying them', async () => {
  const f = fixture()
  await f.controller.mutate(
    'sample-parent',
    'command.v1.run',
    { session_id: 'sample-session', project_id: 'sample-project', command: 'pwd' },
    'sample-operation'
  )
  await f.store.transaction((s) => {
    s.events['sample-session'] = [
      {
        kind: 'event',
        node_id: 'sample-node',
        stream_id: 'sample-session',
        actor: { kind: 'node' },
        at: '2028-01-01T00:00:00Z',
        type: 'command.updated',
        data: {
          ...receipt,
          state: 'outcome_unknown',
          reason: 'restart',
          stdout: 'retained tail',
          stdout_truncated: true,
        },
        seq: 2,
      },
    ] as never
  })
  expect((await f.controller.cards('sample-parent'))[0].run).toMatchObject({
    state: 'outcome_unknown',
    stdout: 'retained tail',
    stdout_truncated: true,
  })
  f.store.close()
})

it('does not let a slow status response hide a final streamed update', async () => {
  const f = fixture()
  await f.controller.mutate(
    'sample-parent',
    'command.v1.run',
    { session_id: 'sample-session', project_id: 'sample-project', command: 'pwd' },
    'sample-operation'
  )
  f.client.request.mockImplementationOnce(async () => {
    await f.store.transaction((s) => {
      s.cursors['sample-session'] = 1
      s.events['sample-session'] = [
        {
          kind: 'event',
          node_id: 'sample-node',
          stream_id: 'sample-session',
          actor: { kind: 'node' },
          at: '2028-01-01T00:00:00Z',
          type: 'command.updated',
          seq: 1,
          data: { ...receipt, state: 'exited', exit_code: 0, stdout: 'finished' },
        },
      ] as never
    })
    return { ...receipt, state: 'running' }
  })
  await f.controller.status('sample-parent', 'sample-session', 'sample-run')
  expect((await f.controller.cards('sample-parent'))[0].run.state).toBe('exited')
  f.store.close()
})

it('refuses a foreign parent reading or cancelling an owned run', async () => {
  const f = fixture()
  await f.controller.mutate(
    'sample-parent',
    'command.v1.run',
    { session_id: 'sample-session', project_id: 'sample-project', command: 'pwd' },
    'sample-operation'
  )
  await expect(f.controller.status('other-parent', 'sample-session', 'sample-run')).rejects.toThrow(
    'does not belong'
  )
  await expect(
    f.controller.mutate(
      'other-parent',
      'command.v1.cancel',
      { session_id: 'sample-session', run_id: 'sample-run' },
      'other-operation'
    )
  ).rejects.toThrow('does not belong')
  f.store.close()
})

it('bounds live output by the requested byte capacity without splitting Unicode', async () => {
  const f = fixture()
  await f.controller.mutate(
    'sample-parent',
    'command.v1.run',
    {
      session_id: 'sample-session',
      project_id: 'sample-project',
      command: 'pwd',
      output_bytes: 1024,
    },
    'sample-operation'
  )
  await f.store.transaction((s) => {
    s.events['sample-session'] = [
      {
        kind: 'event',
        node_id: 'sample-node',
        stream_id: 'sample-session',
        actor: { kind: 'node' },
        at: '2028-01-01T00:00:00Z',
        type: 'command.output',
        seq: 1,
        data: { run_id: 'sample-run', stream: 'stdout', text: '界'.repeat(1000) },
      },
    ] as never
  })
  const run = (await f.controller.cards('sample-parent'))[0].run
  expect(new TextEncoder().encode(run.stdout).length).toBeLessThanOrEqual(1024)
  expect(run.stdout_truncated).toBe(true)
  expect(run.stdout).not.toContain('�')
  f.store.close()
})

it('does not offer an obsolete approval after a final unknown outcome', async () => {
  const f = fixture()
  await f.controller.mutate(
    'sample-parent',
    'command.v1.run',
    { session_id: 'sample-session', project_id: 'sample-project', command: 'pwd' },
    'sample-operation'
  )
  await f.store.transaction((s) => {
    const event = {
      kind: 'event' as const,
      node_id: 'sample-node',
      stream_id: 'sample-session',
      actor: { kind: 'node' as const },
      at: '2028-01-01T00:00:00Z',
    }
    s.events['sample-session'] = [
      {
        ...event,
        seq: 1,
        type: 'prompt.opened',
        data: {
          kind: 'permission',
          prompt_id: 'sample-prompt',
          session_id: 'sample-session',
          run_id: 'sample-run',
          revision: 1,
          action_digest: 'a'.repeat(64),
          expires_at: Number.MAX_SAFE_INTEGER,
          state: 'pending',
          choice: null,
          installation_id: null,
          delivered: false,
        },
      },
      { ...event, seq: 2, type: 'command.updated', data: { ...receipt, state: 'outcome_unknown' } },
    ]
  })
  expect((await f.controller.cards('sample-parent'))[0].prompts).toEqual([])
  f.store.close()
})

it('recovers a durable command approval beyond the transcript window', async () => {
  const f = fixture()
  const prompt = {
    kind: 'permission',
    prompt_id: 'sample-prompt',
    session_id: 'sample-session',
    run_id: 'sample-run',
    revision: 1,
    action_digest: 'a'.repeat(64),
    expires_at: Number.MAX_SAFE_INTEGER,
    state: 'pending',
    choice: null,
    installation_id: null,
    delivered: false,
  }
  f.client.request.mockResolvedValue(receipt)
  Object.assign(f.client, { prompts: vi.fn(async (_session, after) => (after ? [] : [prompt])) })
  await f.controller.mutate(
    'sample-parent',
    'command.v1.run',
    { session_id: 'sample-session', project_id: 'sample-project', command: 'pwd' },
    'sample-operation'
  )
  await f.controller.restore()
  expect((await f.controller.cards('sample-parent'))[0].prompts).toEqual([prompt])
  f.store.close()
})

it('requires the integration capability and preserves rebase conflicts without replay', async () => {
  const f = fixture()
  const params = {
    session_id: 'sample-session',
    worktree_id: 'sample-target',
    source_worktree_id: 'sample-source',
    target_branch: 'main',
    source_branch: 'work/sample',
    expected_target_head: 'a'.repeat(40),
    expected_source_head: 'b'.repeat(40),
    rebase: true,
  }
  await expect(
    f.controller.mutate('sample-parent', 'git.v1.integrate', params, 'sample-integration')
  ).rejects.toThrow('unsupported_method')
  expect(f.client.flush).not.toHaveBeenCalled()
  Object.assign(f.client, {
    describe: async () => ({
      capabilities: { capabilities: { git_integrate_v1: { status: 'supported' } } },
    }),
  })
  const integration = { ...receipt, method: 'git.v1.integrate' }
  f.client.flush.mockImplementation(async () =>
    f.store.transaction((s) => {
      for (const entry of s.outbox)
        s.results[entry.operation_id] = { result: integration, request: entry }
      s.outbox = []
    })
  )
  await f.controller.mutate('sample-parent', 'git.v1.integrate', params, 'sample-integration')
  f.client.request.mockResolvedValue({
    ...integration,
    state: 'failed',
    reason: 'rebase_conflict',
    conflicting_files: ['src/sample-parser.ts'],
  })
  await f.controller.status('sample-parent', 'sample-session', 'sample-run')
  expect((await f.controller.cards('sample-parent'))[0].run).toMatchObject({
    state: 'failed',
    reason: 'rebase_conflict',
    conflicting_files: ['src/sample-parser.ts'],
  })
  expect(f.client.flush).toHaveBeenCalledTimes(1)
  f.store.close()
})

it('reuses run and transcript projections through immutable transaction backing revisions', async () => {
  const { contextualNodeHistory } = await import('../fixtures/contextualNodeHistory.mjs')
  const state =
    contextualNodeHistory() as unknown as import('@/node/NodeClientStore').NodeClientState
  const inspect = vi.fn(() => 'Sample stdout')
  state.events['sample-session-0'] = [
    {
      kind: 'event',
      node_id: 'sample-node',
      stream_id: 'sample-session-0',
      seq: 1,
      type: 'command.output',
      actor: { kind: 'node' },
      at: '2026-01-01T00:00:00.000Z',
      data: {
        run_id: 'sample-operation-0',
        stream: 'stdout',
        get text() {
          return inspect()
        },
      },
    },
  ]
  const base = frozen(state)
  const controller = new NodeManagerController(
    { connected: false } as never,
    {
      read: async (look: (state: unknown) => unknown) => look(storeDraft(base).value),
    } as never
  )
  await controller.cardsForParents(['sample-parent-0', 'sample-parent-1'])
  inspect.mockClear()
  for (let i = 0; i < 5; i++)
    await controller.cardsForParents(['sample-parent-0', 'sample-parent-1'])
  expect(inspect.mock.calls.length).toBe(0)
})
