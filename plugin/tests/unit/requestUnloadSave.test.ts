// The plugin unloads in one turn: the requests write what was just typed, then the node's
// connections close. What did not leave by then never does.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeNode, doc, ports } from '../helpers/requestsFakeNode'

const host = vi.hoisted(() => ({ connection: undefined as unknown }))
vi.mock('@/node/NodeService', () => ({
  NodeService: { getInstance: () => ({ connection: () => host.connection }) },
}))
import { rpcFor } from '@/requests/RequestsService'
import { RequestsModel } from '@/requests/RequestsModel'

const id = 'Samples/Create sample.http'
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const connect = (node: ReturnType<typeof fakeNode>) => {
  const connection = {
    state: { value: 'offline' },
    described: { capabilities: { capabilities: { http_v1: { status: 'supported' } } } },
    connect: vi.fn(async () => void (connection.state.value = 'connected')),
    client: {
      request: async (method: string, params: unknown) => {
        if (connection.state.value !== 'connected') throw new Error('disconnected')
        return node.request(method, params)
      },
    },
  }
  host.connection = connection
  return connection
}

it('writes the last edit before the connection closes with the plugin', async () => {
  const node = fakeNode()
  const connection = connect(node)
  const model = new RequestsModel(rpcFor('sample-registration').rpc, 'project-1', ports())
  await model.open(id)
  expect(connection.connect).toHaveBeenCalledOnce()
  model.change(id, doc({ url: 'https://example.test/typed' }))
  model.destroy()
  connection.state.value = 'offline'
  await vi.advanceTimersByTimeAsync(0)
  expect(node.files.get(id)?.url).toBe('https://example.test/typed')
})
