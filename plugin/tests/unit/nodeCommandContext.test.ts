import { expect, it, vi } from 'vitest'
import { NodeClient } from '@abele/node-client'
import { IDBFactory } from 'fake-indexeddb'
import { NodeClientStore } from '@/node/NodeClientStore'
import { NodeManagerController } from '@/node/NodeManagerController'
import { ChannelError } from '@abele/channel-protocol'
import { waitNodeCommand } from '@/node/waitNodeCommand'

const contextTarget = { worktree_id: 'sample-tree' }
const integrationParams = {
  source_worktree_id: 'sample-source',
  source_branch: 'work/sample',
  target_branch: 'main',
  expected_source_head: 'a'.repeat(40),
  expected_target_head: 'b'.repeat(40),
}
const submitContext = (
  controller: NodeManagerController,
  kind: 'command' | 'integration',
  operation: string
) =>
  controller[kind](
    'sample-parent',
    { ...contextTarget, ...(kind === 'command' ? { command: 'pwd' } : integrationParams) },
    operation,
    undefined,
    'ask',
    'Check the sample target.'
  )
const legacyCreateId = async (kind: 'command' | 'integration') => {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(['sample-parent', contextTarget]))
  )
  return (
    (kind === 'integration' ? 'integration-context-' : 'context-') +
    Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
  )
}

it.each(['command', 'integration'] as const)(
  'recovers a legacy cached %s create refusal on the next call and reuses the success',
  async (kind) => {
    const f = fixture(true, kind)
    const base = await legacyCreateId(kind)
    try {
      await f.store.transaction((s) => {
        const request = {
          method: `${kind}.context.v1.create`,
          params: { parent_chat_id: 'sample-parent', ...contextTarget },
        }
        ;(s.operationRequests ??= {})[base] = request
        s.results[base] = { error: 'resource_busy', request }
      })
      const restored = new NodeManagerController(f.client, f.store)
      await expect(submitContext(restored, kind, 'sample-recovered')).resolves.toMatchObject({
        context_id: 'sample-context',
      })
      const creates = () =>
        f.request.mock.calls.filter(([method]) => method === `${kind}.context.v1.create`)
      expect(creates()).toHaveLength(1)
      expect(creates()[0][2]).not.toBe(base)
      expect(await f.store.read((s) => s.results[base]?.error)).toBe('resource_busy')
      await submitContext(new NodeManagerController(f.client, f.store), kind, 'sample-later')
      expect(creates()).toHaveLength(1)
    } finally {
      f.store.close()
    }
  }
)

it.each(['command', 'integration'] as const)(
  'preserves a live %s create refusal message for the agent and owner, then retries with a new identity',
  async (kind) => {
    const f = fixture(true, kind)
    const original = f.request.getMockImplementation()!
    let refused = true
    f.request.mockImplementation(async (method, params, operation) => {
      if (method === `${kind}.context.v1.create` && refused) {
        refused = false
        throw new ChannelError('resource_busy', 'The target connection is being repaired.')
      }
      return original(method, params, operation)
    })
    try {
      await expect(submitContext(f.controller, kind, 'sample-action')).rejects.toThrow(
        'The target connection is being repaired.'
      )
      const card = (await f.controller.cards('sample-parent'))[0]
      expect(card.run.reason).toContain('The target connection is being repaired.')
      expect(card.run.state).toBe('failed')
      expect(card.prompts).toEqual([])
      expect(
        f.request.mock.calls.filter(([method]) => method === `${kind}.context.v1.prepare`)
      ).toHaveLength(0)
      await submitContext(new NodeManagerController(f.client, f.store), kind, 'sample-action')
      const ids = f.request.mock.calls
        .filter(([method]) => method === `${kind}.context.v1.create`)
        .map(([, , operation]) => operation)
      expect(ids).toHaveLength(2)
      expect(new Set(ids).size).toBe(2)
      expect((await f.controller.cards('sample-parent'))[0].run.session_id).toBe('sample-stream')
    } finally {
      f.store.close()
    }
  }
)

it('retries an uncertain context create with the same identity after a controller restart', async () => {
  const f = fixture()
  const original = f.request.getMockImplementation()!
  let lost = true
  f.request.mockImplementation(async (method, params, operation) => {
    if (method === 'command.context.v1.create' && lost) {
      lost = false
      throw new ChannelError('outcome_unknown')
    }
    return original(method, params, operation)
  })
  try {
    await expect(submitContext(f.controller, 'command', 'sample-action')).rejects.toThrow(
      'outcome_unknown'
    )
    const pending = await f.store.read((s) => s.outbox.map((e) => e.operation_id))
    expect(pending).toHaveLength(1)
    await submitContext(new NodeManagerController(f.client, f.store), 'command', 'sample-action')
    const ids = f.request.mock.calls
      .filter(([method]) => method === 'command.context.v1.create')
      .map(([, , operation]) => operation)
    expect(ids).toEqual([pending[0], pending[0]])
  } finally {
    f.store.close()
  }
})

it('retains a later uncertain create attempt when older error evidence is evicted', async () => {
  const f = fixture()
  const original = f.request.getMockImplementation()!
  let attempt = 0
  f.request.mockImplementation(async (method, params, operation) => {
    if (method === 'command.context.v1.create') {
      if (++attempt === 1) throw new ChannelError('resource_busy')
      if (attempt === 2) throw new ChannelError('outcome_unknown')
    }
    return original(method, params, operation)
  })
  try {
    await expect(submitContext(f.controller, 'command', 'sample-first')).rejects.toThrow(
      'resource_busy'
    )
    await expect(submitContext(f.controller, 'command', 'sample-next')).rejects.toThrow(
      'outcome_unknown'
    )
    const first = f.request.mock.calls.find(
      ([method]) => method === 'command.context.v1.create'
    )![2]!
    await f.store.transaction((s) => {
      delete s.results[first]
      delete s.operationRequests?.[first]
    })
    await submitContext(new NodeManagerController(f.client, f.store), 'command', 'sample-next')
    const ids = f.request.mock.calls
      .filter(([method]) => method === 'command.context.v1.create')
      .map(([, , operation]) => operation)
    expect(ids).toHaveLength(3)
    expect(ids[1]).not.toBe(ids[0])
    expect(ids[2]).toBe(ids[1])
  } finally {
    f.store.close()
  }
})

it('shares one fresh create attempt between concurrent calls after a known refusal', async () => {
  const f = fixture()
  const base = await legacyCreateId('command')
  try {
    await f.store.transaction((s) => {
      s.results[base] = { error: 'resource_busy' }
    })
    await Promise.all([
      submitContext(f.controller, 'command', 'sample-one'),
      submitContext(new NodeManagerController(f.client, f.store), 'command', 'sample-two'),
    ])
    expect(
      f.request.mock.calls.filter(([method]) => method === 'command.context.v1.create')
    ).toHaveLength(1)
  } finally {
    f.store.close()
  }
})

it('keeps the submitted retry alias stable after an uncertain scoped preparation', async () => {
  const f = fixture()
  const original = f.request.getMockImplementation()!
  f.request.mockImplementation(async (method, params) => {
    if (method === 'command.context.v1.prepare') throw new ChannelError('outcome_unknown')
    return original(method, params)
  })
  try {
    const error = await f.controller
      .command(
        'sample-parent',
        { worktree_id: 'sample-tree', command: 'pwd' },
        'sample-internal-wire-id',
        'save',
        'ask',
        'Check the folder.'
      )
      .catch((error) => error as Error)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('same submitted operation_id')
    expect((error as Error).message).not.toContain('sample-internal-wire-id')
    expect(await f.store.read((s) => s.outbox.map((e) => e.operation_id))).toContain(
      'sample-internal-wire-id'
    )
  } finally {
    f.store.close()
  }
})

it('retains the full target folder for a bypass receipt without an approval payload', async () => {
  const f = fixture()
  vi.spyOn(f.client, 'listProjects').mockResolvedValue([
    { project_id: 'sample-project', root_path: '/workspace/sample-project' },
  ] as never)
  vi.spyOn(f.client.repository, 'worktrees').mockResolvedValue({
    entries: [
      {
        worktree_id: 'sample-tree',
        kind: 'root',
        path_label: '/workspace/sample-project',
        branch: 'refs/heads/main',
      },
    ],
  } as never)
  try {
    await f.controller.command(
      'sample-parent',
      { worktree_id: 'sample-tree', command: 'pwd' },
      'sample-operation',
      undefined,
      'bypass',
      'Check the folder.'
    )
    const card = (await f.controller.cards('sample-parent'))[0]
    expect(card.prompts).toEqual([])
    expect(card.folderLabel).toBe('sample-project')
    expect(card.folder).toBe('/workspace/sample-project')
    expect(card.placementParams).toEqual({ worktree_id: 'sample-tree', command: 'pwd' })
    await f.controller.command(
      'sample-parent',
      { worktree_id: 'sample-tree', command: 'pwd' },
      'sample-scoped-operation',
      'sample-operation',
      'bypass',
      'Check the folder.'
    )
    expect(
      f.request.mock.calls.filter(([method]) => method === 'command.context.v1.prepare')
    ).toHaveLength(1)
    expect(await f.controller.cards('sample-parent')).toHaveLength(1)
  } finally {
    f.store.close()
  }
})

it('preserves a stopped parent when reconnect recovers an unknown command receipt', async () => {
  const f = fixture()
  const original = f.request.getMockImplementation()!
  let lost = true
  f.request.mockImplementation(async (method, params) => {
    if (method === 'command.context.v1.prepare' && lost) {
      lost = false
      throw new ChannelError('outcome_unknown')
    }
    return original(method, params)
  })
  try {
    await expect(
      f.controller.command(
        'sample-parent',
        { worktree_id: 'sample-tree', command: 'pwd' },
        'sample-operation',
        undefined,
        'ask',
        'Check the folder.'
      )
    ).rejects.toThrow(/outcome_unknown/)
    await f.controller.stopParent('sample-parent')
    await f.client.flush()
    const restored = new NodeManagerController(f.client, f.store)
    await restored.restore()
    expect(await f.store.read((s) => s.managerOperations!['sample-operation'].notified)).toBe(true)
    await f.store.transaction((s) => {
      s.managerOperations!['sample-operation'].run = { ...f.run, state: 'exited', exit_code: 0 }
    })
    const wake = vi.fn(() => true)
    await restored.wakeDelivered(wake)
    expect(wake).not.toHaveBeenCalled()
  } finally {
    f.store.close()
  }
})

it('replaces the unknown placeholder when SDK reconnect replay recovers the preparation receipt', async () => {
  const f = fixture()
  const original = f.request.getMockImplementation()!
  let lost = true
  f.request.mockImplementation(async (method, params) => {
    if (method === 'command.context.v1.prepare' && lost) {
      lost = false
      throw new ChannelError('outcome_unknown')
    }
    return original(method, params)
  })
  try {
    await expect(
      f.controller.command(
        'sample-parent',
        { worktree_id: 'sample-tree', command: 'node --version' },
        'sample-operation',
        undefined,
        'ask',
        'Check the runtime.'
      )
    ).rejects.toThrow(/outcome_unknown/)
    await f.client.flush()
    const restored = new NodeManagerController(f.client, f.store)
    const card = (await restored.cards('sample-parent'))[0]
    expect(card.run.session_id).toBe('sample-stream')
    expect(card.run.state).toBe('pending_approval')
    expect(card.prompts).toHaveLength(1)
    await f.store.transaction((s) => {
      s.managerOperations!['sample-operation'].notified = true
    })
    await restored.restore()
    expect(await f.store.read((s) => s.managerOperations!['sample-operation'].notified)).toBe(false)
    const { approval: _approval, ...update } = f.run
    await f.store.transaction((s) => {
      s.events['sample-stream'] = [
        {
          kind: 'event',
          node_id: 'sample-node',
          stream_id: 'sample-stream',
          actor: { kind: 'node' },
          at: '2028-01-01T00:00:00Z',
          type: 'command.updated',
          seq: 1,
          data: { ...update, state: 'exited', exit_code: 0 },
        },
      ] as never
    })
    const wake = vi.fn(() => true)
    await restored.wakeDelivered(wake)
    await restored.wakeDelivered(wake)
    expect(wake).toHaveBeenCalledTimes(1)
    expect(f.request.mock.calls.some(([method]) => method === 'command.context.v1.execute')).toBe(
      false
    )
  } finally {
    f.store.close()
  }
})

it('keeps a local pre-approval refusal terminal even after the node disconnects', async () => {
  const f = fixture(false)
  try {
    await expect(
      f.controller.command(
        'sample-parent',
        { worktree_id: 'sample-tree', command: 'pwd' },
        'sample-operation',
        undefined,
        'ask',
        'Check the folder.'
      )
    ).rejects.toThrow(/0.4.47/)
    Object.assign(f.client, { channel: undefined })
    const run = await f.controller.mutate(
      'sample-parent',
      'command.v1.cancel',
      { session_id: 'unsubmitted-command', run_id: 'sample-operation' },
      'sample-stop'
    )
    expect(run.state).toBe('failed')
    expect((await f.controller.cards('sample-parent'))[0].prompts).toEqual([])
  } finally {
    f.store.close()
  }
})

it('applies context journal updates which omit the status-only approval field', async () => {
  const f = fixture()
  try {
    await f.controller.command(
      'sample-parent',
      { worktree_id: 'sample-tree', command: 'node --version' },
      'sample-operation',
      undefined,
      'ask',
      'Check the runtime.'
    )
    const { approval: _approval, ...update } = f.run
    await f.store.transaction((s) => {
      s.events['sample-stream'] = [
        {
          kind: 'event',
          node_id: 'sample-node',
          stream_id: 'sample-stream',
          actor: { kind: 'node' },
          at: '2028-01-01T00:00:00Z',
          type: 'command.updated',
          seq: 1,
          data: { ...update, state: 'exited', exit_code: 0 },
        },
      ] as never
    })
    const card = (await f.controller.cards('sample-parent'))[0]
    expect(card.run.state).toBe('exited')
    expect(card.prompts).toEqual([])
  } finally {
    f.store.close()
  }
})

it.each(['ask', 'bypass'] as const)(
  'uses the integration context lifecycle in %s mode',
  async (mode) => {
    const f = fixture()
    const original = f.request.getMockImplementation()!
    const params = {
      worktree_id: 'sample-tree',
      source_worktree_id: 'sample-source',
      source_branch: 'work/sample',
      target_branch: 'main',
      expected_source_head: 'a'.repeat(40),
      expected_target_head: 'b'.repeat(40),
    }
    const approval = {
      ...f.run.approval,
      tool_name: 'git.v1.integrate',
      input: {
        method: 'git.v1.integrate',
        context_id: 'sample-context',
        params,
        cwd: '/workspace/sample-project',
      },
    }
    const run = {
      ...f.run,
      method: 'git.v1.integrate',
      stream_id: 'sample-stream',
      permission_mode: mode,
      state: mode === 'ask' ? 'pending_approval' : 'running',
      approval: mode === 'ask' ? approval : null,
    }
    f.request.mockImplementation(async (method, raw) => {
      if (method === 'node.describe')
        return {
          capabilities: { capabilities: { integration_context_v1: { status: 'supported' } } },
        }
      if (method === 'integration.context.v1.enable') return { enabled: true }
      if (method === 'integration.context.v1.create')
        return original('command.context.v1.create', raw)
      if (method === 'integration.context.v1.prepare' || method === 'integration.context.v1.status')
        return run
      if (method === 'integration.context.v1.execute')
        return { ...approval, state: 'resolved', choice: raw.choice }
      if (method === 'integration.context.v1.cancel') return { ...run, state: 'cancelled' }
      return original(method, raw)
    })
    try {
      // A prior command in the same target must not collide with integration create's operation ID.
      const hash = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(JSON.stringify(['sample-parent', { worktree_id: 'sample-tree' }]))
      )
      const createId =
        'context-' +
        Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
      await f.store.transaction((s) => {
        ;(s.operationRequests ??= {})[createId] = {
          method: 'command.context.v1.create',
          params: { parent_chat_id: 'sample-parent', worktree_id: 'sample-tree' },
        }
      })
      const execute = () =>
        f.controller.integration(
          'sample-parent',
          params,
          'sample-integration',
          undefined,
          mode,
          'Integrate reviewed changes.'
        )
      await execute()
      await execute()
      expect(
        f.request.mock.calls.filter(([m]) => m === 'integration.context.v1.prepare')
      ).toHaveLength(1)
      expect(
        f.request.mock.calls.find(([m]) => m === 'integration.context.v1.prepare')?.[1]
      ).toMatchObject({
        ...params,
        permission_mode: mode,
        context_id: 'sample-context',
        parent_chat_id: 'sample-parent',
      })
      expect(
        f.request.mock.calls.some(
          ([m]) => m === 'git.v1.integrate' || m === 'command.context.v1.enable'
        )
      ).toBe(false)
      const cards = await f.controller.cards('sample-parent')
      expect(cards).toHaveLength(1)
      expect(cards[0].prompts).toHaveLength(mode === 'ask' ? 1 : 0)
      if (mode === 'ask') await f.controller.answer('sample-parent', cards[0].prompts[0], 'allow')
      expect(
        f.request.mock.calls.filter(([m]) => m === 'integration.context.v1.execute')
      ).toHaveLength(mode === 'ask' ? 1 : 0)
      expect(
        await f.controller.status('sample-parent', 'sample-stream', 'sample-run')
      ).toMatchObject({ method: 'git.v1.integrate' })
      expect(
        await f.controller.mutate(
          'sample-parent',
          'command.v1.cancel',
          { session_id: 'sample-stream', run_id: 'sample-run' },
          'sample-cancel'
        )
      ).toMatchObject({ state: 'cancelled' })
    } finally {
      f.store.close()
    }
  }
)

function fixture(supported = true, kind: 'command' | 'integration' = 'command') {
  const store = new NodeClientStore(crypto.randomUUID(), new IDBFactory())
  const client = new NodeClient(
    { url: 'ws://localhost:7777/channel', profile: 'local-token-v1', token: 'sample-token' },
    store
  )
  const approval = {
    kind: 'permission',
    prompt_id: 'sample-prompt',
    session_id: 'sample-stream',
    run_id: 'sample-run',
    revision: 1,
    action_digest: 'b'.repeat(64),
    expires_at: Number.MAX_SAFE_INTEGER,
    state: 'pending',
    choice: null,
    installation_id: null,
    delivered: false,
    tool_name: 'command.context.v1.prepare',
    title: 'Command',
    input: { command: 'node --version', cwd: '/workspace/sample-project' },
  }
  const run = {
    run_id: 'sample-run',
    prompt_id: 'sample-prompt',
    session_id: 'sample-stream',
    context_id: 'sample-context',
    permission_mode: 'ask',
    method: kind === 'integration' ? 'git.v1.integrate' : 'command.v1.run',
    ...(kind === 'integration' ? { stream_id: 'sample-stream' } : {}),
    state: 'pending_approval',
    stdout: '',
    stderr: '',
    stdout_truncated: false,
    stderr_truncated: false,
    approval,
  }
  const request = vi.fn(
    async (method: string, params: Record<string, unknown>, _operation?: string) => {
      if (method === 'project.list') return []
      if (method === 'node.describe')
        return {
          capabilities: {
            capabilities: {
              [`${kind}_context_v1`]: { status: supported ? 'supported' : 'unsupported' },
            },
          },
        }
      if (method === `${kind}.context.v1.enable`) return { enabled: true }
      if (method === `${kind}.context.v1.create`)
        return {
          context_id: 'sample-context',
          parent_chat_id: 'sample-parent',
          stream_id: 'sample-stream',
          worktree_id: 'sample-tree',
        }
      if (method === `${kind}.context.v1.prepare`)
        return {
          ...run,
          permission_mode: params.permission_mode,
          ...(params.permission_mode === 'bypass' ? { state: 'running', approval: null } : {}),
        }
      if (method === `${kind}.context.v1.status`) return run
      if (method === `${kind}.context.v1.execute`)
        return { ...approval, state: 'resolved', choice: params.choice }
      return {}
    }
  )
  Object.assign(client, { channel: { request } })
  vi.spyOn(client, 'subscribe').mockResolvedValue(undefined as never)
  vi.spyOn(client, 'head').mockResolvedValue(0)
  return { store, client, request, run, controller: new NodeManagerController(client, store) }
}

it.each([false, true])('counts folder command RPCs with exact files %s', async (exact) => {
  const f = fixture()
  vi.mocked(f.client.subscribe).mockRestore()
  const original = f.request.getMockImplementation()!
  f.request.mockImplementation(async (method, params, operation) => {
    if (method === 'node.describe')
      return {
        capabilities: {
          capabilities: {
            command_context_v1: { status: 'supported' },
            ...(exact ? { repository_exact_file_v1: { status: 'supported' } } : {}),
          },
        },
      }
    if (method === 'command.context.v1.create')
      return { ...(await original(method, params, operation)), stream_id: 'sample-context' }
    if (method === 'stream.subscribe') return { head_seq: 0 }
    if (method === 'command.context.v1.status')
      return { ...f.run, state: 'exited', exit_code: 0, approval: null, permission_mode: 'bypass' }
    return original(method, params, operation)
  })
  try {
    const initial = await f.controller.command(
      'sample-parent',
      { ...contextTarget, command: 'pwd' },
      'sample-operation',
      undefined,
      'bypass',
      'Check the sample target.'
    )
    const finished = await waitNodeCommand(initial, {
      read: () => f.controller.status('sample-parent', initial.session_id, initial.run_id),
      waitTerminal: exact
        ? (_, signal) =>
            f.client.waitForCommand(
              {
                context_id: 'sample-context',
                parent_chat_id: 'sample-parent',
                run_id: initial.run_id,
              },
              { signal }
            )
        : undefined,
      cancel: async () => {},
      guard: () => {},
      schedule: (callback, ms) => {
        const timer = setTimeout(callback, ms)
        return () => clearTimeout(timer)
      },
    })
    expect(finished).toMatchObject({ state: 'exited', exit_code: 0 })
    expect(f.request.mock.calls.map(([method]) => method)).toEqual([
      'node.describe',
      'command.context.v1.enable',
      ...(exact ? [] : ['project.list']),
      'command.context.v1.create',
      'command.context.v1.prepare',
      'stream.subscribe',
      'command.context.v1.status',
    ])
  } finally {
    f.store.close()
  }
})

it('creates/reuses a durable context and prepares exactly one Ask card without executing', async () => {
  const f = fixture()
  try {
    const params = {
      worktree_id: 'sample-tree',
      command: 'node --version',
      session_id: 'sample-provider-session',
    }
    await f.controller.command(
      'sample-parent',
      params,
      'sample-operation',
      undefined,
      'ask',
      'Check the runtime.'
    )
    await f.controller.command(
      'sample-parent',
      params,
      'sample-operation',
      undefined,
      'ask',
      'Check the runtime.'
    )
    const cards = await f.controller.cards('sample-parent')
    expect(cards).toHaveLength(1)
    expect(cards[0].prompts).toHaveLength(1)
    expect(
      f.request.mock.calls.filter(([method]) => method === 'command.context.v1.prepare')[0][1]
    ).not.toHaveProperty('session_id')
    expect(f.request.mock.calls.filter(([m]) => m === 'command.context.v1.create')).toHaveLength(1)
    expect(f.request.mock.calls.filter(([m]) => m === 'command.context.v1.prepare')).toHaveLength(1)
    expect(
      f.request.mock.calls.some(
        ([m]) => m === 'command.context.v1.execute' || m === 'session.create'
      )
    ).toBe(false)
    await f.controller.answer('sample-parent', cards[0].prompts[0], 'allow')
    await f.controller.answer('sample-parent', cards[0].prompts[0], 'allow')
    expect(f.request.mock.calls.filter(([m]) => m === 'command.context.v1.execute')).toHaveLength(1)
    await expect(
      f.controller.status('other-parent', 'sample-stream', 'sample-run')
    ).rejects.toThrow(/belong/)
  } finally {
    f.store.close()
  }
})

it('passes bypass explicitly and never creates an approval card', async () => {
  const f = fixture()
  try {
    await f.controller.command(
      'sample-parent',
      { worktree_id: 'sample-tree', command: 'node --version' },
      'sample-operation',
      undefined,
      'bypass',
      'Check the runtime.'
    )
    expect((await f.controller.cards('sample-parent'))[0].prompts).toEqual([])
    expect(
      f.request.mock.calls.find(([m]) => m === 'command.context.v1.prepare')?.[1].permission_mode
    ).toBe('bypass')
  } finally {
    f.store.close()
  }
})

it('names the required update before sending anything on an older node', async () => {
  const f = fixture(false)
  try {
    await expect(
      f.controller.command(
        'sample-parent',
        { worktree_id: 'sample-tree', command: 'pwd' },
        'sample-operation',
        undefined,
        'ask',
        'Check the folder.'
      )
    ).rejects.toThrow(/0.4.47/)
    expect(f.request.mock.calls.map(([m]) => m)).toEqual(['node.describe'])
  } finally {
    f.store.close()
  }
})
it('retains the node resource reason when preparation fails, without executing', async () => {
  const f = fixture()
  const original = f.request.getMockImplementation()!
  f.request.mockImplementation(async (method, params) => {
    if (method === 'command.context.v1.prepare')
      throw new ChannelError('not_found', 'The command worktree no longer exists.', {
        resource: 'worktree',
      })
    return original(method, params)
  })
  try {
    await expect(
      f.controller.command(
        'sample-parent',
        { worktree_id: 'sample-tree', command: 'pwd' },
        'sample-operation',
        undefined,
        'ask',
        'Check the folder.'
      )
    ).rejects.toThrow(/worktree no longer exists/)
    expect(f.request.mock.calls.some(([m]) => m === 'command.context.v1.execute')).toBe(false)
    const cards = await f.controller.cards('sample-parent')
    expect(cards[0].run.state).toBe('failed')
    expect(cards[0].prompts).toHaveLength(0)
    expect(cards[0].run.reason).toContain('worktree no longer exists')
    expect(cards[0].justification).toBe('Check the folder.')
    expect((await f.controller.cards('sample-parent'))[0].run.state).toBe('failed')
    expect(f.request.mock.calls.some(([m]) => m === 'command.context.v1.execute')).toBe(false)
  } finally {
    f.store.close()
  }
})

it('retains preparation identity across a lost reply and a controller restart', async () => {
  const f = fixture()
  const original = f.request.getMockImplementation()!
  let lost = true
  f.request.mockImplementation(async (method, params) => {
    if (method === 'command.context.v1.prepare' && lost) {
      lost = false
      throw new ChannelError('outcome_unknown')
    }
    return original(method, params)
  })
  try {
    const args = { worktree_id: 'sample-tree', command: 'node --version' }
    await expect(
      f.controller.command(
        'sample-parent',
        args,
        'sample-operation',
        undefined,
        'ask',
        'Check the runtime.'
      )
    ).rejects.toThrow(/outcome_unknown/)
    expect((await f.controller.cards('sample-parent'))[0].run.state).toBe('outcome_unknown')
    const restored = new NodeManagerController(f.client, f.store)
    await restored.command(
      'sample-parent',
      args,
      'sample-operation',
      undefined,
      'ask',
      'Check the runtime.'
    )
    expect((await restored.cards('sample-parent'))[0].prompts).toHaveLength(1)
    expect(f.request.mock.calls.filter(([m]) => m === 'command.context.v1.create')).toHaveLength(1)
    await expect(
      restored.command(
        'sample-parent',
        args,
        'sample-operation',
        undefined,
        'bypass',
        'Check the runtime.'
      )
    ).rejects.toThrow(/idempotency_mismatch/)
  } finally {
    f.store.close()
  }
})

it('requires fresh local permission for an owner decision and routes cancel through the context', async () => {
  const f = fixture()
  try {
    await f.controller.command(
      'sample-parent',
      { worktree_id: 'sample-tree', command: 'node --version' },
      'sample-operation',
      undefined,
      'ask',
      'Check the runtime.'
    )
    const prompt = (await f.controller.cards('sample-parent'))[0].prompts[0]
    f.controller.canApprove = async () => false
    await expect(f.controller.answer('sample-parent', prompt, 'allow')).rejects.toThrow(
      /permissions changed/i
    )
    f.controller.canApprove = async () => () => {
      throw new Error('Sample scope revoked before enqueue')
    }
    await expect(f.controller.answer('sample-parent', prompt, 'allow')).rejects.toThrow(
      /revoked before enqueue/
    )
    expect(f.request.mock.calls.some(([m]) => m === 'command.context.v1.execute')).toBe(false)
    const original = f.request.getMockImplementation()!
    f.request.mockImplementation(async (method, params) =>
      method === 'command.context.v1.cancel'
        ? { ...f.run, state: 'cancelled', approval: null }
        : original(method, params)
    )
    await f.controller.mutate(
      'sample-parent',
      'command.v1.cancel',
      { session_id: 'sample-stream', run_id: 'sample-run' },
      'sample-cancel'
    )
    expect(f.request.mock.calls.some(([m]) => m === 'command.context.v1.cancel')).toBe(true)
    expect(f.request.mock.calls.some(([m]) => m === 'command.v1.cancel')).toBe(false)
  } finally {
    f.store.close()
  }
})

it.each(['command', 'integration'] as const)(
  'cancels a running %s past a slow entry and keeps the reason of a refusal',
  async (kind) => {
    const f = fixture(true, kind)
    const original = f.request.getMockImplementation()!
    let refused = true
    f.request.mockImplementation(async (method, params, operation) => {
      if (method === 'workspace.remove') return new Promise<never>(() => {})
      if (method !== `${kind}.context.v1.cancel`) return original(method, params, operation)
      if (refused) throw new ChannelError('resource_busy', 'The sample command is still starting.')
      return { ...f.run, state: 'cancelled', approval: null }
    })
    const cancel = (operation: string) =>
      f.controller.mutate(
        'sample-parent',
        'command.v1.cancel',
        { session_id: 'sample-stream', run_id: 'sample-run' },
        operation
      )
    try {
      await submitContext(f.controller, kind, 'sample-action')
      await f.store.transaction((s) => {
        s.outbox.push({
          operation_id: 'sample-slow',
          method: 'workspace.remove',
          params: { workspace_id: 'sample-workspace' },
        })
      })
      void f.client.flush()
      await expect(cancel('sample-refused')).rejects.toThrow(
        'The sample command is still starting.'
      )
      refused = false
      await expect(cancel('sample-cancel')).resolves.toMatchObject({ state: 'cancelled' })
      expect((await f.client.pending()).map((e) => e.operation_id)).toEqual(['sample-slow'])
    } finally {
      f.store.close()
    }
  }
)

it('records a background baseline before command preparation and suppresses the legacy wake', async () => {
  const f = fixture(true, 'command')
  const baseline = vi.fn(async () => {
    expect(f.request.mock.calls.some(([method]) => method === 'command.context.v1.prepare')).toBe(
      false
    )
  })
  try {
    await f.controller.command(
      'sample-parent',
      { ...contextTarget, command: 'pwd' },
      'sample-background',
      undefined,
      'ask',
      'Check the sample target.',
      undefined,
      baseline
    )
    expect(baseline).toHaveBeenCalledOnce()
    expect(
      await f.controller.backgroundReceipt('sample-parent', 'sample-background')
    ).toMatchObject({ context_id: 'sample-context' })
    expect(
      await f.controller.backgroundReceipt('other-parent', 'sample-background')
    ).toBeUndefined()
    expect(
      await f.store.read(
        (state) => state.managerOperations?.['sample-background']?.request?.background
      )
    ).toBe(true)
  } finally {
    f.store.close()
  }
})

it('reattaches a background receipt after an earlier baseline refusal', async () => {
  const f = fixture(true, 'command')
  const baseline = vi.fn(async () => {}).mockRejectedValueOnce(new Error('disconnected'))
  const run = () =>
    f.controller.command(
      'sample-parent',
      { ...contextTarget, command: 'pwd' },
      'retry-background',
      undefined,
      'ask',
      'Check the sample target.',
      undefined,
      baseline
    )
  try {
    await expect(run()).rejects.toThrow('disconnected')
    await run()
    expect(await f.controller.backgroundReceipt('sample-parent', 'retry-background')).toMatchObject(
      { context_id: 'sample-context' }
    )
  } finally {
    f.store.close()
  }
})
