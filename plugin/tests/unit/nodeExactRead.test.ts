import { expect, it, vi } from 'vitest'
import { contentHash, nodeReader } from '@/ai/tools/node/reads'
import type { NodePlace, NodeToolCall } from '@/ai/tools/node/call'

it.each([false, true])('uses the exact read RPC only when advertised (%s)', async (exact) => {
  const text = '\ufeffsample'
  const base64 = Buffer.from(text).toString('base64')
  const size = Buffer.byteLength(text)
  const content_id = contentHash(text)
  const methods: string[] = []
  const rpc = (name: string, value: unknown) =>
    vi.fn(async () => {
      methods.push(name)
      return value
    })
  const client = {
    describe: async () => ({
      capabilities: {
        capabilities: exact
          ? {
              repository_exact_file_v1: { status: 'supported', evidence: 'sample node capability' },
            }
          : {},
      },
    }),
    repository: {
      currentFile: rpc('current', { path: 'sample.txt', base64, size, content_id }),
      observe: rpc('observe', { revision: 'sample-observation' }),
      blob: rpc('blob', { size, content_id }),
      content: rpc('content', { offset: 0, total: size, base64 }),
    },
  }
  const call = { name: 'node_read', params: {}, safe: <T>(work: () => Promise<T>) => work() }
  const place = {
    client,
    id: 'sample-worktree',
    git: true,
    target: { node_id: 'sample-node', project_id: 'sample-project' },
    connection: { principal: () => 'sample-principal', authorizationGeneration: 1 },
  } as unknown as NodePlace
  const reader = nodeReader(call as NodeToolCall, place)
  expect(await reader.read('sample.txt')).toEqual({ text, content_id })
  expect(methods).toEqual(exact ? ['current'] : ['observe', 'blob', 'content'])
  methods.length = 0
  const mutationReader = nodeReader({ ...call, name: 'node_edit' } as NodeToolCall, place)
  expect(await mutationReader.readPredecessor('sample.txt', content_id)).toEqual({
    text,
    content_id,
  })
  expect(methods).toEqual(exact ? [] : ['observe', 'blob', 'content'])
})
