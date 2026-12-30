import { expect, it } from 'vitest'
import * as operations from '@/ai/tools/node/hostOperationStore'
const { reserveHostOperation, findHostOperation } = operations

it('retires old confirmed identities and preserves unresolved operations', () => {
  const data = new Map<string, unknown>()
  const storage = {
    loadLocalStorage: (key: string) => data.get(key),
    saveLocalStorage: (key: string, value: unknown) =>
      value === null ? data.delete(key) : data.set(key, value),
  }
  const reserve = (call: string) =>
    reserveHostOperation(storage, 'sample-chat', call, 'sample-node', 'edit')
  const unresolved = reserve('sample-unresolved')
  const old = reserve('sample-old')
  operations.confirmHostOperation(storage, 'sample-chat', 'sample-old', old.id, 0)
  const recent = reserve('sample-recent')
  operations.confirmHostOperation(storage, 'sample-chat', 'sample-recent', recent.id, 8 * 86400000)
  const find = (call: string) =>
    findHostOperation(storage, 'sample-chat', call, 'sample-node', 'edit')
  expect(find('sample-old')).toBeUndefined()
  expect(find('sample-recent')).toBe(recent.id)
  expect(find('sample-unresolved')).toBe(unresolved.id)
})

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
