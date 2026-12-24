import { expect, it, vi } from 'vitest'
const getInstance = vi.hoisted(() =>
  vi.fn(() => ({
    nodes: { value: [{ id: 'sample-registration', expectedNodeId: 'sample-node' }] },
    connection: () => ({
      state: { value: 'offline' },
      client: { connected: false },
      connect: async () => {},
    }),
  }))
)
vi.mock('@/node/NodeService', () => ({ NodeService: { getInstance } }))
vi.mock('@/stores/GlobalStore', () => ({
  GlobalStore: {
    getInstance: () => ({ app: { loadLocalStorage: () => undefined, saveLocalStorage: () => {} } }),
  },
}))
import { RequestsService } from '@/requests/RequestsService'

it('makes no node service again for a file still being read when the plugin unloads', async () => {
  const model = RequestsService.instance().model({
    registrationId: 'sample-registration',
    projectId: 'sample-project',
  })
  RequestsService.destroy()
  getInstance.mockClear()
  await expect(model.files!.port.read('sample.http')).rejects.toThrow('disconnected')
  expect(getInstance).not.toHaveBeenCalled()
})
