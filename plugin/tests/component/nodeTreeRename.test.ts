import { afterEach, expect, it, vi } from 'vitest'
import { Menu } from 'obsidian'
import { MemoryClientStore, NodePathClient, RepositoryClient } from '@abele/node-client'
import { ChannelError } from '@abele/channel-protocol'
import { showNodePathFileMenu } from '@/node/nodePathFileMenu'
import { NodePathClientPort } from '@/node/NodePathClientPort'
import { nodeRepositoryFixture } from '../helpers/nodeRepositoryFixture'

const fixture = vi.hoisted(() => ({
  client: {},
  model: { port: {} as NodePathClientPort, reloadTarget: vi.fn() },
  prompt: vi.fn(),
  workspace: {},
  notice: vi.fn(),
}))
vi.mock('@/node/NodeService', () => ({
  NodeService: {
    getInstance: () => ({
      connection: () => ({ client: fixture.client, state: { value: 'connected' } }),
    }),
  },
}))
vi.mock('@/node/NodePathService', () => ({
  NodePathService: { getInstance: () => ({ model: () => fixture.model }) },
}))
vi.mock('@/stores/GlobalStore', () => ({
  GlobalStore: { getInstance: () => ({ app: { workspace: fixture.workspace } }) },
}))
vi.mock('@/debugger/folderActions', () => ({ addFolderDebugMenu: async () => {} }))
vi.mock('@/node/errorNotice', () => ({ nodeErrorNotice: fixture.notice }))
vi.mock('@/components/obsidian/dialogs', () => ({ promptDialog: fixture.prompt }))

afterEach(() => vi.restoreAllMocks())

async function renameNewFile(refused: boolean) {
  fixture.notice.mockClear()
  const target = {
    registrationId: 'sample-registration',
    nodeId: 'sample-node',
    projectId: 'sample-project',
    kind: 'worktree',
    id: 'sample-worktree',
  } as const
  const original = 'sample-folder/new-file.ts'
  const destination = 'sample-folder/renamed.ts'
  const contentId = 'a'.repeat(64)
  const files = new Map<string, string>()
  const daemon = nodeRepositoryFixture()
  const request = async (method: string, params: unknown) => {
    if (method === 'repository.v1.editing.get') return { worktree_id: target.id, enabled: true }
    if (method === 'repository.v1.blob') {
      const { path } = params as { path: string }
      return {
        content_id: files.get(path),
        size: 0,
        binary: false,
        requires_larger_load: false,
        too_large: false,
      }
    }
    if (method === 'repository.v1.content') return { offset: 0, total: 0, base64: '' }
    return daemon.request(method, params)
  }
  let receipt: unknown
  const move = vi.fn(async (_method: string, params: unknown, operation_id?: string) => {
    expect(params).toEqual({
      worktree_id: target.id,
      from: original,
      to: destination,
      expected_content_id: files.get(original),
    })
    if (refused) throw new ChannelError('resource_busy')
    files.set(destination, files.get(original)!)
    files.delete(original)
    return { operation_id, state: 'applied', recovery_path: null }
  })
  const client = {
    ...daemon.client,
    describe: async () => ({}) as never,
    channel: {
      channel: { welcome: { methods: ['repository.v1.write', 'repository.v1.file.move'] } },
    },
    store: new MemoryClientStore(),
    nodePath: new NodePathClient(request, move),
    repository: new RepositoryClient(request, {
      mutation: move,
      save: async (_method, params, operation_id) => {
        const { path, expected_content_id } = params as {
          path: string
          expected_content_id: null
        }
        files.set(path, contentId)
        receipt = {
          path,
          expected_content_id,
          operation_id,
          state: 'saved',
          worktree_id: target.id,
          content_id: contentId,
          predecessor_content_id: expected_content_id,
          recovery_path: null,
        }
        return { operation_id: operation_id! }
      },
      result: async () => ({ result: receipt }),
    }),
  }
  Object.assign(fixture.client, client)
  fixture.model.port = new NodePathClientPort(client as never, target)
  let viewState: { type: string; state: unknown } | undefined
  const leaf = {
    getViewState: () => viewState,
    setViewState: async (state: NonNullable<typeof viewState>) => {
      viewState = state
    },
    view: {},
  }
  Object.assign(fixture.workspace, {
    activeLeaf: null,
    getLeaf: () => leaf,
    getLeavesOfType: (type: string) => (viewState?.type === type ? [leaf] : []),
    revealLeaf: vi.fn(),
  })
  const menuShown = vi.spyOn(Menu.prototype, 'showAtPosition')
  const operate = async (path: string, label: string, value: string) => {
    const openings = menuShown.mock.calls.length
    fixture.prompt.mockResolvedValueOnce(value)
    showNodePathFileMenu(new MouseEvent('contextmenu', { clientX: 100 }), { target, path })
    await vi.waitFor(() => expect(menuShown).toHaveBeenCalledTimes(openings + 1))
    const menu = menuShown.mock.contexts.at(-1) as Menu & {
      items: { title: string; handler: () => void }[]
    }
    menu.items.find((item) => item.title === label)!.handler()
  }

  await operate('README.md', 'New file…', original)
  await vi.waitFor(() =>
    expect(viewState?.state).toMatchObject({ kind: 'file', target, path: original, edit: true })
  )
  expect(files.has(original)).toBe(true)
  await operate(original, 'Rename…', 'renamed.ts')
  if (refused) {
    await vi.waitFor(() => expect(fixture.notice).toHaveBeenCalledOnce())
    expect(fixture.notice.mock.calls[0]?.[0]).toMatchObject({ code: 'resource_busy' })
    expect(viewState?.state).toMatchObject({ path: original, edit: true })
    expect(files.has(original)).toBe(true)
    expect(files.has(destination)).toBe(false)
    return
  }
  await vi.waitFor(() => expect(viewState?.state).toMatchObject({ path: destination, edit: true }))
  expect(fixture.notice).not.toHaveBeenCalled()
  expect(move).toHaveBeenCalledOnce()
  expect(files.has(original)).toBe(false)
  expect(files.get(destination)).toBe(contentId)
}

it('renames a just-created file from the sidebar after opening its editor', () =>
  renameNewFile(false))
it('reports a refused rename and keeps the editor on the original path', () => renameNewFile(true))
