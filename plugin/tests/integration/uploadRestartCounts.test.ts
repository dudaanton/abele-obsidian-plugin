import { expect, it, vi } from 'vitest'
import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb'
import { ExpectedWrites, push, resumeJournal, scan, V2EngineClient } from '@abele/sync-sdk/core'
import { encodeAccessToken, type CommitOp } from '@abele/sync-sdk/protocol'
import { IndexedDbStateStore } from '@/sync/IndexedDbStateStore'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { buildFakeVault } from '../helpers/fakeVault'

it.each([300, 600, 1200])(
  'counts interrupted upload work for %i notes',
  async (size) => {
    const paths = Array.from({ length: size }, (_, i) => 'sample-' + i + '.md')
    const large = 'sample-large.bin'
    const app = buildFakeVault([
      ...paths.map((path) => ({ path, raw: path, mtime: 1000 })),
      { path: large, raw: 'x'.repeat(9 * 1024 * 1024), mtime: 1000 },
    ])
    const stats = vi.spyOn(app.vault.adapter, 'stat')
    const reads = vi.spyOn(app.vault.adapter, 'readBinary')
    const writes: Record<string, { count: number; bytes: number }> = {}
    const hashes = new Map<string, number>()
    const blobs = new Set<string>()
    const committed = new Set<string>()
    const commits: number[] = []
    let probes = 0
    let interrupted = false
    let offline = false
    let attemptedCommits = 0
    const db = new IDBFactory()
    const routes: Record<string, number> = {}
    const parts = new Set<number>()
    const token = encodeAccessToken({
      v: 1,
      address: 'https://sync.example.invalid',
      key: 'a'.repeat(43),
      scope: { kind: 'folder', id: 'sample-root', path: '/' },
    })
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const path = new URL(String(input)).pathname
      const method = init?.method ?? 'GET'
      const route =
        method +
        ' ' +
        path
          .replace(/(\/v2\/uploads\/)[\da-f]{64}/g, '$1:sha')
          .replace(/sample-upload\/\d+$/, 'sample-upload/:part')
      routes[route] = (routes[route] ?? 0) + 1
      if (offline) throw new TypeError('sample connection interrupted')
      if (path === '/v2/commit') {
        attemptedCommits++
        if (!interrupted && committed.size >= size / 2) {
          offline = interrupted = true
          throw new Error('sample process interrupted before commit')
        }
        const { ops } = JSON.parse(String(init?.body)) as { ops: CommitOp[] }
        commits.push(ops.length)
        const results = ops.map((op) => {
          if (op.op !== 'create') throw new Error('expected initial upload')
          expect(blobs.has(op.sha)).toBe(true)
          expect(committed.has(op.path)).toBe(false)
          committed.add(op.path)
          return {
            path: op.path,
            sha: op.sha,
            size: op.size,
            mtime: op.mtime,
            status: 'applied',
            file_id: op.path,
            version_id: op.sha,
            seq: committed.size,
          }
        })
        return Response.json({ cursor: committed.size, results })
      }
      const sha = path.split('/')[3]!
      if (method === 'HEAD') {
        probes++
        return new Response(null, { status: blobs.has(sha) ? 200 : 404 })
      }
      if (path.endsWith('/begin')) {
        const { size, max_part_bytes } = JSON.parse(String(init?.body))
        return Response.json({
          upload_id: 'sample-upload',
          part_size: max_part_bytes,
          parts: Math.ceil(size / max_part_bytes),
          received: [...parts],
        })
      }
      if (path.endsWith('/complete')) {
        blobs.add(sha)
        return new Response(null, { status: 204 })
      }
      expect(method).toBe('PUT')
      if (path.includes('/sample-upload/')) {
        const part = Number(path.split('/').at(-1))
        expect(parts.has(part)).toBe(false)
        parts.add(part)
      } else {
        expect(blobs.has(sha)).toBe(false)
        blobs.add(sha)
      }
      return new Response(null, { status: 204 })
    }
    vi.stubGlobal('IDBKeyRange', IDBKeyRange)
    for (const method of ['put', 'add', 'delete'] as const) {
      const original = IDBObjectStore.prototype[method]
      vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<typeof original>
      ) {
        const row = args[0]
        const key =
          this.name +
          '.' +
          method +
          (row === 'journal' ||
          (typeof row === 'object' && row !== null && Reflect.get(row, 'key') === 'journal')
            ? '.journal'
            : '')
        const count = (writes[key] ??= { count: 0, bytes: 0 })
        count.count++
        count.bytes += new TextEncoder().encode(JSON.stringify(args)).byteLength
        return Reflect.apply(original, this, args)
      })
    }
    async function run(restart: boolean) {
      const state = await IndexedDbStateStore.open(db, 'sample-upload')
      const fs = new ObsidianFileSystem(app as never, {
        ledger: state,
        connectionId: 'sample-connection',
      })
      const fingerprint = Reflect.get(fs, 'fingerprintFresh').bind(fs)
      Reflect.set(fs, 'fingerprintFresh', (path: string, signal?: AbortSignal) => {
        hashes.set(path, (hashes.get(path) ?? 0) + 1)
        return fingerprint(path, signal)
      })
      const client = new V2EngineClient(token, { fetch })
      const opts = { expected: new ExpectedWrites() }
      try {
        if (restart) {
          expect(await state.getJournal()).not.toBeNull()
          await resumeJournal(client, fs, state, opts)
        }
        await push(client, fs, state, await scan(fs, state, { excluded: () => false }), opts)
      } finally {
        state.close()
      }
    }
    try {
      await expect(run(false)).rejects.toThrow()
      expect(committed.size).toBeLessThan(paths.length + 1)
      expect(interrupted).toBe(true)
      offline = false
      await run(true)
      expect(committed).toEqual(new Set([...paths, large]))
      expect(blobs.size).toBe(paths.length + 1)
      expect(parts.size).toBeGreaterThan(1)
      expect(writes['entries.put']?.count).toBe(paths.length + 1)
      expect(writes['meta.put.journal']?.count).toBeGreaterThan(0)
      expect(writes['meta.put']!.count).toBeLessThan(2 * paths.length)
      const counts = [...paths, large].map((path) => ({
        stats: stats.mock.calls.filter(([value]) => value === path).length,
        reads: reads.mock.calls.filter(([value]) => value === path).length,
        hashes: hashes.get(path) ?? 0,
      }))
      console.info(
        'upload restart counts',
        JSON.stringify({
          size,
          probes,
          uploads: blobs.size,
          attemptedCommits,
          routes,
          writes,
          commits,
          large: counts.at(-1),
          small: counts.slice(0, -1).reduce(
            (sum, row) => ({
              stats: sum.stats + row.stats,
              reads: sum.reads + row.reads,
              hashes: sum.hashes + row.hashes,
            }),
            { stats: 0, reads: 0, hashes: 0 }
          ),
        })
      )
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  },
  60_000
)
