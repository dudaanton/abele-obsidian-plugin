// @vitest-environment node
import '../helpers/desktopRequire'
import { expect, it, vi } from 'vitest'
import { promises as disk } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { MemoryStateStore, SyncEngine, V2EngineClient } from '@abele/sync-sdk/core'
import { v2Server } from '@abele/sync-server/tests/helpers/v2Server.js'
import { createUser } from '@abele/sync-server/src/access/tokens.js'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { coordinatedFileSystem, PathCoordinator } from '@/sync/pathCoordinator'
import { selectiveFrom } from '@/sync/connection'
import { TokenEngines } from '@/sync/tokenEngines'
import { tokenHostFixture } from '../helpers/tokenHostFixture'
import { IDBFactory } from 'fake-indexeddb'
import { decodeAccessToken } from '@abele/sync-sdk/protocol'
import { V2Client } from '@/sync/v2/client'
import { nativeVault } from '../helpers/nativeRestartVault'
import { TokenSyncLive } from '../e2e/helpers/tokenSyncLive'
import { connectionJournalApp } from '@/sync/connectionScope'
import {
  settleStoppedInstallationsForDeletion,
  requireExternalEnrollmentSafety,
} from '@/sync/external/pluginSafety'
import { WriteJournal } from '@/sync/writeJournal'
import { IndexedDbStateStore } from '@/sync/IndexedDbStateStore'

it(
  'resumes native whole-vault peers with disjoint edits and one stable conflict copy',
  () => runExchange({ delivery: false, indexed: true, merge: true }),
  30000
)

it(
  'retires the peer-deleted renamed folder with a settled whole-vault index',
  () => runExchange({ delivery: false, indexed: true }),
  30000
)

it.each([
  { name: 'delivers recipient creates and edits through the actual e2e cycle', delivery: true },
  { name: 'retires a renamed directory after its last remotely deleted child', delivery: false },
])('$name', runExchange)
// Four durable phases on two peers; this is not a single UI action's deadline.
it(
  'delivers a sixty-file server deletion and bulk restore to both native peers',
  () => runExchange({ delivery: false, bulk: true }),
  240000
)

it.each([false, true])(
  'puts back every held child after a running folder deletion (restart=%s)',
  (restart) => runExchange({ delivery: false, held: true, indexed: true, restart }),
  60000
)
it.each([false, true])(
  'puts back held files and finishes locally resolved directory review (restart=%s)',
  (recoveryRestart) =>
    runExchange({
      delivery: false,
      held: true,
      indexed: true,
      unrelatedHold: true,
      recoveryRestart,
    }),
  60000
)
it.each([
  'before-decision',
  'after-retirement',
  'after-retirement-delete',
  'after-restore',
] as const)(
  'restores the original folder when directory classification runs %s',
  (folderScan) => runExchange({ delivery: false, held: true, indexed: true, folderScan }),
  60000
)
it(
  'resumes a restore interrupted after retirement and directory classification',
  () =>
    runExchange({
      delivery: false,
      held: true,
      indexed: true,
      folderScan: 'after-retirement',
      retirementRestart: true,
    }),
  60000
)
it.each(['receipt', 'excluded', 'excluded-folder'] as const)(
  'retires restore ownership at the %s boundary across restart',
  (ownershipBoundary) =>
    runExchange({
      delivery: false,
      held: true,
      indexed: true,
      ownershipBoundary,
      ...(ownershipBoundary !== 'receipt'
        ? { folderScan: 'after-retirement' as const, retirementRestart: true }
        : {}),
    }),
  120000
)
it(
  'settles a restored identity deleted remotely during the rewound snapshot',
  () =>
    runExchange({
      delivery: false,
      held: true,
      indexed: true,
      folderScan: 'after-retirement',
      remoteRetirement: true,
    }),
  60000
)

async function runExchange({
  delivery,
  bulk,
  indexed,
  merge,
  held,
  restart,
  unrelatedHold,
  folderScan,
  recoveryRestart,
  retirementRestart,
  remoteRetirement,
  ownershipBoundary,
}: {
  delivery: boolean
  bulk?: boolean
  indexed?: boolean
  merge?: boolean
  held?: boolean
  restart?: boolean
  unrelatedHold?: boolean
  folderScan?: 'before-decision' | 'after-retirement' | 'after-retirement-delete' | 'after-restore'
  recoveryRestart?: boolean
  retirementRestart?: boolean
  remoteRetirement?: boolean
  ownershipBoundary?: 'receipt' | 'excluded' | 'excluded-folder'
}) {
  const excludingRestore =
    ownershipBoundary === 'excluded' || ownershipBoundary === 'excluded-folder'
  let downloads = 0
  const transport: typeof fetch = (input, init) => {
    if ((init?.method ?? 'GET') === 'GET' && String(input).includes('/content')) downloads++
    return globalThis.fetch(input, init)
  }
  const useIndex = bulk || indexed
  const apps: ReturnType<typeof nativeVault>[] = []
  const hosts: ReturnType<typeof tokenHostFixture>[] = []
  if (useIndex)
    Object.assign(window, {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
    })
  const server = await v2Server()
  const root = await disk.realpath(await disk.mkdtemp(join(tmpdir(), 'sample-directory-delete-')))
  const engines: SyncEngine[] = []
  const refreshers: ((path: string) => Promise<void>)[] = []
  const removals = new Map<string, number>()
  const cycles: { device: number; phase: string; elapsedMs: number }[] = []
  const durability = new Map<string, { calls: number; totalMs: number; maxMs: number }>()
  const summaryWrites = new Map<string, number>()
  let phase = 'initial',
    operations = 0,
    latest = ''
  const timer = bulk
    ? setInterval(
        () =>
          console.debug('[sample bulk progress]', {
            phase,
            operations,
            latest,
            removedPaths: removals.size,
            removalAttempts: [...removals.values()].reduce((sum, n) => sum + n, 0),
            states: engines.map((one) => one.status),
          }),
        10000
      )
    : undefined
  try {
    const user = await createUser(
      { db: server.db, pepper: server.config.tokenPepper },
      'Sample user',
      server.address
    )
    for (const name of ['primary', 'peer']) {
      const home = join(root, name)
      await disk.mkdir(indexed ? home : join(home, 'Sample'), { recursive: true })
      const nativeDisk = merge
        ? new Proxy(disk, {
            get(target, key) {
              if (key !== 'open') return Reflect.get(target, key)
              return async (...args: Parameters<typeof disk.open>) => {
                const handle = await disk.open(...args)
                const sync = handle.sync.bind(handle)
                handle.sync = async () => {
                  // Host durability acknowledgements cross tasks; keep watcher/Resume
                  // overlap observable even on a fast scratch filesystem.
                  await new Promise((resolve) => setTimeout(resolve, 5))
                  await sync()
                }
                return handle
              }
            },
          })
        : disk
      const app = nativeVault(home, nativeDisk)
      apps.push(app)
      if (merge) {
        let pending = Promise.resolve<unknown>(undefined)
        Object.assign(app.vault.adapter, {
          queue: (work: () => Promise<unknown>) => {
            const result = pending.then(work)
            pending = result.catch(() => {})
            Reflect.set(app.vault.adapter, 'promise', pending)
            return result
          },
        })
      }
      if (indexed) {
        const remove = app.vault.delete.bind(app.vault)
        app.vault.delete = async (file) => {
          if ('children' in file) await app.vault.adapter.rmdir(file.path, true)
          await remove(file)
          app.emit('vault', 'delete', file)
        }
      }
      if (indexed) {
        const stat = app.vault.adapter.stat.bind(app.vault.adapter)
        app.vault.adapter.stat = async (path) => {
          const info = await stat(path)
          return info && { ...info, ctime: Math.round(info.ctime), mtime: Math.round(info.mtime) }
        }
      }
      if (indexed && !merge)
        await disk.writeFile(
          join(home, '.abele-sync-ignore'),
          '*\n!Sample/\n!Sample/**\n.obsidian/\n'
        )
      if (useIndex) {
        // The host's current folder children outlive content-indexing work.
        let busyUntil = 0
        Object.assign(app.metadataCache, {
          initialized: true,
          isCacheClean: () => Date.now() >= busyUntil,
        })
        if (!indexed) await app.vault.createFolder('Sample')
        const refresh = async (path: string) => {
          if (!path.startsWith('Sample/')) return
          const file = app.vault.getFileByPath(path)
          const stat = await disk.stat(join(home, path)).catch((error: unknown) => {
            if ((error as { code?: string }).code === 'ENOENT') return null
            throw error
          })
          if (!stat) {
            if (file) {
              await app.vault.delete(file)
              app.emit('vault', 'delete', file)
            }
          } else if (stat.isFile()) {
            const row =
              file ?? (await app.vault.create(path, await disk.readFile(join(home, path), 'utf8')))
            Object.assign(row.stat, {
              size: stat.size,
              mtime: stat.mtimeMs,
              ctime: stat.birthtimeMs,
            })
            app.emit('vault', file ? 'modify' : 'create', row)
          }
          busyUntil = Date.now() + 20
        }
        Object.assign(app.vault.adapter, { reconcileInternalFile: refresh })
        refreshers.push(refresh)
      }
      if (indexed) {
        const fixture = tokenHostFixture(transport, [], { app, factory: new IDBFactory() })
        fixture.registry.forget(fixture.id)
        fixture.id = fixture.registry.add()
        const token = decodeAccessToken(user.token)
        const authority = await new V2EngineClient(user.token, {
          fetch: transport,
        }).connection()
        fixture.registry.attach(fixture.id, token, authority, {
          get: (key) => fixture.keys.get(key) ?? null,
          set: (key, value) => {
            fixture.keys.set(key, value)
          },
          remove: (key) => {
            fixture.keys.delete(key)
          },
        })
        await fixture.host.close(false)
        fixture.host = new TokenEngines(
          app as never,
          fixture.ui,
          (key) => fixture.keys.get(key) ?? null,
          {
            indexedDB: fixture.factory,
            fetch: transport,
            fallbackMs: 60000,
            pollMs: 60000,
            WebSocket: class {
              constructor() {
                throw new Error('Fixture uses polling')
              }
            } as never,
          }
        )
        hosts.push(fixture)
        fixture.host.start()
        await fixture.ui.connectionsChanged()
        await vi.waitFor(
          () => expect(fixture.host.live.get(fixture.id)?.engine.status.state).toBe('idle'),
          { timeout: 10000 }
        )
        engines.push(fixture.host.live.get(fixture.id)!.engine)
        // Keep watcher proofs, but drive exchanges explicitly so an extra watcher
        // cycle cannot accidentally finish a parent deferred by the requested cycle.
        if (!merge) Reflect.set(engines.at(-1)!, 'trigger', () => {})
        continue
      }
      const files = new ObsidianFileSystem(app as never, {
        fileScope: 'Sample',
        journalOwner: name,
        connectionId: name,
        preserveEmptyDirectories: true,
        ...(useIndex ? { prepareStartupInventory: async () => {} } : {}),
        ...(bulk
          ? {
              diagnostic: (
                operation: string,
                _at: number,
                outcome: string,
                paths?: readonly string[]
              ) => {
                operations++
                latest = operation + ':' + outcome + ':' + paths?.[0]
                if (operation === 'native sync' && outcome === 'complete') {
                  const key = name + ':' + phase
                  const row = durability.get(key) ?? { calls: 0, totalMs: 0, maxMs: 0 }
                  const elapsed = Date.now() - _at
                  row.calls++
                  row.totalMs += elapsed
                  row.maxMs = Math.max(row.maxMs, elapsed)
                  durability.set(key, row)
                }
              },
            }
          : {}),
      })
      if (useIndex) await files.waitForStartupIndex()

      if (bulk) {
        const writeAtomic = files.writeAtomic.bind(files)
        files.writeAtomic = async (...args) => {
          if (args[0].endsWith('/retained-removals/summary.json')) {
            const key = name + ':' + phase
            summaryWrites.set(key, (summaryWrites.get(key) ?? 0) + 1)
          }
          return writeAtomic(...args)
        }
        const conditional = files.conditionalFile.bind(files)
        files.conditionalFile = async (operation) => {
          if (
            operation.path.startsWith('Sample/bulk/') &&
            ['move', 'remove'].includes(operation.effect.kind)
          ) {
            const key = name + ':' + operation.path
            removals.set(key, (removals.get(key) ?? 0) + 1)
          }
          return conditional(operation)
        }
      }
      engines.push(
        new SyncEngine({
          fs: coordinatedFileSystem(files, new PathCoordinator()),
          state: new MemoryStateStore(),
          client: new V2EngineClient(user.token, { fetch: transport }),
          selective: selectiveFrom(undefined),
          log: (message) => console.debug('[sample directory exchange]', name, message),
        })
      )
    }
    // Exercise the actual e2e round-trip helper and native adapters, rather than
    // supplying a correct head callback which could mask its protocol mistake.
    const sync = async (device: number) => {
      const started = Date.now()
      if (indexed) await hosts[device].ui.sync(hosts[device].id)
      else await engines[device].sync()
      if (bulk) cycles.push({ device, phase, elapsedMs: Date.now() - started })
    }
    const cycle = () =>
      TokenSyncLive.prototype.cycle.call({
        client: () => new V2EngineClient(user.token, { fetch: transport }),
        primary: { syncNow: () => sync(0) },
        peer: { syncNow: () => sync(1) },
      } as unknown as TokenSyncLive)
    const restartPrimary = async () => {
      const fixture = hosts[0]
      await fixture.host.close()
      fixture.host = new TokenEngines(
        apps[0] as never,
        fixture.ui,
        (key) => fixture.keys.get(key) ?? null,
        {
          indexedDB: fixture.factory,
          fetch: transport,
          fallbackMs: 60000,
          pollMs: 60000,
          WebSocket: class {
            constructor() {
              throw new Error('Fixture uses polling')
            }
          } as never,
        }
      )
      fixture.host.start()
      await fixture.ui.connectionsChanged()
      await vi.waitFor(
        () => expect(fixture.host.live.get(fixture.id)?.engine.status.state).toBe('idle'),
        // Recovery can place 59 non-excluded children before the engine goes idle.
        { timeout: ownershipBoundary === 'excluded' ? 30000 : 10000 }
      )
      engines[0] = fixture.host.live.get(fixture.id)!.engine
      Reflect.set(engines[0], 'trigger', () => {})
    }
    if (indexed) await cycle()
    if (merge) {
      const path = 'Sample/merge.md'
      const write = async (device: number, bytes: string) => {
        await disk.mkdir(join(root, device ? 'peer/Sample' : 'primary/Sample'), { recursive: true })
        await disk.writeFile(join(root, device ? 'peer' : 'primary', path), bytes)
        await refreshers[device](path)
      }
      const pause = (device: number, value: boolean) =>
        hosts[device].ui.pause(hosts[device].id, value)
      await write(0, 'one\ntwo\nthree\n')
      await cycle()
      await pause(0, true)
      await pause(1, true)
      await write(0, 'local\ntwo\nthree\n')
      await write(1, 'one\ntwo\nremote\n')
      await pause(0, false)
      await sync(0)
      await pause(1, false)
      await cycle()
      for (const device of ['primary', 'peer'])
        expect(await disk.readFile(join(root, device, path), 'utf8')).toBe('local\ntwo\nremote\n')
      await pause(0, true)
      await pause(1, true)
      await write(0, 'first\nfirst second\nremote\n')
      await write(1, 'second\nsecond second\nremote\n')
      await pause(0, false)
      await sync(0)
      await pause(1, false)
      await cycle()
      const copies = () => disk.readdir(join(root, 'primary/Sample'))
      const before = await copies()
      expect(before.filter((name) => name !== 'merge.md')).toHaveLength(1)
      expect(await disk.readdir(join(root, 'peer/Sample'))).toEqual(before)
      await cycle()
      await cycle()
      expect(await copies()).toEqual(before)
      expect(await disk.readdir(join(root, 'peer/Sample'))).toEqual(before)
      return
    }
    await disk.mkdir(join(root, 'primary/Sample/from'), { recursive: true })
    await disk.writeFile(join(root, 'primary/Sample/from/sample.md'), 'sample')
    if (useIndex) await refreshers[0]('Sample/from/sample.md')
    await cycle()
    if (held) {
      if (unrelatedHold) {
        await disk.mkdir(join(root, 'primary/Sample/unrelated'))
        await disk.writeFile(
          join(root, 'primary/Sample/unrelated/note.md'),
          'sample remote baseline'
        )
        await refreshers[0]('Sample/unrelated/note.md')
      }
      await disk.writeFile(join(root, 'primary/Sample/from/retained.md'), 'sample shared bytes')
      await refreshers[0]('Sample/from/retained.md')
      await disk.mkdir(join(root, 'primary/Sample/held'))
      for (let i = 0; i < 60; i++)
        await disk.writeFile(join(root, `primary/Sample/held/${i}.md`), 'sample shared bytes')
      if (useIndex) for (let i = 0; i < 60; i++) await refreshers[0](`Sample/held/${i}.md`)
      await cycle()
      const retained = await disk.stat(join(root, 'primary/Sample/from/retained.md'))
      const protectedVersion = unrelatedHold
        ? (await new V2EngineClient(user.token, { fetch: transport }).manifest(null)).items.find(
            (one) => one.path === 'Sample/unrelated/note.md'
          )!.version_id
        : undefined
      if (indexed) await apps[0].vault.delete(apps[0].vault.getAbstractFileByPath('Sample/held')!)
      else await disk.rm(join(root, 'primary/Sample/held'), { recursive: true })
      await sync(0)
      const shown = await engines[0].heldDeletes()
      expect(shown).toHaveLength(60)
      // A previous scan could not prove whether the missing directory moved.
      // Its durable evidence must not prevent an explicit put-back at the source.
      const state = Reflect.get(engines[0], 'opts').state as MemoryStateStore
      const directories = JSON.parse((await state.getMeta('v2-directories'))!)
      const unrelated = {
        path: 'Sample/unrelated',
        source: 'Sample/unrelated',
        code: 'conflict',
        message: 'unresolved directory move',
        direction: 'push',
        evidence: true,
      }
      directories.refused = [
        {
          path: 'Sample/held',
          source: 'Sample/held',
          code: 'conflict',
          message: 'directory move evidence is ambiguous; old and candidate subtrees are held',
          direction: 'push',
          evidence: true,
        },
        ...(unrelatedHold ? [unrelated] : []),
      ]
      await state.setMeta('v2-directories', JSON.stringify(directories))
      if (unrelatedHold) {
        await disk.writeFile(
          join(root, 'primary/Sample/unrelated/note.md'),
          'sample pending local edit'
        )
        await refreshers[0]('Sample/unrelated/note.md')
      }
      let classifiedAfterRestore = false
      let classifiedAfterRetirement = false
      let remotelyDeletedPath: string | undefined
      let classifyAfterRestore: (() => Promise<void>) | undefined
      if (folderScan) {
        const runtime = hosts[0].host.live.get(hosts[0].id)!
        if (folderScan !== 'after-retirement-delete') {
          await disk.mkdir(join(root, 'primary/Sample/candidate'))
          await apps[0].vault.createFolder('Sample/candidate')
          const fs = Reflect.get(engines[0], 'opts').fs
          let candidateIdentity: string | undefined
          for await (const directory of fs.listDirectories())
            if (directory.path === 'Sample/candidate') candidateIdentity = directory.identity
          expect(candidateIdentity).toBeTruthy()
          // Birth/identity reuse nominates a folder, but its empty contents cannot
          // corroborate a move of a source that still owns sixty remote children.
          directories.directories.find(
            (one: { path: string }) => one.path === 'Sample/held'
          ).identity = candidateIdentity
        }
        directories.refused = []
        await state.setMeta('v2-directories', JSON.stringify(directories))
        if (folderScan === 'before-decision') {
          await runtime.client.syncDirectories()
          expect(JSON.parse((await state.getMeta('v2-directories'))!).refused).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ source: 'Sample/held', evidence: true }),
            ])
          )
        } else if (folderScan === 'after-retirement' || folderScan === 'after-retirement-delete') {
          const durable = Reflect.get(runtime, 'options').state as MemoryStateStore
          const setMeta = durable.setMeta.bind(durable)
          vi.spyOn(durable, 'setMeta').mockImplementation(async (key, value) => {
            await setMeta(key, value)
            if (key === 'held-deletes' && value === null && !classifiedAfterRetirement) {
              classifiedAfterRetirement = true
              expect(await state.byFileId(shown[0].fileId)).toBeNull()
              expect(JSON.parse((await state.getMeta('held-restore-paths'))!)).toHaveLength(60)
              expect(
                await disk.stat(join(root, 'primary/Sample/held')).catch(() => null)
              ).toBeNull()
              await runtime.client.syncDirectories()
              console.debug(
                '[sample retirement classification]',
                JSON.parse((await state.getMeta('v2-directories'))!).refused
              )
              if (remoteRetirement) {
                const remote = new V2EngineClient(user.token, { fetch: transport })
                const item = (await remote.manifest(null)).items.find(
                  (one) => one.file_id === shown[0].fileId
                )!
                await remote.commit(
                  [{ op: 'delete', file_id: item.file_id, base_version_id: item.version_id }],
                  crypto.randomUUID()
                )
                remotelyDeletedPath = item.path
              }
              if (retirementRestart) throw new Error('sample retired restore interruption')
            }
          })
        } else {
          const delayed = vi.spyOn(runtime.client, 'syncDirectories').mockResolvedValue()
          classifyAfterRestore = async () => {
            // Hold the directory pass until the manifest has rebuilt the source.
            delayed.mockRestore()
            expect(await disk.readFile(join(root, 'primary/Sample/held/0.md'), 'utf8')).toBe(
              'sample shared bytes'
            )
            classifiedAfterRestore = true
            await runtime.client.syncDirectories()
          }
        }
      }
      if (unrelatedHold)
        await state.setMeta(
          'content-reconciliation',
          JSON.stringify({ phase: 'requested', reason: 'sample reconciliation' })
        )
      downloads = 0
      const ids = shown.map((one) => one.fileId)
      if (ownershipBoundary === 'receipt') {
        const durable = Reflect.get(hosts[0].host.live.get(hosts[0].id)!, 'options')
          .state as MemoryStateStore
        const transaction = IndexedDbStateStore.prototype.transaction
        let receiptPath: string | undefined
        let ownershipAtReceipt: unknown
        const boundary = vi
          .spyOn(IndexedDbStateStore.prototype, 'transaction')
          .mockImplementation(async function (work) {
            const result = await transaction.call(this, work)
            if (!receiptPath) {
              for (const id of ids) {
                const entry = await durable.byFileId(id)
                if (
                  !entry ||
                  !(await disk.stat(join(root, 'primary', entry.path)).catch(() => null))
                )
                  continue
                receiptPath = entry.path
                ownershipAtReceipt = JSON.parse(
                  (await durable.getMeta('held-restore-paths')) ?? '[]'
                )
                engines[0].pause()
                break
              }
            }
            return result
          })
        const stopped = (error: unknown) => {
          if (!(error instanceof Error) || error.message !== 'sync stopped') throw error
        }
        await engines[0].decideDeletes('restore', ids).catch(stopped)
        if (!receiptPath) await sync(0).catch(stopped)
        boundary.mockRestore()
        expect(receiptPath).toBeTruthy()
        await hosts[0].host.close()
        await disk.unlink(join(root, 'primary', receiptPath!))
        await refreshers[0](receiptPath!)
        await restartPrimary()
        await sync(0)
        expect(await disk.stat(join(root, 'primary', receiptPath!)).catch(() => null)).toBeNull()
        expect(ownershipAtReceipt).not.toEqual(
          expect.arrayContaining([expect.objectContaining({ path: receiptPath })])
        )
        return
      }
      if (retirementRestart) {
        await expect(engines[0].decideDeletes('restore', ids)).rejects.toThrow(
          'sample retired restore interruption'
        )
        if (excludingRestore)
          await disk.appendFile(
            join(root, 'primary/.abele-sync-ignore'),
            ownershipBoundary === 'excluded' ? 'Sample/held/0.md\n' : 'Sample/held\n'
          )
        await restartPrimary()
      } else if (restart) {
        const durable = Reflect.get(hosts[0].host.live.get(hosts[0].id)!, 'options')
          .state as MemoryStateStore
        const setMeta = durable.setMeta.bind(durable)
        const interruption = vi.spyOn(durable, 'setMeta').mockImplementation(async (key, value) => {
          if (
            key === 'v2-directories' &&
            value &&
            !JSON.parse(value).refused?.some(
              (row: { source?: string }) => row.source === 'Sample/held'
            )
          )
            throw new Error('sample interrupted restore')
          return setMeta(key, value)
        })
        await expect(engines[0].decideDeletes('restore', ids)).rejects.toThrow(
          'sample interrupted restore'
        )
        interruption.mockRestore()
        await restartPrimary()
      } else await engines[0].decideDeletes('restore', ids)
      await cycle()
      if (excludingRestore) {
        const currentState = Reflect.get(engines[0], 'opts').state as MemoryStateStore
        expect(await currentState.getMeta('held-restore-paths')).toBeNull()
        expect(await disk.stat(join(root, 'primary/Sample/held/0.md')).catch(() => null)).toBeNull()
        if (ownershipBoundary === 'excluded')
          expect(await disk.readdir(join(root, 'primary/Sample/held'))).toHaveLength(59)
        else expect(await disk.stat(join(root, 'primary/Sample/held')).catch(() => null)).toBeNull()
        await disk.mkdir(join(root, 'primary/Sample/independent'))
        const independent = await apps[0].vault.createFolder('Sample/independent')
        apps[0].emit('vault', 'create', independent)
        await cycle()
        console.debug('[sample exclusion recovery]', {
          reconciliation: await currentState.getMeta('content-reconciliation'),
          directories: await currentState.getMeta('v2-directories'),
          state: engines[0].status,
        })
        expect(JSON.parse((await currentState.getMeta('v2-directories'))!).directories).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ path: 'Sample/independent', kind: 'directory' }),
          ])
        )
        return
      }
      await classifyAfterRestore?.()
      if (folderScan === 'after-restore') expect(classifiedAfterRestore).toBe(true)
      if (folderScan === 'after-retirement' || folderScan === 'after-retirement-delete')
        expect(classifiedAfterRetirement).toBe(true)
      console.debug('[sample held restore]', {
        folderScan,
        localChildren: (await disk.readdir(join(root, 'primary/Sample/held')).catch(() => []))
          .length,
        downloads,
      })
      expect(await disk.readdir(join(root, 'primary/Sample/held'))).toHaveLength(
        remoteRetirement ? 59 : 60
      )
      expect(downloads).toBe(0)
      expect(await engines[0].heldDeletes()).toHaveLength(0)
      const restoredState = Reflect.get(engines[0], 'opts').state as MemoryStateStore
      expect(await restoredState.getMeta('held-restore-paths')).toBeNull()
      if (unrelatedHold)
        expect(JSON.parse((await restoredState.getMeta('v2-directories'))!).refused).toContainEqual(
          unrelated
        )
      if (unrelatedHold) {
        expect(JSON.parse((await restoredState.getMeta('content-reconciliation'))!).phase).toBe(
          'review'
        )
        expect(await disk.readFile(join(root, 'primary/Sample/unrelated/note.md'), 'utf8')).toBe(
          'sample pending local edit'
        )
      }
      expect((await disk.stat(join(root, 'primary/Sample/from/retained.md'))).mtimeMs).toBe(
        retained.mtimeMs
      )
      const remote = new V2EngineClient(user.token, { fetch: transport })
      if (unrelatedHold)
        expect(
          (await remote.manifest(null)).items.find(
            (one) => one.path === 'Sample/unrelated/note.md'
          )!.version_id
        ).toBe(protectedVersion)
      expect(
        (await remote.manifest(null)).items.filter((one) => one.path.startsWith('Sample/held/'))
      ).toHaveLength(remoteRetirement ? 59 : 60)
      expect(await remote.trash()).toHaveLength(remoteRetirement ? 1 : 0)
      for (const name of ['primary', 'peer'])
        for (let i = 0; i < 60; i++) {
          if (`Sample/held/${i}.md` === remotelyDeletedPath) {
            expect(
              await disk.stat(join(root, name, remotelyDeletedPath)).catch(() => null)
            ).toBeNull()
            continue
          }
          expect(await disk.readFile(join(root, `${name}/Sample/held/${i}.md`), 'utf8')).toBe(
            'sample shared bytes'
          )
        }
      if (unrelatedHold) {
        const remoteHead = (await remote.manifest(null)).head_seq
        await disk.writeFile(
          join(root, 'primary/Sample/unrelated/note.md'),
          'sample remote baseline'
        )
        await refreshers[0]('Sample/unrelated/note.md')
        if (recoveryRestart) await restartPrimary()
        await cycle()
        const currentState = Reflect.get(engines[0], 'opts').state as MemoryStateStore
        expect(
          JSON.parse((await currentState.getMeta('v2-directories'))!).refused ?? []
        ).not.toContainEqual(unrelated)
        expect(JSON.parse((await currentState.getMeta('content-reconciliation'))!).phase).toBe(
          'complete'
        )
        expect(
          (await remote.manifest(null)).items.find(
            (one) => one.path === 'Sample/unrelated/note.md'
          )!.version_id
        ).toBe(protectedVersion)
        expect((await remote.manifest(null)).head_seq).toBe(remoteHead)
      }
      return
    }
    if (bulk) {
      phase = 'upload sixty'
      await disk.mkdir(join(root, 'primary/Sample/bulk'))
      for (let i = 0; i < 60; i++)
        await disk.writeFile(join(root, `primary/Sample/bulk/note-${i}.md`), 'sample restore bytes')
      for (let i = 0; i < 60; i++) await refreshers[0](`Sample/bulk/note-${i}.md`)
      await cycle()
      phase = 'delete sixty'
      const client = new V2EngineClient(user.token, { fetch: transport })
      const items = (await client.manifest(null)).items.filter((item) =>
        item.path.startsWith('Sample/bulk/')
      )
      expect(items).toHaveLength(60)
      const started = Date.now()
      await client.commit(
        items.map((item) => ({
          op: 'delete' as const,
          file_id: item.file_id,
          base_version_id: item.version_id,
        })),
        crypto.randomUUID()
      )
      await cycle()
      phase = 'restore sixty'
      expect(await disk.readdir(join(root, 'peer/Sample/bulk')).catch(() => [])).toEqual([])
      await client.restoreDeletedMany(items.map((item) => item.file_id))
      phase = 'pull restored sixty'
      await cycle()
      for (const name of ['primary', 'peer'])
        for (let i = 0; i < 60; i++)
          expect(await disk.readFile(join(root, `${name}/Sample/bulk/note-${i}.md`), 'utf8')).toBe(
            'sample restore bytes'
          )
      console.debug('[sample native bulk restore]', { elapsedMs: Date.now() - started })
      expect(removals.size).toBe(120)
      expect([...removals.values()].reduce((sum, n) => sum + n, 0)).toBe(120)
      // Cohorts batch only summary replacements; all 120 captures stay independent.
      for (const name of ['primary', 'peer']) {
        expect(summaryWrites.get(name + ':delete sixty')).toBeGreaterThan(0)
        expect(summaryWrites.get(name + ':delete sixty')).toBeLessThanOrEqual(4)
      }
      console.debug('[sample native bulk summary writes]', Object.fromEntries(summaryWrites))
      console.debug('[sample native bulk cycles]', cycles)
      console.debug('[sample native bulk durability]', Object.fromEntries(durability))
      return
    }
    if (delivery) {
      await disk.writeFile(join(root, 'peer/Sample/recipient.md'), 'recipient creates')
      await cycle()
      expect(await disk.readFile(join(root, 'primary/Sample/recipient.md'), 'utf8')).toBe(
        'recipient creates'
      )
      await disk.writeFile(join(root, 'peer/Sample/recipient.md'), 'recipient edits')
      await cycle()
      expect(await disk.readFile(join(root, 'primary/Sample/recipient.md'), 'utf8')).toBe(
        'recipient edits'
      )
      return
    }
    if (indexed) await apps[1].vault.adapter.rename('Sample/from', 'Sample/to')
    else await disk.rename(join(root, 'peer/Sample/from'), join(root, 'peer/Sample/to'))
    if (indexed) {
      const folder = apps[1].vault.getAbstractFileByPath('Sample/from')!
      await apps[1].vault.rename(folder, 'Sample/to')
      apps[1].emit('vault', 'rename', folder, 'Sample/from')
    }
    await cycle()
    expect(await disk.readFile(join(root, 'primary/Sample/to/sample.md'), 'utf8')).toBe('sample')
    if (indexed) {
      const folder = apps[1].vault.getAbstractFileByPath('Sample/to')!
      await apps[1].vault.delete(folder)
      // Deliver the complete host batch before scanning, as on a busy live vault.
      await vi.waitFor(() =>
        expect(Reflect.get(engines[1], 'watch').noticed.has('Sample/to')).toBe(true)
      )
      await hosts[1].ui.sync(hosts[1].id)
      const manifest = await new V2Client(decodeAccessToken(user.token), transport).manifest()
      expect(manifest.items.some((item) => item.path === 'Sample/to')).toBe(false)
      expect(engines[1].status.headSeq).toBe(manifest.cursor)
      expect(engines[1].status.cursor).toBe(manifest.cursor)
    } else await disk.rm(join(root, 'peer/Sample/to'), { recursive: true })
    await cycle()
    expect(await disk.stat(join(root, 'primary/Sample/to')).catch(() => null)).toBeNull()
    expect(await disk.stat(join(root, 'primary/Sample/from')).catch(() => null)).toBeNull()
  } catch (error) {
    console.debug('[sample bulk failure]', { phase, operations, latest, error })
    throw error
  } finally {
    if (timer !== undefined) clearInterval(timer)
    for (const fixture of hosts) await fixture.host.close()
    for (const engine of engines) await engine.stop()
    await server.close()
    await disk.rm(root, { recursive: true, force: true })
  }
}

it('finishes a whole-vault native installation interrupted before its SDK acknowledgement', async () => {
  const root = await disk.realpath(await disk.mkdtemp(join(tmpdir(), 'sample-native-departure-')))
  try {
    const app = nativeVault(root, disk),
      owner = 'sample-in-flight'
    const fs = new ObsidianFileSystem(app as never, { journalOwner: owner })
    expect(
      await fs.conditionalFile({
        path: 'Sample/kept.md',
        expected: null,
        effect: {
          kind: 'write',
          bytes: new TextEncoder().encode('native incoming bytes'),
          mtime: 1000,
          receipt: 'sample-native',
        },
      })
    ).toBe(true)
    const view = connectionJournalApp(app as never, owner)
    const journal = new WriteJournal(view, undefined, owner)
    expect(await journal.currentEntries()).toHaveLength(1)
    // Stop before the pull ledger acknowledges this receipt, as departure does
    // during an initial download. Both the public name and private alias exist.
    await settleStoppedInstallationsForDeletion(view, () => {})
    expect(await journal.currentEntries()).toEqual([])
    const [kept] = await journal.currentRecovered()
    expect(kept.archived).toBe(true)
    expect(await disk.readFile(join(root, kept.backup), 'utf8')).toBe('native incoming bytes')
    expect(await disk.readFile(join(root, 'Sample/kept.md'), 'utf8')).toBe('native incoming bytes')
    await new ObsidianFileSystem(app as never, { journalOwner: owner }).recover()
    await expect(requireExternalEnrollmentSafety(app as never)).resolves.toBeUndefined()
  } finally {
    await disk.rm(root, { recursive: true, force: true })
  }
})
