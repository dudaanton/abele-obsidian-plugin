import { expect, it, vi } from 'vitest'
import { acquireSyncWindow, waitForSyncWindow } from '@/sync/syncWindowLock'

it('allows just one window to own sync for a vault until the owner releases it', async () => {
  const held = new Set<string>()
  const locks = {
    async request<T>(
      name: string,
      options: { ifAvailable: true },
      callback: (lock: object | null) => Promise<T>
    ): Promise<T> {
      expect(options.ifAvailable).toBe(true)
      if (held.has(name)) return callback(null)
      held.add(name)
      try {
        return await callback({})
      } finally {
        held.delete(name)
      }
    },
  }
  const first = await acquireSyncWindow(locks, 'sample-vault')
  expect(first).not.toBeNull()
  try {
    expect(await acquireSyncWindow(locks, 'sample-vault')).toBeNull()
    const other = await acquireSyncWindow(locks, 'other-vault')
    expect(other).not.toBeNull()
    await other?.()
  } finally {
    await first?.()
  }
  const successor = await acquireSyncWindow(locks, 'sample-vault')
  expect(successor).not.toBeNull()
  await successor?.()
})

it('queues the second window until the sync owner finishes', async () => {
  const signal = new AbortController().signal
  let releaseOwner!: () => void
  const owner = new Promise<void>((resolve) => {
    releaseOwner = resolve
  })
  const requested = vi.fn()
  const locks = {
    async request<T>(
      name: string,
      options: LockOptions,
      callback: (lock: Lock | null) => Promise<T>
    ): Promise<T> {
      requested(name, options)
      await owner
      return callback({ name, mode: 'exclusive' })
    },
  }
  const acquired = vi.fn()
  const waiting = waitForSyncWindow(locks, 'sample-vault', signal).then(acquired)
  expect(requested).toHaveBeenCalledWith('abele-sync-window:sample-vault', { signal })
  expect(acquired).not.toHaveBeenCalled()
  releaseOwner()
  await waiting
  const release = acquired.mock.calls[0][0]
  await release()
})
