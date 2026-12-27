import { expect, it, vi } from 'vitest'
import { IDBDatabase, IDBFactory } from 'fake-indexeddb'
import { MemoryStateStore, type StateEntry } from '@abele/sync-sdk/core'
import { IndexedDbStateStore } from '@/sync/IndexedDbStateStore'
import { peerPublications } from '@/sync/peerPublications'

it('retires a durable publication page in one transaction and keeps newer evidence', async () => {
  const state = await IndexedDbStateStore.open(new IDBFactory(), 'sample-publication-page')
  const transactions = vi.spyOn(IDBDatabase.prototype, 'transaction')
  try {
    await state.setMeta('row-a', 'settled-a')
    await state.setMeta('link-a', 'row-a')
    await state.setMeta('row-b', 'newer-b')
    await state.setMeta('link-b', 'row-b')
    transactions.mockClear()
    await Reflect.get(state, Symbol.for('abele.sync.retire-peer-page-v1')).call(state, [
      { key: 'row-a', expected: 'settled-a', link: 'link-a' },
      { key: 'row-b', expected: 'older-b', link: 'link-b' },
    ])
    expect(transactions.mock.calls.map(([, mode]) => mode)).toEqual(['readwrite'])
    expect(await state.getMeta('row-a')).toBeNull()
    expect(await state.getMeta('link-a')).toBeNull()
    expect(await state.getMeta('row-b')).toBe('newer-b')
    expect(await state.getMeta('link-b')).toBe('row-b')
  } finally {
    transactions.mockRestore()
    state.close()
  }
})

it('retires caught-up publications in bounded transactions', async () => {
  const state = new MemoryStateStore()
  const peer = new MemoryStateStore()
  const unrelated = new MemoryStateStore()
  const unrelatedRead = vi.spyOn(unrelated, 'getCursor')
  const publications = peerPublications({
    state,
    physical: (path) => path,
    local: (path) => path,
    overlaps: () => true,
    hasPeers: () => true,
    indexed: () => undefined,
    readPeers: async (read) => [await read(peer), await read(unrelated)],
    readPeerPage: async (paths, read) => {
      expect(paths.every((path) => path?.startsWith('Sample/'))).toBe(true)
      return [
        await read(
          paths.map((_, index) => index),
          peer
        ),
      ]
    },
  })
  await peer.setCursor(257)
  await state.transaction(async (tx) => {
    for (let seq = 1; seq <= 257; seq++) {
      const path = `Sample/file-${seq}.bin`
      await publications.record!(tx, {
        status: 'removed',
        path,
        wirePath: path,
        fileId: `file-${seq}`,
        versionId: 'removed',
        seq,
        generation: null,
      })
    }
  })
  const transact = state.transaction.bind(state)
  const peerMetadata = vi.spyOn(peer, 'getMeta')
  const transaction = vi.spyOn(state, 'transaction').mockImplementationOnce(async (work) => {
    await transact(work)
    throw new Error('Stopped after the committed page')
  })
  await expect(publications.prune()).rejects.toThrow('Stopped after the committed page')
  expect(await state.metadataKeys('plugin:peer-publication:')).toHaveLength(129 * 2)
  await publications.prune()
  expect(transaction).toHaveBeenCalledTimes(3)
  expect(unrelatedRead).not.toHaveBeenCalled()
  expect(peerMetadata.mock.calls.some(([key]) => key.startsWith('pull-applied:'))).toBe(false)
  expect(await state.metadataKeys('plugin:peer-publication:')).toEqual([])
})

it('looks up a relocated peer restriction in the peer ledger path space', async () => {
  const peer = new MemoryStateStore()
  await peer.setMeta('reconciliation:v1:path:server%2Fsample.md', JSON.stringify(['sample-id']))
  await peer.setMeta(
    'reconciliation:v1:file:sample-id',
    JSON.stringify({
      schema: 1,
      fileId: 'sample-id',
      paths: ['Server/Sample.md'],
      baseline: null,
      artifacts: [],
    })
  )
  const publications = peerPublications({
    state: new MemoryStateStore(),
    physical: (path) => path,
    local: (path) => path,
    overlaps: () => true,
    hasPeers: () => true,
    indexed: () => undefined,
    readPeers: async (read) => [
      await read(peer, {
        toServer: (path: string) => path.replace('Local/', 'Server/'),
        toLocal: (path: string) => path.replace('Server/', 'Local/'),
      }),
    ],
  })
  expect(await publications.lookupReconciliation!({ path: 'Local/Sample.md' })).toMatchObject({
    status: 'unresolved',
    records: [{ fileId: 'sample-id', paths: ['Local/Sample.md'] }],
  })
  expect(
    await publications.lookupReconciliationPage!([
      { path: 'Local/missing.md' },
      { path: 'Local/Sample.md' },
      { fileId: 'sample-id' },
    ])
  ).toMatchObject([
    { status: 'none' },
    { status: 'unresolved', records: [{ paths: ['Local/Sample.md'] }] },
    { status: 'unresolved', records: [{ paths: ['Local/Sample.md'] }] },
  ])
})

it('treats a stopped ledger that cannot be opened as unresolved evidence', async () => {
  const publications = peerPublications({
    state: new MemoryStateStore(),
    physical: (path) => path,
    local: (path) => path,
    overlaps: () => true,
    hasPeers: () => true,
    indexed: () => {
      throw new Error('lookup must not inspect the vault')
    },
    readPeers: async () => {
      throw new Error('ledger unavailable')
    },
  })
  expect(await publications.lookupReconciliation!({ path: 'Sample.md' })).toEqual({
    status: 'unavailable',
  })
  expect(await publications.hasUnresolvedReconciliation!()).toBe(true)
  expect(await publications.lookupPage!([{ path: 'Sample.md' }, { fileId: 'sample' }])).toEqual([
    { status: 'unavailable' },
    { status: 'unavailable' },
  ])
})

it('marks only the keys covered by an unreadable peer ledger as unavailable', async () => {
  const peer = new MemoryStateStore()
  const publications = peerPublications({
    state: new MemoryStateStore(),
    physical: (path) => path,
    local: (path) => path,
    overlaps: () => true,
    hasPeers: () => true,
    indexed: () => null,
    readPeers: async () => [],
    readPeerPage: async (paths, read) => {
      expect(paths).toEqual(['Open/one.md', 'Stopped/two.md'])
      return Promise.all([read([0], peer), read([1])])
    },
  })
  const keys = [{ path: 'Open/one.md' }, { path: 'Stopped/two.md' }]
  const expected = [{ status: 'none' }, { status: 'unavailable' }]
  expect(await publications.lookupPage!(keys)).toEqual(expected)
  expect(await publications.lookupReconciliationPage!(keys)).toEqual(expected)
})

it('keeps a replacement visible beside the previous owner’s tombstone', async () => {
  const state = new MemoryStateStore()
  const peer = new MemoryStateStore()
  const getMetaMany = vi.fn(
    async (keys: readonly string[]) =>
      new Map(await Promise.all(keys.map(async (key) => [key, await peer.getMeta(key)] as const)))
  )
  Object.assign(peer, { getMetaMany })
  const path = 'Media/sample.bin'
  const entry: StateEntry = {
    path,
    wirePath: path,
    fileId: 'replacement',
    versionId: 'sample-version',
    sha: 'sample-digest',
    size: 12,
    mtime: 500,
  }
  const options = {
    physical: (name: string) => name,
    local: (name: string) => name,
    overlaps: () => true,
    hasPeers: () => true,
    indexed: () => ({ path, size: entry.size, mtime: entry.mtime }),
  }
  const publisher = peerPublications({
    ...options,
    state: peer,
    readPeers: async (read) => [await read(state)],
  })
  await peer.transaction(async (tx) => {
    await publisher.record!(tx, { status: 'published', entry, seq: 10, generation: null })
    await publisher.record!(tx, {
      status: 'removed',
      path,
      wirePath: path,
      fileId: 'previous-owner',
      versionId: 'removed-version',
      seq: 11,
      generation: null,
    })
  })
  const consumer = peerPublications({
    ...options,
    state,
    readPeers: async (read) => [await read(peer)],
  })
  await peer.setJournal({
    batchId: 'sample-batch',
    idempotencyKey: 'sample-key',
    startedAt: '2025-01-01T00:00:00Z',
    commitAttempted: false,
    ops: [{ op: 'create', path, sha: 'pending-digest', size: 15, mtime: 600 }],
  })
  expect(await consumer.lookup({ path })).toMatchObject({ status: 'published', entry })
  expect(getMetaMany.mock.calls.map(([keys]) => keys.length)).toEqual([2, 2])
  const snapshot = vi.fn(async (prefix: string) => {
    const keys = await peer.metadataKeys(prefix)
    return getMetaMany(keys)
  })
  Object.assign(peer, { [Symbol.for('abele.sync.metadata-prefix-v1')]: snapshot })
  expect(await consumer.lookup({ path })).toMatchObject({ status: 'published', entry })
  expect(snapshot).toHaveBeenCalledOnce()
  expect(await consumer.lookup({ fileId: 'previous-owner' })).toMatchObject({
    status: 'removed',
    path,
  })
  expect(
    await consumer.lookupPage!([{ fileId: 'previous-owner' }, { path }, { fileId: 'missing' }])
  ).toMatchObject([{ status: 'removed', path }, { status: 'published', entry }, { status: 'none' }])

  await state.put(entry)
  await state.setCursor(11)
  const feedEntries = vi.fn(async () => [entry])
  Object.assign(state, { [Symbol.for('abele.sync.feed-entries-v1')]: feedEntries })
  await publisher.prune()
  expect(feedEntries.mock.calls).toEqual([[['replacement', 'previous-owner']]])
  expect(await peer.metadataKeys('plugin:peer-publication:')).toEqual([])
})
