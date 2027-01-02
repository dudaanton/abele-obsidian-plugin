import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import type { App } from 'obsidian'
import { expect, it, vi } from 'vitest'
import { recordExternalOpening } from '@/sync/external/fileAccess'
import { readCurrentOpeningHistory, readOpeningHistory } from '@/sync/external/openingHistory'
import { HostSyncStorage } from '@/sync/hostSyncStorage'

it('buffers openings and merges two windows in the legacy format at shutdown', async () => {
  const factory = new IDBFactory()
  const key = 'abele-external-last-opened-v1'
  const app = () => ({ vault: {}, loadLocalStorage: () => null, saveLocalStorage: () => {} })
  const first = app(),
    second = app()
  const a = await HostSyncStorage.open(factory, 'sample-openings', first)
  const b = await HostSyncStorage.open(factory, 'sample-openings', second)
  const clock = vi.spyOn(Date, 'now')
  try {
    clock.mockReturnValue(200)
    recordExternalOpening(first as unknown as App, 'Sample/shared.md')
    expect(readOpeningHistory(a)).toEqual({ 'Sample/shared.md': 200 })
    expect(await a.readValue(key)).toBeNull()
    clock.mockReturnValue(100)
    recordExternalOpening(second as unknown as App, 'Sample/shared.md')
    recordExternalOpening(second as unknown as App, 'Sample/other.md')
    await a.flushForShutdown()
    expect(await readCurrentOpeningHistory(b)).toEqual({
      'Sample/shared.md': 200,
      'Sample/other.md': 100,
    })
    await b.flushForShutdown()
    expect(await b.readRecord(key, '!header')).toEqual({
      kind: 'document',
      value: { 'Sample/shared.md': 200, 'Sample/other.md': 100 },
    })
  } finally {
    clock.mockRestore()
    a.close()
    b.close()
  }
})

it('publishes the buffered history after a minute even if a settings draft changes', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const key = 'abele-external-last-opened-v1'
  const app = { vault: {}, loadLocalStorage: () => null, saveLocalStorage: () => {} }
  const host = await HostSyncStorage.open(new IDBFactory(), 'sample-timed-openings', app)
  const put = IDBObjectStore.prototype.put
  const rows = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    row,
    id
  ) {
    if (row.key === key) host.saveLocalStorage('abele-sync-settings-sections-v1', { sample: true })
    return put.call(this, row, id)
  })
  try {
    recordExternalOpening(app as unknown as App, 'Sample/timed.md')
    await vi.advanceTimersByTimeAsync(59_999)
    expect(await host.readValue(key)).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(await host.readRecord(key, '!header')).toMatchObject({
      value: { 'Sample/timed.md': expect.any(Number) },
    })
    await host.flush()
    expect(readOpeningHistory(host)).toHaveProperty(['Sample/timed.md'], expect.any(Number))
  } finally {
    rows.mockRestore()
    host.close()
    vi.useRealTimers()
  }
})
