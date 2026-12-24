import { describe, expect, it, vi } from 'vitest'
import type { ExternalDocument } from '@/sync/external/records'
import { EXTERNAL_HELD } from '@/sync/notSyncedState'
import { ExternalPresentation } from '@/sync/external/presentation'
import { offloadHarness } from '../helpers/offloadHarness'

const path = 'Media/sample.bin',
  stub = path + '.abele-ref',
  content = 'content of ' + path
const at =
  (kind: string, phase: string, moment: 'before' | 'after') => (document: ExternalDocument) =>
    document.operations.some((op) => op.kind === kind && op.phase === phase) ? moment : null

/** What each interruption leaves behind, and what the next start makes of it. */
const points = [
  // disk: original. server: the file. ledger: eviction prepared.
  { name: 'offload, before the stub exists', kind: 'eviction', phase: 'prepared', local: true },
  // disk: original and stub. server: the file. ledger: eviction prepared.
  {
    name: 'offload, stub written',
    kind: 'eviction',
    phase: 'delete-ready',
    moment: 'before',
    local: true,
  },
  // disk: original and stub. ledger: eviction delete-ready.
  { name: 'offload, deletion permitted', kind: 'eviction', phase: 'delete-ready', local: true },
  // disk: stub only. ledger: eviction delete-ready.
  {
    name: 'offload, original deleted',
    kind: 'eviction',
    phase: 'remote-only',
    moment: 'before',
    local: false,
  },
  // disk: stub. ledger: hydration download-intent.
  {
    name: 'download, nothing arrived',
    kind: 'hydration',
    phase: 'download-intent',
    local: false,
  },
  // disk: stub and the whole staged download. ledger: hydration download-intent.
  {
    name: 'download, everything arrived',
    kind: 'hydration',
    phase: 'ready-to-install',
    moment: 'before',
    local: true,
  },
  // disk: stub and the verified staged download. ledger: hydration ready-to-install.
  { name: 'download, verified', kind: 'hydration', phase: 'ready-to-install', local: true },
  // disk: original and stub. ledger: hydration ready-to-install.
  {
    name: 'download, installed',
    kind: 'hydration',
    phase: 'cleanup-pending',
    moment: 'before',
    local: true,
  },
  // disk: original and stub. ledger: hydration cleanup-pending.
  { name: 'download, stub left', kind: 'hydration', phase: 'cleanup-pending', local: true },
  // disk: original, stub in quarantine. ledger: hydration cleanup-pending.
  {
    name: 'download, stub retired',
    kind: 'hydration',
    phase: 'hydrated',
    moment: 'before',
    local: true,
  },
] as const

async function interrupted(point: (typeof points)[number]) {
  const s = await offloadHarness([path])
  if (point.kind === 'hydration') await s.port.evict(path)
  s.dieWhen(at(point.kind, point.phase, 'moment' in point ? point.moment : 'after'))
  await (point.kind === 'eviction' ? s.port.evict(path) : s.port.hydrate(path)).then(
    () => {
      throw new Error('The sample run was not interrupted')
    },
    () => {}
  )
  return s
}

describe.each(points)('next start after an interrupted $name', (point) => {
  it.each([1, 2])('settles the file, started %i time(s)', async (starts) => {
    const s = await interrupted(point)
    try {
      s.downloads.length = 0
      for (let start = 0; start < starts; start++) await s.restart()
      const document = await s.document()
      expect(document.files[0]).toMatchObject({
        representation: point.local ? 'hydrated' : 'remote-only',
        pendingOperationId: null,
        blockingReason: null,
      })
      expect(await s.app.vault.adapter.exists(path)).toBe(point.local)
      expect(await s.app.vault.adapter.exists(stub)).toBe(!point.local)
      expect(s.downloads, 'nothing already here is fetched again').toEqual([])
      expect(await s.state.getMeta(EXTERNAL_HELD)).toBeNull()
      // The file is fully usable again in both directions.
      if (point.local) {
        expect(await s.app.vault.adapter.read(path)).toBe(content)
        expect((await s.port.evict(path)).status).toBe('complete')
      }
      await s.port.hydrate(path)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      expect(await s.app.vault.adapter.exists(stub)).toBe(false)
    } finally {
      s.close()
    }
  })

  it('never loses either copy when another device edits the file in between', async () => {
    const s = await interrupted(point)
    try {
      await s.restart(false)
      await s.remoteEdit('file-0', 'newer sample bytes')
      // The change arrived just before the app died again, so the head moved first.
      const ordinary = await s.pull('file-0')
      const before = await s.app.vault.adapter.exists(path)
      await s.restart()
      await s.restart()
      expect(await s.app.vault.adapter.exists(path)).toBe(before)
      if (before) expect(await s.app.vault.adapter.read(path)).toBe(content)
      const held = await s.state.getMeta(EXTERNAL_HELD)
      const file = (await s.document()).files[0]
      if (before) {
        // An old local copy beside a newer server version is held, and says so.
        expect(ordinary).toEqual([])
        expect(file.pendingOperationId).not.toBeNull()
        expect(JSON.parse(held!)).toEqual([{ path, reason: expect.any(String) }])
      } else {
        expect(held).toBeNull()
        expect(file).toMatchObject({ representation: 'remote-only', pendingOperationId: null })
        await s.port.hydrate(path)
        expect(await s.app.vault.adapter.read(path)).toBe('newer sample bytes')
      }
    } finally {
      s.close()
    }
  })

  it('keeps a local edit made while the app was not running', async () => {
    const s = await interrupted(point)
    try {
      if (await s.app.vault.adapter.exists(path)) await s.app.vault.adapter.write(path, 'my edit')
      else await s.app.vault.create(path, 'my edit')
      await s.restart()
      await s.restart()
      expect(await s.app.vault.adapter.read(path)).toBe('my edit')
    } finally {
      s.close()
    }
  })
})

it('keeps a renamed offloaded file available under its new name after a restart', async () => {
  const s = await offloadHarness([path])
  try {
    await s.port.evict(path)
    await s.remoteEdit('file-0', content, 'Media/moved.bin')
    expect(await s.pull('file-0')).toEqual([])
    await s.restart()
    expect((await s.document()).files[0].pendingOperationId).toBeNull()
    await s.port.hydrate('Media/moved.bin')
    expect(await s.app.vault.adapter.read('Media/moved.bin')).toBe(content)
  } finally {
    s.close()
  }
})

it.each(['finished', 'cancelled'] as const)(
  'follows one %s download under both names of a renamed file',
  async (end) => {
    const moved = 'Media/moved.bin'
    const s = await offloadHarness([path])
    try {
      await s.port.evict(path)
      await s.remoteEdit('file-0', content, moved)
      await s.pull('file-0')
      const seen = new Set<string>()
      for (const one of [path, moved])
        s.manager.subscribe(() => {
          if (s.manager.transfer(one)?.done) seen.add(one)
          if (end === 'cancelled') s.manager.cancel(path)
        }, one)
      const work = s.port.hydrate(path)
      if (end === 'cancelled') await expect(work).rejects.toThrow()
      else {
        await work
        expect([...seen].sort()).toEqual([moved, path])
      }
      expect(s.manager.transfer(path)).toBeUndefined()
      expect(s.manager.transfer(moved)).toBeUndefined()
      expect(await s.app.vault.adapter.exists(moved)).toBe(end === 'finished')
    } finally {
      s.close()
    }
  }
)

it('brings a renamed file back once when its whole folder is needed', async () => {
  const s = await offloadHarness([path])
  try {
    await s.port.evict(path)
    await s.remoteEdit('file-0', content, 'Media/moved.bin')
    await s.pull('file-0')
    await s.manager.prepare(['Media'])
    expect(s.downloads).toEqual(['Media/moved.bin'])
    expect(await s.app.vault.adapter.read('Media/moved.bin')).toBe(content)
  } finally {
    s.close()
  }
})

it('leaves other files alone while one stays held', async () => {
  const other = 'Media/other.bin'
  const s = await offloadHarness([path, other])
  try {
    s.dieWhen(at('eviction', 'delete-ready', 'after'))
    await s.port.evict(path).catch(() => {})
    await s.restart(false)
    await s.remoteEdit('file-0', 'newer sample bytes')
    await s.pull('file-0')
    await s.restart()
    expect(JSON.parse((await s.state.getMeta(EXTERNAL_HELD))!)).toHaveLength(1)
    expect((await s.port.evict(other)).status).toBe('complete')
    await s.port.hydrate(other)
    expect(await s.app.vault.adapter.read(other)).toBe('content of ' + other)
    // Taking the old copy away is the way out: the newer version can then be downloaded.
    await s.app.vault.adapter.remove(path)
    await s.port.hydrate(path)
    expect(await s.app.vault.adapter.read(path)).toBe('newer sample bytes')
    expect(await s.state.getMeta(EXTERNAL_HELD)).toBeNull()
  } finally {
    s.close()
  }
})

it('offloads and downloads many files without re-reading the ones already done', async () => {
  const reads = async (count: number) => {
    const paths = Array.from({ length: count }, (_, index) => `Media/sample-${index}.bin`)
    const s = await offloadHarness(paths)
    const disk = vi.spyOn(s.app.vault.adapter, 'readBinary')
    const ledger = vi.spyOn(s.state, 'byFileId')
    try {
      for (const one of paths) await s.port.evict(one)
      const offloading = [disk.mock.calls.length, ledger.mock.calls.length]
      for (const one of paths) await s.port.hydrate(one)
      return [...offloading, disk.mock.calls.length, ledger.mock.calls.length]
    } finally {
      s.close()
    }
  }
  const few = await reads(8),
    many = await reads(16)
  // Twice the files cost twice the reads, with a little room for the fixed part.
  for (const [index, value] of many.entries())
    expect(value, String([few, many])).toBeLessThanOrEqual(few[index] * 2.2)
})

it('leaves the other embeds alone while one file is downloading', async () => {
  const paths = Array.from({ length: 31 }, (_, index) => `Media/sample-${index}.bin`)
  const s = await offloadHarness(paths)
  const [moving, ...still] = paths
  const embeds = still.map((one) => new ExternalPresentation(s.manager, one, () => true))
  const own = new ExternalPresentation(s.manager, moving, () => true)
  try {
    for (const one of paths) await s.port.evict(one)
    await Promise.all([own, ...embeds].map((one) => one.refresh()))
    const disk = vi.spyOn(s.app.vault.adapter, 'readBinary')
    const redrawn = vi.fn(),
      followed = vi.fn()
    for (const one of embeds) one.subscribe(redrawn)
    own.subscribe(followed)
    for (let done = 0; done < 100; done++) s.manager.progress(moving, { done, total: 100 })
    s.manager.progress(moving, { done: 100, total: 100 })
    expect(own.value).toMatchObject({ state: 'downloading', progress: { done: 100, total: 100 } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(disk).not.toHaveBeenCalled()
    expect(redrawn).not.toHaveBeenCalled()
    expect(followed.mock.calls.length).toBeLessThan(10)
    s.manager.progress(moving)
    await vi.waitFor(() => expect(own.value.state).toBe('remote'))
    // The finished download reaches its own embed, and still no other one.
    await s.port.hydrate(moving)
    await vi.waitFor(() => expect(own.value).toMatchObject({ hydrated: true }))
    await vi.waitFor(() => expect(own.value.progress).toBeUndefined())
    expect(redrawn).not.toHaveBeenCalled()
  } finally {
    for (const one of [own, ...embeds]) one.dispose()
    s.close()
  }
})
