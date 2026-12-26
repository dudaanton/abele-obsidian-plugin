import { expect, it, vi } from 'vitest'
import { IDBIndex, IDBObjectStore } from 'fake-indexeddb'
import { IndexedDbStateStore } from '@/sync/IndexedDbStateStore'
import { countTransactions } from '../helpers/nativeRestartVault'
import { offloadConnections, SampleServer } from '../helpers/offloadConnections'

it.each(process.env.PEER_CONNECT_SCALE === '1' ? [32, 256, 2048] : [32])(
  'counts overlapping connection work for %i equal files',
  async (size) => {
    const files = Array.from({ length: size }, (_, index) => ({
      path: `Sample/file-${index}.bin`,
      content: `sample bytes ${index}`,
    }))
    const server = new SampleServer('https://sample-root.example', {
      kind: 'folder',
      id: 'sample-root',
      path: '/',
    })
    for (const file of files) await server.create(file.path, file.content)
    const fixture = await offloadConnections(files, { startupTimeout: 240000 })
    const readMethods = [
      'get',
      'getAll',
      'getKey',
      'getAllKeys',
      'openCursor',
      'openKeyCursor',
      'count',
    ] as const
    const callers = new Map<string, number>()
    const counts = new Map<string, number>()
    let requests = 0
    const observe = <T extends object, K extends keyof T>(target: T, method: K, kind: string) => {
      const descriptor = Object.getOwnPropertyDescriptor(target, method)!
      const original = descriptor.value
      Object.defineProperty(target, method, {
        ...descriptor,
        value: function (this: T, ...args: unknown[]) {
          counts.set(kind, (counts.get(kind) ?? 0) + 1)
          if (++requests % 17 === 0) {
            const frames = new Error().stack
              ?.split('\n')
              .filter((frame) => /(?:src\/sync\/|dist\/internal\/core\/)/.test(frame))
              .slice(0, 5)
            const key =
              kind +
              ' ' +
              (frames
                ?.map((frame) =>
                  frame.trim().replace(/.*\/(src\/sync\/|dist\/internal\/core\/)/, '$1')
                )
                .join(' → ') || 'unattributed')
            callers.set(key, (callers.get(key) ?? 0) + 1)
          }
          return Reflect.apply(original, this, args)
        },
      })
      return () => Object.defineProperty(target, method, descriptor)
    }
    const reads = [
      ...readMethods.map((method) => observe(IDBObjectStore.prototype, method, 'read')),
      ...readMethods.map((method) => observe(IDBIndex.prototype, method, 'read')),
    ]
    const writes = (['add', 'put', 'delete', 'clear'] as const).map((method) =>
      observe(IDBObjectStore.prototype, method, 'write')
    )
    const logical = (['getMeta', 'byFileId', 'metadataKeys', 'getMetaMany'] as const).map(
      (method) => observe(IndexedDbStateStore.prototype, method, method)
    )
    const reportCallers = (phase: string) => {
      console.debug(
        'Sampled ledger callers',
        JSON.stringify({
          size,
          phase,
          sampleEvery: 17,
          callers: Object.fromEntries(callers),
        })
      )
      callers.clear()
    }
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
        ledgerReads: counts.get('read') ?? 0,
        ledgerWrites: counts.get('write') ?? 0,
        ...transactions,
      })
      const first = await fixture.add('sample-root', '/', server)
      const one = snapshot()
      reportCallers('first')
      const downloads = first.server.downloads.length
      const uploads = first.server.commits.filter((operation) => operation.sha).length
      const second = await fixture.add('sample-folder', 'Sample', first.server)
      const two = snapshot()
      reportCallers('second')
      const added = Object.fromEntries(
        Object.entries(two).map(([name, count]) => [name, count - one[name]])
      )
      await fixture.ui.sync(first.id)
      await fixture.ui.sync(second.id)
      const settled = snapshot()
      reportCallers('quiet')
      const quiet = Object.fromEntries(
        Object.entries(settled).map(([name, count]) => [name, count - two[name]])
      )
      console.debug('Overlapping connection work', JSON.stringify({ size, one, added, quiet }))
      expect(one.readwrite).toBeGreaterThan(0)
      expect(added.readonly).toBeGreaterThan(0)
      expect(one.readonly / size).toBeLessThan(64)
      expect(added.readonly / size).toBeLessThan(112)
      expect(quiet.readBinary).toBe(0)
      expect(quiet.ledgerReads / size).toBeLessThan(12)
      // The first no-change cycle can still retire publications left by the join.
      expect(quiet.readonly + quiet.readwrite).toBeLessThan(256 + 3 * Math.ceil(size / 128))
      expect(quiet.writeBinary).toBe(0)
      expect(first.server.downloads).toHaveLength(downloads)
      expect(first.server.commits.filter((operation) => operation.sha)).toHaveLength(uploads)
    } finally {
      for (const restore of [...reads, ...writes, ...logical]) restore()
      await fixture.close()
    }
  },
  480000
)
