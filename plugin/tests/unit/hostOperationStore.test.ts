import { expect, it } from 'vitest'
import * as operations from '@/ai/tools/node/hostOperationStore'
const { reserveHostOperation, findHostOperation } = operations

it('derives a protocol operation ID from shared chat and call identity alone', async () => {
  const first = await operations.hostOperationId('sample-chat', 'sample-call')
  expect(first).toMatch(/^host-[a-f0-9]{64}$/)
  expect(await operations.hostOperationId('sample-chat', 'sample-call')).toBe(first)
  expect(await operations.hostOperationId('other-chat', 'sample-call')).not.toBe(first)
  expect(await operations.hostOperationId('sample-chat', 'other-call')).not.toBe(first)
})

it('retains the active run cursor across storage handles and clears it at completion', () => {
  const data = new Map<string, unknown>()
  const open = () => ({
    loadLocalStorage: (key: string) => data.get(key),
    saveLocalStorage: (key: string, value: unknown) => data.set(key, value),
  })
  const run = {
    run_id: 'sample-run',
    cwd: '/sample',
    next: 17,
    state: 'running' as const,
    exit_code: null,
    signal: null,
    truncated: false,
    stdout: 'sample',
    stderr: '',
    chunks: [{ stream: 'stdout' as const, text: 'sample' }],
  }
  const entry = {
    call: 'sample-call',
    node: 'sample-node',
    principal: 'sample-principal',
    startedAt: 1,
    run,
  }
  operations.saveHostRun(open(), 'sample-chat', entry)
  expect(operations.loadHostRuns(open(), 'sample-chat')).toEqual([entry])
  expect(operations.loadHostRuns(open(), 'other-chat')).toEqual([])
  operations.saveHostRun(open(), 'sample-chat', {
    ...entry,
    run: { ...run, state: 'exited', exit_code: 0 },
  })
  expect(operations.loadHostRuns(open(), 'sample-chat')).toEqual([])
})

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
