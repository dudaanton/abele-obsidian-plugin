import { IDBFactory } from 'fake-indexeddb'
import type { App } from 'obsidian'
import { expect, it, vi } from 'vitest'
import { recordExternalOpening } from '@/sync/external/fileAccess'
import { readOpeningHistory } from '@/sync/external/openingHistory'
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
