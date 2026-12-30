import { expect, it, vi } from 'vitest'
import { nodeFolderChoices } from '@/components/nodeFolderPicker'

it('skips registered-folder discovery for a node already granted whole-computer access', async () => {
  const connection = vi.fn(() => ({ client: { connected: false } }))
  const host = {
    nodes: () => [
      { id: 'sample-registration', node_id: 'sample-node', label: 'Sample node' },
      { id: 'other-registration', node_id: 'other-node', label: 'Other node' },
    ],
    connection,
  }
  await nodeFolderChoices(host as never, [{ kind: 'host', node_id: 'sample-node', access: 'run' }])
  expect(connection).toHaveBeenCalledExactlyOnceWith('other-registration')
})
it('lists every branch across pages, including a project with just one branch, at Read', async () => {
  const worktrees = vi.fn(
    async ({ project_id, cursor }: { project_id: string; cursor?: string }) => ({
      entries: [
        {
          worktree_id: cursor ? 'sample-second' : 'sample-first',
          branch: cursor ? 'feature/sample' : 'main',
          path_label: '/sample',
        },
      ],
      cursor: project_id === 'sample-many' && !cursor ? 'sample-next' : null,
    })
  )
  const host = {
    nodes: () => [{ id: 'sample-registration', label: 'Sample node' }],
    connection: () => ({
      client: {
        connected: true,
        listProjects: async () => [
          {
            project_id: 'sample-single',
            root_path: '/samples/single',
            repository_path: '/samples/single',
          },
          {
            project_id: 'sample-many',
            root_path: '/samples/many',
            repository_path: '/samples/many',
          },
        ],
        repository: { worktrees },
      },
    }),
  }
  const choices = await nodeFolderChoices(host as never)
  expect(choices.filter((c) => c.entry.kind === 'target')).toHaveLength(3)
  expect(choices.every((c) => c.entry.access === 'read')).toBe(true)
  expect(worktrees).toHaveBeenCalledWith({ project_id: 'sample-many', cursor: 'sample-next' })
})

it('offers a just-created worktree in a project beyond the first project page without reload', async () => {
  let created = false
  const host = {
    nodes: () => [{ id: 'sample-registration', label: 'Sample node' }],
    connection: () => ({
      client: {
        connected: true,
        listProjects: async (after?: string) =>
          after
            ? [
                {
                  project_id: 'sample-later',
                  root_path: '/samples/later',
                  repository_path: '/samples/later',
                },
              ]
            : Array.from({ length: 100 }, (_, i) => ({
                project_id: `sample-${i}`,
                root_path: `/samples/${i}`,
                repository_path: null,
              })),
        repository: {
          worktrees: async () => ({
            entries: created
              ? [
                  {
                    worktree_id: 'sample-created',
                    branch: 'work/sample',
                    path_label: '/samples/new',
                  },
                ]
              : [],
            cursor: null,
          }),
        },
      },
    }),
  }
  await nodeFolderChoices(host as never)
  created = true
  const choices = await nodeFolderChoices(host as never)
  expect(
    choices.some(
      (choice) =>
        choice.entry.kind === 'target' &&
        choice.entry.target.kind === 'worktree' &&
        choice.entry.target.worktree_id === 'sample-created'
    )
  ).toBe(true)
})

it.each(['stale_resource', 'repository_unavailable'])(
  'keeps healthy projects selectable when one project reports %s',
  async (code) => {
    const host = {
      nodes: () => [{ id: 'sample-registration', label: 'Sample node' }],
      connection: () => ({
        client: {
          connected: true,
          listProjects: async () =>
            ['missing', 'healthy'].map((id) => ({
              project_id: id,
              root_path: `/samples/${id}`,
              repository_path: `/samples/${id}`,
            })),
          repository: {
            worktrees: async ({ project_id }: { project_id: string }) => {
              if (project_id === 'missing') throw Object.assign(new Error(code), { code })
              return {
                entries: [{ worktree_id: 'healthy-tree', branch: 'main', path_label: '/healthy' }],
                cursor: null,
              }
            },
          },
        },
      }),
    }
    const choices = await nodeFolderChoices(host as never)
    expect(choices.some((c) => c.entry.kind === 'target' && c.branch === 'main')).toBe(true)
    expect(choices.some((c) => c.entry.project_id === 'missing')).toBe(false)
  }
)
