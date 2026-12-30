import { expect, it } from 'vitest'
import { reserveHostOperation } from '@/ai/tools/node/hostOperationStore'

it('preserves the first operation across callers and rejects reusing its call on another node', () => {
  const data = new Map<string, unknown>()
  const storage = {
    loadLocalStorage: (key: string) => data.get(key),
    saveLocalStorage: (key: string, value: unknown) => data.set(key, value),
  }
  const first = reserveHostOperation(storage, 'sample-chat', 'sample-call', 'sample-node', 'edit')
  expect(first.repeated).toBe(false)
  expect(
    reserveHostOperation(storage, 'sample-chat', 'sample-call', 'sample-node', 'edit')
  ).toEqual({
    id: first.id,
    repeated: true,
  })
  expect(() =>
    reserveHostOperation(storage, 'sample-chat', 'sample-call', 'other-node', 'edit')
  ).toThrow()
})
