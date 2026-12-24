// Whether a node is asked for revisions follows what the connection last heard it say of itself.
import { expect, it, vi } from 'vitest'
import { doc } from '../helpers/requestsFakeNode'

const connection = vi.hoisted(() => ({
  state: { value: 'offline' },
  described: undefined as unknown,
  next: undefined as unknown,
  connect: vi.fn(),
  client: { request: vi.fn() },
}))
vi.mock('@/node/NodeService', () => ({
  NodeService: { getInstance: () => ({ connection: () => connection }) },
}))
import { rpcFor } from '@/requests/RequestsService'

it('asks a node that keeps revisions, once it is connected, and no other', async () => {
  const says = (flags: object) => ({
    capabilities: { capabilities: { http_v1: { status: 'supported', ...flags } } },
  })
  connection.connect.mockImplementation(async () => {
    connection.described = connection.next
    connection.state.value = 'connected'
  })
  connection.client.request.mockResolvedValue({ id: 'a.http', request: doc(), revision: 'r1' })
  const { rpc } = rpcFor('sample-registration')

  connection.next = says({ save_revision: true })
  expect((await rpc.read('sample-project', 'a.http')).revision).toBe('r1')
  await rpc.save('sample-project', 'a.http', doc(), { revision: 'r1' })
  expect(connection.client.request.mock.calls.map(([, p]) => p)).toMatchObject([
    { with_revision: true },
    { with_revision: true, revision: 'r1' },
  ])

  connection.client.request.mockClear()
  connection.state.value = 'offline'
  connection.next = says({})
  await rpc.read('sample-project', 'a.http')
  await rpc.save('sample-project', 'a.http', doc(), { revision: 'r1' })
  for (const [, params] of connection.client.request.mock.calls) {
    expect(params).not.toHaveProperty('with_revision')
    expect(params).not.toHaveProperty('revision')
  }
})
