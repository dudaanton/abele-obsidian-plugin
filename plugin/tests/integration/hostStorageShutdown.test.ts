import { expect, it, vi } from 'vitest'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { HostSyncStorage } from '@/sync/hostSyncStorage'
import { ReopeningDatabase } from '@/node/reopeningDatabase'
import { retireHostStorage } from '@/sync/hostStorageShutdown'
import { pendingTeardown } from '@/sync/teardownBarrier'
import * as snapshotRetry from '@/sync/hostSnapshotRetry'
import { hostChanges } from '@/sync/hostSyncRecords'
import { openHostDatabase, RECORDS, recordKey, STORE } from '@/sync/hostSyncSchema'
import { wait } from '@/sync/idbRequests'
import { deferred } from '../helpers/deferred'
import { readOpeningHistory } from '@/sync/external/openingHistory'

it('retains a malformed opening history across reopen for fail-closed readers', async () => {
  const factory = new IDBFactory()
  const app = { loadLocalStorage: () => null, saveLocalStorage: () => {} }
  const namespace = 'sample-invalid-opening'
  const original = await HostSyncStorage.open(factory, namespace, app)
  try {
    original.saveLocalStorage('abele-external-last-opened-v1', new Date(123))
    await original.flush()
    expect(() => readOpeningHistory(original)).toThrow()
  } finally {
    original.close()
  }
  const reopened = await HostSyncStorage.open(factory, namespace, app)
  try {
    expect(() => readOpeningHistory(reopened)).toThrow()
  } finally {
    reopened.close()
  }
})

it('replays a legacy opening snapshot before migrating to individual records', async () => {
  const factory = new IDBFactory()
  const app = { loadLocalStorage: () => null, saveLocalStorage: () => {} }
  const namespace = 'sample-opening-upgrade'
  const key = 'abele-external-last-opened-v1'
  const original = await HostSyncStorage.open(factory, namespace, app)
  original.close()
  const db = await openHostDatabase(factory)
  const before = { kind: 'document', value: { 'Sample/first.md': 1 } }
  const after = { kind: 'document', value: { ...before.value, 'Sample/second.md': 2 } }
  try {
    await wait(
      db
        .transaction(RECORDS, 'readwrite')
        .objectStore(RECORDS)
        .put({
          keyId: recordKey(namespace, key, '!header'),
          namespace,
          key,
          id: '!header',
          order: 0,
          value: before,
        })
    )
    await snapshotRetry.stageSnapshotRetry(
      new ReopeningDatabase(async () => db),
      namespace,
      snapshotRetry.SNAPSHOT_RETRY_PREFIX + 'sample-legacy',
      [{ key, id: '!header', before, after }]
    )
    const migrated = await HostSyncStorage.open(factory, namespace, app)
    try {
      expect(migrated.loadLocalStorage(key)).toEqual(after.value)
      migrated.recordOpening('Sample/third.md', 3)
      await migrated.flush()
      expect(await migrated.readValue(key)).toEqual({ ...after.value, 'Sample/third.md': 3 })
    } finally {
      migrated.close()
    }
  } finally {
    db.close()
  }
})

it.each(['commit', 'receipt'])(
  'reopens and recovers snapshots after a shutdown %s fails',
  async (phase) => {
    const values = new Map<string, unknown>()
    const app = {
      loadLocalStorage: (key: string) => values.get(key),
      saveLocalStorage: (key: string, value: unknown) => {
        values.set(key, value)
      },
    }
    const factory = new IDBFactory()
    const host = await HostSyncStorage.open(factory, 'sample-shutdown', app)
    const key = 'abele-sync-settings-sections-v1'
    const historyKey = 'abele-external-last-opened-v1'
    const snapshot = {
      v: 1,
      chosen: [],
      local: { reader: { fontSize: 150 } },
      remote: {},
      base: {},
      kept: [],
    }
    const put = IDBObjectStore.prototype.put
    const failure = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      row,
      id
    ) {
      if (phase === 'commit' ? row.key === key : row.key?.startsWith('!snapshot-retry:')) {
        this.transaction.abort()
        throw new Error('shutdown commit failed')
      }
      return put.call(this, row, id)
    })
    try {
      host.saveLocalStorage(key, snapshot)
      host.saveLocalStorage(historyKey, { 'Media/sample.png': 123 })
      await retireHostStorage(app, host, Promise.resolve()).catch(() => {})
      if (phase === 'receipt') {
        // Another reload during the outage must retain the queue for a later retry.
        await expect(pendingTeardown(app)).rejects.toThrow('shutdown commit failed')
      } else {
        // A failed startup replay must keep the receipt across another restart.
        await expect(HostSyncStorage.open(factory, 'sample-shutdown', { ...app })).rejects.toThrow(
          'shutdown commit failed'
        )
      }
    } finally {
      failure.mockRestore()
    }
    await expect(pendingTeardown(app)).resolves.toBeUndefined()
    // A new app object has no teardown state or old store instance to supply the data.
    const reopened = await HostSyncStorage.open(factory, 'sample-shutdown', { ...app })
    try {
      expect(reopened.loadLocalStorage(key)).toEqual(snapshot)
      expect(reopened.loadLocalStorage(historyKey)).toEqual({ 'Media/sample.png': 123 })
    } finally {
      reopened.close()
    }
  }
)

it('does not clear a failed engine stop through snapshot recovery', async () => {
  const app = { loadLocalStorage: () => null, saveLocalStorage: () => {} }
  const host = await HostSyncStorage.open(new IDBFactory(), 'sample-engine-failure', app)
  try {
    await expect(
      retireHostStorage(app, host, Promise.reject(new Error('engine still active')))
    ).rejects.toThrow('engine still active')
    await expect(pendingTeardown(app)).rejects.toThrow('engine still active')
  } finally {
    host.close()
  }
})

it('does not resurrect a receipt retired while an opener was paused', async () => {
  const factory = new IDBFactory()
  const app = { loadLocalStorage: () => null, saveLocalStorage: () => {} }
  const namespace = 'sample-replay-race'
  const key = 'abele-external-last-opened-v1'
  const host = await HostSyncStorage.open(factory, namespace, app)
  host.saveLocalStorage(key, { sample: 1 })
  await host.flush()
  const put = IDBObjectStore.prototype.put
  const failure = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    row,
    id
  ) {
    if (row.key === key) {
      this.transaction.abort()
      throw new Error('sample interrupted commit')
    }
    return put.call(this, row, id)
  })
  host.saveLocalStorage(key, { sample: 2 })
  await expect(host.flush()).rejects.toThrow('sample interrupted commit')
  failure.mockRestore()
  const discovered = deferred<void>()
  const resume = deferred<void>()
  const read = snapshotRetry.readSnapshotRetries
  const pause = vi
    .spyOn(snapshotRetry, 'readSnapshotRetries')
    .mockImplementationOnce(async (...args) => {
      const rows = await read(...args)
      discovered.resolve()
      await resume.promise
      return rows
    })
  let opener: HostSyncStorage | undefined
  try {
    const opening = HostSyncStorage.open(factory, namespace, { ...app })
    await discovered.promise
    await host.flush()
    host.saveLocalStorage(key, { sample: 3 })
    await host.flush()
    resume.resolve()
    opener = await opening
    expect(opener.loadLocalStorage(key)).toEqual({ sample: 3 })
  } finally {
    resume.resolve()
    pause.mockRestore()
    opener?.close()
    host.close()
  }
  const reopened = await HostSyncStorage.open(factory, namespace, { ...app })
  expect(reopened.loadLocalStorage(key)).toEqual({ sample: 3 })
  reopened.close()
})

it.each([false, true])(
  'retires an obsolete receipt with durable evidence (interrupted=%s)',
  async (interrupted) => {
    const factory = new IDBFactory()
    const namespace = 'sample-obsolete-receipt'
    const app = { loadLocalStorage: () => null, saveLocalStorage: () => {} }
    const key = 'abele-external-last-opened-v1'
    const host = await HostSyncStorage.open(factory, namespace, app)
    host.saveLocalStorage(key, { sample: 3 })
    await host.flush()
    host.close()
    const db = await openHostDatabase(factory)
    const receiptKey = snapshotRetry.SNAPSHOT_RETRY_PREFIX + 'sample'
    const changes = hostChanges(key, { sample: 1 }, { sample: 2 })
    await snapshotRetry.stageSnapshotRetry(
      new ReopeningDatabase(async () => db),
      namespace,
      receiptKey,
      changes
    )
    try {
      if (interrupted) {
        const put = IDBObjectStore.prototype.put
        const failure = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
          this: IDBObjectStore,
          row,
          id
        ) {
          if (row.key?.startsWith('!snapshot-obsolete:' + receiptKey + ':')) {
            this.transaction.abort()
            throw new Error('sample evidence interrupted')
          }
          return put.call(this, row, id)
        })
        try {
          await expect(HostSyncStorage.open(factory, namespace, { ...app })).rejects.toThrow(
            'sample evidence interrupted'
          )
        } finally {
          failure.mockRestore()
        }
        expect(await snapshotRetry.readSnapshotRetries(db, namespace)).toHaveLength(1)
      }
      for (let i = 0; i < 2; i++) {
        const reopened = await HostSyncStorage.open(factory, namespace, { ...app })
        expect(reopened.loadLocalStorage(key)).toEqual({ sample: 3 })
        reopened.close()
      }
      expect(await snapshotRetry.readSnapshotRetries(db, namespace)).toEqual([])
      const rows = await wait<{ key: string; value: unknown }[]>(
        db.transaction(STORE).objectStore(STORE).getAll()
      )
      expect(
        rows.find((row) => row.key?.startsWith('!snapshot-obsolete:' + receiptKey + ':'))?.value
      ).toMatchObject({
        changes,
        reason: 'concurrent snapshot changed',
        current: [expect.objectContaining({ id: 'opening:sample', value: 3 })],
      })
    } finally {
      db.close()
    }
  }
)

it.each(['stopping', 'draining'])(
  'preserves accepted snapshots when a batch fails during %s',
  async (phase) => {
    const factory = new IDBFactory()
    const app = { loadLocalStorage: () => null, saveLocalStorage: () => {} }
    const key = 'abele-external-last-opened-v1'
    const host = await HostSyncStorage.open(factory, 'sample-shutdown-queue', app)
    const firstStaged = deferred<void>()
    const resumeFirst = deferred<void>()
    const secondStarted = deferred<void>()
    const resumeSecond = deferred<void>()
    let accepted = false
    const stopped = deferred<void>()
    const stage = snapshotRetry.stageSnapshotRetry
    let stages = 0
    const staging = vi
      .spyOn(snapshotRetry, 'stageSnapshotRetry')
      .mockImplementation(async (...args) => {
        stages++
        if (stages === 2) {
          secondStarted.resolve()
          await resumeSecond.promise
        }
        await stage(...args)
        if (stages === 1) {
          firstStaged.resolve()
          await resumeFirst.promise
        }
      })
    const put = IDBObjectStore.prototype.put
    const failure = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      row,
      id
    ) {
      if (row.key === key) {
        this.transaction.abort()
        throw new Error('sample queued commit interrupted')
      }
      return put.call(this, row, id)
    })
    try {
      host.saveLocalStorage(key, { sample: 1 })
      await firstStaged.promise
      const closing = retireHostStorage(
        app,
        host,
        phase === 'stopping' ? stopped.promise : Promise.resolve()
      )
      await Promise.resolve()
      try {
        host.saveLocalStorage(key, { sample: 2 })
        accepted = true
      } catch (error) {
        expect((error as Error).message).toBe('Sync host storage is shutting down')
      }
      expect(accepted).toBe(phase === 'stopping')
      stopped.resolve()
      resumeFirst.resolve()
      if (accepted) {
        await secondStarted.promise
        // Let shutdown handle the first failure while the newer receipt is not durable.
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
      }
      resumeSecond.resolve()
      await closing
      await pendingTeardown(app)
    } finally {
      stopped.resolve()
      resumeFirst.resolve()
      resumeSecond.resolve()
      staging.mockRestore()
      failure.mockRestore()
      host.close()
    }
    const reopened = await HostSyncStorage.open(factory, 'sample-shutdown-queue', { ...app })
    try {
      expect(reopened.loadLocalStorage(key)).toEqual({ sample: accepted ? 2 : 1 })
    } finally {
      reopened.close()
    }
  }
)

it('refuses new snapshots once the stopped runtime begins its final drain', async () => {
  const app = { loadLocalStorage: () => null, saveLocalStorage: () => {} }
  const host = await HostSyncStorage.open(new IDBFactory(), 'sample-sealed-shutdown', app)
  const closing = retireHostStorage(app, host, Promise.resolve())
  await Promise.resolve()
  try {
    expect(() => host.saveLocalStorage('abele-external-last-opened-v1', { sample: 2 })).toThrow()
    expect(() =>
      host.changeRecords(hostChanges('abele-external-last-opened-v1', null, { sample: 2 }))
    ).toThrow()
  } finally {
    await closing
    host.close()
  }
})
