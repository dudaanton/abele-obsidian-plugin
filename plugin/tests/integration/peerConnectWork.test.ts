import { expect, it, vi } from 'vitest'
import { IDBIndex, IDBObjectStore } from 'fake-indexeddb'
import { countTransactions } from '../helpers/nativeRestartVault'
import { offloadConnections } from '../helpers/offloadConnections'

it('counts vault and ledger work added by a second overlapping connection', async () => {
  const fixture = await offloadConnections(
    Array.from({ length: 32 }, (_, index) => ({
      path: `Sample/file-${index}.bin`,
      content: `sample bytes ${index}`,
    })),
    { startupTimeout: 30000 }
  )
  const readMethods = [
    'get',
    'getAll',
    'getKey',
    'getAllKeys',
    'openCursor',
    'openKeyCursor',
    'count',
  ] as const
  const reads = [
    ...readMethods.map((method) => vi.spyOn(IDBObjectStore.prototype, method)),
    ...readMethods.map((method) => vi.spyOn(IDBIndex.prototype, method)),
  ]
  const writes = (['add', 'put', 'delete', 'clear'] as const).map((method) =>
    vi.spyOn(IDBObjectStore.prototype, method)
  )
  try {
    const adapter = fixture.app.vault.adapter
    const methods = [
      'read',
      'readBinary',
      'stat',
      'list',
      'write',
      'writeBinary',
      'rename',
      'remove',
    ] as const
    const calls = methods.map((method) => [method, vi.spyOn(adapter, method)] as const)
    const transactions = countTransactions(fixture.factory)
    const snapshot = (): Record<string, number> => ({
      ...Object.fromEntries(calls.map(([method, spy]) => [method, spy.mock.calls.length])),
      ledgerReads: reads.reduce((total, spy) => total + spy.mock.calls.length, 0),
      ledgerWrites: writes.reduce((total, spy) => total + spy.mock.calls.length, 0),
      ...transactions,
    })
    const first = await fixture.add('sample-root', '/')
    const one = snapshot()
    const downloads = first.server.downloads.length
    const uploads = first.server.commits.filter((operation) => operation.sha).length
    await fixture.add('sample-folder', 'Sample', first.server)
    const two = snapshot()
    const added = Object.fromEntries(
      Object.entries(two).map(([name, count]) => [name, count - one[name]])
    )
    console.debug('Overlapping connection work', { one, two, added })
    expect(one.readwrite).toBeGreaterThan(0)
    expect(added.readonly).toBeGreaterThan(0)
    expect(first.server.downloads).toHaveLength(downloads)
    expect(first.server.commits.filter((operation) => operation.sha)).toHaveLength(uploads)
  } finally {
    for (const spy of [...reads, ...writes]) spy.mockRestore()
    await fixture.close()
  }
}, 60000)
