import { ChannelError } from '@abele/channel-protocol'
import { catalogs as testCatalogs } from '@/i18n/catalogs'
import { initializeLocale } from '@/i18n'
import { presentUiField } from '@/i18n/streamBErrors'
import type { NodeClientState } from '@/node/NodeClientStore'
import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { NodeClient, MemoryClientStore } from '@abele/node-client'
import { NodeChatPresenter } from '@/node/NodeChatPresenter'
import { validateParams } from '@abele/node-protocol'
import type { NodeConnection } from '@/node/NodeService'
import type { NodeFilesModel } from '@/node/NodeFilesModel'
import { deferred } from '../helpers/deferred'
import { nodeErrorState } from '@/node/errorState'
const shown = {
  nodeId: 'sample-node',
  registrationId: 'sample-registration',
  projectId: 'sample-project',
  kind: 'worktree' as const,
  id: 'tree-one',
}
const reference = {
  kind: 'node-session' as const,
  nodeId: 'sample-node',
  registrationId: 'sample-registration',
  sessionId: 'sample-session',
  title: 'Sample session',
}
afterEach(() => vi.restoreAllMocks())
it('explains an accepted input whose provider exits before confirming delivery without replaying it', async () => {
  const { presenter, store, client } = await setup()
  const flush = vi.spyOn(client, 'flush').mockResolvedValue(undefined)
  await store.transaction((s) => {
    s.events[reference.sessionId] = [
      ['input.accepted', { input_id: 'sample-input', text: 'Sample next question' }],
      ['input.dispatching', { input_id: 'sample-input' }],
      ['input.delivery_unknown', { input_id: 'sample-input' }],
      ['session.process', { run_id: 'sample-run', state: 'exited', reason: 'process_exited' }],
    ].map(([type, data], index) => ({
      kind: 'event' as const,
      node_id: reference.nodeId,
      stream_id: reference.sessionId,
      seq: index + 1,
      type: type as string,
      data,
      actor: { kind: 'node' as const },
      at: new Date(index * 1000).toISOString(),
    }))
  })
  try {
    await presenter.refresh()
    expect(presenter.projection.value.state).toBe('needs-attention')
    expect(presenter.error.value).toContain('unknown')
    expect(nodeErrorState(presenter.error.value)).toMatchObject({ action: 'refresh' })
    expect(presenter.messages.value.find((m) => m.role === 'user')?.content).toBe(
      'Sample next question'
    )
    expect(await store.transaction((s) => s.outbox)).toEqual([])
    expect(flush).not.toHaveBeenCalled()
    await store.transaction((s) => {
      const events = s.events[reference.sessionId]
      events.push({ ...events[2], seq: 5, type: 'input.completed' })
    })
    await presenter.refresh()
    expect(presenter.error.value).toBe('')
  } finally {
    presenter.destroy()
  }
})
async function setup() {
  const store = new MemoryClientStore()
  await store.transaction((s) => {
    s.node_id = reference.nodeId
  })
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:7777/channel', profile: 'local-token-v1', token: 'sample-token' },
    store
  )
  vi.spyOn(client, 'subscribe').mockResolvedValue(undefined)
  const connection = { client, state: ref('offline') } as unknown as NodeConnection
  const presenter = new NodeChatPresenter(reference, connection)
  return { client, store, presenter, connection }
}
it('retains an offline turn as a local draft without any outbox admission', async () => {
  const { presenter, store } = await setup()
  await presenter.send('Sample offline turn')
  expect(await store.transaction((s) => s.outbox)).toEqual([])
  expect(presenter.draft.value.text).toBe('Sample offline turn')
  presenter.destroy()
})
it('reads the real daemon description and carries its binding into a submitted turn', async () => {
  const { presenter, client, store, connection } = await setup()
  connection.state.value = 'connected'
  vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  presenter.nodeDescription.value = { node_version: '0.4.18' }
  const binding = {
    project_id: shown.projectId,
    target: { kind: 'worktree' as const, worktree_id: shown.id },
    incarnation: 'sample-binding',
  }
  const read = vi.spyOn(client.nodePath, 'sessionWorktreeGet').mockResolvedValue(binding)
  vi.spyOn(client, 'flush').mockResolvedValue(undefined)
  try {
    await presenter.refreshBinding()
    expect(read).toHaveBeenCalledWith({
      session_id: reference.sessionId,
      include_incarnation: true,
    })
    expect(presenter.binding.value).toEqual(binding)
    await presenter.send('Sample guarded turn')
    const outbox = await store.transaction((s) => s.outbox)
    expect(outbox).toHaveLength(1)
    expect(outbox[0].params).toHaveProperty('expected_target', {
      target: binding.target,
      incarnation: binding.incarnation,
    })
  } finally {
    presenter.destroy()
  }
})
it('rejects a turn when the node session has moved away from the displayed worktree', async () => {
  const { presenter, client, store, connection } = await setup()
  connection.state.value = 'connected'
  vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  vi.spyOn(client.nodePath, 'sessionWorktreeGet').mockResolvedValue({
    project_id: shown.projectId,
    target: { kind: 'worktree', worktree_id: 'tree-two' },
  })
  await presenter.send('Sample bound turn', undefined, shown)
  expect(await store.transaction((s) => s.outbox)).toEqual([])
  expect(presenter.draft.value.text).toBe('Sample bound turn')
  expect(presenter.error.value).toContain('worktree')
  presenter.destroy()
})
it('carries the displayed target and incarnation as an atomic node-side turn precondition', () => {
  expect(
    validateParams('session.send', {
      session_id: reference.sessionId,
      text: 'Sample atomic turn',
      observed_seq: 3,
      expected_target: {
        target: { kind: 'worktree', worktree_id: shown.id },
        incarnation: 'sample-incarnation',
      },
    })
  ).toHaveProperty('expected_target', {
    target: { kind: 'worktree', worktree_id: shown.id },
    incarnation: 'sample-incarnation',
  })
})
it('rejects a disconnect that occurs while preparing a connected turn', async () => {
  const { presenter, client, store, connection } = await setup()
  connection.state.value = 'connected'
  vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  vi.spyOn(client, 'cursor').mockImplementation(async () => {
    connection.state.value = 'offline'
    return 3
  })
  await presenter.send('Sample racing turn')
  expect(await store.transaction((s) => s.outbox)).toEqual([])
  expect(presenter.draft.value.text).toBe('Sample racing turn')
  presenter.destroy()
})

it.each(['preparation', 'store lock'])(
  'recovers a connection lost during %s before durable admission',
  async (phase) => {
    const { presenter, client, store, connection } = await setup()
    connection.state.value = 'connected'
    const connected = vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
    const recovery = deferred<boolean>()
    connection.waitUntilConnected = vi.fn(() => recovery.promise)
    const flush = vi.spyOn(client, 'flush').mockResolvedValue(undefined)
    vi.spyOn(client, 'operationResult').mockResolvedValue(undefined)
    vi.spyOn(client, 'cursor').mockImplementation(async () => {
      // The transport can close while asynchronous send preparation is pending.
      if (phase === 'preparation') connected.mockReturnValue(false)
      else {
        const transaction = store.transaction.bind(store)
        vi.spyOn(store, 'transaction').mockImplementationOnce((work) =>
          transaction((s) => {
            connected.mockReturnValue(false)
            return work(s)
          })
        )
      }
      return 3
    })
    try {
      const sending = presenter.send('Sample first turn')
      await vi.waitFor(() => expect(connection.waitUntilConnected).toHaveBeenCalledOnce())
      expect(await store.transaction((s) => s.outbox)).toEqual([])
      // Recovery must not hold the store lock needed by connect().
      await store.transaction((s) => {
        s.cursors[reference.sessionId] = 4
      })
      connected.mockReturnValue(true)
      recovery.resolve(true)
      await sending
      const outbox = await store.transaction((s) => s.outbox)
      expect(outbox).toHaveLength(1)
      expect(outbox[0].params).toHaveProperty('observed_seq', 3)
      expect(flush).toHaveBeenCalledOnce()
      expect(presenter.draftNotice.value).toBe('')
      expect(presenter.draft.value.text).toBe('')
    } finally {
      recovery.resolve(false)
      presenter.destroy()
    }
  }
)

it('never retries admission after a durable send loses its transport', async () => {
  const { presenter, client, store, connection } = await setup()
  connection.state.value = 'connected'
  const connected = vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  connection.waitUntilConnected = vi.fn().mockResolvedValue(true)
  vi.spyOn(client, 'cursor').mockResolvedValue(0)
  const flush = vi.spyOn(client, 'flush').mockImplementation(async () => {
    connected.mockReturnValue(false)
    throw new Error('Sample transport closed after admission')
  })
  try {
    await presenter.send('Sample durable turn')
    const admitted = await store.transaction((s) => s.outbox)
    expect(admitted).toHaveLength(1)
    connected.mockReturnValue(true)
    await presenter.refresh()
    expect(await store.transaction((s) => s.outbox)).toEqual(admitted)
    expect(flush).toHaveBeenCalledOnce()
    expect(connection.waitUntilConnected).not.toHaveBeenCalled()
    expect(presenter.draft.value.text).toBe('')
  } finally {
    presenter.destroy()
  }
})

it('does not restore an admitted draft when the chat closes while confirmation is pending', async () => {
  const { presenter, client, store, connection } = await setup()
  connection.state.value = 'connected'
  vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  let release!: () => void
  const flushing = vi.spyOn(client, 'flush').mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
  )
  presenter.draft.value.text = 'Sample admitted turn'
  const sending = presenter.send('Sample admitted turn')
  await vi.waitFor(() => expect(flushing).toHaveBeenCalledOnce())
  presenter.destroy()
  const reopened = new NodeChatPresenter(reference, connection)
  await reopened.refresh()
  expect(reopened.draft.value.text).toBe('')
  release()
  await sending
  expect(await store.transaction((s) => s.outbox)).toHaveLength(1)
  reopened.destroy()
})

it('persists a refused turn even if its composer closes before the receipt arrives', async () => {
  const { presenter, client, connection } = await setup()
  connection.state.value = 'connected'
  vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  let release!: () => void
  const flushing = vi.spyOn(client, 'flush').mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
  )
  vi.spyOn(client, 'operationResult').mockResolvedValue({ error: 'not_found' })
  presenter.draft.value.text = 'Sample refused turn'
  const sending = presenter.send('Sample refused turn')
  await vi.waitFor(() => expect(flushing).toHaveBeenCalledOnce())
  presenter.destroy()
  release()
  await sending
  const reopened = new NodeChatPresenter(reference, connection)
  await reopened.refresh()
  expect(reopened.draft.value.text).toBe('Sample refused turn')
  reopened.destroy()
})

it('keeps the composer draft when the node returns a typed target refusal', async () => {
  const { presenter, client, connection } = await setup()
  connection.state.value = 'connected'
  vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  vi.spyOn(client, 'flush').mockResolvedValue(undefined)
  vi.spyOn(client, 'operationResult').mockResolvedValue({
    result: { code: 'target_changed', current_target: null },
  })
  presenter.draft.value.text = 'Sample target-bound draft'
  try {
    await presenter.send('Sample target-bound draft')
    expect(presenter.draft.value.text).toBe('Sample target-bound draft')
    expect(presenter.draftNotice.value).toContain('Nothing was sent')
  } finally {
    presenter.destroy()
  }
})
it.each([true, false])(
  'pins the displayed incarnation only on supported nodes (supported: %s)',
  async (supported) => {
    const { presenter, client, store, connection } = await setup()
    connection.state.value = 'connected'
    vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
    presenter.nodeDescription.value = { version: supported ? '0.4.2' : '0.4.1' }
    const read = vi.spyOn(client.nodePath, 'sessionWorktreeGet').mockResolvedValue({
      project_id: shown.projectId,
      target: { kind: 'worktree', worktree_id: shown.id },
    })
    vi.spyOn(client, 'flush').mockResolvedValue(undefined)
    await presenter.send('Sample pinned draft', undefined, {
      ...shown,
      incarnation: 'sample-old-binding',
    })
    const request = await store.transaction((s) => s.outbox[0]?.params)
    if (supported) {
      expect(request).toHaveProperty('expected_target', {
        target: { kind: 'worktree', worktree_id: shown.id },
        incarnation: 'sample-old-binding',
      })
      expect(read).not.toHaveBeenCalled()
    } else {
      expect(request).not.toHaveProperty('expected_target')
      expect(read).toHaveBeenCalledWith({ session_id: reference.sessionId })
    }
    presenter.destroy()
  }
)
it('refreshes the real binding on refusal but never automatically resends the retained draft', async () => {
  const { presenter, client, connection } = await setup()
  connection.state.value = 'connected'
  vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  presenter.nodeDescription.value = { version: '0.4.2' }
  const actual = {
    project_id: shown.projectId,
    target: { kind: 'worktree' as const, worktree_id: 'tree-two' },
    incarnation: 'sample-new-binding',
  }
  const read = vi.spyOn(client.nodePath, 'sessionWorktreeGet').mockResolvedValue(actual)
  const flush = vi.spyOn(client, 'flush').mockResolvedValue(undefined)
  vi.spyOn(client, 'operationResult').mockResolvedValue({
    result: {
      code: 'target_changed',
      current_target: { target: actual.target, incarnation: actual.incarnation },
    },
  })
  await presenter.send('Sample pinned draft', undefined, {
    ...shown,
    incarnation: 'sample-old-binding',
  })
  expect(presenter.binding.value).toEqual(actual)
  expect(read).toHaveBeenCalledWith({ session_id: reference.sessionId, include_incarnation: true })
  expect(presenter.draft.value.text).toBe('Sample pinned draft')
  expect(presenter.draftNotice.value).toContain('chat moved')
  await presenter.refresh()
  expect(flush).toHaveBeenCalledOnce()
  presenter.destroy()
})
it('waits for an in-flight description without replacing the target captured at the Send click', async () => {
  const { presenter, client, store, connection } = await setup()
  const description = deferred<unknown>()
  const describe = vi.spyOn(client, 'describe').mockImplementation(() => description.promise)
  connection.connect = vi.fn(async () => {})
  vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  vi.spyOn(client, 'flush').mockResolvedValue(undefined)
  vi.spyOn(client.nodePath, 'sessionWorktreeGet').mockResolvedValue({
    project_id: shown.projectId,
    target: { kind: 'worktree', worktree_id: shown.id },
    incarnation: 'sample-new-binding',
  })
  const loading = presenter.load()
  connection.state.value = 'connected'
  const sending = presenter.send('Sample loading draft', undefined, {
    ...shown,
    incarnation: 'sample-click-binding',
  })
  try {
    await vi.waitFor(() => expect(describe).toHaveBeenCalled())
    expect(await store.transaction((s) => s.outbox)).toEqual([])
  } finally {
    description.resolve({ version: '0.4.2' })
    await Promise.all([loading, sending])
  }
  expect(presenter.error.value).toBe('')
  expect(await store.transaction((s) => s.outbox[0]?.params)).toHaveProperty(
    'expected_target.incarnation',
    'sample-click-binding'
  )
  presenter.destroy()
})
it('keeps retained review comments pinned but opens a fresh review binding after they are removed', async () => {
  const { presenter } = await setup()
  presenter.nodeDescription.value = { version: '0.4.2' }
  presenter.projection.value.session = {
    session_id: reference.sessionId,
    title: 'Sample chat',
    provider: 'fake',
    created_at: '2025-01-01T00:00:00Z',
    workspace_id: 'sample-workspace',
  }
  presenter.binding.value = {
    project_id: 'sample-project',
    target: { kind: 'workspace', workspace_id: 'sample-workspace' },
    incarnation: 'sample-first-binding',
  }
  const opened = vi.fn((_model: NodeFilesModel) => {})
  presenter.setFilesOpener(opened)
  presenter.openFiles()
  const first = opened.mock.calls[0][0]
  await first.addComment(
    {
      diffId: 'sample-diff',
      path: 'sample.txt',
      span: { side: 'R', start: 1, end: 1 },
      context: 'Sample line',
    },
    'Sample retained comment'
  )
  presenter.binding.value = { ...presenter.binding.value, incarnation: 'sample-later-binding' }
  presenter.openFiles()
  expect(opened.mock.calls[1][0] === first).toBe(true)
  first.removeComment(0)
  presenter.openFiles()
  expect(opened.mock.calls[2][0] === first).toBe(false)
  presenter.destroy()
})
it('keeps newer composer edits when an earlier turn is admitted', async () => {
  const { presenter, client, connection } = await setup()
  connection.state.value = 'connected'
  vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  let release!: () => void
  const flushing = vi.spyOn(client, 'flush').mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
  )
  vi.spyOn(client, 'operationResult').mockResolvedValue({ result: {} })
  presenter.draft.value.text = 'Sample first turn'
  const sending = presenter.send('Sample first turn')
  await vi.waitFor(() => expect(flushing).toHaveBeenCalledOnce())
  presenter.draft.value.text = 'Sample next draft'
  release()
  await sending
  presenter.destroy()
  const reopened = new NodeChatPresenter(reference, connection)
  await reopened.refresh()
  expect(reopened.draft.value.text).toBe('Sample next draft')
  reopened.destroy()
})

it('keeps the saved offline notice independent of the interface language', async () => {
  const { presenter, store } = await setup()
  initializeLocale('ru', testCatalogs['ru' as keyof typeof testCatalogs])
  try {
    await presenter.send('Sample retained draft')
    const original = 'Draft not sent because the node is offline. Send again when connected.'
    expect(presenter.draftNotice.value).toBe(original)
    expect(presentUiField(presenter.draftNotice, 'value')).not.toBe(original)
    await (presenter as unknown as { draftWrite: Promise<void> }).draftWrite
    expect(
      await store.transaction((s) => (s as NodeClientState).chatDrafts?.[reference.sessionId])
    ).toEqual({ text: 'Sample retained draft', notice: original })
  } finally {
    presenter.destroy()
    initializeLocale('en', testCatalogs['en' as keyof typeof testCatalogs])
  }
})

it('resolves the initial binding before admitting the first turn', async () => {
  const { presenter, client, store, connection } = await setup()
  connection.state.value = 'connected'
  vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  presenter.nodeDescription.value = { node_version: '0.4.18' }
  const binding = {
    project_id: shown.projectId,
    target: { kind: 'worktree' as const, worktree_id: shown.id },
    incarnation: 'sample-initial-binding',
  }
  vi.spyOn(client.nodePath, 'sessionWorktreeGet').mockResolvedValue(binding)
  vi.spyOn(client, 'flush').mockResolvedValue(undefined)
  try {
    await presenter.send('Sample initial turn')
    expect(presenter.error.value).toBe('')
    const outbox = await store.transaction((s) => s.outbox)
    expect(outbox).toHaveLength(1)
    expect(outbox[0].params).toHaveProperty('expected_target', {
      target: binding.target,
      incarnation: binding.incarnation,
    })
  } finally {
    presenter.destroy()
  }
})

it.each([false, true])('waits longer only for authenticated admission (%s)', async (admitting) => {
  const { presenter, client, connection } = await setup()
  connection.state.value = 'connecting'
  const connected = vi.spyOn(client, 'connected', 'get').mockReturnValue(false)
  Object.defineProperty(connection, 'admissionInProgress', { get: () => admitting })
  const budgets: number[] = []
  connection.waitUntilConnected = vi.fn(async (_signal, timeout) => {
    budgets.push(timeout ?? 0)
    if (budgets.length === 1) return false
    connected.mockReturnValue(true)
    connection.state.value = 'connected'
    return true
  })
  vi.spyOn(client, 'flush').mockResolvedValue(undefined)
  try {
    await presenter.send('Sample reconnect turn')
    expect(budgets[0]).toBeLessThanOrEqual(2500)
    expect(budgets).toHaveLength(admitting ? 2 : 1)
    expect(presenter.draft.value.text).toBe(admitting ? '' : 'Sample reconnect turn')
  } finally {
    presenter.destroy()
  }
})

it('admits a turn once when the first target lookup loses its reply on a live connection', async () => {
  const { presenter, client, store, connection } = await setup()
  connection.state.value = 'connected'
  vi.spyOn(client, 'connected', 'get').mockReturnValue(true)
  presenter.nodeDescription.value = { node_version: '0.4.18' }
  const binding = {
    project_id: shown.projectId,
    target: { kind: 'worktree' as const, worktree_id: shown.id },
    incarnation: 'sample-binding',
  }
  const read = vi
    .spyOn(client.nodePath, 'sessionWorktreeGet')
    .mockRejectedValueOnce(new ChannelError('outcome_unknown'))
    .mockResolvedValue(binding)
  const flush = vi.spyOn(client, 'flush').mockResolvedValue(undefined)
  try {
    await presenter.send('Sample turn after reconnect')
    expect(read).toHaveBeenCalledTimes(2)
    expect(await store.transaction((s) => s.outbox)).toHaveLength(1)
    expect(flush).toHaveBeenCalledTimes(1)
  } finally {
    presenter.destroy()
  }
})
