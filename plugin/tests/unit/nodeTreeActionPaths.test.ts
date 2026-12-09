import { expect, it, vi } from 'vitest'
import { nodeTreeAction } from '@/node/nodeTreeActions'

const f = vi.hoisted(() => ({
  tabs: vi.fn(async () => {}),
  move: vi.fn(async () => {}),
  remove: vi.fn(async () => {}),
  directory: vi.fn(async () => ({
    content_id: 'b'.repeat(64),
    entries: [{ path: 'child.ts', kind: 'file', content_id: 'a'.repeat(64) }],
  })),
  confirm: vi.fn(async () => true),
  prompt: vi.fn<
    (options: { value?: string; validate?: (name: string) => string }) => Promise<string | null>
  >(async () => 'new-name.ts'),
  refresh: vi.fn(async () => {}),
  file: vi.fn(async () => ({ contentId: 'a'.repeat(64) })),
}))
vi.mock('@/node/NodeService', () => ({
  NodeService: {
    getInstance: () => ({
      connection: () => ({
        state: { value: 'connected' },
        client: {
          channel: { channel: { welcome: { methods: ['repository.v1.file.directory'] } } },
          nodePath: { fileDirectory: f.directory },
          repository: {
            editingStatus: async () => ({ enabled: true }),
            observe: async () => ({ revision: { kind: 'working', head: null } }),
            status: async () => ({ entries: [], cursor: null, incomplete: false, omissions: [] }),
          },
        },
      }),
    }),
  },
}))
vi.mock('@/node/NodePathService', () => ({
  NodePathService: {
    getInstance: () => ({
      model: () => ({
        port: { file: f.file },
        reloadTarget: f.refresh,
      }),
    }),
  },
}))

it.each(['move', 'delete'] as const)(
  'opens %s while the file read is pending and waits before writing',
  async (action) => {
    let release!: (value: { contentId: string }) => void
    f.file.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve
        })
    )
    f.prompt.mockClear()
    f.confirm.mockClear()
    f.move.mockClear()
    f.remove.mockClear()
    const task = nodeTreeAction(action, {
      target: {
        nodeId: 'sample-node',
        registrationId: 'sample-registration',
        projectId: 'sample-project',
        kind: 'worktree',
        id: 'sample-worktree',
      },
      path: 'src/renamed.ts',
    })
    try {
      for (let i = 0; i < 20; i++) await Promise.resolve()
      expect(action === 'move' ? f.prompt : f.confirm).toHaveBeenCalled()
      expect(f.move).not.toHaveBeenCalled()
      expect(f.remove).not.toHaveBeenCalled()
    } finally {
      release({ contentId: 'a'.repeat(64) })
      await task
    }
  }
)

it('reports a failed identity read after approval and never performs a blind mutation', async () => {
  const error = new Error('Sample file is no longer available')
  f.file.mockRejectedValueOnce(error)
  f.remove.mockClear()
  await expect(
    nodeTreeAction('delete', {
      target: {
        nodeId: 'sample-node',
        registrationId: 'sample-registration',
        projectId: 'sample-project',
        kind: 'worktree',
        id: 'sample-worktree',
      },
      path: 'src/renamed.ts',
    })
  ).rejects.toBe(error)
  expect(f.remove).not.toHaveBeenCalled()
})

it('handles a failed identity read when the naming dialog is cancelled', async () => {
  f.file.mockRejectedValueOnce(new Error('Sample read failed'))
  f.prompt.mockResolvedValueOnce(null)
  f.move.mockClear()
  await nodeTreeAction('move', {
    target: {
      nodeId: 'sample-node',
      registrationId: 'sample-registration',
      projectId: 'sample-project',
      kind: 'worktree',
      id: 'sample-worktree',
    },
    path: 'src/renamed.ts',
  })
  expect(f.move).not.toHaveBeenCalled()
})
vi.mock('@/node/NodePathMutations', () => ({
  NodePathMutations: class {
    fileMove = f.move
    fileRemove = f.remove
  },
}))
vi.mock('@/components/obsidian/dialogs', () => ({
  promptDialog: f.prompt,
  confirmDialog: f.confirm,
}))
vi.mock('@/stores/GlobalStore', () => ({
  GlobalStore: { getInstance: () => ({ app: { workspace: {} } }) },
}))
vi.mock('@/node/nodePathNavigation', () => ({
  openNodePathTab: vi.fn(),
  updateNodeFileTabs: f.tabs,
}))

it('renames within the current folder while Move accepts a full relative destination', async () => {
  const target = {
    nodeId: 'sample-node',
    registrationId: 'sample-registration',
    projectId: 'sample-project',
    kind: 'worktree' as const,
    id: 'sample-worktree',
  }
  await nodeTreeAction('rename', { target, path: 'src/old-name.ts' })
  expect(f.prompt).toHaveBeenLastCalledWith(expect.objectContaining({ value: 'old-name.ts' }))
  expect(f.prompt).toHaveBeenLastCalledWith(expect.objectContaining({ submitText: 'Rename' }))
  const validate = f.prompt.mock.lastCall?.[0].validate
  expect(() => validate?.('nested/new-name.ts')).toThrow('Enter a file name without folders.')
  expect(() => validate?.('')).toThrow('Enter a file name without folders.')
  expect(validate?.('new-name.ts')).toBe('new-name.ts')
  expect(f.move).toHaveBeenLastCalledWith(
    target,
    'src/old-name.ts',
    'src/new-name.ts',
    'a'.repeat(64)
  )
  expect(f.tabs).toHaveBeenLastCalledWith(
    expect.anything(),
    target,
    'src/old-name.ts',
    'src/new-name.ts'
  )
  f.prompt.mockResolvedValueOnce('other/moved.ts')
  await nodeTreeAction('move', { target, path: 'src/old-name.ts' })
  expect(f.move).toHaveBeenLastCalledWith(
    target,
    'src/old-name.ts',
    'other/moved.ts',
    'a'.repeat(64)
  )
})

it('previews the complete directory manifest before move or delete, and cancellation writes nothing', async () => {
  const target = {
    nodeId: 'sample-node',
    registrationId: 'sample-registration',
    projectId: 'sample-project',
    kind: 'worktree' as const,
    id: 'sample-worktree',
  }
  f.move.mockClear()
  f.tabs.mockClear()
  f.confirm.mockResolvedValueOnce(false)
  await nodeTreeAction('rename', { target, path: 'src/old-folder', directory: true })
  expect(f.directory).toHaveBeenCalledWith({ worktree_id: target.id, path: 'src/old-folder' })
  expect(f.confirm).toHaveBeenLastCalledWith(
    expect.objectContaining({
      message: expect.stringContaining('1 file'),
      details: expect.objectContaining({
        items: expect.arrayContaining([expect.objectContaining({ path: 'child.ts' })]),
      }),
    })
  )
  expect(f.move).not.toHaveBeenCalled()
  expect(f.tabs).not.toHaveBeenCalled()
  await nodeTreeAction('delete', { target, path: 'src/old-folder', directory: true })
  expect(f.remove).toHaveBeenLastCalledWith(target, 'src/old-folder', 'b'.repeat(64), true)
  expect(f.tabs).toHaveBeenLastCalledWith(expect.anything(), target, 'src/old-folder')
  await nodeTreeAction('move', { target, path: 'src/old-folder', directory: true })
  expect(f.move).toHaveBeenLastCalledWith(
    target,
    'src/old-folder',
    'new-name.ts',
    'b'.repeat(64),
    true
  )
})
