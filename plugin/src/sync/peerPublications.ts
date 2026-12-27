import {
  GENERATION_KEY,
  hasUnresolvedReconciliation,
  lookupReconciliation,
  lookupReconciliationPage,
  type PeerPublicationKey,
  type FileInfo,
  type PeerPublication,
  type PeerPublicationRecord,
  type PeerPublications,
  type StateEntry,
  type StateStore,
} from '@abele/sync-sdk/core'
import { caseKey } from '@abele/sync-sdk/protocol'

const rows = 'plugin:peer-publication:row:'
const paths = 'plugin:peer-publication:path:'
const metadataPrefix = Symbol.for('abele.sync.metadata-prefix-v1')
const metadataPrefixPage = Symbol.for('abele.sync.metadata-prefix-page-v1')
const feedEntries = Symbol.for('abele.sync.feed-entries-v1')
const feedMetadata = Symbol.for('abele.sync.feed-metadata-v1')
const cursorMetadata = Symbol.for('abele.sync.cursor-metadata-v1')
const retirePeerPage = Symbol.for('abele.sync.retire-peer-page-v1')
const publicationPageSize = 128
const name = (row: PeerPublicationRecord) =>
  row.status === 'published' ? row.entry.path : row.path
const identity = (row: PeerPublicationRecord) =>
  row.status === 'published' ? row.entry.fileId : row.fileId
const pathPrefix = (path: string) => paths + JSON.stringify(caseKey(path)) + ':'
export const peerPublicationKey = (generation: string | null, fileId: string) =>
  rows + JSON.stringify([generation, fileId])

interface StoredPublication {
  row: PeerPublicationRecord
  physical: string
  object: string | null
}

interface Options {
  state: StateStore
  physical(path: string): string
  hasPeers(): boolean
  local(path: string): string | undefined
  overlaps(path: string): boolean
  readPeers<T>(
    read: (ledger: StateStore, placement?: PeerPlacement) => Promise<T>,
    physical?: string
  ): Promise<T[]>
  readPeerPage?<T>(
    physical: readonly (string | undefined)[],
    read: (indices: readonly number[], ledger?: StateStore, placement?: PeerPlacement) => Promise<T>
  ): Promise<T[]>
  indexed(path: string): FileInfo | null | undefined
  object?(path: string): Promise<string | null>
}

interface PeerPlacement {
  toServer(path: string): string
  toLocal(path: string): string
}

async function* metadataValues(state: StateStore, keys: readonly string[]) {
  if (keys.length > 1 && state.getMetaMany) {
    const batch = await state.getMetaMany(keys)
    for (const key of keys) yield batch.get(key) ?? null
    return
  }
  for (const key of keys) yield await state.getMeta!(key)
}

async function metadataSnapshot(state: StateStore, prefix: string) {
  const snapshot = (
    state as StateStore & {
      [metadataPrefix]?(prefix: string): Promise<ReadonlyMap<string, string>>
    }
  )[metadataPrefix]
  if (snapshot) return snapshot.call(state, prefix)
  const keys = await state.metadataKeys!(prefix)
  const entries = new Map<string, string>()
  let index = 0
  for await (const value of metadataValues(state, keys)) {
    if (value !== null) entries.set(keys[index], value)
    index++
  }
  return entries
}

const appliedKey = (row: PeerPublicationRecord) =>
  'pull-applied:' + encodeURIComponent(identity(row))

function laterReceipt(raw: string | null, row: PeerPublicationRecord) {
  if (raw === null) return null
  const applied = JSON.parse(raw) as {
    generation: string | null
    seq: number
    version: string
    absent: boolean
  }
  return applied.generation === row.generation && applied.seq > row.seq ? applied : null
}

function matchesReceipt(
  receipt: NonNullable<ReturnType<typeof laterReceipt>>,
  base: StateEntry | null
) {
  return receipt.absent ? base === null : base?.versionId === receipt.version
}

export function peerPublications(options: Options): Omit<PeerPublications, 'withEffectTurn'> & {
  prune(commit?: (work: () => Promise<void>) => Promise<void>): Promise<void>
} {
  const none: PeerPublication = { status: 'none' }
  const unavailable: PeerPublication = { status: 'unavailable' }
  const allKeys = (keys: readonly PeerPublicationKey[]) =>
    keys.map((key) => ('path' in key ? options.physical(key.path) : undefined))
  const relevant = (physical: readonly (string | undefined)[]) =>
    physical.flatMap((path, index) => (path === undefined || options.overlaps(path) ? [index] : []))
  const readPage = <T>(
    physical: readonly (string | undefined)[],
    read: (indices: readonly number[], ledger?: StateStore, placement?: PeerPlacement) => Promise<T>
  ) =>
    options.readPeerPage
      ? options.readPeerPage(physical, read)
      : options.readPeers(
          (ledger, placement) =>
            read(
              physical.map((_, i) => i),
              ledger,
              placement
            ),
          physical.length === 1 ? physical[0] : undefined
        )

  async function reconciliationPage(keys: readonly PeerPublicationKey[]) {
    const results: Awaited<ReturnType<typeof lookupReconciliation>>[] = keys.map(() => ({
      status: 'none',
    }))
    const physical = allKeys(keys)
    const indices = relevant(physical)
    if (!indices.length || !options.hasPeers()) return results
    try {
      const pages = await readPage(
        indices.map((index) => physical[index]),
        async (positions, ledger, placement) => {
          const requested = positions.map((position) => {
            const index = indices[position]
            const path = physical[index]
            return path === undefined ? keys[index] : { path: placement?.toServer(path) ?? path }
          })
          const records = await lookupReconciliationPage([ledger ?? null], requested)
          return positions.map((position, offset) => {
            const result = records[offset]
            const index = indices[position]
            try {
              return [index, relocateRestriction(result, placement)] as const
            } catch {
              return [index, { status: 'unavailable' } as const] as const
            }
          })
        }
      )
      for (const [index, row] of pages.flat()) {
        const prior = results[index]
        if (prior.status === 'unavailable' || row.status === 'none') continue
        results[index] =
          row.status === 'unresolved' && prior.status === 'unresolved'
            ? { status: 'unresolved', records: [...prior.records, ...row.records] }
            : row
      }
    } catch {
      for (const index of indices) results[index] = { status: 'unavailable' }
    }
    return results
  }

  function relocateRestriction(
    result: Awaited<ReturnType<typeof lookupReconciliation>>,
    placement?: PeerPlacement
  ): Awaited<ReturnType<typeof lookupReconciliation>> {
    if (result.status !== 'unresolved') return result
    const localPath = (path: string) => {
      const local = options.local(placement?.toLocal(path) ?? path)
      if (local === undefined) throw new Error('Peer restriction lies outside this placement')
      return local
    }
    return {
      status: 'unresolved' as const,
      records: result.records.map((row) => ({
        ...row,
        paths: row.paths.map(localPath),
        baseline: row.baseline && { ...row.baseline, path: localPath(row.baseline.path) },
        movedObject: row.movedObject && {
          ...row.movedObject,
          target: localPath(row.movedObject.target),
        },
      })),
    }
  }

  async function collect(
    ledger: StateStore,
    keys: readonly PeerPublicationKey[],
    physical: readonly (string | undefined)[],
    generation: string | null
  ): Promise<StoredPublication[][]> {
    const prefixes = [
      ...new Set(physical.flatMap((path) => (path === undefined ? [] : [pathPrefix(path)]))),
    ]
    const fileKey = (id: string) => peerPublicationKey(generation, id)
    const direct = keys.flatMap((key) => ('fileId' in key ? [fileKey(key.fileId)] : []))
    type Snapshot = {
      links: ReadonlyMap<string, readonly string[]>
      values: ReadonlyMap<string, string | null>
    }
    const readPrefixes = (
      ledger as StateStore & {
        [metadataPrefixPage]?(
          names: readonly string[],
          direct: readonly string[]
        ): Promise<Snapshot | undefined>
      }
    )[metadataPrefixPage]
    const snapshot: Snapshot | undefined = await readPrefixes?.call(ledger, prefixes, direct)
    const pathRows =
      snapshot?.links ??
      new Map(
        await Promise.all(
          prefixes.map(
            async (prefix) =>
              [prefix, [...(await metadataSnapshot(ledger, prefix)).values()]] as const
          )
        )
      )
    const rowKeys = keys.map((key, index) => {
      if ('fileId' in key) return [fileKey(key.fileId)]
      const links = pathRows.get(pathPrefix(physical[index]))
      if (!links) throw new Error('Incomplete peer publication index page')
      return links
    })
    const names = [...new Set(rowKeys.flat())]
    const loaded = new Map<string, StoredPublication>()
    const decode = (key: string, raw: string | null) => {
      if (raw === null) return
      const item = JSON.parse(raw) as StoredPublication
      if (item.row.generation === generation) loaded.set(key, item)
    }
    if (snapshot) {
      for (const [key, raw] of snapshot.values) decode(key, raw)
    } else {
      let index = 0
      for await (const raw of metadataValues(ledger, names)) decode(names[index++], raw)
    }
    return rowKeys.map((ids) =>
      ids.flatMap((key): StoredPublication | StoredPublication[] => loaded.get(key) ?? [])
    )
  }

  function newest(key: PeerPublicationKey, evidence: StoredPublication[]) {
    const ordered = evidence.sort((a, b) => b.row.seq - a.row.seq)
    const seen = new Set<string>()
    const current = ordered.filter(({ row }) => {
      const id = identity(row)
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
    // A tombstone retires its own identity without claiming the replacement's path.
    const latest =
      ('path' in key && current.find(({ row }) => row.status === 'published')) || current[0]
    return latest
  }

  async function observe(
    key: PeerPublicationKey,
    latest: StoredPublication
  ): Promise<PeerPublication> {
    const { row, physical: placed, object } = latest
    const path = options.local(placed)
    if (path === undefined) return none
    const indexed = options.indexed(placed)
    if (indexed === undefined) return unavailable
    if (row.status === 'published' && indexed === null && 'path' in key) return none
    const revision = JSON.stringify([row, placed, object, indexed])
    if (row.status === 'removed') return { ...row, path, revision }
    if (
      indexed &&
      object !== null &&
      indexed.size === row.entry.size &&
      indexed.mtime === row.entry.mtime
    ) {
      const current = await options.object?.(placed)
      if (current != null && current !== object) return unavailable
    }
    return {
      status: 'published',
      entry: { ...row.entry, path },
      observed: indexed && { ...indexed, path },
      generation: row.generation,
      seq: row.seq,
      revision,
    }
  }

  async function publicationPage(keys: readonly PeerPublicationKey[]): Promise<PeerPublication[]> {
    const results: PeerPublication[] = keys.map(() => none)
    let indices = keys.map((_, index) => index)
    try {
      if (!options.hasPeers()) return results
      const physical = allKeys(keys)
      indices = relevant(physical)
      if (!indices.length) return results
      const generation = await options.state.getMeta(GENERATION_KEY)
      const pages = await readPage(
        indices.map((index) => physical[index]),
        async (positions, ledger) => {
          const requested = positions.map((position) => indices[position])
          try {
            if (!ledger) throw new Error('Peer ledger unavailable')
            const rows = await collect(
              ledger,
              requested.map((index) => keys[index]),
              requested.map((index) => physical[index]),
              generation
            )
            return requested.map((index, offset) => [index, rows[offset]] as const)
          } catch {
            return requested.map((index): readonly [number, StoredPublication[] | null] => [
              index,
              null,
            ])
          }
        }
      )
      const evidence = keys.map((): StoredPublication[] => [])
      for (const [index, rows] of pages.flat()) {
        if (!rows) results[index] = unavailable
        else evidence[index].push(...rows)
      }
      const latest = indices.flatMap((index) => {
        if (results[index] === unavailable) return []
        const row = newest(keys[index], evidence[index])
        return row ? [{ index, row }] : []
      })
      if (!latest.length) return results
      const own = await collect(
        options.state,
        latest.map(({ index }) => keys[index]),
        latest.map(({ index }) => physical[index]),
        generation
      )
      const pending = latest.filter(
        ({ row: latest }, offset) =>
          !own[offset].some(
            ({ row }) =>
              row.seq >= latest.row.seq &&
              (row.status === 'published' || identity(row) === identity(latest.row))
          )
      )
      const receiptKeys = [...new Set(pending.map(({ row }) => appliedKey(row.row)))]
      const receipts = new Map<string, string | null>()
      let offset = 0
      for await (const raw of metadataValues(options.state, receiptKeys))
        receipts.set(receiptKeys[offset++], raw)
      const checks = pending.flatMap(({ row }) =>
        laterReceipt(receipts.get(appliedKey(row.row)) ?? null, row.row) ? [identity(row.row)] : []
      )
      const readEntries = (
        options.state as StateStore & {
          [feedEntries]?(ids: readonly string[]): Promise<StateEntry[]>
        }
      )[feedEntries]
      const bases: ReadonlyMap<string, StateEntry> | undefined =
        checks.length > 1 && readEntries
          ? new Map(
              (await readEntries.call(options.state, [...new Set(checks)])).map(
                (row: StateEntry) => [row.fileId, row]
              )
            )
          : undefined
      for (const { index, row } of pending) {
        try {
          const receipt = laterReceipt(receipts.get(appliedKey(row.row)) ?? null, row.row)
          const id = identity(row.row)
          if (
            receipt &&
            matchesReceipt(
              receipt,
              bases ? (bases.get(id) ?? null) : await options.state.byFileId(id)
            )
          )
            continue
          results[index] = await observe(keys[index], row)
        } catch {
          results[index] = unavailable
        }
      }
    } catch {
      for (const index of indices) results[index] = unavailable
    }
    return results
  }

  let pruning = false
  return {
    async lookupReconciliation(key) {
      return (await reconciliationPage([key]))[0]
    },
    lookupReconciliationPage: reconciliationPage,
    async hasUnresolvedReconciliation() {
      if (!options.hasPeers()) return false
      try {
        const results = await options.readPeers((ledger) => hasUnresolvedReconciliation([ledger]))
        return results.some(Boolean)
      } catch {
        return true
      }
    },
    async prune(commit = (work) => work()) {
      if (pruning || !options.hasPeers()) return
      pruning = true
      try {
        const { state } = options
        const candidates = new Map<
          string,
          { raw: string; row: StoredPublication; physical: string }
        >()
        for (const [key, raw] of await metadataSnapshot(state, rows)) {
          const row = JSON.parse(raw) as StoredPublication
          candidates.set(key, { raw, row, physical: row.physical })
        }
        if (!candidates.size) return
        const page = [...candidates]
        const caughtUp = await readPage(
          page.map(([, { physical }]) => physical),
          async (indices, peer) => {
            const passed = new Set<string>()
            const relevant = new Set(indices)
            for (const [index, [key]] of page.entries()) {
              if (!relevant.has(index)) passed.add(key)
            }
            if (!peer) return passed
            const readCursor = (
              peer as StateStore & {
                [cursorMetadata]?(key: string): Promise<{ cursor: number; value: string | null }>
              }
            )[cursorMetadata]
            const { cursor, value: generation } = readCursor
              ? await readCursor.call(peer, GENERATION_KEY)
              : { cursor: await peer.getCursor(), value: await peer.getMeta(GENERATION_KEY) }
            const eligible = indices
              .map((index) => page[index])
              .filter(
                ([
                  ,
                  {
                    row: { row },
                  },
                ]) => generation === row.generation && cursor >= row.seq
              )
            const batchPeer = peer as StateStore & {
              [feedEntries]?(ids: readonly string[]): Promise<StateEntry[]>
            }
            const entries =
              batchPeer[feedEntries] && eligible.length > 1
                ? new Map(
                    (
                      await batchPeer[feedEntries](eligible.map(([, { row }]) => identity(row.row)))
                    ).map((entry) => [entry.fileId, entry])
                  )
                : undefined
            const unsettled: [string, PeerPublicationRecord][] = []
            for (const [
              key,
              {
                row: { row },
              },
            ] of eligible) {
              const id = identity(row)
              const base = entries ? (entries.get(id) ?? null) : await peer.byFileId(id)
              if (
                row.status === 'removed' ? base === null : base?.versionId === row.entry.versionId
              )
                passed.add(key)
              else unsettled.push([key, row])
            }
            const receipts = new Map<string, NonNullable<ReturnType<typeof laterReceipt>>>()
            let index = 0
            for await (const raw of metadataValues(
              peer,
              unsettled.map(([, row]) => appliedKey(row))
            )) {
              const [key, row] = unsettled[index++]
              const receipt = laterReceipt(raw, row)
              if (receipt) receipts.set(key, receipt)
            }
            const recheck = unsettled.filter(([key]) => receipts.has(key))
            const refreshed =
              batchPeer[feedEntries] && recheck.length > 1
                ? new Map(
                    (await batchPeer[feedEntries](recheck.map(([, row]) => identity(row)))).map(
                      (entry) => [entry.fileId, entry]
                    )
                  )
                : undefined
            for (const [key, row] of recheck) {
              const id = identity(row)
              const base = refreshed ? (refreshed.get(id) ?? null) : await peer.byFileId(id)
              if (matchesReceipt(receipts.get(key)!, base)) passed.add(key)
            }
            return passed
          }
        )
        const complete = [...candidates].filter(
          ([key]) => caughtUp.length > 0 && caughtUp.every((passed) => passed.has(key))
        )
        const retire = (
          state as StateStore & {
            [retirePeerPage]?(
              page: readonly { key: string; expected: string; link: string }[]
            ): Promise<void>
          }
        )[retirePeerPage]
        for (let offset = 0; offset < complete.length; offset += publicationPageSize) {
          const page = complete.slice(offset, offset + publicationPageSize)
          if (retire) {
            await commit(() =>
              retire.call(
                state,
                page.map(([key, { raw, row }]) => ({
                  key,
                  expected: raw,
                  link: pathPrefix(row.physical) + key,
                }))
              )
            )
            continue
          }
          await commit(() =>
            state.transaction(async (tx) => {
              const batch = tx as StateStore & {
                [feedMetadata]?(keys: readonly string[]): Promise<unknown>
              }
              await batch[feedMetadata]?.(page.map(([key]) => key))
              for (const [key, { raw, row }] of page) {
                if ((await tx.getMeta!(key)) !== raw) continue
                await tx.setMeta!(key, null)
                await tx.setMeta!(pathPrefix(row.physical) + key, null)
              }
            })
          )
        }
      } finally {
        pruning = false
      }
    },
    async pointSettlementKeys(entry, generation) {
      return {
        absentMetadata: [peerPublicationKey(generation, entry.fileId)],
        metadata: [],
      }
    },
    async record(tx, row) {
      const physical = options.physical(name(row))
      if (!options.overlaps(physical)) return
      const key = peerPublicationKey(row.generation, identity(row))
      const raw = await tx.getMeta!(key)
      const prior = raw === null ? null : (JSON.parse(raw) as StoredPublication)
      if (prior && prior.row.seq > row.seq) return
      const object =
        row.status === 'published' ? ((await options.object?.(physical)) ?? null) : null
      if (prior && pathPrefix(prior.physical) !== pathPrefix(physical))
        await tx.setMeta!(pathPrefix(prior.physical) + key, null)
      await tx.setMeta!(key, JSON.stringify({ row, physical, object } satisfies StoredPublication))
      await tx.setMeta!(pathPrefix(physical) + key, key)
    },
    async lookup(key) {
      return (await publicationPage([key]))[0]
    },
    lookupPage: publicationPage,
  }
}
