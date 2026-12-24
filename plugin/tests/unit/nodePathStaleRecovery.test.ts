import { expect, it, vi } from 'vitest'
import { ChannelError } from '@abele/channel-protocol'
import { MemoryClientStore, NodeClient } from '@abele/node-client'
import { NodePathMutations } from '@/node/NodePathMutations'
import {
  NodePathFileModel,
  NodePathModel,
  pathTargetKey,
  type NodePathPort,
  type PathTarget,
} from '@/node/NodePathModel'
import { NodePathClientPort } from '@/node/NodePathClientPort'
import { nodeErrorWords } from '@/node/errorWords'
import { NodeClientStore } from '@/node/NodeClientStore'
import { IDBFactory } from 'fake-indexeddb'
import { nodeRepositoryFixture, identity } from '../helpers/nodeRepositoryFixture'

const target = {
  nodeId: 'sample-node',
  registrationId: 'sample-registration',
  projectId: 'sample-project',
  kind: 'worktree' as const,
  id: 'sample-tree',
}
function fixture() {
  const stop = vi.fn()
  const port = {
    catalogue: vi.fn(async () => ({
      folders: [],
      targets: [target],
      sessions: [],
      capabilities: [],
    })),
    inspect: vi.fn(async (_target: unknown, _files?: boolean, _revision?: unknown) => ({
      entries: [],
      changes: [],
    })),
    watch: vi.fn(async () => stop),
    invalidate: vi.fn(),
    subscribe: vi.fn(async () => vi.fn()),
  }
  const model = new NodePathModel(
    target.nodeId,
    target.registrationId,
    port as unknown as NodePathPort,
    new Map()
  )
  model.targets.value = [target]
  return { model, port, stop }
}
it('retires a definitive stale mkdir intent but preserves unknown operations and original params', async () => {
  const mkdir = vi
    .fn()
    .mockRejectedValueOnce(new ChannelError('stale_resource'))
    .mockResolvedValueOnce({ path: '/sample/new' })
  const client = { store: new MemoryClientStore(), nodePath: { mkdir } }
  await expect(
    new NodePathMutations(client as never).mkdir('old-id', 'new', '/sample')
  ).rejects.toThrow('stale_resource')
  await new NodePathMutations(client as never).mkdir('fresh-id', 'new', '/sample')
  expect(mkdir.mock.calls[1][0].directory_id).toBe('fresh-id')
  expect(mkdir.mock.calls[1][1]).not.toBe(mkdir.mock.calls[0][1])
  mkdir
    .mockRejectedValueOnce(new ChannelError('outcome_unknown'))
    .mockResolvedValueOnce({ path: '/sample/other' })
  await expect(
    new NodePathMutations(client as never).mkdir('first-id', 'other', '/sample')
  ).rejects.toThrow('outcome_unknown')
  await new NodePathMutations(client as never).mkdir('second-id', 'other', '/sample')
  expect(mkdir.mock.calls[3]).toEqual(mkdir.mock.calls[2])
})
it('retains the created path after registration fails so reopening never repeats mkdir', async () => {
  const factory = new IDBFactory()
  const mkdir = vi.fn(async () => ({ path: '/sample/new' }))
  const register = vi
    .fn()
    .mockRejectedValueOnce(new ChannelError('disconnected'))
    .mockResolvedValueOnce({ project_id: 'sample-project' })
  const client = {
    store: new NodeClientStore('sample-created-intent', factory),
    nodePath: { mkdir, register },
  }
  const first = new NodePathMutations(client as never)
  await first.mkdir('old-id', 'new', '/sample')
  await expect(first.register('/sample/new')).rejects.toThrow('disconnected')
  client.store.close()
  const reopenedStore = new NodeClientStore('sample-created-intent', factory)
  const reopened = new NodePathMutations({ ...client, store: reopenedStore } as never)
  expect(await reopened.mkdir('fresh-id', 'new', '/sample')).toBe('/sample/new')
  await reopened.register('/sample/new')
  expect(mkdir).toHaveBeenCalledOnce()
  expect(register.mock.calls[1][1]).toBe(register.mock.calls[0][1])
  reopenedStore.close()
})
it('refreshes an inactive target once, discards observation and pagination, and restores its watch', async () => {
  const { model, port, stop } = fixture()
  await model.selectTarget(target)
  model.cursors.value = { [pathTargetKey(target)]: { '': 'old-cursor' } }
  port.inspect.mockRejectedValueOnce(new ChannelError('stale_resource'))
  await model.reloadTarget(target)
  expect(port.catalogue).toHaveBeenCalledOnce()
  expect(port.inspect).toHaveBeenCalledTimes(3)
  expect(port.inspect.mock.calls.at(-1)?.[2]).toBeUndefined()
  expect(model.cursors.value[pathTargetKey(target)]).toBeUndefined()
  expect(stop).toHaveBeenCalledOnce()
  expect(port.watch).toHaveBeenCalledTimes(2)
})
it('does not retry or transfer selection when the catalogue replaces the target ID', async () => {
  const { model, port } = fixture()
  await model.selectTarget(target)
  port.catalogue.mockResolvedValueOnce({
    folders: [],
    targets: [{ ...target, id: 'replacement-tree' }],
    sessions: [],
    capabilities: [],
  })
  port.inspect.mockRejectedValueOnce(new ChannelError('stale_resource'))
  await expect(model.reloadTarget(target)).rejects.toThrow('stale_resource')
  expect(port.inspect).toHaveBeenCalledTimes(2)
  expect(model.current.value).toBeUndefined()
  expect(model.inspections.value[pathTargetKey(target)]).toBeUndefined()
  expect(model.selected.value).not.toBe('replacement-tree')
})
it('bounds recovery when the same target stays stale', async () => {
  const { model, port } = fixture()
  port.inspect.mockRejectedValue(new ChannelError('stale_resource'))
  await expect(model.reloadTarget(target)).rejects.toThrow('stale_resource')
  expect(port.inspect).toHaveBeenCalledTimes(2)
  expect(port.catalogue).toHaveBeenCalledOnce()
})
it('reconnects by dropping observations and watches before reading the confirmed target', async () => {
  const { model, port, stop } = fixture()
  await model.selectTarget(target)
  model.cursors.value = { [pathTargetKey(target)]: { '': 'old-page' } }
  await model.reconnected()
  expect(stop).toHaveBeenCalledOnce()
  expect(port.invalidate).toHaveBeenCalled()
  expect(port.watch).toHaveBeenCalledTimes(2)
  expect(model.cursors.value[pathTargetKey(target)]).toBeUndefined()
})
it('leaves stale session bindings unresolved without dropping the rest of the catalogue', async () => {
  const f = nodeRepositoryFixture()
  const session = {
    session_id: 'sample-chat',
    title: 'Sample chat',
    provider: 'fake',
    workspace_id: null,
    created_at: '2025-01-01T00:00:00Z',
  }
  const client = {
    ...f.client,
    describe: async () => ({
      capabilities: { capabilities: { node_path_execution: { status: 'supported' } } },
    }),
    listProjects: async () => [],
    listSessions: async (after?: string) => (after ? [] : [session]),
    nodePath: { sessionWorktreeGet: vi.fn().mockRejectedValue(new ChannelError('stale_resource')) },
    store: new MemoryClientStore(),
    subscribe: vi.fn(),
  }
  const port = new NodePathClientPort(client as never, {
    nodeId: identity.node,
    registrationId: identity.installation,
  })
  const catalogue = await port.catalogue()
  expect(catalogue.sessions).toHaveLength(1)
  expect(catalogue.sessions[0].target).toBeUndefined()
})
it('explains a stale resource as recoverable reselection', () => {
  expect(nodeErrorWords('stale_resource')).toContain('choose')
})
it('restarts stale pagination at a new observation rather than reusing the cursor', async () => {
  const { model, port } = fixture()
  const tree = vi.fn(
    async (_target: unknown, _path: string, _cursor?: string, _revision?: unknown) => ({
      entries: [],
      cursor: 'next-page' as string | null,
      revision: { kind: 'commit' as const, commit: 'a'.repeat(40) },
    })
  )
  Object.assign(port, { tree })
  await model.selectTarget(target)
  tree.mockRejectedValueOnce(new ChannelError('stale_resource'))
  await model.loadMore()
  expect(port.catalogue).toHaveBeenCalledOnce()
  expect(tree.mock.calls.at(-1)?.slice(1)).toEqual(['', undefined, undefined])
})
it('gets a new observation once after stale_revision without refreshing bindings', async () => {
  const { model, port } = fixture()
  await model.selectTarget(target)
  port.inspect.mockRejectedValueOnce(new ChannelError('stale_revision'))
  await model.reloadTarget(target, false)
  expect(port.inspect).toHaveBeenCalledTimes(3)
  expect(port.inspect.mock.calls.at(-1)?.[2]).toBeUndefined()
  expect(port.catalogue).not.toHaveBeenCalled()
})
it('recovers a stale initial watch before treating selection as ready', async () => {
  const { model, port } = fixture()
  port.watch.mockRejectedValueOnce(new ChannelError('stale_resource'))
  await model.selectTarget(target)
  expect(port.catalogue).toHaveBeenCalledOnce()
  expect(port.watch).toHaveBeenCalledTimes(2)
  expect(model.current.value).toEqual(target)
})
it('stops the old watch when an ordinary catalogue refresh removes its target', async () => {
  const { model, port, stop } = fixture()
  await model.selectTarget(target)
  port.catalogue.mockResolvedValueOnce({ folders: [], targets: [], sessions: [], capabilities: [] })
  await model.refresh()
  expect(stop).toHaveBeenCalledOnce()
  expect(model.inspections.value[pathTargetKey(target)]).toBeUndefined()
  expect(model.error.value).not.toBe('')
})
it('does not publish an old tree page that finishes after reconnect invalidated it', async () => {
  const { model, port } = fixture()
  type Page = { entries: { name: string; path: string; kind: 'file' }[]; cursor: null }
  let finish!: (page: Page) => void
  const tree = vi.fn(async (): Promise<Page> => ({ entries: [], cursor: null }))
  tree.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  Object.assign(port, { tree })
  const selecting = model.selectTarget(target)
  for (let i = 0; i < 10 && !finish; i++) await Promise.resolve()
  const reconnecting = model.reconnected()
  finish({ entries: [{ name: 'old.txt', path: 'old.txt', kind: 'file' }], cursor: null })
  await selecting
  await reconnecting
  expect(model.entries.value).toEqual([])
  expect(tree).toHaveBeenCalledTimes(2)
})
it('requires reselection when a plain folder keeps its project but changes workspace identity', async () => {
  const { model, port } = fixture()
  const plain = { ...target, kind: 'workspace' as const, id: 'sample-workspace' }
  model.targets.value = [plain]
  await model.selectTarget(plain)
  port.catalogue.mockResolvedValueOnce({
    folders: [],
    targets: [{ ...plain, id: 'replacement-workspace' }],
    sessions: [],
    capabilities: [],
  } as never)
  await model.refresh()
  expect(model.current.value).toBeUndefined()
  expect(model.error.value).not.toBe('')
})
it('clears the stale notice after explicitly choosing the replacement target', async () => {
  const { model, port } = fixture()
  await model.selectTarget(target)
  const replacement = { ...target, id: 'replacement-tree' }
  port.catalogue.mockResolvedValueOnce({
    folders: [],
    targets: [replacement],
    sessions: [],
    capabilities: [],
  })
  await model.refresh()
  expect(model.error.value).not.toBe('')
  await model.select(replacement.id)
  expect(model.current.value).toEqual(replacement)
  expect(model.error.value).toBe('')
  expect(port.watch.mock.calls).toHaveLength(2)
})

const rootFolder = {
  id: target.projectId,
  name: 'Sample',
  path: '/sample/repository',
  git: true,
  copies: [
    { id: target.id, kind: 'project' as const, branch: 'trunk', path: 'repository', changed: 0 },
  ],
}
it('shows an unavailable registered folder without retrying stale reads or watches', async () => {
  const { model, port, stop } = fixture()
  model.folders.value = [rootFolder]
  await model.selectTarget(target)
  const unavailable = { ...target, kind: 'workspace' as const, id: 'sample-workspace' }
  port.catalogue.mockResolvedValue({
    folders: [{ ...rootFolder, missing: true, copies: [] }],
    targets: [unavailable],
    sessions: [],
    capabilities: [],
  } as never)
  await model.refresh()
  expect(model.currentFolder.value?.missing).toBe(true)
  expect(model.error.value).toBe('repository_unavailable')
  expect(model.entries.value).toEqual([])
  await model.select(unavailable.id)
  expect(model.error.value).toBe('repository_unavailable')
  expect(port.inspect).toHaveBeenCalledOnce()
  expect(port.watch).toHaveBeenCalledOnce()
  expect(stop).toHaveBeenCalledOnce()
  expect(nodeErrorWords(model.error.value)).not.toContain('choose')
  model.destroy()
})
it('selects an unavailable registered folder without a workspace identity after reload', async () => {
  const { model, port } = fixture()
  port.catalogue.mockResolvedValue({
    folders: [{ ...rootFolder, missing: true, copies: [] }],
    targets: [],
    sessions: [],
    capabilities: [],
  } as never)
  await model.refresh()
  model.panelBranch.value = { state: { branch: 'previous-topic' } } as never
  await model.select(rootFolder.id)
  expect(model.current.value).toBeUndefined()
  expect(model.currentFolder.value?.id).toBe(rootFolder.id)
  expect(model.unavailable.value).toBe(true)
  expect(model.error.value).toBe('repository_unavailable')
  expect(model.panelBranch.value).toBeUndefined()
  expect(port.inspect).not.toHaveBeenCalled()
  expect(port.watch).not.toHaveBeenCalled()
  model.destroy()
})
it('retains the identity-change state while selecting a stale folder', async () => {
  const { model, port } = fixture()
  port.catalogue.mockResolvedValue({
    folders: [
      {
        ...rootFolder,
        missing: true,
        identityChanged: { path: rootFolder.path, trust: 'untrusted' },
        copies: [],
      },
    ],
    targets: [],
    sessions: [],
    capabilities: [],
  } as never)
  await model.refresh()
  await model.select(rootFolder.id)
  expect(model.unavailable.value).toBe(true)
  expect(model.error.value).toBe('folder_identity_changed')
  expect(nodeErrorWords(model.error.value)).toContain('folder on disk')
  model.destroy()
})
it('confirms a changed folder with a fresh registration intent', async () => {
  const register = vi.fn().mockResolvedValue({ project_id: 'new-project' })
  const client = { store: new MemoryClientStore(), nodePath: { register } }
  const project = await new NodePathMutations(client as never).confirmIdentity(
    '/sample/repository',
    'untrusted'
  )
  expect(project.project_id).toBe('new-project')
  expect(register).toHaveBeenCalledWith(
    {
      path: '/sample/repository',
      trust: 'untrusted',
      exact_root: true,
      confirm_identity_change: true,
    },
    expect.any(String)
  )
})
it('keeps recovery inside a parent repository pinned to the replaced subfolder', async () => {
  const path = '/sample/repo/subfolder'
  let replaced = false
  const register = vi.fn(
    async (params: { path: string; exact_root?: boolean; confirm_identity_change?: boolean }) => {
      if (replaced && !params.confirm_identity_change)
        throw new ChannelError('stale_resource', 'stale_resource', {
          reason: 'folder_identity_changed',
          path,
          recovery: 'confirm_re_registration',
        })
      return {
        project_id: replaced ? 'replacement-subfolder' : 'original-subfolder',
        root_path: params.exact_root ? params.path : '/sample/repo',
      }
    }
  )
  const mutations = new NodePathMutations({
    store: new MemoryClientStore(),
    nodePath: { register },
  } as never)
  expect((await mutations.register(path)).root_path).toBe(path)
  replaced = true
  await expect(mutations.register(path)).rejects.toMatchObject({
    details: { reason: 'folder_identity_changed' },
  })
  const recovered = await mutations.confirmIdentity(path, 'untrusted')
  expect(recovered.root_path).toBe(path)
  expect(register.mock.calls.at(-1)?.[0]).toMatchObject({
    path,
    exact_root: true,
    confirm_identity_change: true,
  })
})
it('retains node error details through a durable registration refusal', async () => {
  const store = new MemoryClientStore()
  await store.transaction((state) => {
    state.node_id = 'sample-node'
  })
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:7777/channel', profile: 'local-token-v1', token: 'sample-token' },
    store
  )
  Object.assign(client, {
    channel: {
      request: async () => {
        throw new ChannelError('stale_resource', 'stale_resource', {
          reason: 'folder_identity_changed',
          path: '/sample/repository',
          recovery: 'confirm_re_registration',
        })
      },
    },
  })
  await expect(
    client.nodePath.register({ path: '/sample/repository', trust: 'untrusted' })
  ).rejects.toMatchObject({
    code: 'stale_resource',
    details: { reason: 'folder_identity_changed', path: '/sample/repository' },
  })
})
it('keeps refusal details in the persisted node store', async () => {
  const store = new NodeClientStore('sample-folder-refusal', new IDBFactory())
  try {
    await store.transaction((state) => {
      state.results['sample-operation'] = {
        error: 'resource_busy',
        details: { reason: 'workspace_leased', holders: [{ session_id: 'sample-chat' }] },
      }
    })
    expect(await store.transaction((state) => state.results['sample-operation'])).toMatchObject({
      details: { reason: 'workspace_leased', holders: [{ session_id: 'sample-chat' }] },
    })
  } finally {
    store.close()
  }
})
it('rebinds a restored root selection to the unique current identity and reads it afresh', async () => {
  const { model, port } = fixture()
  model.folders.value = [rootFolder]
  await model.selectTarget(target)
  const snapshot = model.snapshot()
  const restored = new NodePathModel(target.nodeId, target.registrationId, port as never, new Map())
  restored.restoreSnapshot(snapshot)
  const replacement = { ...target, id: 'replacement-tree' }
  port.catalogue.mockResolvedValueOnce({
    folders: [{ ...rootFolder, copies: [{ ...rootFolder.copies[0], id: replacement.id }] }],
    targets: [replacement],
    sessions: [{ session: { session_id: 'sample-chat' }, target }],
    capabilities: [],
  } as never)
  await restored.refresh()
  expect(restored.current.value).toEqual(replacement)
  expect(restored.error.value).toBe('')
  expect(port.inspect.mock.calls.at(-1)?.[0]).toEqual(replacement)
  expect(restored.sessions.value[0].target).toEqual(target)
  expect(restored.inspections.value[pathTargetKey(target)]).toBeUndefined()
  model.destroy()
  restored.destroy()
})
it.each(['ambiguous', 'path', 'root', 'project', 'kind', 'missing'])(
  'requires explicit selection for a replacement with %s identity',
  async (difference) => {
    const { model, port } = fixture()
    model.folders.value = [rootFolder]
    await model.selectTarget(target)
    const replacement = { ...target, id: 'replacement-tree' }
    const folder = { ...rootFolder, copies: [{ ...rootFolder.copies[0], id: replacement.id }] }
    if (difference === 'path')
      folder.copies[0] = { ...folder.copies[0], kind: 'worktree' as never, path: '/sample/other' }
    if (difference === 'root') folder.path = '/sample/other'
    if (difference === 'project') {
      replacement.projectId = 'other-project'
      folder.id = replacement.projectId
    }
    if (difference === 'kind') folder.git = false
    if (difference === 'missing') folder.copies[0] = { ...folder.copies[0], missing: true } as never
    port.catalogue.mockResolvedValueOnce({
      folders: [folder],
      targets:
        difference === 'ambiguous'
          ? [replacement, { ...replacement, id: 'second-tree' }]
          : [replacement],
      sessions: [],
      capabilities: [],
    } as never)
    if (difference === 'ambiguous') folder.copies.push({ ...folder.copies[0], id: 'second-tree' })
    await model.refresh()
    expect(model.current.value).toBeUndefined()
    expect(model.error.value).not.toBe('')
    model.destroy()
  }
)

it.each(['refreshCurrent', 'reconnected', 'stale read', 'startup'])(
  'opens the matched root after %s without retaining a stale error',
  async (trigger) => {
    const { model, port } = fixture()
    model.folders.value = [rootFolder]
    await model.selectTarget(target)
    const replacement = { ...target, id: 'replacement-tree' }
    port.catalogue.mockResolvedValue({
      folders: [{ ...rootFolder, copies: [{ ...rootFolder.copies[0], id: replacement.id }] }],
      targets: [replacement],
      sessions: [],
      capabilities: [],
    } as never)
    if (trigger === 'stale read') {
      port.inspect.mockRejectedValueOnce(new ChannelError('stale_resource'))
      await model.reloadTarget(target)
    } else if (trigger === 'startup') await model.start()
    else await model[trigger as 'refreshCurrent' | 'reconnected']()
    expect(model.current.value).toEqual(replacement)
    expect(model.error.value).toBe('')
    expect(port.inspect.mock.calls.at(-1)?.[0]).toEqual(replacement)
    model.destroy()
  }
)

it.each(['plain folder', 'managed worktree'])(
  'persists enough metadata to rebind a %s without moving its chats',
  async (kind) => {
    const { model, port } = fixture()
    const plain = kind === 'plain folder'
    const selected: PathTarget = plain
      ? { ...target, kind: 'workspace' }
      : {
          ...target,
          location: { root: rootFolder.path, path: '/sample/worktrees/feature', kind: 'managed' },
        }
    const folder = plain
      ? { ...rootFolder, git: false, copies: [] }
      : {
          ...rootFolder,
          copies: [{ ...rootFolder.copies[0], kind: 'worktree' as const, path: 'feature' }],
        }
    model.targets.value = [selected]
    model.folders.value = [folder]
    await model.selectTarget(selected)
    const restored = new NodePathModel(
      target.nodeId,
      target.registrationId,
      port as never,
      new Map()
    )
    restored.restoreSnapshot(model.snapshot())
    const replacement = { ...selected, id: 'replacement-tree' }
    port.catalogue.mockResolvedValueOnce({
      folders: [
        { ...folder, copies: folder.copies.map((copy) => ({ ...copy, id: replacement.id })) },
      ],
      targets: [replacement],
      sessions: [],
      capabilities: [],
    } as never)
    await restored.refresh()
    expect(restored.current.value).toEqual(replacement)
    expect(restored.error.value).toBe('')
    model.destroy()
    restored.destroy()
  }
)

it('keeps a missing restored selection unresolved at startup instead of choosing another folder', async () => {
  const { model, port } = fixture()
  model.folders.value = [rootFolder]
  await model.selectTarget(target)
  port.catalogue.mockResolvedValueOnce({
    folders: [],
    targets: [{ ...target, id: 'unrelated-tree', projectId: 'other-project' }],
    sessions: [],
    capabilities: [],
  })
  await model.start()
  expect(model.current.value).toBeUndefined()
  expect(model.error.value).not.toBe('')
  expect(port.watch).toHaveBeenCalledOnce()
  model.destroy()
})

it.each(['different path', 'basename only', 'different registration', 'chat incarnation'])(
  'does not rebind a worktree with %s',
  async (difference) => {
    const { model, port } = fixture()
    const selected: PathTarget = {
      ...target,
      location: { root: rootFolder.path, path: '/sample/one/feature', kind: 'managed' },
      ...(difference === 'chat incarnation' ? { incarnation: 'sample-incarnation' } : {}),
    }
    if (difference === 'basename only') delete selected.location
    model.targets.value = [selected]
    const folder = {
      ...rootFolder,
      copies: [{ ...rootFolder.copies[0], kind: 'worktree' as const, path: 'feature' }],
    }
    model.folders.value = [folder]
    await model.selectTarget(selected)
    const replacement: PathTarget = {
      ...target,
      id: 'replacement-tree',
      location: {
        root: rootFolder.path,
        path: difference === 'different path' ? '/sample/two/feature' : '/sample/one/feature',
        kind: 'managed',
      },
      ...(difference === 'different registration' ? { registrationId: 'other-registration' } : {}),
    }
    port.catalogue.mockResolvedValueOnce({
      folders: [{ ...folder, copies: [{ ...folder.copies[0], id: replacement.id }] }],
      targets: [replacement],
      sessions: [],
      capabilities: [],
    } as never)
    await model.refresh()
    expect(model.current.value).toBeUndefined()
    expect(model.error.value).not.toBe('')
    model.destroy()
  }
)

it.each(['refresh', 'refreshCurrent', 'reconnected', 'stale read', 'startup'])(
  'falls back from a removed managed worktree to the same project root after %s',
  async (trigger) => {
    const { model, port, stop } = fixture()
    const feature: PathTarget = {
      ...target,
      id: 'sample-feature',
      location: { root: rootFolder.path, path: '/sample/worktrees/feature', kind: 'managed' },
    }
    model.targets.value = [target, feature]
    model.folders.value = [
      {
        ...rootFolder,
        copies: [
          ...rootFolder.copies,
          { id: feature.id, kind: 'worktree', branch: 'feature', path: 'feature', changed: 0 },
        ],
      },
    ]
    await model.selectTarget(feature)
    port.catalogue.mockResolvedValue({
      folders: [rootFolder],
      targets: [target],
      sessions: [],
      capabilities: [],
    } as never)
    if (trigger === 'stale read') {
      port.inspect.mockRejectedValueOnce(new ChannelError('stale_resource'))
      await model.reloadTarget(feature)
    } else if (trigger === 'startup') await model.start()
    else await model[trigger as 'refresh' | 'refreshCurrent' | 'reconnected']()
    expect(model.current.value).toEqual(target)
    expect(model.error.value).toBe('')
    expect(port.inspect.mock.calls.at(-1)?.[0]).toEqual(target)
    expect(stop).toHaveBeenCalled()
    model.destroy()
  }
)

it('falls back automatically when a catalogue retains the selected secondary checkout as missing', async () => {
  const { model, port, stop } = fixture()
  const root = { ...target, id: 'sample-root' }
  const secondary = { ...rootFolder.copies[0], kind: 'worktree' as const }
  const folder = { ...rootFolder, copies: [{ ...rootFolder.copies[0], id: root.id }, secondary] }
  model.targets.value = [root, target]
  model.folders.value = [folder]
  await model.selectTarget(target)
  port.catalogue.mockResolvedValueOnce({
    folders: [{ ...folder, copies: [folder.copies[0], { ...secondary, missing: true }] }],
    targets: [root, target],
    sessions: [],
    capabilities: [],
  } as never)
  await model.refresh()
  expect(model.current.value).toEqual(root)
  expect(model.error.value).toBe('')
  expect(stop).toHaveBeenCalledOnce()
  expect(port.inspect.mock.calls.at(-1)?.[0]).toEqual(root)
  model.destroy()
})
it('reads an open file again and watches it anew after a reconnect', async () => {
  const { model, port, stop } = fixture()
  const unlisted = { ...target, id: 'sample-unlisted-tree' }
  let text = 'before'
  const file = vi.fn(async (at: PathTarget, path: string) => ({
    target: at,
    path,
    text,
    contentId: text,
    revision: {
      kind: 'working' as const,
      observation_id: text,
      head: 'a'.repeat(40),
      observed_at: '2025-01-01T00:00:00.000Z',
    },
  }))
  Object.assign(port, { file })
  const tabs = [target, unlisted].map((at) => new NodePathFileModel(model, at))
  try {
    await model.selectTarget(target)
    for (const tab of tabs) await tab.open('sample.ts')
    expect(port.watch).toHaveBeenCalledTimes(2)
    file.mockClear()
    text = 'after'
    await model.reconnected()
    await vi.waitFor(() =>
      expect(tabs.map((tab) => tab.document.value?.text)).toEqual(['after', 'after'])
    )
    // One read and one new watch each, and the old watches are let go.
    expect(file).toHaveBeenCalledTimes(2)
    expect(port.watch).toHaveBeenCalledTimes(4)
    expect(stop).toHaveBeenCalledTimes(2)
  } finally {
    for (const tab of tabs) tab.destroy()
    model.destroy()
  }
})
