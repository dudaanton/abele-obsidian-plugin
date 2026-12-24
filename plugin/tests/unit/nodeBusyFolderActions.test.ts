import { beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { Menu, Notice } from 'obsidian'
import { ChannelError } from '@abele/channel-protocol'
import { removeNodePathFolder, showNodePathPlaceMenu } from '@/node/NodePathController'

const f = vi.hoisted(() => ({
  confirm: vi.fn(async (_dialog: { title: string }) => true),
  remove: vi.fn(async () => {}),
  stop: vi.fn(async (_id: string) => {}),
}))
vi.mock('@/stores/GlobalStore', () => ({ GlobalStore: { getInstance: () => ({ app: {} }) } }))
vi.mock('@/debugger/folderActions', () => ({ addFolderDebugMenu: async () => {} }))
vi.mock('@/components/obsidian/dialogs', () => ({ confirmDialog: f.confirm }))
vi.mock('@/node/NodePathOwnerActions', () => ({ nodePathOwnerActions: () => undefined }))
vi.mock('@/node/NodePathMutations', () => ({
  NodePathMutations: class {
    removeManaged = f.remove
  },
}))
vi.mock('@/node/NodeService', () => ({
  NodeService: {
    getInstance: () => ({
      nodes: ref([]),
      connection: () => ({
        state: ref('connected'),
        client: {
          getProject: async () => ({}),
          request: async () => ({}),
          removeProject: f.remove,
          stopSession: f.stop,
          repository: {
            worktrees: async () => ({
              entries: [
                {
                  worktree_id: 'sample-copy',
                  kind: 'managed',
                  workspace_id: 'sample-workspace',
                  path_label: 'topic',
                  branch: 'topic',
                },
              ],
              cursor: null,
            }),
            observe: async () => ({
              revision: { kind: 'working', observation_id: 'sample-observation' },
            }),
          },
        },
      }),
    }),
  },
}))

const folder = {
  id: 'sample-project',
  name: 'project',
  git: true,
  path: '/sample/project',
  copies: [
    { id: 'sample-root', kind: 'project' },
    { id: 'sample-copy', kind: 'worktree' },
  ],
}
const model = () => ({
  registrationId: 'sample-registration',
  nodeId: 'sample-node',
  folders: ref([folder]),
  targets: ref([]),
  target: () => ({ projectId: 'sample-project', id: 'sample-copy', kind: 'worktree' }),
  current: ref({ id: 'sample-copy' }),
  currentFolder: ref({ id: 'sample-project', git: true }),
  sessions: ref([]),
  port: {},
  capabilities: ref(['node_path_worktrees']),
  selected: ref('sample-copy'),
  select: vi.fn(async () => {}),
  refresh: vi.fn(async () => {}),
})
type Model = ReturnType<typeof model>

const actions: [string, (model: Model) => Promise<void>][] = [
  [
    'deleting a worktree',
    async (model) => {
      const show = vi.spyOn(Menu.prototype, 'showAtPosition')
      showNodePathPlaceMenu(model as never, new MouseEvent('click'), () => {})
      await vi.waitFor(() => expect(show).toHaveBeenCalled())
      const menu = show.mock.instances[0] as unknown as {
        items: { title: string; handler: () => void }[]
      }
      menu.items.find((item) => item.title === 'Delete the worktree…')!.handler()
    },
  ],
  ['removing a folder', (model) => removeNodePathFolder(model as never, folder as never)],
]
const held = () =>
  f.remove.mockRejectedValue(
    new ChannelError('resource_busy', 'busy', { session_id: 'sample-chat', title: 'Sample chat' })
  )

beforeEach(() => {
  vi.restoreAllMocks()
  f.confirm.mockReset().mockResolvedValue(true)
  f.remove.mockReset()
  f.stop.mockReset().mockResolvedValue(undefined)
})

it.each(actions)('offers to stop the chats that hold it when %s', async (_name, act) => {
  held()
  const place = model()
  await act(place)
  await vi.waitFor(() => expect(f.stop).toHaveBeenCalledWith('sample-chat'))
  expect(f.confirm).toHaveBeenCalledTimes(2)
  // Stopping is all it does: the person starts the removal again themselves.
  expect(f.remove).toHaveBeenCalledOnce()
  expect(place.refresh).not.toHaveBeenCalled()
  expect(place.selected.value).toBe('sample-copy')
})

it.each(actions)('stops nothing when the person declines while %s', async (_name, act) => {
  held()
  f.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  const place = model()
  await act(place)
  await vi.waitFor(() => expect(f.confirm).toHaveBeenCalledTimes(2))
  expect(f.stop).not.toHaveBeenCalled()
  expect(place.refresh).not.toHaveBeenCalled()
})

it.each(actions)('only names a holder that is not a chat when %s', async (_name, act) => {
  f.remove.mockRejectedValue(new ChannelError('resource_busy', 'busy', { holder: 'git_lock' }))
  const place = model()
  const before = Notice.shown.length
  await act(place)
  await vi.waitFor(() => expect(Notice.shown.length).toBe(before + 1))
  expect(f.confirm).toHaveBeenCalledOnce()
  expect(f.stop).not.toHaveBeenCalled()
  expect(place.refresh).not.toHaveBeenCalled()
})
