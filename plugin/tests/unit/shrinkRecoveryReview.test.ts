// @vitest-environment node
import { desktopFsPort } from '../helpers/desktopRequire'
import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import type { App, DataAdapter } from 'obsidian'
import { expect, it, vi } from 'vitest'
import { hashPicture, shrinkOriginals } from '@/media/shrinkOriginals'
import { PictureWriteNotStarted, publishShrunkPicture, shrinkBatch } from '@/media/shrinkBatch'
import { buildFakeVault } from '../helpers/fakeVault'
import { GlobalStore } from '@/stores/GlobalStore'
import { collectMediaReferences } from '@/helpers/mediaReferences'
import { replacePicture } from '@/helpers/reduceImage'
import { NATIVE_READ_DEADLINE_MS } from '@/sync/nativeReadDeadline'

const root =
  '.trash/shrink-pictures-v2-2030-01-02T03-04-05.000Z-12345678-1234-1234-1234-123456789abc'
const original = Uint8Array.of(10, 20, 30).buffer
const written = Uint8Array.of(11, 12).buffer

async function withNative(run: (app: App, base: string, fsPort: typeof fs) => Promise<void>) {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'sample-shrink-')))
  const fsPort = { ...fs }
  desktopFsPort(fsPort)
  const adapter = Object.fromEntries(
    [
      'stat',
      'exists',
      'list',
      'mkdir',
      'read',
      'readBinary',
      'write',
      'writeBinary',
      'remove',
      'rmdir',
    ].map((key) => [
      key,
      () => {
        throw new Error('Bypassed guarded native disk')
      },
    ])
  )
  Object.assign(adapter, { fsPromises: fsPort, getFullPath: (path: string) => resolve(base, path) })
  try {
    await run({ vault: { adapter: adapter as unknown as DataAdapter } } as App, base, fsPort)
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
}

it('deletes only the confirmed listed pairs on a real guarded native disk', async () => {
  await withNative(async (app, base) => {
    const store = shrinkOriginals(app)
    await fs.mkdir(join(base, 'sample'))
    await fs.writeFile(join(base, 'sample/listed.jpg'), new Uint8Array(written))
    await fs.writeFile(join(base, 'sample/later.jpg'), new Uint8Array(written))
    await store.backup(root, 'sample/listed.jpg', original, written, () => {})
    await store.confirm(root, 'sample/listed.jpg')
    const listed = await store.collect()
    await store.backup(root, 'sample/later.jpg', original, written, () => {})
    await store.confirm(root, 'sample/later.jpg')
    await fs.writeFile(join(base, root, 'sample/.unrelated'), 'sample')
    await store.remove(listed)
    expect(await fs.readdir(join(base, root, 'sample'))).toEqual(['.unrelated', 'later.jpg'])
    expect(await fs.readdir(join(base, root, '.records'))).toHaveLength(2)
    await store.remove(await store.collect())
    expect(await fs.readdir(join(base, root, 'sample'))).toEqual(['.unrelated'])
    await expect(fs.stat(join(base, root, '.records'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

it.each([
  ['ENOTSUP', false],
  ['EINVAL', true],
  ['ENOSYS', false],
  ['EPERM', true],
  ['EIO', false],
  ['ENOSPC', true],
  ['ENOENT', false],
] as const)('classifies a native flush failure (%s, directory: %s)', async (code, directory) => {
  await withNative(async (app, base, fsPort) => {
    let calls = 0
    const open = fsPort.open
    fsPort.open = async (...args) => {
      const handle = await open(...args)
      if (String(args[0]) === join(base, root, directory ? 'Images' : 'Images/sample.jpg')) {
        handle.sync = async () => {
          calls++
          throw Object.assign(new Error('sample flush refused'), { code })
        }
      }
      return handle
    }
    const store = shrinkOriginals(app)
    const save = store.backup(root, 'Images/sample.jpg', original, written, () => {})
    if (['ENOTSUP', 'EINVAL', 'ENOSYS', 'EPERM'].includes(code))
      await expect(save).resolves.toBeUndefined()
    else await expect(save).rejects.toMatchObject({ code })
    expect(calls).toBeGreaterThan(0)
  })
})

it('keeps an unconfirmed copy from deletion, preserves damaged destination bytes and puts the original back', async () => {
  const app = buildFakeVault([{ path: 'Images/sample.jpg' }, { path: 'Images/already.jpg' }])
  Object.assign(GlobalStore.getInstance(), { _app: app })
  const store = shrinkOriginals(app as never)
  const damaged = Uint8Array.of(7, 8).buffer
  for (const path of ['Images/sample.jpg', 'Images/already.jpg']) {
    await store.backup(root, path, original, written, () => {})
    await app.vault.modifyBinary(
      app.vault.getFileByPath(path)!,
      path.includes('already') ? original : damaged
    )
  }
  expect(await store.remove(await store.collect())).toBe(2)
  expect((await store.restore(await store.collect())).restored).toBe(2)
  expect(await app.vault.readBinary(app.vault.getFileByPath('Images/sample.jpg')!)).toEqual(
    original
  )
  const held = (await app.vault.adapter.list(root + '/Images')).files
  expect(held).toHaveLength(1)
  expect(held[0]).toContain('/sample (before restore).jpg')
  expect(await app.vault.adapter.readBinary(held[0])).toEqual(damaged)
})

it('requires a v2 record and uses its summary without statting each copy', async () => {
  const app = buildFakeVault([])
  const store = shrinkOriginals(app as never)
  await store.backup(root, 'sample.jpg', original, written, () => {})
  await store.confirm(root, 'sample.jpg')
  await store.finish()
  const old = root.replace('-v2-', '-')
  await app.vault.adapter.mkdir(old)
  await app.vault.adapter.writeBinary(old + '/sample.jpg', original)
  await app.vault.adapter.writeBinary(root + '/unrecorded.jpg', original)
  const stat = vi.spyOn(app.vault.adapter, 'stat')
  expect((await store.collect()).map(({ path }) => path)).toEqual(['sample.jpg'])
  expect(stat.mock.calls.flat().some((path) => path?.endsWith('/sample.jpg'))).toBe(false)
})

it.each([false, true])('discards a definite no-write (keep: %s)', async (keep) => {
  const port = {
    backup: vi.fn(async () => {}),
    replace: async () => false,
    readBack: vi.fn(),
    discard: vi.fn(async () => {}),
  }
  await expect(publishShrunkPicture(port, written, keep)).resolves.toBe(false)
  expect(port.readBack).not.toHaveBeenCalled()
  expect(port.discard).toHaveBeenCalledOnce()
})

it.each([false, true])(
  'discards after a failure before modify is called (keep: %s)',
  async (keep) => {
    const failure = new PictureWriteNotStarted('sample pre-write failure')
    const port = {
      backup: async () => {},
      replace: async () => {
        throw failure
      },
      readBack: vi.fn(),
      discard: vi.fn(async () => {}),
    }
    await expect(publishShrunkPicture(port, written, keep)).rejects.toBe(failure)
    expect(port.discard).toHaveBeenCalledOnce()
    expect(port.readBack).not.toHaveBeenCalled()
  }
)

it('retains the archive when an already present original repeatedly fails native flush', async () => {
  await withNative(async (app, base, fsPort) => {
    const path = 'sample.jpg'
    const store = shrinkOriginals(app)
    await store.backup(root, path, original, written, () => {})
    await store.confirm(root, path)
    await store.finish()
    await fs.writeFile(join(base, path), new Uint8Array(original))
    Object.assign(app.vault, { getFileByPath: () => ({ path }) })
    const open = fsPort.open
    fsPort.open = async (...args) => {
      const handle = await open(...args)
      if (String(args[0]) === join(base, path)) {
        handle.sync = async () => {
          throw Object.assign(new Error('sample I/O error'), { code: 'EIO' })
        }
      }
      return handle
    }
    for (let retry = 0; retry < 2; retry++) {
      const reopened = shrinkOriginals(app)
      await expect(reopened.restore(await reopened.collect())).rejects.toMatchObject({
        code: 'EIO',
      })
      expect(await fs.readFile(join(base, root, path))).toEqual(Buffer.from(original))
    }
  })
})

it('skips oversized compressed inputs and stops before backup when closed during encode', async () => {
  const item = { path: 'sample.jpg', size: 61_000_000, kind: 'jpeg', mtime: 1 } as const
  let closed = false
  const port = {
    maxBytes: 60_000_000,
    current: async () => true,
    read: vi.fn(async () => original),
    encode: async () => {
      closed = true
      return { bytes: written }
    },
    backup: vi.fn(async () => {}),
    replace: vi.fn(async () => true),
    readBack: async () => written,
    discard: async () => {},
    keep: true,
    stopped: () => false,
    cancelled: () => closed,
    report: vi.fn(),
  }
  await shrinkBatch([item, { ...item, size: original.byteLength }], port)
  expect(port.read).toHaveBeenCalledOnce()
  expect(port.report).toHaveBeenCalledWith(item, { reason: 'tooLarge' })
  expect(port.backup).not.toHaveBeenCalled()
})

it('stops Unused media between read batches', async () => {
  const app = buildFakeVault(
    Array.from({ length: 60 }, (_, i) => ({ path: 'sample-' + i + '.md' }))
  )
  const read = vi.spyOn(app.vault, 'read')
  await expect(
    collectMediaReferences(app as never, undefined, {
      incomplete: new Set(),
      missing: new Set(),
      stopped: () => read.mock.calls.length > 0,
    })
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(read.mock.calls.length).toBeLessThan(60)
})

it('bounds the final read before starting a binary write', async () => {
  const app = buildFakeVault([{ path: 'sample.jpg' }])
  Object.assign(GlobalStore.getInstance(), { _app: app })
  vi.spyOn(app.vault, 'readBinary').mockImplementation(() => new Promise(() => {}))
  const write = vi.spyOn(app.vault, 'modifyBinary')
  vi.useFakeTimers()
  try {
    const result = expect(
      replacePicture(app.vault.getFileByPath('sample.jpg')!, original, written)
    ).rejects.toMatchObject({ retryable: true })
    await vi.advanceTimersByTimeAsync(NATIVE_READ_DEADLINE_MS)
    expect(write).not.toHaveBeenCalled()
    await result
  } finally {
    vi.useRealTimers()
  }
})

it('finishes verification of the restore under way and stops before the next file', async () => {
  const paths = ['sample-one.jpg', 'sample-two.jpg']
  const app = buildFakeVault(paths.map((path) => ({ path })))
  Object.assign(GlobalStore.getInstance(), { _app: app })
  const store = shrinkOriginals(app as never)
  let stopped = false
  for (const path of paths) {
    await store.backup(root, path, original, written, () => {})
    await store.confirm(root, path)
    await app.vault.modifyBinary(app.vault.getFileByPath(path)!, written)
  }
  await store.finish()
  const modify = app.vault.modifyBinary.bind(app.vault)
  vi.spyOn(app.vault, 'modifyBinary').mockImplementation(async (file, bytes) => {
    await modify(file, bytes)
    stopped = true
  })
  const result = await store.restore(await store.collect(), () => stopped)
  expect(result.restored).toBe(1)
  expect((await store.collect()).map(({ path }) => path)).toEqual([paths[1]])
  expect(await app.vault.readBinary(app.vault.getFileByPath(paths[0])!)).toEqual(original)
})

it('finishes removing the selected pair and stops before the next original', async () => {
  const paths = ['sample-one.jpg', 'sample-two.jpg']
  const app = buildFakeVault([])
  const store = shrinkOriginals(app as never)
  let stopped = false
  for (const path of paths) {
    await store.backup(root, path, original, written, () => {})
    await store.confirm(root, path)
    await app.vault.adapter.writeBinary(path, written)
  }
  await store.finish()
  const remove = app.vault.adapter.remove.bind(app.vault.adapter)
  vi.spyOn(app.vault.adapter, 'remove').mockImplementation(async (path) => {
    await remove(path)
    if (path.endsWith('/' + paths[0])) stopped = true
  })
  await store.remove(await store.collect(), () => stopped)
  expect((await store.collect()).map(({ path }) => path)).toEqual([paths[1]])
})

it('recognizes an existing v2 record without a confirmation as unconfirmed', async () => {
  const app = buildFakeVault([])
  const store = shrinkOriginals(app as never)
  await store.backup(root, 'sample.jpg', original, written, () => {})
  const records = (await app.vault.adapter.list(root + '/.records')).files
  await app.vault.adapter.write(
    records[0],
    JSON.stringify({
      original: await hashPicture(original),
      written: await hashPicture(written),
    })
  )
  const existing = await shrinkOriginals(app as never).collect()
  expect(existing.map(({ path }) => path)).toEqual(['sample.jpg'])
  expect(await shrinkOriginals(app as never).remove(existing)).toBe(1)
})
