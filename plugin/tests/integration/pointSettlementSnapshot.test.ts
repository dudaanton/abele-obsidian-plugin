import { IDBDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { expect, it, vi } from 'vitest'
import { IndexedDbStateStore, POINT_SETTLEMENT } from '@/sync/IndexedDbStateStore'
import { peerPublicationKey, peerPublications } from '@/sync/peerPublications'
import { GENERATION_KEY, type StateStore } from '@abele/sync-sdk/core'
import { PathCoordinator, pathCoordinationSnapshot } from '@/sync/pathCoordinator'
import { offloadConnections, SampleServer } from '../helpers/offloadConnections'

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

it.each(['directory document', 'concurrent writer', 'prior publication'] as const)(
  'releases the portable placement lease with a %s',
  async (kind) => {
    const path = 'Sample/equal.bin'
    const content = 'equal sample bytes'
    const server = new SampleServer('https://sample.example', {
      kind: 'folder',
      id: 'root',
      path: '/',
    })
    await server.create(path, content)
    const fixture = await offloadConnections([{ path, content }], {
      desktop: false,
      startupTimeout: 8000,
    })
    const leases = vi.spyOn(PathCoordinator.prototype, 'run')
    const events = vi.spyOn(fixture.ui, 'recordEvent')
    const settle = IndexedDbStateStore.prototype[POINT_SETTLEMENT]
    const getMeta = IndexedDbStateStore.prototype.getMeta
    let injected = false
    let pointCommitted = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let first: string | undefined
    const { factory } = fixture
    try {
      if (kind === 'prior publication') first = (await fixture.add('root', '/', server)).id
      events.mockClear()
      if (kind === 'directory document') {
        vi.spyOn(IndexedDbStateStore.prototype, 'getMeta').mockImplementation(async function (
          this: IndexedDbStateStore,
          key: string
        ) {
          if (!injected && key === 'v2-directories') {
            injected = true
            await this.setMeta(
              key,
              JSON.stringify({ schemaVersion: 2, directories: [], removals: [], refused: [] })
            )
          }
          return getMeta.call(this, key)
        })
      }
      vi.spyOn(IndexedDbStateStore.prototype, POINT_SETTLEMENT).mockImplementation(async function <
        T,
      >(
        this: IndexedDbStateStore,
        plan: Parameters<typeof settle>[0],
        publish: (tx: StateStore) => Promise<T>
      ) {
        const writer = async (work: (ledger: IndexedDbStateStore) => Promise<void>) => {
          const record = fixture.registry.records().find(({ id }) => id !== first)!
          const ledger = await IndexedDbStateStore.open(factory, record.ledgerId)
          try {
            await work(ledger)
          } finally {
            ledger.close()
          }
        }
        if (!injected && kind === 'prior publication') {
          const key = plan.absentMetadata.find((key) =>
            key.startsWith('plugin:peer-publication:row:')
          )!
          const generation = await this.getMeta(GENERATION_KEY)
          const head = [...server.items.values()][0]
          injected = true
          await writer((ledger) =>
            ledger.setMeta(
              key,
              JSON.stringify({
                row: { status: 'published', entry: plan.entry, seq: head.seq, generation },
                physical: path,
                object: null,
              })
            )
          )
        }
        const result = await settle.call(this, plan, async (tx) => {
          await publish(tx)
          if (!injected && kind === 'concurrent writer') {
            injected = true
            await writer((ledger) => ledger.setMeta('sample-unrelated', 'committed'))
          }
        })
        pointCommitted ||= result.committed
        return result as { committed: true; value: T } | { committed: false }
      })
      const joining = fixture.add(first ? 'nested' : 'root', first ? 'Sample' : '/', server)
      const connection = await Promise.race([
        joining,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Portable placement did not finish')), 9000)
        }),
      ])
      expect(injected).toBe(true)
      expect(pointCommitted).toBe(kind === 'directory document')
      expect(server.downloads).toEqual([])
      expect(server.commits.filter((operation) => operation.sha)).toEqual([])
      expect(
        events.mock.calls.filter(
          ([id, message]) =>
            id === connection.id && /^(Received|Applied remote file) /.test(message)
        )
      ).toHaveLength(1)
      expect(pathCoordinationSnapshot()).toEqual([])
      const index = leases.mock.calls.findIndex(([paths]) => paths.includes(path))
      expect(index).toBeGreaterThanOrEqual(0)
      await expect(leases.mock.contexts[index].run([path], async () => 'placed')).resolves.toBe(
        'placed'
      )
      expect(pathCoordinationSnapshot()).toEqual([])
    } finally {
      clearTimeout(timer)
      vi.restoreAllMocks()
      if (!pathCoordinationSnapshot().some(({ waiting }) => waiting.length)) await fixture.close()
    }
  },
  30_000
)

it('uses point settlement for both portable connections over equal bytes', async () => {
  const files = [{ path: 'Sample/example.bin', content: 'equal sample bytes' }]
  const server = new SampleServer('https://sample.example', {
    kind: 'folder',
    id: 'root',
    path: '/',
  })
  await server.create(files[0].path, files[0].content)
  const fixture = await offloadConnections(files, { desktop: false })
  const point = vi.spyOn(IndexedDbStateStore.prototype, POINT_SETTLEMENT)
  try {
    const first = await fixture.add('root', '/', server)
    expect(await Promise.all(point.mock.results.map(({ value }) => value))).toContainEqual({
      committed: true,
      value: undefined,
    })
    point.mockClear()
    const second = await fixture.add('nested', 'Sample', server)
    expect(
      point.mock.calls.some(([plan]) =>
        plan.absentMetadata.some((key) => key.startsWith('plugin:peer-publication:row:'))
      )
    ).toBe(true)
    expect(await Promise.all(point.mock.results.map(({ value }) => value))).toContainEqual({
      committed: true,
      value: undefined,
    })
    const read = vi.spyOn(fixture.app.vault.adapter, 'readBinary')
    await fixture.ui.sync(second.id)
    await fixture.ui.sync(first.id)
    expect(read).not.toHaveBeenCalled()
    expect(server.downloads).toEqual([])
  } finally {
    point.mockRestore()
    await fixture.close()
  }
}, 60_000)

it.each(['before snapshot', 'before flush'] as const)(
  'preserves a real peer publication written %s',
  async (cut) => {
    const factory = new IDBFactory()
    const store = await IndexedDbStateStore.open(factory, 'sample-peer')
    const writer = await IndexedDbStateStore.open(factory, 'sample-peer')
    const generation = 'sample-generation'
    const key = peerPublicationKey(generation, entry.fileId)
    const port = peerPublications({
      state: store,
      physical: (path) => path,
      local: (path) => path,
      indexed: () => undefined,
      hasPeers: () => true,
      overlaps: () => true,
      readPeers: async () => [],
    })
    const prior = { status: 'published', entry, seq: 2, generation } as const
    const competing = () => writer.transaction((tx) => port.record!(tx, prior))
    const notified = vi.fn()
    try {
      await store.setMeta(GENERATION_KEY, generation)
      const keys = await port.pointSettlementKeys!(entry, generation)
      expect(keys?.absentMetadata).toContain(key)
      if (cut === 'before snapshot') await competing()
      const result = await store[POINT_SETTLEMENT]({ entry, ...keys! }, async (tx) => {
        expect(await tx.getMeta(key)).toBeNull()
        await tx.put(entry)
        await port.record!(tx, { ...prior, seq: 1 })
        tx.afterCommit?.(notified)
        await competing()
      })
      expect(result).toEqual({ committed: false })
      expect(notified).not.toHaveBeenCalled()
      expect(await store.byFileId(entry.fileId)).toBeNull()
      expect(JSON.parse((await store.getMeta(key))!).row).toEqual(prior)
    } finally {
      writer.close()
      store.close()
    }
  }
)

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
      for (const id of ['sample-point-second', 'sample-point-first']) {
        const replay = await IndexedDbStateStore.open(factory, id)
        try {
          const settle = () =>
            replay[POINT_SETTLEMENT](input, async (tx) => {
              await tx.put(entry)
              await tx.setMeta(publication, entry.versionId)
              tx.afterCommit?.(notified)
            })
          expect(await settle()).toMatchObject({ committed: true })
        } finally {
          replay.close()
        }
      }
      for (const id of ['sample-point-first', 'sample-point-second']) {
        const replay = await IndexedDbStateStore.open(factory, id)
        try {
          expect(await replay[POINT_SETTLEMENT](input, async () => notified())).toEqual({
            committed: false,
          })
          expect(await replay.byFileId(entry.fileId)).toEqual(entry)
          expect(await replay.getMeta(publication)).toBe(entry.versionId)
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
