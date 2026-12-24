import { afterEach, expect, it, vi } from 'vitest'
import { ExpectedWrites, MemoryStateStore, sha256 } from '@abele/sync-sdk/core'
import type { ChangeItem } from '@abele/sync-sdk/protocol'
import { PullPlacer } from '../../node_modules/@abele/sync-sdk/dist/internal/core/pullPlace.js'
import { BoundedVaultIo } from '@/sync/boundedVaultIo'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { PathCoordinator, coordinatedFileSystem } from '@/sync/pathCoordinator'
import { CHECKED_LEASE_MS } from '@/sync/vaultPathLinks'
import { buildFakeVault } from '../helpers/fakeVault'

const MIB = 1024 * 1024
const ROOT = '.obsidian/plugins/abele/sync-conditional'
const PATH = 'sample.bin'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it.each([
  ['shrinks', 9 * MIB + 1, 1024],
  ['grows', 1024, 9 * MIB + 1],
  ['grows from large', 9 * MIB + 1, 12 * MIB],
  ['keeps its size', 9 * MIB + 1, 9 * MIB + 1],
])('replaces a pulled file that %s where files cannot be read in chunks', async (_, from, to) => {
  const app = buildFakeVault([], { appendBinary: true })
  const disk = new ObsidianFileSystem(app as never)
  const state = new MemoryStateStore()
  const place = async (bytes: Uint8Array, version: string, mtime: number) => {
    const sha = await sha256(bytes)
    const placer = new PullPlacer(
      {
        getBlob: async () => bytes,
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
  const old = new Uint8Array(from).fill(17),
    next = new Uint8Array(to).fill(31)
  expect(await place(old, 'sample-version', 10)).toBe(true)
  expect(await place(next, 'sample-next', 20)).toBe(true)
  const settled = async () => {
    expect((await state.get(PATH))?.sha).toBe(await sha256(next))
    const now = new Uint8Array(await app.vault.adapter.readBinary(PATH))
    expect(await sha256(now)).toBe(await sha256(next))
    expect((await app.vault.adapter.list('')).files).toEqual([PATH])
    const kept = (await app.vault.adapter.list(ROOT + '/trash')).folders
    expect(kept).toHaveLength(1)
    const victim = new Uint8Array(await app.vault.adapter.readBinary(kept[0] + '/victim'))
    expect(await sha256(victim)).toBe(await sha256(old))
    expect((await app.vault.adapter.list(ROOT + '/active')).files).toEqual([])
  }
  await settled()
  app.vault.adapter = new Proxy(app.vault.adapter, {})
  await new ObsidianFileSystem(app as never).recoverConditionalFiles()
  await settled()
})

const LARGE = 200 * MIB
const old = new Uint8Array(777).fill(41)
const incoming = new TextEncoder().encode('incoming sample')

/** The old file is a stand-in that every stat reports as 200 MiB. */
async function largeVault(chunks: boolean, step?: (after: boolean, method: string) => void) {
  const app = buildFakeVault([])
  await app.vault.adapter.writeBinary(PATH, old.slice().buffer, { mtime: 1000 })
  const bare = { ...app.vault.adapter }
  const methods = [
    'stat',
    'list',
    'readBinary',
    'writeBinary',
    'rename',
    'remove',
    'mkdir',
  ] as const
  // The path gate keeps the methods it finds first, so these are there before it.
  for (const method of methods) {
    const original = app.vault.adapter[method].bind(app.vault.adapter) as (
      ...args: unknown[]
    ) => Promise<unknown>
    app.vault.adapter[method] = (async (...args: unknown[]) => {
      step?.(false, method)
      const answer = await original(...args)
      step?.(true, method)
      return method === 'stat' && (answer as { size: number } | null)?.size === old.length
        ? { ...(answer as object), size: LARGE }
        : answer
    }) as never
  }
  const reading = { victim: async () => {} }
  if (chunks) {
    vi.spyOn(BoundedVaultIo.prototype, 'canReplayStage').mockResolvedValue(true)
    vi.spyOn(BoundedVaultIo.prototype, 'fingerprint').mockImplementation(async (path) => {
      const stat = (await app.vault.adapter.stat(path))!
      const bytes = new Uint8Array(await app.vault.adapter.readBinary(path))
      if (path.endsWith('/victim')) await reading.victim()
      return { size: stat.size, mtime: stat.mtime, sha: await sha256(bytes) } as never
    })
  } else {
    // The receipt of a live pull vouches for the public file, and only until it is moved.
    const own = Reflect.get(BoundedVaultIo.prototype, 'fingerprint')
    vi.spyOn(BoundedVaultIo.prototype, 'fingerprint').mockImplementation(async function (
      this: BoundedVaultIo,
      path,
      ...rest
    ) {
      if (path.endsWith('/victim')) await reading.victim()
      const stat = path === PATH ? await app.vault.adapter.stat(path) : null
      return stat?.size === LARGE
        ? ({ size: LARGE, mtime: stat.mtime, sha: await sha256(old) } as never)
        : own.call(this, path, ...rest)
    })
  }
  const expected = { size: LARGE, mtime: 1000, sha: await sha256(old) }
  const replace = (disk: ObsidianFileSystem) =>
    disk.conditionalFile({
      path: PATH,
      expected,
      effect: { kind: 'write', bytes: incoming, mtime: 2000 },
    })
  const at = async (path: string) => {
    const bytes = new Uint8Array(await bare.readBinary.call(app.vault.adapter, path))
    if (bytes.length === old.length && bytes.every((byte) => byte === 41)) return 'old'
    return new TextDecoder().decode(bytes)
  }
  return { app, replace, at, reading }
}

it('lets a save through while the replaced 200 MB file is still being read', async () => {
  vi.useFakeTimers()
  const loud = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { app, replace, at, reading } = await largeVault(true)
  let started = false
  reading.victim = async () => {
    started = true
    await new Promise((resolve) => setTimeout(resolve, 30 * CHECKED_LEASE_MS))
  }
  const disk = new ObsidianFileSystem(app as never)
  const result = replace(disk)
  await vi.advanceTimersByTimeAsync(100)
  expect(started).toBe(true)
  // The new file already stands in its place, so nothing sees the path empty meanwhile.
  expect(await at(PATH)).toBe('incoming sample')
  let saved = false
  const save = app.vault.adapter
    .writeBinary(PATH, new TextEncoder().encode('later save').buffer, { mtime: 3000 })
    .then(() => {
      saved = true
    })
  await vi.advanceTimersByTimeAsync(100)
  expect(saved).toBe(true)
  await vi.advanceTimersByTimeAsync(40 * CHECKED_LEASE_MS)
  await save
  expect(await result).toBe(true)
  expect(await at(PATH)).toBe('later save')
  expect((await app.vault.adapter.list('')).files).toEqual([PATH])
  expect(loud).not.toHaveBeenCalled()
})

it.each([
  { chunks: true, after: false },
  { chunks: true, after: true },
  { chunks: false, after: false },
  { chunks: false, after: true },
])(
  'recovers from a kill at every step of a large replacement: chunks=$chunks, after=$after',
  async ({ chunks, after }) => {
    let finished = false,
      restored = 0,
      published = 0,
      copied = 0
    for (let cut = 1; !finished; cut++) {
      expect(cut).toBeLessThan(300)
      vi.restoreAllMocks()
      let steps = 0,
        armed = false,
        dead = false
      const { app, replace, at } = await largeVault(chunks, (done) => {
        if (!armed) return
        // A killed app issues nothing more, and never hears about its last step.
        if (dead) throw new Error('Sample app killed')
        if (done === after && ++steps === cut) {
          dead = true
          throw new Error('Sample app killed')
        }
      })
      const disk = new ObsidianFileSystem(app as never)
      armed = true
      const result = await replace(disk).catch(() => 'killed')
      armed = false
      finished = !dead
      if (finished) expect(result).toBe(true)
      app.vault.adapter = new Proxy(app.vault.adapter, {})
      const restarted = new ObsidianFileSystem(app as never)
      await restarted.recoverConditionalFiles()
      const where = `step ${cut}`
      const active = await app.vault.adapter.list(ROOT + '/active').catch(() => ({ files: [] }))
      expect(active.files, where).toEqual([])
      const visible = await Promise.all(
        (await app.vault.adapter.list('')).files.map(async (path) => [path, await at(path)])
      )
      const standing = visible.find(([path]) => path === PATH)?.[1]
      expect(['old', 'incoming sample'], where).toContain(standing)
      // Whatever else came back is a whole version, never a torn one.
      for (const [, content] of visible)
        expect(['old', 'incoming sample'], where).toContain(content)
      if (standing === 'old') {
        restored++
        expect(await replace(restarted), where).toBe(true)
      } else {
        published++
        // Killed between publication and its completion mark: nothing on such a host proves
        // the new file is ours, so the old one comes back beside it instead of in private.
        if (visible.length > 1) {
          copied++
          expect(visible.map(([, content]) => content).sort(), where).toEqual([
            'incoming sample',
            'old',
          ])
          expect(await app.vault.adapter.list(ROOT + '/trash').catch(() => null), where).toBeNull()
          continue
        }
      }
      expect(await at(PATH), where).toBe('incoming sample')
      const kept = (await app.vault.adapter.list(ROOT + '/trash')).folders
      const victims = await Promise.all(kept.map((folder) => at(folder + '/victim')))
      expect(victims, where).toEqual(['old'])
    }
    expect(restored).toBeGreaterThan(0)
    expect(published - copied).toBeGreaterThan(1)
    expect(copied).toBe(1)
  },
  60000
)

it('brings back an old file that visibly changed where it cannot be read again', async () => {
  const { app, replace, at, reading } = await largeVault(false)
  reading.victim = async () => {
    throw new Error('Sample app killed')
  }
  await expect(replace(new ObsidianFileSystem(app as never))).rejects.toThrow('killed')
  reading.victim = async () => {}
  const [folder] = (await app.vault.adapter.list(ROOT + '/objects')).folders
  await app.vault.adapter.writeBinary(folder + '/victim', old.slice().buffer, { mtime: 5000 })
  app.vault.adapter = new Proxy(app.vault.adapter, {})
  await new ObsidianFileSystem(app as never).recoverConditionalFiles()
  expect(await at(PATH)).toBe('incoming sample')
  const copy = (await app.vault.adapter.list('')).files.find((path) => path !== PATH)!
  expect(copy).toContain('Conflicted copy')
  expect(await at(copy)).toBe('old')
})
