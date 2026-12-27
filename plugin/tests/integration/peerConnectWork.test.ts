import { expect, it, vi } from 'vitest'
import { IDBIndex, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb'
import { GENERATION_KEY } from '@abele/sync-sdk/core'
import { IndexedDbStateStore, POINT_SETTLEMENT } from '@/sync/IndexedDbStateStore'
import { peerPublications } from '@/sync/peerPublications'
import { countTransactions } from '../helpers/nativeRestartVault'
import { offloadConnections, SampleServer } from '../helpers/offloadConnections'

const sizes = process.env.PEER_CONNECT_SCALE === '1' ? [32, 256, 2048] : [32]
const savedDirectories = process.env.PEER_CONNECT_DIRECTORY === '1'
const hosts = savedDirectories
  ? [false]
  : process.env.PEER_CONNECT_DESKTOP === undefined
    ? [false, true]
    : [process.env.PEER_CONNECT_DESKTOP === '1']

type Work = Record<string, number>
const prior = new Map<boolean, { size: number; one: Work; added: Work }>()
const modes = ['readonly', 'readwrite'] as const

it.each(hosts.flatMap((desktop) => sizes.map((size) => ({ size, desktop }))))(
  'counts overlapping connection work for $size equal files (desktop: $desktop)',
  async ({ size, desktop }) => {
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
    const published = process.env.PEER_CONNECT_PUBLISHED === '1'
    const fixture = await offloadConnections(files, { startupTimeout: 240000, desktop })
    const observed = new Set<string>()
    const getMeta = IndexedDbStateStore.prototype.getMeta
    const directory = savedDirectories
      ? vi.spyOn(IndexedDbStateStore.prototype, 'getMeta').mockImplementation(async function (
          this: IndexedDbStateStore,
          key: string
        ) {
          if (key === 'v2-directories' && !observed.has(this.databaseIdentity)) {
            observed.add(this.databaseIdentity)
            if ((await getMeta.call(this, key)) === null)
              await this.setMeta(
                key,
                JSON.stringify({ schemaVersion: 2, directories: [], removals: [], refused: [] })
              )
          }
          return getMeta.call(this, key)
        })
      : undefined
    const point = savedDirectories
      ? vi.spyOn(IndexedDbStateStore.prototype, POINT_SETTLEMENT)
      : undefined
    vi.stubGlobal('IDBKeyRange', IDBKeyRange)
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
    const sampleEvery = size === 32 ? 17 : 97
    let requests = 0
    const observe = <T extends object, K extends keyof T>(target: T, method: K, kind: string) => {
      const descriptor = Object.getOwnPropertyDescriptor(target, method)!
      const original = descriptor.value
      Object.defineProperty(target, method, {
        ...descriptor,
        value: function (this: T, ...args: unknown[]) {
          counts.set(kind, (counts.get(kind) ?? 0) + 1)
          if (++requests % sampleEvery === 0) {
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
          sampleEvery,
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
      if (point) {
        expect(
          (await Promise.all(point.mock.results.map(({ value }) => value))).filter(
            (result) => result.committed
          ).length
        ).toBe(size)
        point.mockClear()
      }
      reportCallers('first')
      const downloads = first.server.downloads.length
      const uploads = first.server.commits.filter((operation) => operation.sha).length
      if (published) {
        await fixture.withLedger(first.id, async (state) => {
          // Model committed evidence left by an earlier overlapping run.
          const port = peerPublications({
            state,
            physical: (path) => path,
            local: (path) => path,
            hasPeers: () => true,
            overlaps: () => true,
            readPeers: async () => [],
            indexed: () => undefined,
          })
          const generation = await state.getMeta(GENERATION_KEY)
          const seq = await state.getCursor()
          const entries = []
          for await (const entry of state.all()) entries.push(entry)
          expect(entries).toHaveLength(size)
          await state.transaction(async (tx) => {
            for (const entry of entries)
              await port.record!(tx, { status: 'published', entry, seq, generation })
          })
        })
        callers.clear()
      }
      const beforeSecond = published ? snapshot() : one
      const second = await fixture.add('sample-folder', 'Sample', first.server)
      const two = snapshot()
      if (point)
        expect(
          (await Promise.all(point.mock.results.map(({ value }) => value))).filter(
            (result) => result.committed
          ).length
        ).toBe(size)
      reportCallers('second')
      const added = Object.fromEntries(
        Object.entries(two).map(([name, count]) => [name, count - beforeSecond[name]])
      )
      await fixture.ui.sync(first.id)
      await fixture.ui.sync(second.id)
      const settled = snapshot()
      reportCallers('quiet')
      const quiet = Object.fromEntries(
        Object.entries(settled).map(([name, count]) => [name, count - two[name]])
      )
      console.debug(
        'Overlapping connection work',
        JSON.stringify({ size, desktop, published, one, added, quiet })
      )
      const previous = prior.get(desktop)
      prior.set(desktop, { size, one, added })
      const slope = (current: Work, before?: Work) =>
        Object.fromEntries(
          modes.map((mode) => [
            mode,
            (current[mode] - (before?.[mode] ?? 0)) / (size - (previous?.size ?? 0)),
          ])
        )
      const firstSlope = slope(one, previous?.one)
      const secondSlope = slope(added, previous?.added)
      console.debug(
        'Native transactions per file',
        JSON.stringify({
          desktop,
          published,
          savedDirectories,
          size,
          from: previous?.size ?? 0,
          first: firstSlope,
          second: secondSlope,
        })
      )
      if (previous) {
        // The portable point path samples the directory image before validating it
        // against the settlement snapshot, including when that image is absent.
        expect(firstSlope.readonly).toBeLessThan(desktop ? 6.1 : 31)
        const secondReadSlope = published ? 57 : desktop ? 12.1 : 54
        expect(secondSlope.readonly).toBeLessThan(secondReadSlope)
        expect(firstSlope.readwrite).toBeLessThan(desktop ? 0.1 : 1.1)
        expect(secondSlope.readwrite).toBeLessThan(desktop && !published ? 0.1 : 1.1)
      }
      expect(one.readwrite).toBeGreaterThan(0)
      expect(added.readonly).toBeGreaterThan(0)
      expect(one.readonly / size).toBeLessThan(64)
      expect(added.readonly / size).toBeLessThan(112)
      const total = (phase: Record<string, number>) => phase.readonly + phase.readwrite
      // Separate fixed connection setup from the cost of making each ledger row.
      if (desktop) {
        expect(total(one)).toBeLessThan(400 + 8 * size)
        expect(one.readwrite).toBeLessThan(40)
        if (!published) {
          expect(total(added)).toBeLessThan(450 + 16 * size)
          expect(added.readwrite).toBeLessThan(40)
        }
      } else {
        expect(total(one)).toBeLessThan(400 + 45 * size)
        expect(total(added)).toBeLessThan(600 + 80 * size)
      }
      expect(quiet.readBinary).toBe(0)
      if (published) {
        // This profile starts with published evidence. Its first no-change cycle
        // measures the extra reconciliation and retirement of those records.
        expect(quiet.ledgerReads).toBeLessThan(256 + 18 * size)
        expect(total(quiet)).toBeLessThan(256 + 12 * size)
      } else {
        expect(quiet.ledgerReads / size).toBeLessThan(12)
        // The first no-change cycle can still retire publications left by the join.
        expect(total(quiet)).toBeLessThan(256 + Math.ceil(size / 128))
      }
      expect(quiet.writeBinary).toBe(0)
      expect(downloads).toBe(0)
      expect(uploads).toBe(0)
      expect(first.server.downloads).toHaveLength(downloads)
      expect(first.server.commits.filter((operation) => operation.sha)).toHaveLength(uploads)
    } finally {
      for (const restore of [...reads, ...writes, ...logical]) restore()
      point?.mockRestore()
      directory?.mockRestore()
      try {
        await fixture.close()
      } finally {
        vi.unstubAllGlobals()
      }
    }
  },
  480000
)
