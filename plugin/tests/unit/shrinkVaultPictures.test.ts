import { expect, it, vi } from 'vitest'
import type { App } from 'obsidian'
import { buildFakeVault } from '../helpers/fakeVault'
import { shrinkVaultPictures } from '@/media/shrinkVaultPictures'
import { encodeSmaller } from '@/media/shrinkEncoding'
import { shrinkOriginals } from '@/media/shrinkOriginals'
import { GlobalStore } from '@/stores/GlobalStore'
import { NATIVE_READ_DEADLINE_MS } from '@/sync/nativeReadDeadline'
import { pathCoordinatorOf } from '@/sync/pathCoordinator'
import { pictureRun, unloadPictureRun } from '@/media/pictureRun'
import { unfinishedPictureWrite, withPictureWork } from '@/media/shrinkWork'
import { ChangeTracker } from '@/ai/rewind/ChangeTracker'

vi.mock('@/media/shrinkEncoding', () => ({ encodeSmaller: vi.fn() }))

it('publishes through the checked receiver with rewind tracking installed', async () => {
  const fake = buildFakeVault([{ path: 'sample.jpg', content: 'original' }])
  const app = fake as unknown as App
  const file = fake.vault.getFileByPath('sample.jpg')!
  const item = { ...file.stat, path: file.path, kind: 'jpeg' as const }
  const tracker = ChangeTracker.install(app)
  const modify = fake.vault.modifyBinary.bind(fake.vault)
  vi.spyOn(fake.vault, 'modifyBinary').mockImplementation((target, bytes) =>
    pathCoordinatorOf(app.vault).run([target.path], () => modify(target, bytes))
  )
  try {
    vi.mocked(encodeSmaller).mockResolvedValueOnce({ bytes: Uint8Array.of(1).buffer })
    const report = vi.fn()
    expect(
      await shrinkVaultPictures(
        app,
        [item],
        {
          largest: 320,
          mobile: false,
          keep: true,
          stopped: () => false,
        },
        report
      )
    ).toMatchObject({ finish: 'complete' })
    expect(report).toHaveBeenCalledWith(item, { saved: item.size - 1 })
  } finally {
    tracker.uninstall()
  }
})

it.each(['deadline', 'stop', 'backup'] as const)(
  'reports an unsettled write on %s and keeps exclusion until it drains',
  async (mode) => {
    const fake = buildFakeVault([{ path: 'sample.jpg', content: 'original' }])
    const app = fake as unknown as App
    const file = fake.vault.getFileByPath('sample.jpg')!
    const item = { ...file.stat, path: file.path, kind: 'jpeg' as const }
    const held = Promise.withResolvers<void>()
    const stop = new AbortController()
    const write = vi.spyOn(fake.vault, 'modifyBinary')
    const writeBackup = fake.vault.adapter.writeBinary.bind(fake.vault.adapter)
    const backup = vi.spyOn(fake.vault.adapter, 'writeBinary')
    if (mode === 'backup')
      backup.mockImplementationOnce(async (path, bytes) => {
        await held.promise
        await writeBackup(path, bytes)
      })
    else write.mockReturnValue(held.promise)
    const report = vi.fn()
    vi.mocked(encodeSmaller).mockResolvedValueOnce({ bytes: Uint8Array.of(1).buffer })
    vi.useFakeTimers()
    try {
      const pending = shrinkVaultPictures(
        app,
        [item],
        {
          largest: 320,
          mobile: false,
          keep: false,
          stopped: () => stop.signal.aborted,
          stopSignal: stop.signal,
        },
        report
      )
      await vi.waitFor(() => expect(mode === 'backup' ? backup : write).toHaveBeenCalledOnce())
      if (mode === 'stop') {
        stop.abort()
        let finished = false
        void pending.then(() => {
          finished = true
        })
        await vi.advanceTimersByTimeAsync(NATIVE_READ_DEADLINE_MS - 1)
        expect(finished).toBe(false)
        await vi.advanceTimersByTimeAsync(1)
      } else await vi.advanceTimersByTimeAsync(120_000)
      expect(await pending).toMatchObject({
        finish: 'storage',
        recoveryPath: mode === 'backup' ? undefined : expect.stringContaining(item.path),
      })
      unloadPictureRun(app.vault)
      expect(unfinishedPictureWrite(app.vault)).toBe(true)
      const reopened = pictureRun(app.vault)
      await reopened.start(app, [item], { largest: 320, mobile: false, keep: false })
      expect(reopened.state.phase).toBe('idle')
      const otherAction = vi.fn(async () => {})
      await expect(withPictureWork(app.vault, otherAction)).rejects.toThrow('has not settled')
      expect(otherAction).not.toHaveBeenCalled()
      held.resolve()
      await vi.waitFor(() => expect(unfinishedPictureWrite(app.vault)).toBe(false))
      expect(unfinishedPictureWrite(app.vault)).toBe(false)
      expect(report).not.toHaveBeenCalled()
      expect(await shrinkOriginals(app).collect()).toHaveLength(mode === 'backup' ? 0 : 1)
      if (mode === 'backup') expect(write).not.toHaveBeenCalled()
    } finally {
      held.resolve()
      vi.useRealTimers()
    }
  }
)

it.each(['pre-write timeout', 'backup verification timeout', 'sidecar cleanup'] as const)(
  'accounts for %s without offering a false original',
  async (mode) => {
    const fake = buildFakeVault([{ path: 'sample.jpg', content: 'original' }])
    const app = fake as unknown as App
    const file = fake.vault.getFileByPath('sample.jpg')!
    const item = { ...file.stat, path: file.path, kind: 'jpeg' as const }
    const adapter = fake.vault.adapter
    const readText = adapter.read.bind(adapter)
    let verifyingBackup = false
    vi.spyOn(adapter, 'read').mockImplementation((path) => {
      if (mode === 'backup verification timeout' && path.includes('/.records/')) {
        verifyingBackup = true
        return new Promise(() => {})
      }
      return readText(path)
    })
    const read = adapter.readBinary.bind(adapter)
    const remove = adapter.remove.bind(adapter)
    let sourceReads = 0
    vi.spyOn(adapter, 'readBinary').mockImplementation((path) => {
      if (path === item.path && ++sourceReads === 2 && mode === 'pre-write timeout')
        return new Promise(() => {})
      return read(path)
    })
    vi.spyOn(adapter, 'remove').mockImplementation((path) =>
      mode === 'sidecar cleanup' && path.includes('/.records/')
        ? Promise.reject(new Error('sidecar unavailable'))
        : remove(path)
    )
    vi.mocked(encodeSmaller).mockResolvedValueOnce({ bytes: Uint8Array.of(1).buffer })
    const report = vi.fn()
    vi.useFakeTimers()
    try {
      const pending = shrinkVaultPictures(
        app,
        [item],
        { largest: 320, mobile: false, keep: false, stopped: () => false },
        report
      )
      if (mode !== 'sidecar cleanup') {
        await vi.waitFor(() =>
          expect(mode === 'pre-write timeout' ? sourceReads === 2 : verifyingBackup).toBe(true)
        )
        await vi.advanceTimersByTimeAsync(NATIVE_READ_DEADLINE_MS)
      }
      expect(await pending).toEqual({ finish: 'storage', recoveryPath: undefined })
      expect(await shrinkOriginals(app).collect()).toEqual([])
      if (mode === 'sidecar cleanup')
        expect(report).toHaveBeenCalledWith(item, { saved: item.size - 1 })
      else expect(report).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  }
)

it('does not replace a picture edited with the same size and timestamp while its backup is written', async () => {
  const path = 'sample.jpg'
  const fake = buildFakeVault([{ path, content: 'original' }])
  const app = fake as unknown as App
  Object.assign(GlobalStore.getInstance(), { _app: app })
  const file = fake.vault.getFileByPath(path)!
  const snapshot = { ...file.stat, path, kind: 'jpeg' as const }
  const edited = new TextEncoder().encode('modified').buffer
  const write = fake.vault.adapter.writeBinary.bind(fake.vault.adapter)
  let editedDuringBackup = false
  vi.spyOn(fake.vault.adapter, 'writeBinary').mockImplementation(async (target, bytes) => {
    await write(target, bytes)
    if (!editedDuringBackup && target.endsWith('/' + path)) {
      editedDuringBackup = true
      await write(path, edited)
      Object.assign(file.stat, snapshot)
    }
  })
  const stat = fake.vault.adapter.stat.bind(fake.vault.adapter)
  vi.spyOn(fake.vault.adapter, 'stat').mockImplementation(async (target) => {
    const info = await stat(target)
    return target === path && info ? { ...info, mtime: snapshot.mtime } : info
  })
  vi.mocked(encodeSmaller).mockResolvedValueOnce({ bytes: Uint8Array.of(1).buffer })
  const report = vi.fn()
  await shrinkVaultPictures(
    app,
    [snapshot],
    { largest: 320, mobile: false, keep: true, stopped: () => false },
    report
  )
  expect(editedDuringBackup).toBe(true)
  expect(report).toHaveBeenCalledWith(snapshot, { reason: 'changed' })
  expect(await fake.vault.adapter.readBinary(path)).toEqual(edited)
  expect(await shrinkOriginals(app).collect()).toEqual([])
})

it.each([
  [0.25, false],
  [0.75, false],
  [0.75, true],
] as const)(
  'accepts fractional native mtime %s and detects submillisecond changes (%s)',
  async (fraction, changed) => {
    const app = buildFakeVault([{ path: 'sample.jpg', content: 'sample picture' }])
    const { vault } = app
    const file = vault.getFileByPath('sample.jpg')!
    const stat = vault.adapter.stat.bind(vault.adapter)
    let mtime = file.stat.mtime + fraction
    const initialMtime = mtime
    file.stat.mtime = Math.round(mtime)
    vi.spyOn(vault.adapter, 'stat').mockImplementation(async (path) => {
      const info = await stat(path)
      return info && path === file.path ? { ...info, mtime } : info
    })
    vi.mocked(encodeSmaller).mockImplementationOnce(async () => {
      if (changed) mtime += 0.125
      return changed ? { bytes: Uint8Array.of(1).buffer } : { reason: 'small' }
    })
    const report = vi.fn()
    await shrinkVaultPictures(
      app as unknown as App,
      [{ path: file.path, kind: 'jpeg', size: file.stat.size, mtime: file.stat.mtime }],
      { largest: 320, mobile: false, keep: true, stopped: () => false },
      report
    )
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ path: file.path }), {
      reason: changed ? 'changed' : 'small',
    })
    if (changed) expect(mtime).toBe(initialMtime + 0.125)
  }
)

it('restores the first Unicode spelling and leaves the second for a separate run', async () => {
  const paths = ['sample-\u00e9.jpg', 'sample-e\u0301.jpg']
  const fake = buildFakeVault(
    paths.map((path) => ({ path, content: path })),
    { sensitiveNames: true }
  )
  const app = fake as unknown as App
  Object.assign(GlobalStore.getInstance(), { _app: app })
  const items = app.vault
    .getFiles()
    .map((file) => ({ ...file.stat, path: file.path, kind: 'jpeg' as const }))
  const report = vi.fn()
  vi.mocked(encodeSmaller).mockResolvedValue({ bytes: Uint8Array.of(1).buffer })
  await shrinkVaultPictures(
    app,
    items,
    { largest: 320, mobile: false, keep: true, stopped: () => false },
    report
  )
  expect(report).toHaveBeenLastCalledWith(items[1], { reason: 'separately' })
  const store = shrinkOriginals(app)
  const [copy, ...others] = await store.collect()
  expect(others).toEqual([])
  expect(copy).toMatchObject({ root: expect.any(String), path: paths[0] })
  expect(await fake.vault.adapter.stat(copy.root + '/' + paths[1])).toBeNull()
  expect((await store.restore([copy])).restored).toBe(1)
  for (const path of paths)
    expect(await fake.vault.adapter.readBinary(path)).toEqual(new TextEncoder().encode(path).buffer)
})

it.each([true, false])(
  'skips finalization after a root storage read timeout (keep: %s)',
  async (keep) => {
    const paths = ['sample-complete.jpg', 'sample-missing.jpg']
    const fake = buildFakeVault(paths.map((path) => ({ path, content: 'sample picture' })))
    const app = fake as unknown as App
    Object.assign(GlobalStore.getInstance(), { _app: app })
    const { adapter } = fake.vault
    const stat = adapter.stat.bind(adapter)
    const list = adapter.list.bind(adapter)
    vi.spyOn(adapter, 'stat').mockImplementation((path) =>
      path === paths[1] ? Promise.resolve(null) : stat(path)
    )
    const listed = vi
      .spyOn(adapter, 'list')
      .mockImplementation((path) => (path === '' ? new Promise(() => {}) : list(path)))
    const write = vi.spyOn(adapter, 'write')
    const prune = vi.spyOn(adapter, 'rmdir')
    vi.mocked(encodeSmaller).mockResolvedValue({ bytes: Uint8Array.of(1).buffer })
    const items = app.vault
      .getFiles()
      .map((file) => ({ ...file.stat, path: file.path, kind: 'jpeg' as const }))
    vi.useFakeTimers()
    try {
      const report = vi.fn()
      const run = shrinkVaultPictures(
        app,
        items,
        { largest: 320, mobile: false, keep, stopped: () => false },
        report
      )
      await vi.waitFor(() => expect(listed).toHaveBeenCalledWith(''))
      await vi.advanceTimersByTimeAsync(NATIVE_READ_DEADLINE_MS)
      expect((await run).finish).toBe('storage')
      expect(report).toHaveBeenCalledWith(items[0], { saved: items[0].size - 1 })
      expect(write.mock.calls.some(([name]) => name.endsWith('.summary.json'))).toBe(false)
      expect(prune).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  }
)

it('rediscovers and restores a late original after another picture keeps the folder listed', async () => {
  const paths = ['sample-kept.jpg', 'sample-late.jpg']
  const source = 'sample picture'
  const fake = buildFakeVault(paths.map((path) => ({ path, content: source })))
  const app = fake as unknown as App
  Object.assign(GlobalStore.getInstance(), { _app: app })
  const originals = new TextEncoder().encode(source).buffer
  const partial = Uint8Array.of(7, 8).buffer
  const modify = fake.vault.modifyBinary
  vi.spyOn(fake.vault, 'modifyBinary').mockImplementation(async function (
    this: typeof fake.vault,
    file,
    bytes
  ) {
    return modify.call(this, file, file.path === paths[1] ? partial : bytes)
  })
  vi.mocked(encodeSmaller).mockResolvedValue({ bytes: Uint8Array.of(1).buffer })
  const items = app.vault
    .getFiles()
    .map((file) => ({ ...file.stat, path: file.path, kind: 'jpeg' as const }))
  const result = await shrinkVaultPictures(
    app,
    items,
    { largest: 320, mobile: false, keep: true, stopped: () => false },
    vi.fn()
  )
  expect(result.finish).toBe('storage')
  vi.mocked(fake.vault.modifyBinary).mockRestore()

  const store = shrinkOriginals(app)
  const listed = await store.collect()
  const late = listed.find((item) => item.path === paths[1])!
  const retained = listed.find((item) => item.path === paths[0])!
  expect(listed).toHaveLength(2)
  expect(late.root).toBe(retained.root)
  const archive = late.root + '/' + late.path
  const { adapter } = fake.vault
  await adapter.remove(archive)
  await adapter.writeBinary(retained.path, partial)
  expect(await store.remove(listed)).toBe(1)
  expect(await shrinkOriginals(app).collect()).toEqual([retained])
  await adapter.writeBinary(archive, originals)
  const reopened = shrinkOriginals(app)
  expect(await reopened.collect()).toEqual(expect.arrayContaining([retained, late]))
  expect(await reopened.restore([late])).toEqual({ left: [], restored: 1 })
  expect(await shrinkOriginals(app).collect()).toEqual([retained])
  expect(await adapter.readBinary(late.path)).toEqual(originals)
})
