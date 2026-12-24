import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { TokenUi } from '@/sync/tokenUi'
import { TokenEngines } from '@/sync/tokenEngines'
import { TokenConnectionRegistry } from '@/sync/tokenConnectionRegistry'
import { openDeviceReviews } from '@/sync/openDeviceReviews'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryStateStore, SyncEngine, sha256 } from '@abele/sync-sdk/core'
import { encodeAccessToken } from '@abele/sync-sdk/protocol'
import type { App } from 'obsidian'
import { TokenEngineRuntime } from '@/sync/tokenEngineRuntime'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { ExecutableReview } from '@/sync/executableReview'
import { AttachmentConsent } from '@/sync/attachmentConsent'
import { countTransactions } from '../helpers/nativeRestartVault'
import { buildFakeVault } from '../helpers/fakeVault'
import type { TransferSnapshot } from '@/sync/transferProgress'
import { assertSmallPullBounds } from '../helpers/smallPullBounds'
import { ExchangeTrace } from '@/sync/exchangeTrace'
import { desktopFsPort } from '../helpers/desktopRequire'
import { constants } from 'node:fs'

const snapshotFiles = 1003
const directoryScanCounts: number[] = []

// A timeout can start the next case before the previous async cleanup finishes.
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each([
  { host: false, reconnect: false, count: snapshotFiles, native: false, diagnostics: true },
  { host: true, reconnect: false, count: snapshotFiles, native: false, diagnostics: true },
  { host: false, reconnect: false, count: 32, native: false, diagnostics: false },
  { host: true, reconnect: false, count: 32, native: false, diagnostics: false },
  { host: true, reconnect: true, count: 3, native: false },
  { host: true, reconnect: false, count: 128, native: true },
  { host: true, reconnect: false, count: 1, native: true },
])(
  'pulls a pre-token folder snapshot across pages into a populated vault without a directory scan per item (host=$host, reconnect=$reconnect, native=$native, diagnostics=$diagnostics)',
  async ({ host, reconnect, count, native, diagnostics }) => {
    if (diagnostics) {
      // Exact per-file trace windows require isolated placements; preserve all
      // existing call bounds here. Separate cases exercise ordinary concurrency.
      const sync = SyncEngine.prototype.sync
      const observed = new WeakSet<SyncEngine>()
      vi.spyOn(SyncEngine.prototype, 'sync').mockImplementation(function (this: SyncEngine) {
        const options = Reflect.get(this, 'opts')
        if (!observed.has(this)) {
          expect(options.placementConcurrency).toBe(16)
          observed.add(this)
          options.placementConcurrency = 1
        }
        return sync.call(this)
      })
    }
    const events: { operation: string; paths?: readonly string[] }[] = []
    let capturing = false
    let captured = false
    let firstPull: ReturnType<ExchangeTrace['snapshot']>['firstSync']['pulls'] | undefined
    const record = ExchangeTrace.prototype.record
    const beginPull = ExchangeTrace.prototype.beginPull
    vi.spyOn(ExchangeTrace.prototype, 'record').mockImplementation(function (
      this: ExchangeTrace,
      operation,
      startedAt,
      outcome,
      paths
    ) {
      if (capturing) events.push({ operation, paths: paths && [...paths] })
      return record.call(this, operation, startedAt, outcome, paths)
    })
    vi.spyOn(ExchangeTrace.prototype, 'beginPull').mockImplementation(function (
      this: ExchangeTrace,
      size,
      path,
      prefetchedRequests
    ) {
      const finish = beginPull.call(this, size, path, prefetchedRequests)
      if (!host || reconnect || (native && count !== 1) || captured) return finish
      captured = capturing = true
      return (complete) => {
        finish(complete)
        capturing = false
        firstPull = this.snapshot().firstSync.pulls
      }
    })
    let diagnosticCalls = 0
    let beforeFirstPull = 0
    const debug = console.debug.bind(console)
    if (native)
      vi.spyOn(console, 'debug').mockImplementation((label, ...args: unknown[]) => {
        if (String(label).startsWith('[Abele Sync request')) {
          diagnosticCalls++
        } else debug(label, ...args)
      })
    const scope = {
      kind: 'folder' as const,
      id: 'shared-folder',
      path: count === 1 ? 'Container/Shared sample' : 'Shared sample',
    }
    // Distinct payloads keep the per-file transfer-cost oracle independent of
    // immutable-content reuse, which has separate same-content regression cases.
    const payloads = Array.from({ length: count }, (_, i) =>
      new TextEncoder().encode('seeded before token issuance ' + String(i).padStart(5, '0'))
    )
    const hashes = await Promise.all(payloads.map((bytes) => sha256(bytes)))
    const bytes = payloads[0]
    const directories = Array.from({ length: 12 }, (_, i) => ({
      file_id: 'directory-' + i,
      version_id: 'directory-version-' + i,
      path: scope.path + '/section-' + i,
      kind: 'directory',
      mtime: 1000,
    }))
    const files = Array.from({ length: count }, (_, i) => ({
      file_id: 'file-' + i,
      version_id: 'version-' + i,
      path: scope.path + '/section-' + (i % 12) + '/sample-' + i + (i % 7 === 0 ? '.bin' : '.md'),
      kind: i % 7 === 0 ? 'attachment' : 'note',
      sha: hashes[i],
      size: payloads[i].length,
      mtime: 1000,
    }))
    directories.unshift({
      file_id: scope.id,
      version_id: 'folder-version',
      path: scope.path,
      kind: 'directory',
      mtime: 1000,
    })
    const code = {
      ...files[0],
      file_id: 'incoming-code',
      version_id: 'code-version',
      path: scope.path + '/section-0/sample.js.js',
      kind: 'attachment',
    }
    const items = [...directories, code, ...files]
    const requests: URL[] = []
    const fetchPort: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      requests.push(url)
      if (url.pathname === '/v2/connection')
        return Response.json({
          protocol: 2,
          token_id: 'folder-token',
          space_id: 'sample-space',
          scope,
          status: 'active',
          limits: { max_file_bytes: 1000000, quota_bytes: null },
        })
      if (url.pathname === '/v2/manifest') {
        const offset = Number(url.searchParams.get('next') ?? 0)
        return Response.json({
          items: items.slice(offset, offset + 1000),
          cursor: 1100,
          next: offset + 1000 < items.length ? String(offset + 1000) : null,
        })
      }
      if (url.pathname === '/v2/changes')
        return Response.json({ items: [], cursor: 1100, next: null })
      if (url.pathname === '/v2/commit') {
        const ops = JSON.parse(String(init?.body)).ops as { op: string; path: string }[]
        return Response.json({
          cursor: 1100,
          results: ops.map((op) => {
            expect(op.op).toBe('mkdir')
            const directory = directories.find((one) => one.path === op.path)!
            expect(directory).toBeDefined()
            return {
              status: 'applied',
              file_id: directory.file_id,
              version_id: directory.version_id,
              path: directory.path,
              mtime: directory.mtime,
              seq: 1100,
              sha: '0'.repeat(64),
              size: 0,
            }
          }),
        })
      }
      if (url.pathname.endsWith('/content')) {
        const file = /\/file-(\d+)\/content$/.exec(url.pathname)
        const bytes = file ? payloads[Number(file[1])] : payloads[0]
        if (native && /\/file-\d+\/content$/.test(url.pathname) && beforeFirstPull === 0)
          beforeFirstPull = diagnosticCalls
        const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('range') ?? '')
        return range
          ? new Response(bytes.slice(Number(range[1]), Number(range[2]) + 1), {
              status: 206,
              headers: {
                'content-range': `bytes ${range[1]}-${range[2]}/${bytes.length}`,
                'content-length': String(Number(range[2]) - Number(range[1]) + 1),
              },
            })
          : new Response(bytes)
      }
      throw new Error('Unexpected request: ' + url.pathname + ' ' + String(init?.body))
    }
    const app = buildFakeVault([
      ...Array.from({ length: host ? 120 : 4096 }, (_, i) => ({
        path: host
          ? 'Existing/section-' + i + '/local.md'
          : 'Existing/section-' + (i % 64) + '/local-' + i + '.md',
        content: 'untouched',
      })),
      ...(native
        ? files.slice(0, -1).map((file, i) => ({
            path: file.path,
            content: new TextDecoder().decode(payloads[i]),
            mtime: 1000,
          }))
        : []),
    ])
    if (native) {
      const rawStat = app.vault.adapter.stat.bind(app.vault.adapter)
      const read = app.vault.adapter.readBinary.bind(app.vault.adapter)
      const write = app.vault.adapter.writeBinary.bind(app.vault.adapter)
      const inodes = new Map<string, number>()
      let nextInode = 1
      const inode = (path: string) => {
        if (!inodes.has(path)) inodes.set(path, nextInode++)
        return inodes.get(path)!
      }
      const nativeStat = async (path: string) => {
        const stat =
          path === '' ? { type: 'folder', size: 0, mtime: 0, ctime: 0 } : await rawStat(path)
        if (!stat) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
        return {
          dev: 1,
          ino: inode(path),
          size: stat.size,
          mtimeMs: stat.mtime,
          ctimeMs: stat.ctime,
          // Match the creation time returned by this host adapter.
          birthtimeMs: stat.ctime,
          isSymbolicLink: () => false,
          isDirectory: () => stat.type === 'folder',
          isFile: () => stat.type === 'file',
        }
      }
      Object.assign(app.vault.adapter, {
        getFullPath: (path: string) => '/sample-vault/' + path,
        fsPromises: {
          stat: nativeStat,
          rename: async (from: string, to: string) => {
            const identity = inode(from)
            await app.vault.adapter.rename(from, to)
            inodes.delete(from)
            inodes.set(to, identity)
          },
          rmdir: async (path: string) => {
            const entries = await app.vault.adapter.list(path)
            if (entries.files.length || entries.folders.length) throw new Error('ENOTEMPTY')
            await app.vault.adapter.rmdir(path, true)
          },
          link: async (from: string, to: string) => {
            if (await rawStat(to)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
            const stat = await rawStat(from)
            await write(to, await read(from), { mtime: stat!.mtime, ctime: stat!.ctime })
            inodes.set(to, inode(from))
          },
          lstat: nativeStat,
          open: async (path: string, flags: string | number) => {
            const create =
              flags === 'wx' || (typeof flags === 'number' && flags & constants.O_CREAT)
            if (create) {
              if (await rawStat(path)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
              await write(path, new ArrayBuffer(0))
            }
            return {
              stat: () => nativeStat(path),
              truncate: async (length: number) => {
                const before = new Uint8Array(await read(path)),
                  bytes = new Uint8Array(length)
                bytes.set(before.subarray(0, length))
                await write(path, bytes.buffer)
              },
              readFile: async () => new Uint8Array(await read(path)),
              read: async (
                buffer: Uint8Array,
                offset: number,
                length: number,
                position: number
              ) => {
                const part = new Uint8Array(await read(path)).subarray(position, position + length)
                buffer.set(part, offset)
                return { bytesRead: part.length }
              },
              write: async (
                buffer: Uint8Array,
                offset: number,
                length: number,
                position: number
              ) => {
                const before = new Uint8Array(await read(path))
                const complete = new Uint8Array(Math.max(before.length, position + length))
                complete.set(before)
                complete.set(buffer.subarray(offset, offset + length), position)
                await write(path, complete.buffer)
                return { bytesWritten: length }
              },
              sync: async () => {},
              close: async () => {},
            }
          },
          utimes: async (path: string, _atime: number, mtime: number) =>
            write(path, await read(path), { mtime: mtime * 1000 }),
        },
      })
      const methods = Reflect.get(app.vault.adapter, 'fsPromises')
      Object.assign(app.vault.adapter, {
        fsPromises: new Proxy(methods, {
          get(target, key) {
            const method = Reflect.get(target, key)
            if (typeof method !== 'function') return method
            return (...args: unknown[]) => {
              const mapped = [...args]
              for (let index = 0; index < (key === 'rename' || key === 'link' ? 2 : 1); index++) {
                const path = String(mapped[index])
                if (path !== '/sample-vault' && !path.startsWith('/sample-vault/'))
                  throw new Error('Native fixture path is outside the vault')
                mapped[index] = path === '/sample-vault' ? '' : path.slice('/sample-vault/'.length)
              }
              return method.apply(target, mapped)
            }
          },
        }),
      })
      desktopFsPort(Reflect.get(app.vault.adapter, 'fsPromises'))
    }
    let observedRuntime: TokenEngineRuntime | undefined
    const fs = new ObsidianFileSystem(app as unknown as App, {
      preserveEmptyDirectories: true,
      fileScope: scope.path,
      diagnostic: (operation, startedAt, outcome) =>
        observedRuntime?.trace.record(operation, startedAt, outcome),
    })
    const globalFiles = vi.spyOn(app.vault, 'getFiles')
    const reads = vi.spyOn(app.vault.adapter, 'readBinary')
    const scans = vi.spyOn(ObsidianFileSystem.prototype, 'listDirectories')
    const progress: { stage: string; completed: number; total: number }[] = []
    const transfers: TransferSnapshot[] = []
    const metadata = new MemoryStateStore()
    const reviews = {
      executables: new ExecutableReview(metadata),
      attachments: new AttachmentConsent(metadata),
      close: () => {},
    }
    const runtime = new TokenEngineRuntime({
      id: 'folder-first-pull',
      encoded: encodeAccessToken({
        v: 1,
        address: 'https://sync.example',
        key: 'a'.repeat(43),
        scope,
      }),
      fs,
      state: new MemoryStateStore(),
      reviews,
      pulling: (one) => {
        if (one) progress.push(one)
      },
      progress: (one) => {
        if (one) transfers.push(one)
      },
      fetch: fetchPort,
      changed: () => {},
      failed: () => {},
      covers: async () => false,
    })
    observedRuntime = runtime
    let fixture: Awaited<ReturnType<typeof productionHost>> | undefined
    try {
      if (host) {
        vi.stubGlobal('IDBKeyRange', IDBKeyRange)
        vi.stubGlobal('window', {
          require: Reflect.get(window, 'require'),
          indexedDB: new IDBFactory(),
          setTimeout,
          clearTimeout,
          setInterval,
          clearInterval,
        })
        fixture = await productionHost(
          app,
          encodeAccessToken({ v: 1, address: 'https://sync.example', key: 'a'.repeat(43), scope }),
          fetchPort
        )
      } else await runtime.sync()
      if (host && native && count === 1) {
        console.log('[cold native host pull]', JSON.stringify({ firstPull, events }))
        assertSmallPullBounds(firstPull!.small.max)
      }
      if (host && diagnostics) {
        console.log('[cold token-host pull calls]', JSON.stringify(events))

        expect(firstPull!.small.count).toBe(1)
        // The installed transfer observation now certifies change time without
        // another acknowledgement read through the host bridge.
        expect(firstPull!.small.max).toMatchObject({ bridge: 7, preparationBridge: 1 })
        assertSmallPullBounds(firstPull!.small.max)
        // One private payload write and one exclusive rename replace the overwrite-capable
        // public create. The installed stat is the final host read for acknowledgement.
        expect(
          events
            .filter((event) => event.operation.startsWith('adapter '))
            .map((event) => event.operation)
        ).toEqual([
          ...Array<string>(2).fill('adapter stat'),
          'adapter exists',
          'adapter exists',
          'adapter mkdir',
          'adapter writeBinary',
          'adapter rename',
          'adapter stat',
        ])
        expect(events.filter((event) => event.operation === 'adapter rename')).toHaveLength(1)
        expect(
          events.filter((event) => event.operation === 'adapter mkdir').map((event) => event.paths)
        ).toEqual([[expect.stringMatching(/^\.abele-sync\/connections\/[^/]+\/writes$/)]])
      }
      if (native) {
        console.log(
          '[startup diagnostic work]',
          JSON.stringify({ beforeFirstPull, diagnosticCalls })
        )
        // Keep diagnostic bridge traffic below one call per existing file before the first
        // content request. Per-read logging stalls 0/0 progress on a slow console bridge.
        // Token connection, activation and first pull use the real host entry points.
        expect(
          requests.some((url) => /\/v2\/files\/[^/]+\/content$/.test(url.pathname)),
          'an ordinary content request must really occur'
        ).toBe(true)
        expect(beforeFirstPull, 'diagnostics stay in memory until a snapshot is read').toBe(0)
        expect(
          beforeFirstPull,
          'console bridge calls before the first content pull'
        ).toBeLessThanOrEqual(count)
        expect(fixture!.ui.registry.records()[0].status).toBe('idle')
      }
      if (!host && diagnostics) {
        const evidence = runtime.trace.snapshot().firstSync.pulls
        expect(evidence.small.count).toBe(count)
        // The executable review downloads one candidate outside ordinary placement.
        expect(evidence.contentRequests).toBe(count + 1)
        expect(evidence.failed).toBe(0)
        expect(evidence.overlap).toBe(false)
        expect(evidence.small.max).toMatchObject({
          requests: 1,
          writes: 1,
          publications: 1,
          journal: 2,
        })
        assertSmallPullBounds(evidence.small.min)
        assertSmallPullBounds(evidence.small.max)
      }
      const syncReads = [...reads.mock.calls]
      expect(await app.vault.adapter.exists(code.path)).toBe(false)
      const activeReviews = fixture?.ui.reviews ?? reviews
      const [candidate] = await activeReviews.executables.pending()
      expect(candidate).toMatchObject({ path: code.path, kind: 'attachment' })
      for (const [i, item] of files.entries())
        expect(await app.vault.adapter.read(item.path)).toBe(new TextDecoder().decode(payloads[i]))
      for (const item of directories)
        expect(await app.vault.adapter.stat(item.path)).toMatchObject({ type: 'folder' })
      expect(
        await app.vault.adapter.read(
          host ? 'Existing/section-0/local.md' : 'Existing/section-0/local-0.md'
        )
      ).toBe('untouched')
      expect(
        requests
          .filter((url) => url.pathname === '/v2/manifest')
          .map((url) => url.searchParams.get('next'))
      ).toEqual(count > 1000 ? [null, '1000'] : [null])
      if (!host) {
        expect(globalFiles).not.toHaveBeenCalled()
        expect(syncReads.some(([path]) => path.startsWith('Existing/'))).toBe(false)
        expect(
          transfers.some((one) => one.stage === 'Preparing folders' && one.completed > 0)
        ).toBe(true)
        expect(
          transfers.some(
            (one) =>
              one.stage === 'Downloading' &&
              (one.total ?? 0) > 0 &&
              one.totalKnown === count <= 1000
          )
        ).toBe(true)
        expect(
          transfers.some(
            (one) =>
              one.stage === 'Downloading' &&
              one.completed === files.length + 1 &&
              (one.bytes ?? 0) > 0
          )
        ).toBe(true)
        expect(progress.at(-1)).toEqual({
          stage: 'Receiving files',
          completed: items.length,
          total: items.length,
        })
      }
      directoryScanCounts.push(scans.mock.calls.length)
      expect(scans.mock.calls.length).toBeLessThanOrEqual(2)
      if (fixture && reconnect) {
        const firstScans = scans.mock.calls.length
        await fixture.ui.disconnect(fixture.id)
        expect(await activeReviews.executables.pending()).toEqual([])
        expect(fixture.ui.candidates.value).toEqual([])
        for (const [i, item] of files.entries())
          expect(await app.vault.adapter.read(item.path)).toBe(
            new TextDecoder().decode(payloads[i])
          )
        await fixture.ui.connect(
          encodeAccessToken({ v: 1, address: 'https://sync.example', key: 'a'.repeat(43), scope })
        )
        const next = fixture.ui.registry.records()[0].id
        expect(next).not.toBe(fixture.id)
        await fixture.ui.sync(next)
        const [fresh] = await activeReviews.executables.pending()
        expect(fresh.source.id).toBe(next)
        expect(fresh.id).not.toBe(candidate.id)
        await expect(fixture.ui.approve(candidate)).rejects.toThrow()
        await fixture.ui.approve(fresh)
        directoryScanCounts.push(scans.mock.calls.length - firstScans)
        expect(scans.mock.calls.length - firstScans).toBeLessThanOrEqual(2)
      } else if (fixture) await fixture.ui.approve(candidate)
      else await activeReviews.executables.approve([candidate.id], runtime)
      expect(await app.vault.adapter.read(code.path)).toBe(new TextDecoder().decode(bytes))
    } finally {
      globalFiles.mockRestore()
      reads.mockRestore()
      await fixture?.close()
      await runtime.disconnect()
    }
  },
  // IndexedDB schedules real tasks per file; CPU contention is not a scan regression.
  // Bound fixture work by its size, and prove scan complexity with the spy above.
  20_000 + snapshotFiles * 200
)

it('keeps the initial and reconnected token pull within two directory scans', () => {
  expect(directoryScanCounts).toHaveLength(8)
  for (const count of directoryScanCounts) expect(count).toBeLessThanOrEqual(2)
})

async function productionHost(
  app: ReturnType<typeof buildFakeVault>,
  token: string,
  transport: typeof fetch
) {
  const factory = new IDBFactory()
  // Release finished transactions so the fake scheduler only scans live and queued work.
  countTransactions(factory)
  const reviews = await openDeviceReviews(factory, 'sample-device')
  const keys = new Map<string, string>()
  const secrets = {
    get: (id: string) => keys.get(id) ?? null,
    set: (id: string, value: string) => {
      keys.set(id, value)
    },
    remove: (id: string) => {
      keys.delete(id)
    },
  }
  const registry = TokenConnectionRegistry.open(app)
  const ui = new TokenUi(registry, secrets, transport, reviews)
  const host = new TokenEngines(app as unknown as App, ui, secrets.get, {
    indexedDB: factory,
    fetch: transport,
    fallbackMs: 60000,
    pollMs: 60000,
    WebSocket: class {
      constructor() {
        throw new Error('No fixture socket')
      }
    } as never,
  })
  try {
    host.start()
    await ui.connect(token)
    const id = registry.records()[0].id
    await ui.sync(id)
    return {
      ui,
      host,
      id,
      close: async () => {
        await host.close()
        reviews.close()
      },
    }
  } catch (error) {
    const live = Reflect.get(host, 'live') as Map<string, TokenEngineRuntime>
    const options =
      live.get(registry.records()[0]?.id ?? '') &&
      Reflect.get(live.get(registry.records()[0]?.id ?? '')!, 'options')
    const state = options?.state
    console.log(
      '[first-pull fixture failure]',
      ui.activity.value,
      state &&
        (await Promise.all(
          (await state.metadataKeys('pull-write:')).map(async (key: string) => [
            key,
            await state.getMeta(key),
          ])
        ))
    )
    await host.close()
    reviews.close()
    throw error
  }
}
