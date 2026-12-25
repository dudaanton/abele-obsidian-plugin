import { expect, it, vi } from 'vitest'
import { MemoryFileSystem, MemoryStateStore, sha256 } from '@abele/sync-sdk/core'
import { TokenOffloadCoordinator } from '@/sync/tokenOffloadCoordinator'
import { PathCoordinator } from '@/sync/pathCoordinator'
import { deferred } from '../helpers/deferred'
import { gateMobileSource, mobileLargeFileGate } from '@/sync/mobileLargeFileGate'
import { PHONE_FALLBACK_BYTES } from '@/sync/mobileWholeRead'

it.each([false, true])(
  'keeps a slow source through a full chunk and a mobile slot wait (%s)',
  async (mobile) => {
    vi.useFakeTimers()
    const release = mobile ? await mobileLargeFileGate.acquire() : undefined
    try {
      const manager = new TokenOffloadCoordinator(new PathCoordinator())
      const bytes = new Uint8Array(1024 * 1024)
      const head = {
        fileId: 'sample',
        versionId: 'version',
        path: 'sample.bin',
        wirePath: 'sample.bin',
        sha: 'sample',
        size: mobile ? PHONE_FALLBACK_BYTES + 1 : bytes.length,
        mtime: 1,
      }
      const ledger = new MemoryStateStore()
      await ledger.put(head)
      const primary = {
        size: head.size,
        read: vi.fn(async () => {
          for (let offset = 0; offset < bytes.length; offset += 128 * 1024)
            await new Promise((resolve) => window.setTimeout(resolve, 1000))
          return bytes
        }),
        close: async () => {},
        assertUnchanged: async () => {},
      }
      const alternate = vi.fn(async () => ({ ...primary, read: async () => bytes }))
      const provider = {
        ledger,
        space: { endpoint: 'https://sample.example', vaultId: 'sample' },
        assertOwned: () => {},
        includes: () => true,
        verify: async () => {},
        download: async () => bytes,
      }
      manager.register('owner', {
        ...provider,
        openVersion: async () => (mobile ? gateMobileSource(primary) : primary),
      })
      manager.register('alternate', { ...provider, openVersion: alternate })
      const source = await manager.openVersion('owner', head, undefined, 'requester')
      try {
        const read = source.read(0, bytes.length)
        if (mobile) {
          await vi.advanceTimersByTimeAsync(20 * 60 * 1000)
          expect(primary.read).not.toHaveBeenCalled()
          release?.()
        }
        await vi.advanceTimersByTimeAsync(8000)
        await expect(read).resolves.toBe(bytes)
        expect(alternate).not.toHaveBeenCalled()
      } finally {
        await source.close()
      }
    } finally {
      release?.()
      vi.useRealTimers()
    }
  }
)

it('accepts incoming events over a new local edit after another source hydration collided', async () => {
  const manager = new TokenOffloadCoordinator(new PathCoordinator())
  const fs = new MemoryFileSystem()
  const path = 'Media/sample.bin'
  await fs.writeAtomic(path, new TextEncoder().encode('new local edit'), 2)
  manager.remember('source', [{ path, size: 20, mtime: 1 }], [])
  const hydrate = vi.fn(async () => {
    throw new Error('File hydration stopped: ineligible')
  })
  manager.hydrator('source', hydrate)
  await expect(manager.prepareIncoming('target', [path], fs)).resolves.toBeUndefined()
  expect(hydrate).not.toHaveBeenCalled()
  expect(new TextDecoder().decode(await fs.read(path))).toBe('new local edit')
  expect(manager.isOffloaded(path)).toBe(true)
})

it('prepares only physically absent offloaded descendants before a parent placement', async () => {
  const manager = new TokenOffloadCoordinator(new PathCoordinator())
  const fs = new MemoryFileSystem()
  await fs.writeAtomic('Media/edited.bin', new TextEncoder().encode('local edit'), 2)
  manager.remember(
    'source',
    [
      { path: 'Media/edited.bin', size: 20, mtime: 1 },
      { path: 'Media/absent.bin', size: 20, mtime: 1 },
    ],
    []
  )
  const hydrate = vi.fn(async () => {})
  manager.hydrator('source', hydrate)
  await manager.prepareIncoming('target', ['Media'], fs)
  expect(hydrate).toHaveBeenCalledExactlyOnceWith('Media/absent.bin')
})

it('accepts incoming metadata without hydrating an offloaded stale version after reconnect', async () => {
  const manager = new TokenOffloadCoordinator(new PathCoordinator())
  const hydrate = vi.fn(async () => {
    throw new Error('The old version is no longer current')
  })
  manager.remember('sample', [{ path: 'Media/sample.bin', size: 12, mtime: 1 }], [])
  manager.hydrator('sample', hydrate)
  await expect(
    manager.prepareIncoming('sample', ['Media/sample.bin', 'Notes/ordinary.md'])
  ).resolves.toBeUndefined()
  expect(hydrate).not.toHaveBeenCalled()
  // An explicit request for content still goes through the authorized hydrator.
  await expect(manager.prepare(['Media/sample.bin'])).rejects.toThrow('no longer current')
  expect(hydrate).toHaveBeenCalledOnce()
})

it('still prepares offloaded descendants before an incoming parent placement', async () => {
  const manager = new TokenOffloadCoordinator(new PathCoordinator())
  const hydrate = vi.fn(async () => {})
  manager.remember('sample', [{ path: 'Media/sample.bin', size: 12, mtime: 1 }], [])
  manager.hydrator('sample', hydrate)
  await manager.prepareIncoming('sample', ['Media'])
  expect(hydrate).toHaveBeenCalledWith('Media/sample.bin')
})

it('prepares content offloaded by another source before ordinary incoming placement', async () => {
  const manager = new TokenOffloadCoordinator(new PathCoordinator())
  const hydrate = vi.fn(async () => {})
  manager.remember('other', [{ path: 'Media/sample.bin', size: 12, mtime: 1 }], [])
  manager.hydrator('other', hydrate)
  await manager.prepareIncoming('sample', ['Media/sample.bin'])
  expect(hydrate).toHaveBeenCalledWith('Media/sample.bin')
})

it('tries a reachable authorized source before the offline source backoff, even when offline is preferred', async () => {
  const manager = new TokenOffloadCoordinator(new PathCoordinator())
  const bytes = new TextEncoder().encode('retained bytes')
  const head = {
    fileId: 'a',
    versionId: 'v',
    path: 'sample.bin',
    wirePath: 'sample.bin',
    sha: await sha256(bytes),
    size: bytes.length,
    mtime: 1,
  }
  const ledger = new MemoryStateStore()
  await ledger.put(head)
  const slowOffline = vi.fn(async () => {
    throw new Error('offline retry would wait six seconds')
  })
  manager.register('offline', {
    ledger,
    available: () => false,
    assertOwned: () => {},
    includes: () => true,
    verify: slowOffline,
    download: async () => bytes,
  })
  manager.register('online', {
    ledger,
    available: () => true,
    assertOwned: () => {},
    includes: () => true,
    verify: async () => {},
    download: async () => bytes,
  })
  await manager.authorize(head)
  expect(await manager.download('offline', head)).toEqual(bytes)
  expect(slowOffline).not.toHaveBeenCalled()
})

it('uses another authorized connection when the original source is offline, without a placement lease', async () => {
  const locks = new PathCoordinator(),
    manager = new TokenOffloadCoordinator(locks),
    fs = new MemoryFileSystem(),
    bytes = new TextEncoder().encode('real bytes'),
    head = {
      fileId: 'a',
      versionId: 'v',
      path: 'sample.bin',
      wirePath: 'sample.bin',
      sha: await sha256(bytes),
      size: bytes.length,
      mtime: 1000,
    },
    ledger = new MemoryStateStore()
  await ledger.put(head)
  const offline = vi.fn(async () => {
      throw new Error('offline')
    }),
    download = vi.fn(async () => {
      await locks.run(['sample.bin'], async () => {})
      return bytes
    })
  manager.register('first', {
    ledger,
    assertOwned: () => {},
    download: offline,
    verify: async () => {},
    includes: () => true,
  })
  manager.register('second', {
    ledger,
    assertOwned: () => {},
    download,
    verify: async () => {},
    includes: () => true,
  })
  expect(await manager.download('first', head)).toEqual(bytes)
  expect(download).toHaveBeenCalledOnce()
  expect(await fs.stat('sample.bin')).toBeNull()
})
it('does not turn another connection’s intentional absence into a delete or upload projection bytes', async () => {
  const manager = new TokenOffloadCoordinator(new PathCoordinator()),
    fs = new MemoryFileSystem()
  manager.remember(
    'first',
    [{ path: 'sample.bin', size: 10, mtime: 1000 }],
    ['sample.bin.abele-ref']
  )
  await fs.writeAtomic('sample.bin.abele-ref', new TextEncoder().encode('placeholder'), 1000)
  const view = manager.fileSystem(fs, () => true)
  expect(await Array.fromAsync(view.list())).toEqual([
    { path: 'sample.bin', size: 10, mtime: 1000 },
  ])
  expect(await view.stat('sample.bin')).toEqual({ path: 'sample.bin', size: 10, mtime: 1000 })
  await expect(view.read('sample.bin')).rejects.toThrow(/unavailable/i)
})
it('a stalled hydration leaves unrelated paths free and coalesces competing opens', async () => {
  const locks = new PathCoordinator(),
    manager = new TokenOffloadCoordinator(locks),
    gate = deferred<void>(),
    hydrate = vi.fn(async () => {
      await gate.promise
    })
  manager.remember('first', [{ path: 'sample.bin', size: 10, mtime: 1000 }], [])
  manager.hydrator('first', hydrate)
  const first = manager.prepare(['sample.bin']),
    second = manager.prepare(['sample.bin'])
  await locks.run(['other.bin'], async () => {})
  expect(hydrate).toHaveBeenCalledOnce()
  gate.resolve()
  await Promise.all([first, second])
})
