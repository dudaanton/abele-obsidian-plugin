import { afterEach, expect, it, vi } from 'vitest'
import { ExpectedWrites, MemoryStateStore, sha256 } from '@abele/sync-sdk/core'
import type { ChangeItem } from '@abele/sync-sdk/protocol'
import { PullPlacer } from '../../node_modules/@abele/sync-sdk/dist/internal/core/pullPlace.js'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { PathCoordinator, coordinatedFileSystem } from '@/sync/pathCoordinator'
import { buildFakeVault } from '../helpers/fakeVault'

const PATH = 'Shared/sample.bin'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** A large file already pulled, and its much smaller next version ready to be placed. */
async function pulled(after: (method: string, path: string) => Promise<void> | void) {
  const app = buildFakeVault([], { appendBinary: true })
  let armed = false
  // The path gate keeps the methods it finds first, so the slow disk is there before it.
  for (const method of ['stat', 'rename'] as const) {
    const original = app.vault.adapter[method] as (...args: unknown[]) => Promise<unknown>
    app.vault.adapter[method] = async function (this: unknown, ...args: unknown[]) {
      const answer = await original.apply(this, args)
      if (armed) await after(method, String(args[0]))
      return answer
    } as never
  }
  const disk = new ObsidianFileSystem(app as never),
    state = new MemoryStateStore()
  const place = async (bytes: Uint8Array, version: string, mtime: number) => {
    const sha = await sha256(bytes)
    const placer = new PullPlacer(
      {
        getBlob: async () => {
          throw new Error('Whole download forbidden')
        },
        openVersion: async () => ({
          size: bytes.length,
          read: async (offset: number, length: number) => bytes.slice(offset, offset + length),
          assertUnchanged: async () => {},
          close: async () => {},
        }),
      },
      coordinatedFileSystem(disk, new PathCoordinator()),
      state,
      { dirty: new Set(), expected: new ExpectedWrites(), filter: { excluded: () => false } },
      sha256
    )
    const change: ChangeItem = {
      seq: 1,
      file_id: 'sample-file',
      version_id: version,
      path: PATH,
      prev_path: null,
      op: 'create',
      kind: 'attachment',
      sha,
      size: bytes.length,
      mtime,
      at: '2025-01-01T00:00:00Z',
      actor: { kind: 'system', id: 'sample', name: 'Sample' },
    }
    return placer.place(change, sha, await state.get(PATH), new Map(), new Map())
  }
  expect(await place(new Uint8Array(2 * 1024 * 1024 + 1).fill(17), 'sample-version', 10)).toBe(true)
  const next = new Uint8Array(1024).fill(31)
  const settled = async () => {
    expect((await state.get(PATH))?.sha).toBe(await sha256(next))
    expect(new Uint8Array(await app.vault.adapter.readBinary(PATH))).toEqual(next)
    // A refusal would restore the old bytes and publish the new ones as a visible copy.
    expect((await app.vault.adapter.list('Shared')).files).toEqual([PATH])
  }
  const shrink = async () => {
    armed = true
    try {
      return await place(next, 'sample-next', 20)
    } finally {
      armed = false
    }
  }
  return { shrink, settled }
}

it('places a smaller version when the whole thread stops while the old file is set aside', async () => {
  const loud = vi.spyOn(console, 'error').mockImplementation(() => {})
  let stalled = false
  const { shrink, settled } = await pulled(async (method, path) => {
    if (method !== 'rename' || path !== PATH || stalled) return
    stalled = true
    // A suspended app or a starved machine: no timer, save or step of ours can run.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2100)
    // The first turn afterwards serves whatever timers became due during the stall.
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  const result = await shrink()
  expect(stalled).toBe(true)
  expect(result).toBe(true)
  expect(loud).not.toHaveBeenCalled()
  await settled()
})

it('places a smaller version when every disk step is slow but answers', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  const loud = vi.spyOn(console, 'error').mockImplementation(() => {})
  let steps = 0
  const { shrink, settled } = await pulled(async () => {
    steps++
    await vi.advanceTimersByTimeAsync(400)
  })
  const result = await shrink()
  expect(steps).toBeGreaterThan(10)
  expect(result).toBe(true)
  expect(loud).not.toHaveBeenCalled()
  await settled()
})
