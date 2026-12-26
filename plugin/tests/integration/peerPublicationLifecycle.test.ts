import { expect, it, vi } from 'vitest'
import { IDBObjectStore } from 'fake-indexeddb'
import { IndexedDbStateStore } from '@/sync/IndexedDbStateStore'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { openTokenLedger } from '@/sync/tokenLedger'
import { offloadConnections } from '../helpers/offloadConnections'

const sample = { path: 'Media/sample.bin', content: 'initial bytes' }
const prefix = 'plugin:peer-publication:'

it('keeps single-connection pull work within the baseline operation counts', async () => {
  const s = await offloadConnections([sample])
  try {
    const root = await s.add('root', '/')
    await root.server.edit(sample.path, 'sample updated bytes')
    const reads = vi.spyOn(s.app.vault.adapter, 'readBinary')
    const stats = vi.spyOn(s.app.vault.adapter, 'stat')
    const writes = [
      vi.spyOn(IDBObjectStore.prototype, 'add'),
      vi.spyOn(IDBObjectStore.prototype, 'put'),
      vi.spyOn(IDBObjectStore.prototype, 'delete'),
    ]
    try {
      await s.ui.sync(root.id)
      // Baseline for one remote edit with a single active connection.
      expect(reads.mock.calls.length).toBeLessThanOrEqual(19)
      expect(stats.mock.calls.length).toBeLessThanOrEqual(96)
      const stateWrites = writes.reduce((total, spy) => total + spy.mock.calls.length, 0)
      expect(stateWrites).toBeLessThanOrEqual(42)
    } finally {
      for (const spy of [reads, stats, ...writes]) spy.mockRestore()
    }
    expect(await s.app.vault.adapter.read(sample.path)).toBe('sample updated bytes')
  } finally {
    await s.close()
  }
}, 30000)

it('does no publication reads or writes until an overlapping connection joins', async () => {
  const s = await offloadConnections([sample])
  const observed = vi.spyOn(ObsidianFileSystem.prototype, 'peerIndexedFile')
  const read = vi.spyOn(IndexedDbStateStore.prototype, 'getMeta')
  const write = vi.spyOn(IndexedDbStateStore.prototype, 'setMeta')
  const opened = vi.spyOn(IndexedDbStateStore, 'open')
  try {
    const root = await s.add('root', '/')
    await root.server.edit(sample.path, 'settled before the folder joined')
    await s.ui.sync(root.id)
    expect(observed).not.toHaveBeenCalled()
    expect(read.mock.calls.filter(([key]) => key.startsWith(prefix))).toEqual([])
    expect(write.mock.calls.filter(([key]) => key.startsWith(prefix))).toEqual([])
    expect(opened.mock.calls.filter(([, , options]) => options?.existingOnly)).toEqual([])
    const record = s.registry.records().find((one) => one.id === root.id)!
    const ledger = await openTokenLedger(s.factory, s.registry, record, () => {}, true)
    try {
      expect(await ledger.metadataKeys(prefix)).toEqual([])
    } finally {
      ledger.close()
    }
    const folder = await s.add('folder', 'Media', root.server)
    await root.server.edit(sample.path, 'settled after the folder joined')
    const sent = root.server.commits.length
    await s.ui.sync(root.id)
    await s.ui.sync(folder.id)
    expect(root.server.commits.slice(sent).filter((op) => op.sha)).toEqual([])
    expect(await s.app.vault.adapter.read(sample.path)).toBe('settled after the folder joined')
  } finally {
    observed.mockRestore()
    read.mockRestore()
    write.mockRestore()
    opened.mockRestore()
    await s.close()
  }
})

it('opens and updates an older overlapping ledger without publication records', async () => {
  const s = await offloadConnections([sample])
  try {
    const root = await s.add('root', '/')
    const folder = await s.add('folder', 'Media', root.server)
    await s.restart(async () => {
      for (const record of s.registry.records()) {
        const ledger = await openTokenLedger(s.factory, s.registry, record, () => {}, true)
        try {
          for (const key of await ledger.metadataKeys(prefix)) await ledger.setMeta(key, null)
        } finally {
          ledger.close()
        }
      }
    })
    await s.running(root.id)
    await s.running(folder.id)
    await root.server.edit(sample.path, 'updated from old records')
    const sent = root.server.commits.length
    await s.ui.sync(root.id)
    await s.ui.sync(folder.id)
    expect(root.server.commits.slice(sent).filter((op) => op.sha)).toEqual([])
    expect(await s.app.vault.adapter.read(sample.path)).toBe('updated from old records')
  } finally {
    await s.close()
  }
})
