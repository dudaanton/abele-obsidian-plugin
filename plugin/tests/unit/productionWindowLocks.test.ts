import { expect, it, vi } from 'vitest'
import { productionWindowLocks } from '../helpers/productionWindowLocks'

it('holds an exclusive lock through its callback and grants the next queued request', async () => {
  const locks = productionWindowLocks()
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  const start = vi.fn(() => held)
  const first = locks.request('sample', {}, start)
  expect(start).not.toHaveBeenCalled()
  const next = vi.fn((lock: Lock | null) => lock)
  const waiting = locks.request('sample', {}, next)
  expect(await locks.request('sample', { ifAvailable: true }, (lock) => lock)).toBeNull()
  expect(await locks.request('other', (lock) => lock?.name)).toBe('other')
  expect(next).not.toHaveBeenCalled()
  release()
  await first
  expect(await waiting).toEqual({ name: 'sample', mode: 'exclusive' })
})

it('aborts only pending requests and releases even when a callback throws', async () => {
  const locks = productionWindowLocks()
  const controller = new AbortController()
  const aborted = vi.fn()
  const first = locks.request('sample', {}, async () => {
    controller.abort()
    throw new Error('Sample callback error')
  })
  const waiting = locks.request('sample', { signal: controller.signal }, aborted)
  await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
  await expect(first).rejects.toThrow('Sample callback error')
  await expect(
    locks.request('sample', { signal: controller.signal }, aborted)
  ).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(aborted).not.toHaveBeenCalled()
  expect(await locks.request('sample', { ifAvailable: true }, (lock) => lock?.name)).toBe('sample')
})
