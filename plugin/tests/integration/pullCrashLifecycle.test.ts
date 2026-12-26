// @vitest-environment node
import { expect, it, vi } from 'vitest'
import {
  applyStaged,
  ExpectedWrites,
  EngineError,
  MemoryStateStore,
  recoverPendingPullWrites,
  sha256,
  SyncCancelled,
} from '@abele/sync-sdk/core'
import type { AtomicStage, EngineClient } from '@abele/sync-sdk/core'
import type { ChangeItem } from '@abele/sync-sdk/protocol'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import type { ConditionalFileHost } from '@/sync/conditionalFiles'
import { coordinatedFileSystem, PathCoordinator } from '@/sync/pathCoordinator'
import { JOURNAL_KEY, RECOVERED_WRITES_KEY } from '@/sync/writeJournal'
import { buildFakeVault } from '../helpers/fakeVault'
import { withDesktopFs } from '../helpers/fakeDesktopFs'

const CHUNK = 1024 * 1024
type Window =
  | 'first-intent'
  | 'before-stage'
  | 'partial'
  | 'complete'
  | 'moved'
  | 'published'
  | 'ledger'
type Operation = 'new' | 'replace' | 'move' | 'case'
// Hosts without ranged reads or stable identity stream a move's destination and
// retain its unverified source under the replacement capture contract. The moved,
// published and ledger cuts still require real publication, owned recovery and
// cleanup; refusal before the cut does not satisfy these scenarios.
// Ordinary errors are retryable file refusals. A process cut interrupts the entire run.
const killed = () => Object.assign(new SyncCancelled(), { message: 'Sample process killed' })

async function expectSamePendingAuthority(state: MemoryStateStore, before: string | null) {
  expect(before).not.toBeNull()
  const raw = await state.getMeta('pull-write:sample-file')
  expect(raw).not.toBeNull()
  const prior = JSON.parse(before!),
    current = JSON.parse(raw!)
  if (current.heldOrder !== undefined) {
    expect(Number.isSafeInteger(current.heldOrder)).toBe(true)
    expect(current.heldOrder).toBeGreaterThan(0)
  }
  if (prior.heldOrder !== undefined) expect(current.heldOrder).toBe(prior.heldOrder)
  expect(current).toEqual({
    ...prior,
    ...(current.heldOrder === undefined ? {} : { heldOrder: current.heldOrder }),
  })
}

async function scenario(
  operation: Operation,
  window: Window,
  edited: boolean,
  entryPoint: 'take' | 'recover',
  small = false,
  bounded = false,
  failure?:
    | 'network'
    | 'stage'
    | 'publish'
    | 'recreated-source'
    | 'recreated-source-same'
    | 'missing-stage'
    | 'excluded'
    | 'absent-move'
    | 'changed-move',
  beforeRecoveryInstall?: 'kill' | 'occupy'
) {
  const app = buildFakeVault([]),
    state = new MemoryStateStore()
  await app.vault.adapter.mkdir('Shared')
  const rawRead = app.vault.adapter.readBinary.bind(app.vault.adapter)
  const rawWrite = app.vault.adapter.writeBinary.bind(app.vault.adapter)
  Object.assign(app.vault.adapter, {
    appendBinary: async (path: string, chunk: ArrayBuffer, options?: { mtime?: number }) => {
      const before = new Uint8Array(await rawRead(path))
      const bytes = new Uint8Array(before.length + chunk.byteLength)
      bytes.set(before)
      bytes.set(new Uint8Array(chunk), before.length)
      await rawWrite(path, bytes.buffer, options)
    },
  })
  if (bounded) withDesktopFs(app, { maxBufferBytes: CHUNK })
  const wholeRead = vi.spyOn(app.vault.adapter, 'readBinary').mockImplementation(async (path) => {
    const caller = new Error().stack
    const size = (await app.vault.adapter.stat(path))?.size ?? 0
    if (size > CHUNK) {
      console.debug('blocked multi-chunk read', caller)
      throw new Error('Whole multi-chunk read forbidden')
    }
    return rawRead(path)
  })
  const incoming = new Uint8Array(small ? 1024 : CHUNK * 2 + 17).fill(17)
  let served = incoming
  const ranges: number[] = []
  const client = {
    getBlob: vi.fn(async () => {
      throw new Error('Whole download forbidden')
    }),
    openVersion: vi.fn(async () => ({
      size: served.length,
      read: async (offset: number, length: number) => {
        expect(length).toBeLessThanOrEqual(CHUNK)
        ranges.push(offset)
        return served.slice(offset, offset + length)
      },
      assertUnchanged: async () => {},
      close: async () => {},
    })),
  }
  const expected = new ExpectedWrites()
  const engineClient = client as unknown as EngineClient
  const opts = () => ({
    // These cuts target stage allocation/append/seal; select the explicit streamed lane.
    prefetchBytes: 0,
    dirty: new Set<string>(),
    expected,
    filter: { excluded: () => false },
    log: console.debug,
  })
  let disk = new ObsidianFileSystem(app as never)
  let crash: Window | null = null
  const fs = () => {
    const coordinated = coordinatedFileSystem(disk, new PathCoordinator())
    return new Proxy(coordinated, {
      get(target, key) {
        if (key === 'beginAtomicWrite')
          return async (...args: Parameters<typeof disk.beginAtomicWrite>) => {
            const source = args[0].startsWith('.abele-sync/placement-inbox/')
            if (!source && crash === 'before-stage') throw killed()
            const stage = await target.beginAtomicWrite!(...args)
            if (source) return stage
            return new Proxy(stage, {
              get(one, name) {
                if (name === 'append' || name === 'seal')
                  return async (...values: unknown[]) => {
                    await Reflect.get(one, name).apply(one, values)
                    if (
                      (name === 'append' && crash === 'partial') ||
                      (name === 'seal' && crash === 'complete')
                    )
                      throw killed()
                  }
                if (name === 'commit' && crash === 'moved')
                  return async () => {
                    throw killed()
                  }
                return Reflect.get(one, name)
              },
            }) as AtomicStage
          }
        const value = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  }
  const original: ChangeItem = {
    seq: 1,
    file_id: 'sample-file',
    version_id: 'base',
    path: 'Shared/sample.bin',
    prev_path: null,
    op: 'create',
    kind: 'attachment',
    sha: await sha256(incoming),
    size: incoming.length,
    mtime: 10,
    actor: { kind: 'system', id: 'sample', name: 'Sample' },
    at: '',
  }
  if (operation !== 'new') {
    if (operation === 'replace' || failure === 'changed-move') served = incoming.map(() => 11)
    await applyStaged(
      engineClient,
      fs(),
      state,
      [{ ...original, sha: await sha256(served) }],
      opts()
    )
    served = incoming
  }
  const change: ChangeItem = {
    ...original,
    seq: 2,
    version_id: 'incoming',
    path:
      operation === 'case'
        ? 'Shared/SAMPLE.bin'
        : operation === 'move'
          ? 'Shared/moved.bin'
          : original.path,
    prev_path: operation === 'move' || operation === 'case' ? original.path : null,
    op: operation === 'new' ? 'create' : operation === 'replace' ? 'modify' : 'move',
  }
  crash = window
  if (window === 'first-intent') {
    const save = state.setMeta.bind(state)
    vi.spyOn(state, 'setMeta').mockImplementation(async (key, value) => {
      await save(key, value)
      if (crash === 'first-intent' && key === 'pull-write:sample-file' && value !== null)
        throw killed()
    })
  }
  let committedIntent: string | null = null
  if (window === 'ledger' || window === 'published') {
    const transaction = state.transaction.bind(state)
    let cut = window === 'published'
    vi.spyOn(state, 'transaction').mockImplementation((fn) =>
      transaction(async (tx) => {
        const put = tx.put.bind(tx)
        tx.put = async (entry) => {
          if (entry.fileId === 'sample-file' && entry.versionId === 'incoming') {
            committedIntent = await tx.getMeta('pull-write:sample-file')
            if (cut) {
              cut = false
              throw killed()
            }
          }
          return put(entry)
        }
        return fn(tx)
      })
    )
  }
  if (window === 'ledger') await applyStaged(engineClient, fs(), state, [change], opts())
  else
    await expect(applyStaged(engineClient, fs(), state, [change], opts())).rejects.toThrow('killed')
  if (window === 'ledger') {
    expect(committedIntent).not.toBeNull()
    await state.setMeta('pull-write:sample-file', committedIntent)
  }
  crash = null
  if (window === 'first-intent') {
    expect((await app.vault.adapter.list('Shared')).files).toEqual([original.path])
    expect(await sha256(new Uint8Array(await rawRead(original.path)))).toBe(
      (await state.byFileId(original.file_id))?.sha
    )
    expect(app.loadLocalStorage(JOURNAL_KEY) ?? []).toEqual([])
  }
  if (failure === 'changed-move' && window === 'moved') {
    const { files } = await app.vault.adapter.list('Shared')
    expect(files).toEqual([change.path])
    expect(JSON.parse((await state.getMeta('pull-write:sample-file'))!)).toMatchObject({
      from: original.path,
      target: change.path,
      moveCompleted: true,
    })
  }
  if (failure === 'absent-move') {
    expect(await app.vault.adapter.exists(original.path)).toBe(false)
    expect(await app.vault.adapter.exists(change.path)).toBe(true)
    expect(JSON.parse((await state.getMeta('pull-write:sample-file'))!)).toMatchObject({
      stageId: expect.any(String),
      moveCompleted: true,
    })
    await app.vault.adapter.remove(change.path)
  }
  const local = new Uint8Array(
    failure === 'changed-move' || failure === 'recreated-source-same' || !small
      ? incoming.length
      : CHUNK * 2
  ).fill(failure === 'recreated-source-same' ? 17 : 33)
  if (edited)
    await rawWrite(change.path, local.buffer, {
      mtime: (await app.vault.adapter.stat(change.path))?.mtime ?? 10,
    })
  if (failure === 'recreated-source' || failure === 'recreated-source-same') {
    if (await app.vault.adapter.exists(change.path)) await app.vault.adapter.remove(change.path)
    if (await app.vault.adapter.exists(original.path)) await app.vault.adapter.remove(original.path)
    await rawWrite(original.path, local.buffer, { mtime: 10 })
  }
  if (failure === 'missing-stage') {
    const journal = app.loadLocalStorage(JOURNAL_KEY) as { temp: string }[]
    expect(journal).toHaveLength(1)
    await app.vault.adapter.remove(journal[0].temp)
  }
  // A fresh adapter identity and filesystem lose all live receipts, just as a process exit does.
  app.vault.adapter = new Proxy(app.vault.adapter, {})
  disk = new ObsidianFileSystem(app as never)
  await disk.recover()
  let recoveryInstallAttempted = false
  if (beforeRecoveryInstall) {
    const conditional = disk.conditionalFile.bind(disk)
    vi.spyOn(disk, 'conditionalFile').mockImplementation(async (operation) => {
      if (operation.path === change.path && operation.effect.kind === 'install') {
        recoveryInstallAttempted = true
        expect(operation.expected).toBeNull()
        if (beforeRecoveryInstall === 'kill') throw killed()
        await rawWrite(change.path, new TextEncoder().encode('Independent destination').buffer)
      }
      return conditional(operation)
    })
  }
  expected.clear(change.path)
  expected.clear(original.path)
  if (failure === 'network') {
    served = incoming.slice()
    served[0] ^= 1
  }
  // A restart must authenticate retained stage bytes before publishing them.
  if (failure === 'stage') {
    const journal = app.loadLocalStorage(JOURNAL_KEY) as { temp: string }[]
    const stage = journal[0].temp,
      bytes = new Uint8Array(await rawRead(stage))
    bytes[0] ^= 1
    await rawWrite(stage, bytes.buffer, { mtime: (await app.vault.adapter.stat(stage))!.mtime })
  }
  if (failure === 'publish') {
    // Cut public installation, rather than an unrelated private metadata rename.
    const host = Reflect.get(Reflect.get(disk, 'conditional'), 'host') as ConditionalFileHost
    const wrap = (port: ConditionalFileHost): ConditionalFileHost => {
      const install = port.install.bind(port)
      return {
        ...port,
        install: (from, to) => {
          if (to === change.path) throw new EngineError('io', 'Sample publication failed')
          return install(from, to)
        },
      }
    }
    const leased = host.withMutationCheck!.bind(host)
    Object.assign(host, wrap(host))
    host.withMutationCheck = (check) => wrap(leased(check))
  }
  client.openVersion.mockClear()
  const intentBeforeRecovery = await state.getMeta('pull-write:sample-file')
  const moves = vi.spyOn(disk, 'move')
  ranges.length = 0
  wholeRead.mockClear()
  let error: unknown = null
  let report: Awaited<ReturnType<typeof applyStaged>> | undefined
  const log = vi.fn()
  try {
    if (entryPoint === 'recover') {
      const recoveryOptions = {
        log,
        filter: { excluded: (path: string) => failure === 'excluded' && path === change.path },
      }
      await recoverPendingPullWrites(fs(), state, [change.file_id], engineClient, recoveryOptions)
      if (window === 'first-intent')
        expect(await state.getMeta('pull-write:sample-file')).toBeNull()
      if (window === 'first-intent' || window === 'before-stage' || window === 'ledger')
        await applyStaged(engineClient, fs(), state, [change], opts())
    } else report = await applyStaged(engineClient, fs(), state, [change], { ...opts(), log })
  } catch (caught) {
    error = caught
  }
  return {
    app,
    state,
    change,
    original,
    incoming,
    local,
    rawRead,
    client,
    ranges,
    wholeRead,
    error,
    expected,
    log,
    report,
    intentBeforeRecovery,
    recoveryInstallAttempted,
    moves,
    restart: async () => {
      app.vault.adapter = new Proxy(app.vault.adapter, {})
      disk = new ObsidianFileSystem(app as never)
      await disk.recover()
      return recoverPendingPullWrites(fs(), state, [change.file_id], engineClient)
    },
    retry: () => applyStaged(engineClient, fs(), state, [change], { ...opts(), log }),
    recover: () => recoverPendingPullWrites(fs(), state, [change.file_id], engineClient),
    recoverExcluded: () => {
      const options = { log, filter: { excluded: (path: string) => path === change.path } }
      return recoverPendingPullWrites(fs(), state, [change.file_id], engineClient, options)
    },
  }
}

async function expectRecoveredLargeMove(result: Awaited<ReturnType<typeof scenario>>) {
  expect((await result.state.byFileId(result.change.file_id))?.path).toBe(result.change.path)
  expect(await result.state.getMeta('pull-write:sample-file')).toBeNull()
  expect(await sha256(new Uint8Array(await result.rawRead(result.change.path)))).toBe(
    result.change.sha
  )
  expect(result.wholeRead).not.toHaveBeenCalled()
}

it.each([false, true])(
  'restores a multi-chunk move with both names absent (desktop=%s)',
  async (desktop) => {
    const result = await scenario('move', 'moved', false, 'recover', false, desktop, 'absent-move')
    expect(result.error).toBeNull()
    await expectRecoveredLargeMove(result)
  }
)

it.each([false, true])(
  'retries an interrupted multi-chunk move recovery (desktop=%s)',
  async (desktop) => {
    const result = await scenario(
      'move',
      'moved',
      false,
      'recover',
      false,
      desktop,
      'absent-move',
      'kill'
    )
    expect(result.recoveryInstallAttempted).toBe(true)
    expect(result.error).toMatchObject({ message: 'Sample process killed' })
    expect(await result.state.getMeta('pull-write:sample-file')).not.toBeNull()
    await result.restart()
    await expectRecoveredLargeMove(result)
  }
)

it.each([false, true])(
  'preserves a destination created during multi-chunk move recovery (desktop=%s)',
  async (desktop) => {
    const result = await scenario(
      'move',
      'moved',
      false,
      'recover',
      false,
      desktop,
      'absent-move',
      'occupy'
    )
    expect(result.recoveryInstallAttempted).toBe(true)
    expect(new TextDecoder().decode(await result.rawRead(result.change.path))).toBe(
      'Independent destination'
    )
    expect((await result.state.byFileId(result.change.file_id))?.versionId).toBe('base')
    expect(await result.state.getMeta('pull-write:sample-file')).not.toBeNull()
    expect(result.wholeRead).not.toHaveBeenCalled()
  }
)

it.each([false, true])(
  'restores a multi-chunk move beside a recreated source (desktop=%s)',
  async (desktop) => {
    const result = await scenario(
      'move',
      'moved',
      false,
      'recover',
      false,
      desktop,
      'recreated-source'
    )
    expect(result.error).toBeNull()
    await expectRecoveredLargeMove(result)
    expect(await sha256(new Uint8Array(await result.rawRead(result.original.path)))).toBe(
      await sha256(result.local)
    )
  }
)

it('retains an excluded sealed restore stage without installing it and resumes after inclusion', async () => {
  const result = await scenario('new', 'complete', false, 'recover', false, false, 'excluded')
  expect(result.error).toBeNull()
  expect(await result.app.vault.adapter.exists(result.change.path)).toBe(false)
  expect(await result.state.byFileId(result.change.file_id)).toBeNull()
  await expectSamePendingAuthority(result.state, result.intentBeforeRecovery)
  const journal = result.app.loadLocalStorage(JOURNAL_KEY) as { temp: string }[]
  expect(journal).toHaveLength(1)
  expect(
    Buffer.from(await result.rawRead(journal[0].temp)).equals(Buffer.from(result.incoming))
  ).toBe(true)
  expect(result.client.openVersion).not.toHaveBeenCalled()
  await result.recoverExcluded()
  expect(await result.app.vault.adapter.exists(result.change.path)).toBe(false)
  await expectSamePendingAuthority(result.state, result.intentBeforeRecovery)
  await result.recover()
  expect(
    Buffer.from(await result.rawRead(result.change.path)).equals(Buffer.from(result.incoming))
  ).toBe(true)
  expect(await result.state.getMeta('pull-write:sample-file')).toBeNull()
})

async function expectRetainedLocal(result: Awaited<ReturnType<typeof scenario>>) {
  const adapter = result.app.vault.adapter
  const legacy = (result.app.loadLocalStorage(RECOVERED_WRITES_KEY) ?? []) as { backup: string }[]
  const candidates = legacy.map((entry) => entry.backup)
  const root = '.obsidian/plugins/abele/sync-conditional'
  if (await adapter.exists(root + '/retained')) {
    for (const record of (await adapter.list(root + '/retained')).files) {
      // Inspect evidence through the fixture's raw reader, outside product I/O counters.
      const owner = JSON.parse(new TextDecoder().decode(await result.rawRead(record)))
      expect(Number.isFinite(owner.at)).toBe(true)
      expect([result.original.path, result.change.path]).toContain(owner.intent.path)
      const id = record.slice(record.lastIndexOf('/') + 1, -'.json'.length)
      const retained = `${root}/trash/${id}`
      // The retention record owns a durable, completed capture, not an orphan found by name.
      expect(JSON.parse(new TextDecoder().decode(await result.rawRead(retained + '/ready')))).toBe(
        true
      )
      candidates.push(retained + '/victim')
    }
  }
  expect(new Set(candidates).size).toBe(candidates.length)
  const wanted = await sha256(result.local)
  const matches: string[] = []
  for (const path of candidates)
    if ((await sha256(new Uint8Array(await result.rawRead(path)))) === wanted) matches.push(path)
  // Prior base versions may also be retained; exactly one owned copy preserves this local save.
  expect(matches).toHaveLength(1)
}

it('recovers publication when its private native stage alias disappeared before restart', async () => {
  const result = await scenario('new', 'published', false, 'take', false, true, 'missing-stage')
  expect(result.error).toBeNull()
  expect((await result.state.byFileId('sample-file'))?.versionId).toBe('incoming')
  expect(await result.state.getMeta('pull-write:sample-file')).toBeNull()
  expect(await sha256(new Uint8Array(await result.rawRead(result.change.path)))).toBe(
    await sha256(result.incoming)
  )
})

it.each(
  [false, true].flatMap((bounded) =>
    [false, true].flatMap((small) =>
      [false, true].flatMap((sameBytes) =>
        (small
          ? (['published'] as const)
          : (['partial', 'complete', 'published'] as const)
        ).flatMap((window) =>
          (['take', 'recover'] as const).map((entryPoint) => ({
            dependency:
              entryPoint === 'take' && !bounded && window === 'complete' && !small
                ? 'BUG: R23-C1'
                : entryPoint === 'take' && !bounded && window === 'published' && small
                  ? 'BUG: R23-C2'
                  : '',
            bounded,
            entryPoint,
            small,
            sameBytes,
            window,
          }))
        )
      )
    )
  )
)(
  '$dependency preserves a recreated move source with a missing destination (window=$window, bounded=$bounded, small=$small, sameBytes=$sameBytes, entry=$entryPoint)',
  async ({ bounded, entryPoint, small, sameBytes, window }) => {
    const debug = vi.spyOn(console, 'debug')
    try {
      const result = await scenario(
        'move',
        window,
        false,
        entryPoint,
        small,
        bounded,
        sameBytes ? 'recreated-source-same' : 'recreated-source'
      )
      expect(await sha256(new Uint8Array(await result.rawRead(result.original.path)))).toBe(
        await sha256(result.local)
      )
      if (entryPoint === 'recover') {
        expect(result.error).toBeNull()
        expect(await sha256(new Uint8Array(await result.rawRead(result.change.path)))).toBe(
          await sha256(result.incoming)
        )
        expect((await result.state.byFileId('sample-file'))?.path).toBe(result.change.path)
        expect(await result.state.getMeta('pull-write:sample-file')).toBeNull()
        expect(result.moves).not.toHaveBeenCalled()
        expect(result.app.loadLocalStorage(RECOVERED_WRITES_KEY) ?? []).toEqual([])
        expect(result.wholeRead).not.toHaveBeenCalled()
        await result.recover()
        return
      }
      expect(await result.app.vault.adapter.exists(result.change.path)).toBe(false)
      expect((await result.state.byFileId('sample-file'))?.versionId).toBe('base')
      expect(result.intentBeforeRecovery).not.toBeNull()
      await expectSamePendingAuthority(result.state, result.intentBeforeRecovery)
      expect(result.moves).not.toHaveBeenCalled()
      expect(result.app.loadLocalStorage(RECOVERED_WRITES_KEY) ?? []).toEqual([])
      if (entryPoint === 'take') {
        expect(result.report?.held).toEqual([result.change])
        expect(result.log).toHaveBeenCalledWith(
          JSON.parse(result.intentBeforeRecovery!).stageId
            ? !bounded && !small && window === 'complete'
              ? `pull: holding ${result.change.path}: Existing bytes require bounded local verification; file kept`
              : `pull: holding ${result.change.path}: pending stage lacks source publication authority`
            : expect.stringContaining('source may have been recreated')
        )
      }
      const again = await result.retry()
      expect(again.held).toEqual([result.change])
      expect(result.moves).not.toHaveBeenCalled()
      await expectSamePendingAuthority(result.state, result.intentBeforeRecovery)
      expect(await sha256(new Uint8Array(await result.rawRead(result.original.path)))).toBe(
        await sha256(result.local)
      )
      if (window !== 'published') return
      // Model a later ordinary reconciliation acknowledging the server's current binding.
      // Recovery must then retire its stale intent as metadata only, never move the local copy.
      await result.state.transaction(async (tx) => {
        await tx.delete(result.original.path)
        await tx.put({
          path: result.change.path,
          wirePath: result.change.path,
          fileId: result.change.file_id,
          versionId: result.change.version_id,
          sha: result.change.sha!,
          size: result.change.size!,
          mtime: result.change.mtime!,
        })
      })
      expect((await result.retry()).skipped).toBe(1)
      expect(await result.state.getMeta('pull-write:sample-file')).toBeNull()
      expect(await result.app.vault.adapter.exists(result.change.path)).toBe(false)
      expect(await sha256(new Uint8Array(await result.rawRead(result.original.path)))).toBe(
        await sha256(result.local)
      )
    } finally {
      debug.mockRestore()
    }
  }
)

it.each(['take', 'recover'] as const)(
  'respells an interrupted case-only stream through %s',
  async (entryPoint) => {
    const result = await scenario('case', 'partial', false, entryPoint)
    expect(result.error).toBeNull()
    expect((await result.app.vault.adapter.list('Shared')).files).toContain(result.change.path)
    expect((await result.state.byFileId('sample-file'))?.path).toBe(result.change.path)
    expect(await result.state.getMeta('pull-write:sample-file')).toBeNull()
  }
)

it.each(['take', 'recover'] as const)(
  'retains an edited stage-less publication through %s',
  async (entryPoint) => {
    const result = await scenario('new', 'published', true, entryPoint, true)
    expect(result.error).toBeNull()
    expect((await result.state.byFileId('sample-file'))?.versionId).toBe('incoming')
    expect(await result.state.getMeta('pull-write:sample-file')).toBeNull()
    await expectRetainedLocal(result)
    expect(await sha256(new Uint8Array(await result.rawRead(result.change.path)))).toBe(
      await sha256(result.incoming)
    )
    expect(result.app.loadLocalStorage(JOURNAL_KEY) ?? []).toEqual([])
  }
)

async function expectReleasedAttachmentEdit(
  result: Awaited<ReturnType<typeof scenario>>,
  path: string,
  baseline: 'original' | 'incoming' | 'released'
) {
  expect(result.error).toBeNull()
  const tracked = await result.state.byFileId('sample-file')
  if (baseline === 'released') {
    // The replacement changed the object. Preserve the edit where it is and
    // release the obsolete source ledger so it cannot produce a local delete.
    expect(tracked).toBeNull()
  } else {
    expect(tracked).toMatchObject({
      path,
      versionId: baseline === 'original' ? result.original.version_id : result.change.version_id,
    })
  }
  expect(await result.state.getMeta('pull-write:sample-file')).toBeNull()
  expect(await result.state.getMeta('pull-held:sample-file')).toBeNull()
  expect((await result.app.vault.adapter.list('Shared')).files).toEqual([path])
  expect(await sha256(new Uint8Array(await result.rawRead(path)))).toBe(await sha256(result.local))
  expect(result.client.openVersion).not.toHaveBeenCalled()
  expect(result.wholeRead).not.toHaveBeenCalled()
  expect(result.app.loadLocalStorage(JOURNAL_KEY) ?? []).toEqual([])
}

const matrix = (
  ['before-stage', 'partial', 'complete', 'moved', 'published', 'ledger'] as const
).flatMap((window) =>
  (['new', 'replace', 'move', 'case'] as const).flatMap((operation) =>
    [false, true].flatMap((bounded) =>
      [false, true].flatMap((edited) =>
        (['take', 'recover'] as const).map((entryPoint) => ({
          dependency: '',
          window,
          operation,
          bounded,
          edited,
          entryPoint,
        }))
      )
    )
  )
)

it.each(
  (['new', 'replace', 'move', 'case'] as const).flatMap((operation) =>
    [false, true].flatMap((bounded) =>
      [false, true].flatMap((edited) =>
        (['take', 'recover'] as const).map((entryPoint) => ({
          operation,
          bounded,
          edited,
          entryPoint,
        }))
      )
    )
  )
)(
  'stage-less publication: $operation / bounded=$bounded / edited=$edited / $entryPoint',
  async ({ operation, bounded, edited, entryPoint }) => {
    const result = await scenario(operation, 'published', edited, entryPoint, true, bounded)
    if (
      (operation === 'move' || operation === 'case') &&
      bounded &&
      edited &&
      entryPoint === 'recover'
    ) {
      await expectReleasedAttachmentEdit(result, result.change.path, 'released')
      return
    }
    expect(result.error).toBeNull()
    expect((await result.state.byFileId('sample-file'))?.versionId).toBe('incoming')
    expect((await result.app.vault.adapter.list('Shared')).files).toContain(result.change.path)
    expect(await result.state.getMeta('pull-write:sample-file')).toBeNull()
    expect(await sha256(new Uint8Array(await result.rawRead(result.change.path)))).toBe(
      await sha256(result.incoming)
    )
    if (edited) {
      await expectRetainedLocal(result)
    }
    expect(new Set(result.ranges).size).toBe(result.ranges.length)
  }
)

it.each(matrix)(
  '$dependency crash matrix: $window / $operation / bounded=$bounded / edited=$edited / $entryPoint',
  async ({ window, operation, bounded, edited, entryPoint }) => {
    const result = await scenario(operation, window, edited, entryPoint, false, bounded)
    const held =
      window === 'before-stage'
        ? edited
          ? operation === 'move' ||
            (entryPoint === 'take' && ((bounded && operation !== 'case') || operation === 'new'))
          : !bounded && operation === 'move' && entryPoint === 'take'
        : (window === 'partial' || window === 'complete') &&
          operation === 'move' &&
          (edited || (!bounded && entryPoint === 'take'))
    if (
      operation === 'move' &&
      bounded &&
      edited &&
      entryPoint === 'recover' &&
      (window === 'moved' || window === 'published')
    ) {
      await expectReleasedAttachmentEdit(
        result,
        result.change.path,
        window === 'moved' ? 'incoming' : 'released'
      )
    } else if (
      operation === 'case' &&
      bounded &&
      edited &&
      entryPoint === 'recover' &&
      window !== 'ledger'
    ) {
      const completed = window === 'moved' || window === 'published'
      await expectReleasedAttachmentEdit(
        result,
        completed ? result.change.path : result.original.path,
        window === 'published' ? 'released' : 'original'
      )
    } else if (held) {
      expect((await result.state.byFileId('sample-file'))?.versionId).not.toBe('incoming')
      if (edited)
        expect(await sha256(new Uint8Array(await result.rawRead(result.change.path)))).toBe(
          await sha256(result.local)
        )
      if (operation === 'move')
        expect(await sha256(new Uint8Array(await result.rawRead(result.original.path)))).toBe(
          await sha256(result.incoming)
        )
      if (window !== 'before-stage') {
        expect(await result.state.getMeta('pull-write:sample-file')).not.toBeNull()
        if (entryPoint === 'recover' && (bounded || !edited)) {
          // A durable held intent is a successful recovery result, not an exception.
          expect(result.error).toBeNull()
          const pending = JSON.parse((await result.state.getMeta('pull-write:sample-file'))!)
          expect(pending.heldOrder).toBeGreaterThan(0)
        } else if (entryPoint === 'recover')
          expect(result.error).toMatchObject({ reason: 'recovery-required' })
      }
    } else {
      expect(result.error).toBeNull()
      expect((await result.state.byFileId('sample-file'))?.versionId).toBe('incoming')
      expect(await result.state.getMeta('pull-write:sample-file')).toBeNull()
      expect((await result.app.vault.adapter.list('Shared')).files).toContain(result.change.path)
      expect(await sha256(new Uint8Array(await result.rawRead(result.change.path)))).toBe(
        await sha256(window === 'ledger' && edited ? result.local : result.incoming)
      )
      if (edited && window !== 'ledger') {
        // A case move can use paired object/size/time authority. Even a same-stat
        // in-place save remains recoverable through the owned retained capture.
        await expectRetainedLocal(result)
      }
      expect(result.app.loadLocalStorage(JOURNAL_KEY) ?? []).toEqual([])
    }
    expect(result.client.getBlob).not.toHaveBeenCalled()
    expect(result.wholeRead).not.toHaveBeenCalled()
    expect(new Set(result.ranges).size).toBe(result.ranges.length)
    if (window === 'ledger') expect(result.client.openVersion).not.toHaveBeenCalled()
  },
  10000
)

it('clears echo suppression when a recovered publication fails through take', async () => {
  const result = await scenario('new', 'partial', false, 'take', false, false, 'publish')
  expect(result.error).not.toBeNull()
  expect(await result.state.getMeta('pull-write:sample-file')).not.toBeNull()
  expect(await result.app.vault.adapter.exists(result.change.path)).toBe(false)
  expect(result.expected.has(result.change.path)).toBe(false)
})

it.each([false, true])(
  'never publishes corrupt recovery bytes through real entry points (bounded=%s)',
  async (bounded) => {
    for (const entryPoint of ['take', 'recover'] as const) {
      const result = await scenario('new', 'partial', false, entryPoint, false, bounded, 'network')
      expect(result.error).not.toBeNull()
      expect(await result.state.getMeta('pull-write:sample-file')).not.toBeNull()
      expect(await result.app.vault.adapter.exists(result.change.path)).toBe(false)
      expect(await result.state.byFileId('sample-file')).toBeNull()
    }
  }
)

it.each([false, true])(
  'does not respell a case-only move when recovery bytes are corrupt (bounded=%s)',
  async (bounded) => {
    for (const entryPoint of ['take', 'recover'] as const) {
      const result = await scenario('case', 'partial', false, entryPoint, false, bounded, 'network')
      expect(result.error).not.toBeNull()
      expect((await result.app.vault.adapter.list('Shared')).files).toContain(result.original.path)
      expect((await result.app.vault.adapter.list('Shared')).files).not.toContain(
        result.change.path
      )
      expect(await sha256(new Uint8Array(await result.rawRead(result.original.path)))).toBe(
        await sha256(result.incoming)
      )
      expect((await result.state.byFileId('sample-file'))?.versionId).toBe('base')
      expect(await result.state.getMeta('pull-write:sample-file')).not.toBeNull()
    }
  }
)

it.each([false, true])(
  'revalidates a corrupted private stage after restart (bounded=%s)',
  async (bounded) => {
    for (const entryPoint of ['take', 'recover'] as const) {
      const result = await scenario('new', 'complete', false, entryPoint, false, bounded, 'stage')
      if (bounded) {
        expect(result.error).not.toBeNull()
        expect(await result.app.vault.adapter.exists(result.change.path)).toBe(false)
        expect(await result.state.getMeta('pull-write:sample-file')).not.toBeNull()
      } else {
        expect(result.error).toBeNull()
        expect(await sha256(new Uint8Array(await result.rawRead(result.change.path)))).toBe(
          await sha256(result.incoming)
        )
      }
    }
  }
)

it.each([
  ['move', true],
  ['move', false],
  ['case', true],
  ['case', false],
] as const)('settles an interrupted changed %s (desktop=%s)', async (operation, desktop) => {
  const result = await scenario(
    operation,
    'moved',
    operation === 'move',
    'recover',
    true,
    desktop,
    'changed-move'
  )
  expect(result.error).toBeNull()
  expect(await result.state.getMeta('pull-write:sample-file')).toBeNull()
  expect(await result.state.getMeta('pull-held:sample-file')).toBeNull()
  expect(await result.state.byFileId('sample-file')).toMatchObject({
    path: result.change.path,
    versionId: result.change.version_id,
  })
  expect(await sha256(new Uint8Array(await result.rawRead(result.change.path)))).toBe(
    result.change.sha
  )
  if (operation === 'move') {
    const { files } = await result.app.vault.adapter.list('Shared')
    const hashes = await Promise.all(
      files.map(async (path) => sha256(new Uint8Array(await result.rawRead(path))))
    )
    expect(hashes).toContain(await sha256(result.local))
    expect(files).toHaveLength(2)
  } else {
    expect((await result.app.vault.adapter.list('Shared')).files).toEqual([result.change.path])
  }
  result.wholeRead.mockClear()
  result.client.openVersion.mockClear()
  const write = vi.spyOn(result.app.vault.adapter, 'writeBinary')
  const rename = vi.spyOn(result.app.vault.adapter, 'rename')
  const remove = vi.spyOn(result.app.vault.adapter, 'remove')
  for (let start = 0; start < 3; start++) await result.restart()
  expect(result.wholeRead).not.toHaveBeenCalled()
  expect(result.client.openVersion).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
  expect(rename).not.toHaveBeenCalled()
  expect(remove).not.toHaveBeenCalled()
  expect(result.app.loadLocalStorage(JOURNAL_KEY) ?? []).toEqual([])
})

it.each(
  (['move', 'case'] as const).flatMap((operation) =>
    [false, true].flatMap((desktop) =>
      [false, true].flatMap((small) =>
        [false, true].map((changed) => ({ operation, desktop, small, changed }))
      )
    )
  )
)(
  'receives an unstarted $operation again (desktop=$desktop, small=$small, changed=$changed)',
  async ({ operation, desktop, small, changed }) => {
    const result = await scenario(
      operation,
      'first-intent',
      false,
      'recover',
      small,
      desktop,
      changed ? 'changed-move' : undefined
    )
    expect(result.intentBeforeRecovery).not.toBeNull()
    const intent = JSON.parse(result.intentBeforeRecovery!)
    expect(intent).not.toHaveProperty('stageId')
    expect(intent).not.toHaveProperty('receiptId')
    expect(intent).not.toHaveProperty('moveCompleted')
    expect(result.error).toBeNull()
    expect((await result.state.byFileId('sample-file'))?.versionId).toBe('incoming')
    expect(await result.state.getMeta('pull-write:sample-file')).toBeNull()
    expect(await sha256(new Uint8Array(await result.rawRead(result.change.path)))).toBe(
      result.change.sha
    )
    expect((await result.app.vault.adapter.list('Shared')).files).toEqual([result.change.path])
  },
  15000
)
