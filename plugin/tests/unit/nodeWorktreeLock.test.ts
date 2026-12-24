import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { coalescedRead } from '@/node/coalescedRead'
import { mayMoveWorktreeLock } from '@/node/worktreeLock'

const target = { kind: 'worktree' as const, id: 'sample-tree', projectId: 'sample-project' }
const event = (type: string, data: unknown = {}, stream_id = 'catalog') => ({
  type,
  data,
  stream_id,
})

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it.each([
  ['a permission change of this copy', event('repository.invalidated', { worktree_id: target.id })],
  ['one that names no copy', event('repository.invalidated', { project_id: target.projectId })],
  [
    'settings of this project',
    event('project.repository_settings.changed', { project_id: target.projectId }),
  ],
  ['a removed copy', event('project.worktree.deletion.completed', { worktree_id: target.id })],
  ['a redacted event', event('stream.redacted', {}, 'sample-session')],
])('rereads the lock for %s', (_name, change) => {
  expect(mayMoveWorktreeLock(change, target)).toBe(true)
  expect(mayMoveWorktreeLock(change, { ...target, kind: 'workspace' })).toBe(false)
})

it.each([
  ['a streamed reply', event('session.update', {}, 'sample-session')],
  ['a finished run', event('run.completed', {}, 'sample-session')],
  ['changed files', event('repository.changed', { worktree_id: target.id }, 'sample-files')],
  ['another copy', event('repository.invalidated', { worktree_id: 'other-tree' })],
  ['another project', event('project.repository_settings.changed', { project_id: 'other' })],
])('asks nothing for %s', (_name, change) => {
  expect(mayMoveWorktreeLock(change, target)).toBe(false)
})

it('reads once for a burst, once more for a change during the read, and not after stop', async () => {
  let answer!: () => void
  const read = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)))
  const lock = coalescedRead(read, 100)
  for (let i = 0; i < 100; i++) lock.request()
  expect(read).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(100)
  expect(read).toHaveBeenCalledOnce()
  for (let i = 0; i < 100; i++) lock.request()
  await vi.advanceTimersByTimeAsync(500)
  expect(read).toHaveBeenCalledOnce()
  answer()
  await vi.advanceTimersByTimeAsync(100)
  expect(read).toHaveBeenCalledTimes(2)
  answer()
  await vi.advanceTimersByTimeAsync(0)
  lock.request()
  lock.stop()
  await vi.advanceTimersByTimeAsync(500)
  expect(read).toHaveBeenCalledTimes(2)
})

it('keeps following after a failed read', async () => {
  const read = vi.fn(async () => {
    throw new Error('Sample refusal')
  })
  const lock = coalescedRead(read, 100)
  lock.request()
  await vi.advanceTimersByTimeAsync(100)
  lock.request()
  await vi.advanceTimersByTimeAsync(100)
  expect(read).toHaveBeenCalledTimes(2)
  lock.stop()
})
