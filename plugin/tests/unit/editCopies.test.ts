import { expect, it } from 'vitest'
import { MemoryFileSystem, MemoryStateStore } from '@abele/sync-sdk/core'
import { vi } from 'vitest'
import { EditCopies, EDIT_COPIES_KEY } from '@/sync/editCopies'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { buildFakeVault } from '../helpers/fakeVault'

it('validates retained history once for a batch and rechecks it once inside the durable transaction', async () => {
  const fs = new MemoryFileSystem(),
    store = new MemoryStateStore(),
    copies = new EditCopies()
  copies.expect(['sample'])
  copies.register('sample', store, () => true)
  await fs.writeAtomic('retained.md', new Uint8Array([1]), 10)
  await copies.capture(fs, ['retained.md'])
  const paths = Array.from({ length: 8 }, (_, i) => 'changed-' + i + '.md')
  for (const path of paths) await fs.writeAtomic(path, new Uint8Array([2]), 20)
  const { read, write } = observeMetadata(store)
  await copies.capture(fs, paths)
  expect(read.mock.calls.filter(([key]) => key === EDIT_COPIES_KEY)).toHaveLength(2)
  expect(write.mock.calls.filter(([key]) => key === EDIT_COPIES_KEY)).toHaveLength(1)
  expect((await copies.list(store)).map((copy) => copy.path).sort()).toEqual(
    ['retained.md', ...paths].sort()
  )
})

it('preserves a large placement batch without rewriting every accumulated byte for each file', async () => {
  const fs = new MemoryFileSystem(),
    store = new MemoryStateStore(),
    copies = new EditCopies()
  copies.expect(['connection'])
  copies.register('connection', store, () => true)
  const paths = Array.from({ length: 4 }, (_, i) => 'plugin-' + i + '.js')
  for (const path of paths) await fs.writeAtomic(path, new Uint8Array(65536).fill(255), 10)
  const { write } = observeMetadata(store)
  await copies.capture(fs, paths)
  expect((await copies.list(store)).map((one) => one.path)).toEqual(paths)
  const written = write.mock.calls
    .filter(([key]) => key === EDIT_COPIES_KEY)
    .reduce((total, [, value]) => total + value.length, 0)
  expect(written).toBeLessThan(4 * 65536 * 6)
})

it('never reads excluded installed code while preserving a directory placement', async () => {
  const fs = new MemoryFileSystem(),
    copies = new EditCopies()
  await fs.writeAtomic('.obsidian/plugins/abele/main.js', new Uint8Array([1]), 10)
  copies.expect(['connection'])
  copies.register('connection', new MemoryStateStore(), () => false)
  const read = vi.spyOn(fs, 'read')
  await copies.capture(fs, ['.obsidian/plugins/abele/main.js'])
  expect(read).not.toHaveBeenCalled()
})

it('persists an independent immutable copy for every destination before a fast result replaces it', async () => {
  const fs = new MemoryFileSystem(),
    a = new MemoryStateStore(),
    b = new MemoryStateStore()
  const copies = new EditCopies()
  copies.expect(['fast', 'offline'])
  copies.register('fast', a, () => true)
  copies.register('offline', b, () => true)
  await fs.writeAtomic('sample.md', new TextEncoder().encode('local edit'), 12)
  await copies.capture(fs, ['sample.md'])
  await fs.writeAtomic('sample.md', new TextEncoder().encode('server result'), 20)
  const first = await copies.list(a),
    second = await copies.list(b)
  expect(first[0].bytes).toEqual([...new TextEncoder().encode('local edit')])
  expect(second[0].bytes).toEqual(first[0].bytes)
  first[0].bytes[0] = 0
  expect((await copies.list(a))[0].bytes).toEqual(second[0].bytes)
  expect((await copies.list(b))[0].mtime).toBe(12)
  expect((await copies.list(b))[0].base).toBeNull()
})

it('holds placement when retained immutable bytes no longer match their recorded hash', async () => {
  const fs = new MemoryFileSystem(),
    store = new MemoryStateStore(),
    copies = new EditCopies()
  copies.expect(['destination'])
  copies.register('destination', store, () => true)
  await fs.writeAtomic('sample.md', new Uint8Array([1]), 10)
  await copies.capture(fs, ['sample.md'])
  const retained = await copies.list(store)
  retained[0].bytes = [2]
  await store.setMeta(EDIT_COPIES_KEY, JSON.stringify(retained))
  await expect(copies.capture(fs, ['sample.md'])).rejects.toThrow(/recovery|integrity/)
  expect(await fs.read('sample.md')).toEqual(new Uint8Array([1]))
})

it('retains simultaneous edits on unrelated paths in each destination', async () => {
  const fs = new MemoryFileSystem(),
    store = new MemoryStateStore(),
    copies = new EditCopies()
  copies.expect(['destination'])
  copies.register('destination', store, () => true)
  await fs.writeAtomic('one.md', new Uint8Array([1]), 10)
  await fs.writeAtomic('two.md', new Uint8Array([2]), 10)
  await Promise.all([copies.capture(fs, ['one.md']), copies.capture(fs, ['two.md'])])
  expect((await copies.list(store)).map((copy) => copy.path).sort()).toEqual(['one.md', 'two.md'])
})

it('refuses replacement if an expected destination cannot persist its copy', async () => {
  const fs = new MemoryFileSystem(),
    copies = new EditCopies()
  copies.expect(['unready'])
  await fs.writeAtomic('sample.md', new Uint8Array([1]), 10)
  await expect(copies.capture(fs, ['sample.md'])).rejects.toThrow(/capture/)
  expect(await fs.read('sample.md')).toEqual(new Uint8Array([1]))
})

it('permits offload of a large acknowledged mobile file without a fresh read or another preserved copy', async () => {
  const fs = new MemoryFileSystem(),
    store = new MemoryStateStore(),
    copies = new EditCopies()
  const size = 200 * 1024 * 1024,
    sha = 'a'.repeat(64),
    path = 'sample.bin'
  const base = {
    path,
    wirePath: path,
    fileId: 'sample-file',
    versionId: 'sample-version',
    sha,
    size,
    mtime: 10,
  }
  await store.put(base)
  fs.stat = async () => ({ path, size, mtime: 10 })
  fs.fingerprint = vi.fn(async () => {
    throw new Error('Bounded file reads are unavailable; the fallback limit is 50 MiB')
  })
  const receipt = vi.fn(async () => ({ size, sha, mtime: 10 }))
  const open = vi.fn(async () => {
    throw new Error('Unexpected large preservation read')
  })
  fs.openRead = open
  copies.expect(['sample'])
  copies.register('sample', store, () => true)
  await copies.capture(fs, [path], receipt)
  expect(receipt).toHaveBeenCalledWith(path)
  expect(fs.fingerprint).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
  expect(await copies.list(store)).toEqual([])
  receipt.mockRejectedValueOnce(new Error('Recorded file changed; file kept'))
  await expect(copies.capture(fs, [path], receipt)).rejects.toThrow('Recorded file changed')
  expect(await store.get(path)).toEqual(base)
})

function observeMetadata(store: MemoryStateStore) {
  const read = vi.fn(),
    write = vi.fn()
  const get = store.getMeta.bind(store),
    set = store.setMeta.bind(store)
  vi.spyOn(store, 'getMeta').mockImplementation(async (key) => {
    read(key)
    return get(key)
  })
  vi.spyOn(store, 'setMeta').mockImplementation(async (key, value) => {
    write(key, value)
    return set(key, value)
  })
  const transaction = store.transaction.bind(store)
  vi.spyOn(store, 'transaction').mockImplementation((fn) =>
    transaction(async (tx) => {
      const set = tx.setMeta.bind(tx)
      vi.spyOn(tx, 'setMeta').mockImplementation(async (key, value) => {
        write(key, value)
        return set(key, value)
      })
      return fn(tx)
    })
  )
  return { read, write }
}

const ARCHIVE_LIMIT = 256 * 1024 * 1024
/** The real staging filesystem, so a leaked private copy shows up in its own inventory. */
async function stagedVault(files: Record<string, string>, destinations = ['sample']) {
  const app = buildFakeVault(
    Object.entries(files).map(([path, content]) => ({ path, content, mtime: 1000 }))
  )
  const fs = new ObsidianFileSystem(app as never)
  const copies = new EditCopies()
  copies.expect(destinations)
  const stores = destinations.map((id) => {
    const store = new MemoryStateStore()
    copies.register(id, store, () => true)
    return store
  })
  const stages = async () => (await Array.fromAsync(fs.listStages())).map((stage) => stage.id)
  return { app, fs, copies, stores, stages }
}

it('checks the archive limit before staging, so refused retries leave no private copy', async () => {
  const { app, fs, copies, stages } = await stagedVault({ 'sample.bin': 'local edit' })
  vi.spyOn(copies, 'list').mockResolvedValue([
    {
      id: 'kept',
      path: 'older.bin',
      sha: 'a'.repeat(64),
      mtime: 1,
      bytes: [],
      source: { id: 'kept-stage', size: ARCHIVE_LIMIT - 1 },
      base: null,
    },
  ])
  const begin = vi.spyOn(fs, 'beginAtomicWrite')
  for (let attempt = 0; attempt < 2; attempt++)
    await expect(copies.capture(fs, ['sample.bin'])).rejects.toThrow('budget reached')
  expect(begin).not.toHaveBeenCalled()
  expect(await stages()).toEqual([])
  expect(await app.vault.adapter.read('sample.bin')).toBe('local edit')
})

it('discards every private copy of a capture that a later local edit refuses', async () => {
  const { fs, copies, stores, stages } = await stagedVault({ 'a.bin': 'first', 'b.bin': 'second' })
  const stat = fs.stat.bind(fs)
  let looks = 0
  vi.spyOn(fs, 'stat').mockImplementation(async (path) => {
    const info = await stat(path)
    return path === 'b.bin' && ++looks % 2 === 0 ? { ...info!, mtime: 2000 } : info
  })
  for (let attempt = 0; attempt < 2; attempt++)
    await expect(copies.capture(fs, ['a.bin', 'b.bin'])).rejects.toThrow('changed during capture')
  expect(looks).toBe(4)
  expect(await stages()).toEqual([])
  expect(await copies.list(stores[0])).toEqual([])
})

it('discards the private copy when its archive record is not saved', async () => {
  const { fs, copies, stores, stages } = await stagedVault({ 'sample.bin': 'local edit' })
  vi.spyOn(stores[0], 'transaction').mockRejectedValue(new Error('storage refused'))
  await expect(copies.capture(fs, ['sample.bin'])).rejects.toThrow('storage refused')
  expect(await stages()).toEqual([])
})

it('keeps the private copy when its record was saved but the acknowledgement was lost', async () => {
  const { fs, copies, stores, stages } = await stagedVault({ 'sample.bin': 'local edit' })
  const transaction = stores[0].transaction.bind(stores[0])
  vi.spyOn(stores[0], 'transaction').mockImplementationOnce(async (work) => {
    await transaction(work)
    throw new Error('acknowledgement lost')
  })
  await expect(copies.capture(fs, ['sample.bin'])).rejects.toThrow('acknowledgement lost')
  const [copy] = await copies.list(stores[0])
  expect(await stages()).toEqual([copy.source!.id])
  await copies.capture(fs, ['sample.bin'])
  expect(await stages()).toEqual([copy.source!.id])
})

it('keeps the private copy when the archive cannot tell whether it was recorded', async () => {
  const { fs, copies, stores, stages } = await stagedVault({ 'sample.bin': 'local edit' })
  const transaction = stores[0].transaction.bind(stores[0])
  const read = stores[0].getMeta.bind(stores[0])
  vi.spyOn(stores[0], 'transaction').mockImplementationOnce(async (work) => {
    await transaction(work)
    vi.spyOn(stores[0], 'getMeta').mockRejectedValue(new Error('storage closed'))
    throw new Error('acknowledgement lost')
  })
  await expect(copies.capture(fs, ['sample.bin'])).rejects.toThrow('acknowledgement lost')
  vi.spyOn(stores[0], 'getMeta').mockImplementation(read)
  expect(await stages()).toEqual([(await copies.list(stores[0]))[0].source!.id])
})

it('keeps a private copy one destination recorded when another destination fails', async () => {
  const { fs, copies, stores, stages } = await stagedVault({ 'sample.bin': 'local edit' }, [
    'first',
    'second',
  ])
  vi.spyOn(stores[1], 'transaction').mockRejectedValue(new Error('storage refused'))
  await expect(copies.capture(fs, ['sample.bin'])).rejects.toThrow('storage refused')
  const [copy] = await copies.list(stores[0])
  expect(await stages()).toEqual([copy.source!.id])
})

it('discards the duplicate private copy when two captures keep the same edit', async () => {
  const { fs, copies, stores, stages } = await stagedVault({ 'sample.bin': 'local edit' })
  await Promise.all([copies.capture(fs, ['sample.bin']), copies.capture(fs, ['sample.bin'])])
  const kept = await copies.list(stores[0])
  expect(kept).toHaveLength(1)
  expect(await stages()).toEqual([kept[0].source!.id])
})

it('sums the kept archive once per capture, however many files it adds', async () => {
  const kept = 30
  const measure = async (files: number) => {
    const { fs, copies } = await stagedVault(
      Object.fromEntries(Array.from({ length: files }, (_, at) => [`edit-${at}.bin`, 'edit ' + at]))
    )
    let reads = 0
    vi.spyOn(copies, 'list').mockImplementation(async () =>
      Array.from({ length: kept }, (_, at) => ({
        id: 'kept-' + at,
        path: `older-${at}.bin`,
        sha: 'a'.repeat(64),
        mtime: 1,
        bytes: [],
        get source() {
          reads++
          return { id: 'kept-stage-' + at, size: 1 }
        },
        base: null,
      }))
    )
    await copies.capture(
      fs,
      Array.from({ length: files }, (_, at) => `edit-${at}.bin`)
    )
    return reads
  }
  const one = await measure(1)
  expect(one).toBeGreaterThanOrEqual(kept)
  expect(await measure(12)).toBe(one)
})

it('counts the edits already taken in the same capture against the archive limit', async () => {
  const { fs, copies, stages } = await stagedVault({ 'a.bin': 'sixsix', 'b.bin': 'sixsiy' })
  vi.spyOn(copies, 'list').mockResolvedValue([
    {
      id: 'kept',
      path: 'older.bin',
      sha: 'a'.repeat(64),
      mtime: 1,
      bytes: [],
      source: { id: 'kept-stage', size: ARCHIVE_LIMIT - 10 },
      base: null,
    },
  ])
  const begin = vi.spyOn(fs, 'beginAtomicWrite')
  await expect(copies.capture(fs, ['a.bin', 'b.bin'])).rejects.toThrow('budget reached')
  expect(begin).toHaveBeenCalledTimes(1)
  expect(await stages()).toEqual([])
})
