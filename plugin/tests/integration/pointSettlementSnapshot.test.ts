import { IDBDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { expect, it, vi } from 'vitest'
import { IndexedDbStateStore, POINT_SETTLEMENT } from '@/sync/IndexedDbStateStore'

const entry = {
  path: 'Sample.md',
  wirePath: 'Sample.md',
  fileId: 'sample',
  versionId: 'sample-head',
  sha: 'sample-digest',
  size: 12,
  mtime: 10,
}
const publication = 'sample-publication'
const input = { entry, absentMetadata: [publication], metadata: [] }

it('declines positive or unplanned evidence without writing', async () => {
  const store = await IndexedDbStateStore.open(new IDBFactory(), 'sample-fallback')
  const work = vi.fn()
  try {
    await store.setMeta(publication, 'existing')
    expect(await store[POINT_SETTLEMENT](input, work)).toEqual({ committed: false })
    expect(work).not.toHaveBeenCalled()
    await store.setMeta(publication, null)
    expect(
      await store[POINT_SETTLEMENT](input, async (tx) => {
        await tx.put(entry)
        await tx.getMeta('unplanned')
      })
    ).toEqual({ committed: false })
    expect(await store.byFileId(entry.fileId)).toBeNull()
  } finally {
    store.close()
  }
})

it('rejects a row created after the snapshot proved its indexes absent', async () => {
  const factory = new IDBFactory()
  const store = await IndexedDbStateStore.open(factory, 'sample-absent')
  const writer = await IndexedDbStateStore.open(factory, 'sample-absent')
  const competing = { ...entry, versionId: 'sample-competitor' }
  try {
    expect(
      await store[POINT_SETTLEMENT](input, async (tx) => {
        expect(await tx.byFileId(entry.fileId)).toBeNull()
        await writer.put(competing)
        await tx.put(entry)
        await tx.setMeta(publication, entry.versionId)
      })
    ).toEqual({ committed: false })
    expect(await store.byFileId(entry.fileId)).toEqual(competing)
    expect(await store.getMeta(publication)).toBeNull()
  } finally {
    writer.close()
    store.close()
  }
})

it('rolls back queued publication and suppresses callbacks if the native flush aborts', async () => {
  const factory = new IDBFactory()
  const store = await IndexedDbStateStore.open(factory, 'sample-abort')
  const notified = vi.fn()
  const put = IDBObjectStore.prototype.put
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args: Parameters<IDBObjectStore['put']>
  ) {
    const request = put.apply(this, args)
    if (args[0]?.key === 'plugin:' + publication) this.transaction.abort()
    return request
  })
  try {
    await expect(
      store[POINT_SETTLEMENT](input, async (tx) => {
        await tx.put(entry)
        await tx.setMeta(publication, entry.versionId)
        tx.afterCommit?.(notified)
      })
    ).rejects.toThrow()
    expect(notified).not.toHaveBeenCalled()
    expect(await store.byFileId(entry.fileId)).toBeNull()
    expect(await store.getMeta(publication)).toBeNull()
  } finally {
    spy.mockRestore()
    store.close()
  }
})

it('settles an equal file in one native snapshot and one flush', async () => {
  const store = await IndexedDbStateStore.open(new IDBFactory(), 'sample-point')
  const transactions = vi.spyOn(IDBDatabase.prototype, 'transaction')
  const notified = vi.fn()
  try {
    expect(
      await store[POINT_SETTLEMENT](input, async (tx) => {
        expect(await tx.byFileId(entry.fileId)).toBeNull()
        expect(await tx.getMeta(publication)).toBeNull()
        await tx.transaction?.(async (nested) => {
          await nested.put(entry)
          await nested.setMeta(publication, entry.versionId)
          expect(await nested.getMeta(publication)).toBe(entry.versionId)
        })
        await tx.setCursor(await tx.getCursor())
        tx.afterCommit?.(notified)
      })
    ).toEqual({ committed: true, value: undefined })
    expect(transactions.mock.calls.map(([, mode]) => mode)).toEqual(['readonly', 'readwrite'])
    expect(notified).toHaveBeenCalledTimes(1)
  } finally {
    transactions.mockRestore()
    store.close()
  }
})

it.each(['before overlay', 'after overlay', 'before flush'] as const)(
  'rejects a conflicting writer %s and lets both ledgers replay',
  async (cut) => {
    const factory = new IDBFactory()
    const first = await IndexedDbStateStore.open(factory, 'sample-point-first')
    const second = await IndexedDbStateStore.open(factory, 'sample-point-second')
    const writer = await IndexedDbStateStore.open(factory, 'sample-point-first')
    const notified = vi.fn()
    const conflict = () => writer.setMeta(publication, 'concurrent')
    try {
      if (cut === 'before flush') first.observeEntries(conflict)
      expect(
        await first[POINT_SETTLEMENT](input, async (tx) => {
          if (cut === 'before overlay') await conflict()
          await tx.put(entry)
          await tx.setMeta(publication, entry.versionId)
          tx.afterCommit?.(notified)
          if (cut === 'after overlay') await conflict()
        })
      ).toEqual({ committed: false })
      expect(notified).not.toHaveBeenCalled()
      expect(await first.byFileId(entry.fileId)).toBeNull()
      expect(await first.getMeta(publication)).toBe('concurrent')
      await writer.setMeta(publication, null)
      first.close()
      second.close()
      for (const id of ['sample-point-first', 'sample-point-second']) {
        const replay = await IndexedDbStateStore.open(factory, id)
        try {
          const settle = () =>
            replay[POINT_SETTLEMENT](input, async (tx) => {
              await tx.put(entry)
              await tx.setMeta(publication, entry.versionId)
              tx.afterCommit?.(notified)
            })
          expect(await settle()).toMatchObject({ committed: true })
          expect(await settle()).toEqual({ committed: false })
          expect(await replay.byFileId(entry.fileId)).toEqual(entry)
        } finally {
          replay.close()
        }
      }
      expect(notified).toHaveBeenCalledTimes(2)
    } finally {
      first.close()
      second.close()
      writer.close()
    }
  }
)
