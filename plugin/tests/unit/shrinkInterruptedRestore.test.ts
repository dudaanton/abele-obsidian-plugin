import { expect, it, vi } from 'vitest'
import { shrinkOriginals } from '@/media/shrinkOriginals'
import { GlobalStore } from '@/stores/GlobalStore'
import { buildFakeVault } from '../helpers/fakeVault'
import { NATIVE_READ_DEADLINE_MS } from '@/sync/nativeReadDeadline'

const root =
  '.trash/shrink-pictures-v2-2030-01-02T03-04-05.000Z-12345678-1234-1234-1234-123456789abc'
const original = Uint8Array.of(10, 20, 30).buffer
const written = Uint8Array.of(11, 12).buffer
const partial = Uint8Array.of(7).buffer
const path = 'sample.jpg'

async function fixture(exists = true) {
  const app = buildFakeVault(exists ? [{ path }] : [])
  Object.assign(GlobalStore.getInstance(), { _app: app })
  const reopen = () => shrinkOriginals(app as never)
  const store = reopen()
  await store.backup(root, path, original, written, () => {})
  await store.confirm(root, path)
  await store.finish()
  if (exists) await app.vault.modifyBinary(app.vault.getFileByPath(path)!, written)
  return { app, reopen }
}

it.each([true, false])(
  'protects a partial restore across reopen (destination initially present: %s)',
  async (exists) => {
    const { app, reopen } = await fixture(exists)
    const { vault } = app
    const modify = vault.modifyBinary.bind(vault)
    const expectRestoreReceipt = async () => {
      const { files } = await vault.adapter.list(root + '/.records')
      const receipt = files.find((name) => name.endsWith('.restoring'))
      expect(receipt).toBeDefined()
      expect(await vault.adapter.read(receipt!)).toBe('restore in progress')
    }
    if (exists)
      vi.spyOn(vault, 'modifyBinary').mockImplementationOnce(async (file) => {
        await expectRestoreReceipt()
        await modify(file, partial)
        throw new Error('partial write')
      })
    else
      vi.spyOn(vault, 'createBinary').mockImplementationOnce(async (name) => {
        await expectRestoreReceipt()
        await vault.adapter.writeBinary(name, partial)
        throw new Error('partial create')
      })
    const store = reopen()
    await expect(store.restore(await store.collect())).rejects.toThrow('partial')
    const reopened = reopen()
    expect(await reopened.remove(await reopened.collect())).toBe(1)
    const displaced: string[] = []
    expect(
      (await reopened.restore(await reopened.collect(), undefined, (name) => displaced.push(name)))
        .restored
    ).toBe(1)
    expect(await vault.adapter.readBinary(path)).toEqual(original)
    expect(displaced).toEqual([expect.stringMatching(/\/sample.+\.jpg$/)])
    expect(await vault.adapter.readBinary(displaced[0])).toEqual(partial)
    expect(await reopened.collect()).toEqual([])
    expect(await reopen().collectDisplaced()).toEqual(displaced)
    const deletion = reopen()
    await deletion.remove(await deletion.collect())
    expect(await vault.adapter.readBinary(displaced[0])).toEqual(partial)
  }
)

it('continues past a late ENOENT on unlink and rescans when the copy arrives again', async () => {
  const { app, reopen } = await fixture()
  const store = reopen()
  const next = 'second.jpg'
  await store.backup(root, next, original, written, () => {})
  await store.confirm(root, next)
  await store.finish()
  const { adapter } = app.vault
  await adapter.writeBinary(next, written)
  const items = await store.collect()
  const remove = adapter.remove.bind(adapter)
  const copy = root + '/' + path
  vi.spyOn(adapter, 'remove').mockImplementation(async (name) => {
    await remove(name)
    if (name === copy) throw Object.assign(new Error('File disappeared'), { code: 'ENOENT' })
  })
  await store.remove(items)
  expect(await adapter.stat(root + '/' + next)).toBeNull()
  expect(await adapter.stat(root + '/.summary.json')).toBeNull()
  await adapter.writeBinary(copy, original)
  expect(await reopen().collect()).toEqual([expect.objectContaining({ root, path })])
})

it.each(['restore', 'remove'] as const)(
  'refreshes the summary after an absent archive member during %s',
  async (operation) => {
    const { app, reopen } = await fixture()
    const store = reopen()
    await store.backup(root, 'second.jpg', original, written, () => {})
    await store.confirm(root, 'second.jpg')
    await store.finish()
    await app.vault.adapter.writeBinary('second.jpg', written)
    const items = await store.collect()
    await app.vault.adapter.remove(root + '/' + path)
    await expect(reopen()[operation](items)).resolves.toBeDefined()
    expect(await reopen().collect()).toEqual([])
  }
)

it('does not read oversized recovery sidecars', async () => {
  const { app, reopen } = await fixture()
  const adapter = app.vault.adapter
  const stat = adapter.stat.bind(adapter)
  vi.spyOn(adapter, 'stat').mockImplementation(async (name) => {
    const info = await stat(name)
    return info && name.includes('.json') ? { ...info, size: 100_000_000 } : info
  })
  const read = vi.spyOn(adapter, 'read')
  expect(await reopen().collect()).toEqual([])
  expect(read).not.toHaveBeenCalled()
})

it('can restore the next earlier archive when the newest copy is absent', async () => {
  const { app, reopen } = await fixture()
  const older = root.replace('2030-', '2029-')
  const store = reopen()
  await store.backup(older, path, original, written, () => {})
  await store.confirm(older, path)
  await store.finish()
  const items = await store.collect()
  await app.vault.adapter.remove(root + '/' + path)
  expect(await reopen().restore(items)).toEqual({ left: [], restored: 1 })
  expect(await app.vault.adapter.readBinary(path)).toEqual(original)
})

it('keeps the original and never reads an oversized confirmation', async () => {
  const { app, reopen } = await fixture()
  const adapter = app.vault.adapter
  const stat = adapter.stat.bind(adapter)
  vi.spyOn(adapter, 'stat').mockImplementation(async (name) => {
    const info = await stat(name)
    return info && name.endsWith('.confirmed') ? { ...info, size: 100_000_000 } : info
  })
  const read = vi.spyOn(adapter, 'read')
  const store = reopen()
  expect(await store.remove(await store.collect())).toBe(1)
  expect(read.mock.calls.some(([name]) => name.endsWith('.confirmed'))).toBe(false)
  expect(await adapter.readBinary(root + '/' + path)).toEqual(original)
})

it('does not queue a summary write or prune after a read deadline', async () => {
  const { app, reopen } = await fixture()
  const store = reopen()
  await store.backup(root, 'second.jpg', original, written, () => {})
  await store.confirm(root, 'second.jpg')
  await store.finish()
  const items = await store.collect()
  const adapter = app.vault.adapter
  const read = adapter.readBinary.bind(adapter)
  vi.spyOn(adapter, 'readBinary').mockImplementation((name) =>
    name.endsWith('/second.jpg') ? new Promise(() => {}) : read(name)
  )
  const write = vi.spyOn(adapter, 'write')
  const prune = vi.spyOn(adapter, 'rmdir')
  vi.useFakeTimers()
  try {
    const result = expect(store.restore(items)).rejects.toMatchObject({ retryable: true })
    await vi.advanceTimersByTimeAsync(NATIVE_READ_DEADLINE_MS)
    await result
    expect(await adapter.readBinary(path)).toEqual(original)
    expect(write.mock.calls.some(([name]) => name.endsWith('.summary.json'))).toBe(false)
    expect(prune).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
