import {
  GENERATION_KEY,
  hasUnresolvedReconciliation,
  lookupReconciliation,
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
const feedEntries = Symbol.for('abele.sync.feed-entries-v1')
const feedMetadata = Symbol.for('abele.sync.feed-metadata-v1')
const publicationPageSize = 128
const name = (row: PeerPublicationRecord) =>
  row.status === 'published' ? row.entry.path : row.path
const identity = (row: PeerPublicationRecord) =>
  row.status === 'published' ? row.entry.fileId : row.fileId
const pathPrefix = (path: string) => paths + JSON.stringify(caseKey(path)) + ':'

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
  const snapshot = (state as StateStore & {
    [metadataPrefix]?(prefix: string): Promise<ReadonlyMap<string, string>>
  })[metadataPrefix]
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

export function peerPublications(
  options: Options
): Omit<PeerPublications, 'withEffectTurn'> & {
  prune(commit?: (work: () => Promise<void>) => Promise<void>): Promise<void>
} {
  const none: PeerPublication = { status: 'none' }
  const unavailable: PeerPublication = { status: 'unavailable' }
  let pruning = false
  return {
    async lookupReconciliation(key) {
      if (!options.hasPeers()) return { status: 'none' }
      const physical = 'path' in key ? options.physical(key.path) : undefined
      if (physical !== undefined && !options.overlaps(physical)) return { status: 'none' }
      try {
        const results = await options.readPeers(
          async (ledger, placement) => {
            const result = await lookupReconciliation(
              [ledger],
              physical === undefined ? key : { path: placement?.toServer(physical) ?? physical }
            )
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
          },
          physical
        )
        if (results.some((result) => result.status === 'unavailable'))
          return { status: 'unavailable' }
        const records = results.flatMap((result) =>
          result.status === 'unresolved' ? result.records : []
        )
        return records.length ? { status: 'unresolved', records } : { status: 'none' }
      } catch {
        return { status: 'unavailable' }
      }
    },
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
        const candidates = new Map<string, { raw: string; row: StoredPublication }>()
        for (const [key, raw] of await metadataSnapshot(state, rows))
          candidates.set(key, { raw, row: JSON.parse(raw) })
        if (!candidates.size) return
        const caughtUp = await options.readPeers(async (peer) => {
          const cursor = await peer.getCursor()
          const generation = await peer.getMeta!(GENERATION_KEY)
          const passed = new Set<string>()
          const eligible = [...candidates].filter(
            ([, { row: { row } }]) => generation === row.generation && cursor >= row.seq
          )
          const batchPeer = peer as StateStore & {
            [feedEntries]?(ids: readonly string[]): Promise<StateEntry[]>
          }
          const entries =
            batchPeer[feedEntries] && eligible.length > 1
              ? new Map(
                  (await batchPeer[feedEntries](eligible.map(([, { row }]) => identity(row.row))))
                    .map((entry) => [entry.fileId, entry])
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
            if (row.status === 'removed' ? base === null : base?.versionId === row.entry.versionId)
              passed.add(key)
            else unsettled.push([key, row])
          }
          const receipts = new Map<string, NonNullable<ReturnType<typeof laterReceipt>>>()
          let index = 0
          for await (const raw of metadataValues(peer, unsettled.map(([, row]) => appliedKey(row)))) {
            const [key, row] = unsettled[index++]
            const receipt = laterReceipt(raw, row)
            if (receipt) receipts.set(key, receipt)
          }
          const recheck = unsettled.filter(([key]) => receipts.has(key))
          const refreshed = batchPeer[feedEntries] && recheck.length > 1
            ? new Map(
                (await batchPeer[feedEntries](recheck.map(([, row]) => identity(row))))
                  .map((entry) => [entry.fileId, entry])
              )
            : undefined
          for (const [key, row] of recheck) {
            const id = identity(row)
            const base = refreshed ? (refreshed.get(id) ?? null) : await peer.byFileId(id)
            if (matchesReceipt(receipts.get(key)!, base)) passed.add(key)
          }
          return passed
        })
        const complete = [...candidates].filter(
          ([key]) => caughtUp.length > 0 && caughtUp.every((passed) => passed.has(key))
        )
        for (let offset = 0; offset < complete.length; offset += publicationPageSize) {
          const page = complete.slice(offset, offset + publicationPageSize)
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
    async record(tx, row) {
      const physical = options.physical(name(row))
      if (!options.overlaps(physical)) return
      const key = rows + JSON.stringify([row.generation, identity(row)])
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
      try {
        if (!options.hasPeers()) return none
        const physical = 'path' in key ? options.physical(key.path) : undefined
        if (physical !== undefined && !options.overlaps(physical)) return none
        const generation = await options.state.getMeta!(GENERATION_KEY)
        const fileKey =
          'fileId' in key ? rows + JSON.stringify([generation, key.fileId]) : undefined
        const collect = async (state: StateStore) => {
          const ids = fileKey
            ? [fileKey]
            : [...(await metadataSnapshot(state, pathPrefix(physical!))).values()]
          const found: StoredPublication[] = []
          for await (const raw of metadataValues(state, ids)) {
            if (raw === null) continue
            const item = JSON.parse(raw) as StoredPublication
            if (item.row.generation === generation) found.push(item)
          }
          return found
        }
        // The shared turn serializes effects. A peer can leave a prepared intent
        // behind while paused or offline, so only settled evidence participates.
        const evidence = await options.readPeers(collect, physical)
        const ordered = evidence.flat().sort((a, b) => b.row.seq - a.row.seq)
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
        if (!latest) return none
        if (
          (await collect(options.state)).some(
            ({ row }) =>
              row.seq >= latest.row.seq &&
              (row.status === 'published' || identity(row) === identity(latest.row))
          )
        )
          return none
        const receipt = laterReceipt(await options.state.getMeta!(appliedKey(latest.row)), latest.row)
        if (receipt && matchesReceipt(receipt, await options.state.byFileId(identity(latest.row))))
          return none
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
      } catch {
        return unavailable
      }
    },
  }
}
