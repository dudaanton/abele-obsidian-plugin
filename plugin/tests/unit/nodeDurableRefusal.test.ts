import { ChannelError } from '@abele/channel-protocol'
import { Notice } from 'obsidian'
import { ref } from 'vue'
import { removeNodePathFolder } from '@/node/nodePathFolders'
import { NodeClient } from '@abele/node-client'
import { NodeClientStore } from '@/node/NodeClientStore'
import { IDBFactory } from 'fake-indexeddb'
import { expect, it, vi } from 'vitest'

const { connection } = vi.hoisted(() => ({ connection: vi.fn() }))
vi.mock('@/node/NodeService', () => ({
  NodeService: { getInstance: () => ({ connection }) },
}))
vi.mock('@/components/obsidian/dialogs', () => ({ confirmDialog: async () => true }))

it.each(['project removal', 'repository lookup'])(
  'preserves refusal details during %s',
  async (scenario) => {
    const store = new NodeClientStore('sample-refusal', new IDBFactory())
    const client = new NodeClient(
      { url: 'ws://127.0.0.1:1/channel', profile: 'local-token-v1', token: 'fixture-token' },
      store
    )
    const details = { holders: [{ reason: 'managed_workspaces', name: 'sample-topic' }] }
    try {
      if (scenario === 'repository lookup') {
        await store.transaction((state) => {
          state.results['sample-operation'] = { error: 'resource_busy', details }
        })
        await expect(client.repository.mutationResult('sample-operation')).rejects.toMatchObject({
          code: 'resource_busy',
          details,
        })
        return
      }

      const request = vi.fn().mockRejectedValue(new ChannelError('resource_busy', 'Busy', details))
      await store.transaction((state) => {
        state.node_id = 'sample-node'
      })
      Object.defineProperty(client, 'channel', { value: { request } })
      connection.mockReturnValue({ client })
      const model = {
        registrationId: 'sample-registration',
        nodeId: 'sample-node',
        sessions: ref([]),
        refresh: vi.fn(),
      } as unknown as Parameters<typeof removeNodePathFolder>[0]
      Notice.shown.length = 0
      await removeNodePathFolder(model, {
        id: 'sample-project',
        path: '/sample/project',
      } as Parameters<typeof removeNodePathFolder>[1])
      expect(request).toHaveBeenCalledOnce()
      expect(request).toHaveBeenCalledWith(
        'project.remove',
        { project_id: 'sample-project' },
        expect.any(String)
      )
      expect(Notice.shown.at(-1)).toMatch(/worktree.*sample-topic/i)
      expect(model.refresh).not.toHaveBeenCalled()
    } finally {
      store.close()
    }
  }
)
