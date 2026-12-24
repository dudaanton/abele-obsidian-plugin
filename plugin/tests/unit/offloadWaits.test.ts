import { describe, expect, it } from 'vitest'
import { MemoryStateStore, type FileSystem } from '@abele/sync-sdk/core'
import { PathCoordinator } from '@/sync/pathCoordinator'
import { TokenOffloadCoordinator } from '@/sync/tokenOffloadCoordinator'

const file = (path: string) => ({ path, size: 5, mtime: 0, fileId: 'id-' + path })
const offloads = () => {
  const locks = new PathCoordinator()
  const manager = new TokenOffloadCoordinator(locks)
  for (const id of ['one', 'two']) {
    manager.register(id, {
      ledger: new MemoryStateStore(),
      assertOwned: () => {},
      includes: () => true,
      verify: async () => {},
      download: async () => new Uint8Array(5),
    })
    manager.remember(id, [file(id + '.bin')], [])
  }
  return { locks, manager }
}

describe('waiting for a file that another connection offloaded', () => {
  it('ends for the later of two connections that wait for each other', async () => {
    const { manager } = offloads()
    // A download runs in its connection's queue, which its exchange holds until it ends.
    const ended = { one: Promise.resolve(), two: Promise.resolve() }
    manager.hydrator('one', () => ended.one)
    manager.hydrator('two', () => ended.two)
    const exchange = (id: 'one' | 'two', wants: string) => {
      const work = Promise.resolve().then(() => manager.prepareIncoming(id, [wants]))
      ended[id] = work.catch(() => {})
      return work
    }
    const results = await Promise.allSettled([
      exchange('one', 'two.bin'),
      exchange('two', 'one.bin'),
    ])
    expect(results.map((one) => one.status)).toEqual(['fulfilled', 'rejected'])
    await exchange('two', 'one.bin')
  })

  it('ends for a reader that holds the place the download needs', async () => {
    const { locks, manager } = offloads()
    manager.hydrator('two', () => locks.run(['two.bin'], async () => {}))
    const here = new Set<string>()
    const disk = {
      stat: async (path: string) => (here.has(path) ? file(path) : null),
      read: async () => new Uint8Array(5),
    } as unknown as FileSystem
    const fs = manager.fileSystem(disk, () => true, 'one')
    await expect(locks.run(['two.bin'], () => fs.read('two.bin'))).rejects.toMatchObject({
      code: 'EBUSY',
    })
    expect(await fs.read('two.bin')).toHaveLength(5)
  })
})
