import { afterEach, expect, it, vi } from 'vitest'
import * as syncCore from '@abele/sync-sdk/core'
import { Notice, TFile, type App } from 'obsidian'
import { IDBFactory } from 'fake-indexeddb'
import { MemoryStateStore, sha256, type EngineStatus, type SyncReport } from '@abele/sync-sdk/core'
import { encodeAccessToken } from '@abele/sync-sdk/protocol'
import { TokenEngines } from '@/sync/tokenEngines'
import { TokenEngineRuntime } from '@/sync/tokenEngineRuntime'
import { TokenUi, connectionError } from '@/sync/tokenUi'
import { TokenConnectionRegistry, TOKEN_REGISTRY_KEY } from '@/sync/tokenConnectionRegistry'
import { ExecutableReview } from '@/sync/executableReview'
import { AttachmentConsent } from '@/sync/attachmentConsent'
import { buildFakeVault } from '../helpers/fakeVault'
import * as safety from '@/sync/external/pluginSafety'
import { JOURNAL_KEY, RECOVERED_WRITES_KEY, WriteJournal } from '@/sync/writeJournal'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { connectionPrivateRoot } from '@/sync/connectionPaths'
import { TokenSettingsPort } from '@/sync/tokenSettingsPort'
import { openTokenLedger } from '@/sync/tokenLedger'
import { STARTUP_STOP } from '@/sync/startupSafety'
import { promises as nativeFs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { desktopFsPort } from '../helpers/desktopRequire'
import {
  connectionAdapter,
  connectionInspectionApp,
  connectionJournalApp,
} from '@/sync/connectionScope'
import { showPrivateRecoveryNotice } from '@/sync/privateRecovery'
import { makeParents } from '@/sync/vaultFolders'
import { connectionLine, connectionTone } from '@/sync/connectionLine'
import { backgroundActivity } from '@/sync/backgroundActivity'
import { LocalFolderPlacement } from '@/sync/localFolderPlacement'
import { deferred } from '../helpers/deferred'
import { IndexedDbStateStore } from '@/sync/IndexedDbStateStore'
import { serverDeleteFailure } from '@/components/sync/serverDelete'

it('resumes an initially paused runtime when Resume arrives during edit-history startup', async () => {
  const f = inspectionFixture()
  const entered = deferred(),
    release = deferred()
  let restarted: TokenEngines | undefined
  let opening: ReturnType<typeof vi.spyOn> | undefined
  try {
    f.release()
    await f.ui.connect(f.encoded)
    await hostSettled(f.host)
    const id = f.registry.records()[0].id
    await f.ui.pause(id, true)
    await f.host.close()
    const bytes = new TextEncoder().encode('sample offline edit')
    await f.app.vault.adapter.writeBinary('Notes/slow.txt', bytes.buffer)
    const expectedSha = await sha256(bytes)
    f.transport.mockClear()
    const open = IndexedDbStateStore.open.bind(IndexedDbStateStore)
    opening = vi
      .spyOn(IndexedDbStateStore, 'open')
      .mockImplementation(async (factory, name, options) => {
        if (name.startsWith('abele-local-edit-copies-')) {
          entered.resolve()
          await release.promise
        }
        return open(factory, name, options)
      })
    restarted = f.makeHost()
    restarted.start()
    await entered.promise
    expect(f.registry.records()[0].paused).toBe(true)
    expect(f.ui.runtimes.has(id)).toBe(false)
    expect(f.ui.startingRuntimes.has(id)).toBe(false)
    await f.ui.pause(id, false)
    release.resolve()
    await hostSettled(restarted)
    await vi.waitFor(() =>
      expect(
        f.transport.mock.calls.some(
          ([input, init]) =>
            new URL(String(input)).pathname === '/v2/commit' &&
            JSON.parse(String(init?.body)).ops.some(
              (op: { sha?: string }) => op.sha === expectedSha
            )
        )
      ).toBe(true)
    )
  } finally {
    release.resolve()
    await restarted?.close()
    await f.host.close()
    opening?.mockRestore()
  }
})

it.each([false, true])(
  'delivers pause while a live runtime is still starting (shared=%s)',
  async (shared) => {
    const f = inspectionFixture()
    const entered = deferred(),
      release = deferred()
    const start = TokenEngineRuntime.prototype.start
    const spy = vi
      .spyOn(TokenEngineRuntime.prototype, 'start')
      .mockImplementation(async function () {
        entered.resolve()
        await release.promise
        await start.call(this)
      })
    f.release()
    const connecting = f.ui.connect(f.encoded)
    try {
      await entered.promise
      const id = f.registry.records()[0].id
      if (shared)
        f.ui.itemSets.store.create(
          id,
          'Sample set',
          [{ id: 'first', kind: 'folder', scopeId: 'root', path: '/' }],
          { first: id }
        )
      expect(f.ui.runtimes.has(id)).toBe(false)
      await f.ui.pause(id, true)
      const runtime = (Reflect.get(f.host, 'live') as Map<string, TokenEngineRuntime>).get(id)!
      expect(runtime.engine.status.state).toBe('paused')
      release.resolve()
      await connecting
      await hostSettled(f.host)
      expect(f.ui.runtimes.has(id)).toBe(true)
      expect(f.ui.startingRuntimes.size).toBe(0)
      expect(runtime.engine.status.state).toBe('paused')
    } finally {
      release.resolve()
      await connecting.catch(() => {})
      spy.mockRestore()
      await f.host.close()
      expect(f.ui.startingRuntimes.size).toBe(0)
    }
  }
)

it.each(['retry', 'replacement', 'current failure'])(
  'keeps offline inventory failures owned by their %s observation',
  async (mode) => {
    const f = inspectionFixture()
    f.release()
    let reject!: (error: unknown) => void
    try {
      await f.ui.connect(f.encoded)
      const id = f.registry.records()[0].id
      await f.ui.sync(id)
      const live = Reflect.get(f.host, 'live') as Map<string, TokenEngineRuntime>
      const old = live.get(id)!
      vi.spyOn(old, 'pendingLocalDetails').mockReturnValueOnce(
        new Promise((_resolve, fail) => {
          reject = fail
        })
      )
      Reflect.get(f.host, 'progressChanged').call(f.host, id, {
        ...old.engine.status,
        state: 'offline',
        lastError: 'Sample network interruption',
      })
      expect(reject).toBeTypeOf('function')
      if (mode === 'replacement') {
        await Reflect.get(f.host, 'engines').reset()
        f.host.start()
        await Reflect.get(f.host, 'engines').settled()
      }
      if (mode !== 'current failure') await f.ui.sync(id)
      const replacement = live.get(id)!
      if (mode === 'replacement') expect(replacement).not.toBe(old)
      reject(new DOMException('Sample retired scan cancelled', 'AbortError'))
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(replacement.engine.status.lastError).toBeNull()
      if (mode === 'current failure') {
        expect(f.registry.records()[0].status).toBe('error')
        expect(f.ui.activity.value[id]?.failure).toMatchObject({ kind: 'AbortError' })
        return
      }
      expect(f.registry.records()[0].status).toBe('idle')
      expect(f.ui.activity.value[id]?.error).toBeUndefined()
      expect(f.ui.activity.value[id]?.failure).toBeUndefined()
    } finally {
      reject?.(new DOMException('Sample cleanup', 'AbortError'))
      await f.host.close()
    }
  }
)

it('shows the missing-folder safety stop when both shared items become paused at startup', async () => {
  const f = inspectionFixture()
  try {
    f.release()
    const parent = f.registry.add(),
      child = f.registry.add()
    for (const [id, path] of [
      [parent, 'First'],
      [child, 'Second'],
    ]) {
      const scope = { kind: 'folder' as const, id: path, path }
      f.registry.attach(
        id,
        { v: 1, address: 'https://sync.example', key: 'a'.repeat(43), scope },
        { protocol: 2, token_id: path, space_id: 'sample-space', scope, status: 'active' },
        f.secrets
      )
    }
    f.ui.itemSets.store.create(
      parent,
      'Sample share',
      [
        { id: 'first', scopeId: 'first', kind: 'folder', path: 'First' },
        { id: 'second', scopeId: 'second', kind: 'folder', path: 'Second' },
      ],
      { first: parent, second: child }
    )
    await makeParents(f.app.vault.adapter, 'First/sample.md')
    await f.app.vault.adapter.write('First/sample.md', 'kept local bytes')
    f.ui.itemSets.store.pause(parent, 'first', true)
    f.registry.setPaused(parent, true)
    const state = await openTokenLedger(
      f.factory,
      f.registry,
      f.registry.records().find((record) => record.id === child)!,
      () => {}
    )
    for (let i = 0; i < 100; i++) {
      const path = `Second/sample-${i}.md`
      await state.put({
        path,
        wirePath: path,
        fileId: path,
        versionId: 'v1',
        sha: 'b'.repeat(64),
        size: 1,
        mtime: 1,
      })
    }
    state.close()
    f.host.start()
    await vi.waitFor(() =>
      expect(f.registry.records().find((record) => record.id === child)?.paused).toBe(true)
    )
    const row = f.ui.rows.value.find((record) => record.id === parent)!
    expect(row.paused).toBe(true)
    const activity = f.ui.activity.value[parent]
    expect(connectionLine(row, activity)).toContain('Resume')
    expect(connectionTone(row, activity)).toBe('red')
    expect(connectionLine(row, activity)).toBe(f.ui.activity.value[child].safetyStop)
  } finally {
    f.release()
    await f.host.close()
    f.probe.mockRestore()
  }
})

it.each([
  { server: 'Settings', local: 'Shared', config: 'Settings', excluded: '', present: false },
  { server: 'Notes', local: 'Cache', config: '.obsidian', excluded: 'Cache', present: true },
  {
    server: 'Notes',
    local: 'Shared',
    config: '.obsidian',
    excluded: 'Notes/Archive/',
    present: true,
  },
])(
  'compares placed paths in the local namespace ($server to $local)',
  async ({ server, local, config, excluded, present }) => {
    const f = inspectionFixture(false, server)
    let restarted: TokenEngines | undefined
    let recover: ReturnType<typeof vi.spyOn> | undefined
    try {
      f.release()
      await f.ui.connect(f.encoded)
      const id = f.registry.records()[0].id
      await vi.waitFor(() => expect(f.ui.runtimes.has(id)).toBe(true))
      await f.host.close()
      f.registry.setLocalRoot(id, local)
      f.registry.setSelective(id, {
        ...f.registry.records()[0].selective,
        excludedFolders: excluded ? [excluded] : [],
      })
      Object.assign(f.app.vault, { configDir: config })
      const state = await openTokenLedger(f.factory, f.registry, f.registry.records()[0], () => {})
      for (let i = 0; i < 100; i++) {
        const path = `${server}/sample-${i}.md`
        await state.put({
          path,
          wirePath: path,
          fileId: `sample-${i}`,
          versionId: 'v1',
          sha: 'b'.repeat(64),
          size: 1,
          mtime: 1,
        })
        if (present) {
          const physical = `${local}/sample-${i}.md`
          await makeParents(f.app.vault.adapter, physical)
          await f.app.vault.adapter.write(physical, 'x')
        }
      }
      state.close()
      recover = vi
        .spyOn(ObsidianFileSystem.prototype, 'needsRecoveryHandshake')
        .mockRejectedValue(new Error('preflight complete'))
      restarted = f.makeHost()
      restarted.start()
      if (present) {
        await vi.waitFor(() => expect(recover).toHaveBeenCalled())
        expect(f.registry.records()[0].paused).toBe(false)
      } else {
        await vi.waitFor(() => expect(f.registry.records()[0].paused).toBe(true))
        expect(recover).not.toHaveBeenCalled()
      }
    } finally {
      f.release()
      await restarted?.close()
      await f.host.close()
      recover?.mockRestore()
      f.probe.mockRestore()
    }
  }
)

it.each([false, true])(
  'shows second-folder recovery and safety stops on the shared connection (first paused=%s)',
  async (firstPaused) => {
    const f = inspectionFixture()
    try {
      const parent = f.registry.add(),
        child = f.registry.add()
      for (const [id, path] of [
        [parent, 'First'],
        [child, 'Second'],
      ]) {
        const scope = { kind: 'folder' as const, id: path, path }
        f.registry.attach(
          id,
          { v: 1, address: 'https://sync.example', key: 'a'.repeat(43), scope },
          { protocol: 2, token_id: path, space_id: 'sample-space', scope, status: 'active' },
          f.secrets
        )
      }
      f.ui.itemSets.store.create(
        parent,
        'Sample share',
        [
          { id: 'first', scopeId: 'first', kind: 'folder', path: 'First' },
          { id: 'second', scopeId: 'second', kind: 'folder', path: 'Second' },
        ],
        { first: parent, second: child }
      )
      f.registry.setStatus(parent, 'idle')
      f.registry.setStatus(child, 'idle')
      f.ui.refresh()
      expect(f.ui.rows.value.map((row) => row.id)).toEqual([parent])
      const root = connectionPrivateRoot(child),
        path = root + '/recovery/sample.bin'
      await makeParents(f.app.vault.adapter, path)
      await f.app.vault.adapter.write(path, 'unique retained bytes')
      const app = f.app as unknown as App
      const scoped = connectionInspectionApp(
        connectionJournalApp(app, child),
        connectionAdapter(app.vault.adapter, 'Second', root),
        'Second',
        root
      )
      const before = Notice.shown.length
      await showPrivateRecoveryNotice(scoped)
      const activity = f.ui.activity.value[parent]
      const message = f.ui.activity.value[child].backgroundAttention
      expect(message).toContain('recoverable copies')
      expect(connectionLine(f.ui.rows.value[0], activity)).toBe(message)
      expect([...activity.events].map((event) => event.text)).toContain(message)
      expect(connectionTone(f.ui.rows.value[0], activity)).toBe('orange')
      expect(Notice.shown).toHaveLength(before)
      const count = activity.events.length
      const reopened = connectionInspectionApp(
        connectionJournalApp(app, child),
        connectionAdapter(app.vault.adapter, 'Second', root),
        'Second',
        root
      )
      await showPrivateRecoveryNotice(reopened)
      expect(f.ui.activity.value[parent].events.length).toBe(count)
      f.ui.publish(child, {
        backgroundAttention: undefined,
        safetyStop: 'Missing second folder; Resume required',
      })
      f.ui.recordEvent(child, 'Missing second folder; Resume required')
      expect(connectionLine(f.ui.rows.value[0], f.ui.activity.value[parent])).toContain(
        'Resume required'
      )
      expect([...f.ui.activity.value[parent].events].at(-1).text).toContain('Resume required')
      f.ui.publish(child, { safetyStop: undefined })
      // Clearing a stop does not complete a sync: neither idle folder has synced yet.
      expect(connectionLine(f.ui.rows.value[0], f.ui.activity.value[parent])).toBe('Not synced yet')
      expect(connectionTone(f.ui.rows.value[0], f.ui.activity.value[parent])).toBe('faint')
      const prior = f.ui.activity.value[parent].events.length
      backgroundActivity(app, 'Background check completed')
      expect(f.ui.activity.value[parent].events.length).toBe(prior + 1)
      const reason = 'Second folder unavailable; Resume required'
      if (firstPaused) f.ui.itemSets.store.pause(parent, 'first', true)
      f.ui.itemSets.store.pause(parent, 'second', true)
      f.registry.setPaused(child, true)
      f.registry.storage(child).saveLocalStorage(STARTUP_STOP, reason)
      const restored = new TokenUi(f.registry, f.secrets, f.transport, f.ui.reviews)
      expect(connectionLine(restored.rows.value[0], restored.activity.value[parent])).toBe(reason)
      expect(restored.rows.value[0].paused).toBe(firstPaused)
      expect(connectionTone(restored.rows.value[0], restored.activity.value[parent])).toBe('red')
      expect([...restored.activity.value[parent].events].map((event) => event.text)).toContain(
        reason
      )
    } finally {
      f.release()
      await f.host.close()
      f.probe.mockRestore()
    }
  }
)

it.each(['ledger', 'exclusions', 'resume'] as const)(
  'continues startup when safety path mapping cannot judge (%s)',
  async (where) => {
    const f = inspectionFixture(false, 'Notes')
    let restarted: TokenEngines | undefined
    let mapping: ReturnType<typeof vi.spyOn> | undefined
    let recover: ReturnType<typeof vi.spyOn> | undefined
    try {
      f.release()
      await f.ui.connect(f.encoded)
      const id = f.registry.records()[0].id
      await vi.waitFor(() => expect(f.ui.runtimes.has(id)).toBe(true))
      await f.host.close()
      f.registry.setLocalRoot(id, 'Shared')
      f.registry.setSelective(id, {
        ...f.registry.records()[0].selective,
        excludedFolders: where === 'ledger' ? [] : ['Notes/Archive'],
      })
      const state = await openTokenLedger(f.factory, f.registry, f.registry.records()[0], () => {})
      for (let i = 0; i < 100; i++) {
        const path = `Notes/sample-${i}.md`
        await state.put({
          path,
          wirePath: path,
          fileId: path,
          versionId: 'v1',
          sha: 'b'.repeat(64),
          size: 1,
          mtime: 1,
        })
      }
      // Pending work must still translate normally when Resume bypasses the safety check.
      await state.setJournal({
        batchId: 'pending-batch',
        idempotencyKey: 'pending-create',
        startedAt: new Date().toISOString(),
        ops: [
          {
            op: 'create',
            path: 'Notes/pending.md',
            sha: 'b'.repeat(64),
            size: 1,
            mtime: 1,
          },
        ],
      })
      state.close()
      if (where === 'resume') f.ui.startupApprovals.add(id)
      // Fail only a safety translation; Resume skips it and must not poison journal mapping.
      const toLocal = LocalFolderPlacement.prototype.toLocal
      const safetyPath = where === 'ledger' ? 'Notes/sample-0.md' : 'Notes/Archive'
      let mappingFailed = false
      mapping = vi
        .spyOn(LocalFolderPlacement.prototype, 'toLocal')
        .mockImplementation(function (path) {
          if (path === safetyPath && !mappingFailed) {
            mappingFailed = true
            throw new Error('sample mapping failure')
          }
          return toLocal.call(this, path)
        })
      recover = vi
        .spyOn(ObsidianFileSystem.prototype, 'needsRecoveryHandshake')
        .mockRejectedValue(new Error('preflight complete'))
      restarted = f.makeHost()
      // Await the engine's startup outcome, including failure, before checking the handshake.
      await f.ui.connectionsChanged()
      expect(recover).toHaveBeenCalled()
      expect(f.registry.records()[0].paused).toBe(false)
      expect(f.registry.records()[0].state[STARTUP_STOP]).toBeFalsy()
      expect(f.ui.startupApprovals.has(id)).toBe(false)
      expect(mappingFailed).toBe(where !== 'resume')
      const cannotJudge = [...(f.ui.activity.value[id]?.events ?? [])].some((event) =>
        event.text.includes('cannot judge')
      )
      expect(cannotJudge).toBe(where !== 'resume')
    } finally {
      f.release()
      await restarted?.close()
      await f.host.close()
      mapping?.mockRestore()
      recover?.mockRestore()
      f.probe.mockRestore()
    }
  }
)

it.each([
  { notes: 5, present: 5 },
  { notes: 100, present: 0 },
])(
  'compares only index-visible ledger files with a custom config directory ($notes notes)',
  async ({ notes, present }) => {
    const f = inspectionFixture(false, '/')
    let restarted: TokenEngines | undefined
    let index: ReturnType<typeof vi.spyOn> | undefined
    let recover: ReturnType<typeof vi.spyOn> | undefined
    try {
      f.release()
      await f.ui.connect(f.encoded)
      const id = f.registry.records()[0].id
      await vi.waitFor(() => expect(f.ui.runtimes.has(id)).toBe(true))
      await f.host.close()
      const state = await openTokenLedger(f.factory, f.registry, f.registry.records()[0], () => {})
      Object.assign(f.app.vault, { configDir: 'Settings' })
      for (const [prefix, count] of [
        ['Notes', notes],
        ['Settings/plugins/sample', 100],
      ] as const)
        for (let i = 0; i < count; i++) {
          const path = `${prefix}/sample-${i}.md`
          await state.put({
            path,
            wirePath: path,
            fileId: path,
            versionId: 'v1',
            sha: 'b'.repeat(64),
            size: 1,
            mtime: 1,
          })
          if (prefix !== 'Notes' || i < present) {
            await makeParents(f.app.vault.adapter, path)
            await f.app.vault.adapter.write(path, 'x')
          }
        }
      state.close()
      const files = f.app.vault.getFiles.bind(f.app.vault)
      index = vi
        .spyOn(f.app.vault, 'getFiles')
        .mockImplementation(() => files().filter((file) => !file.path.startsWith('Settings/')))
      recover = vi
        .spyOn(ObsidianFileSystem.prototype, 'needsRecoveryHandshake')
        .mockRejectedValue(new Error('preflight complete'))
      restarted = f.makeHost()
      restarted.start()
      if (present) {
        await vi.waitFor(() => expect(recover).toHaveBeenCalled())
        expect(f.registry.records()[0].paused).toBe(false)
      } else {
        await vi.waitFor(() => expect(f.registry.records()[0].paused).toBe(true))
        expect(recover).not.toHaveBeenCalled()
      }
      expect(await f.app.vault.adapter.exists('Settings/plugins/sample/sample-0.md')).toBe(true)
    } finally {
      f.release()
      await restarted?.close()
      await f.host.close()
      index?.mockRestore()
      recover?.mockRestore()
      f.probe.mockRestore()
    }
  }
)

it('does not judge a mostly missing root until the settled host index is ready', async () => {
  const f = inspectionFixture()
  let restarted: TokenEngines | undefined
  let clean = true
  let index: ReturnType<typeof vi.spyOn> | undefined
  let recover: ReturnType<typeof vi.spyOn> | undefined
  try {
    f.release()
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await vi.waitFor(() => expect(f.ui.runtimes.has(id)).toBe(true))
    await f.host.close()
    const state = await openTokenLedger(f.factory, f.registry, f.registry.records()[0], () => {})
    for (let i = 0; i < 100; i++) {
      const path = `Notes/settled-${i}.md`
      await state.put({
        path,
        wirePath: path,
        fileId: path,
        versionId: 'v1',
        sha: 'b'.repeat(64),
        size: 1,
        mtime: 1,
      })
      await f.app.vault.adapter.write(path, 'x')
    }
    state.close()
    const files = f.app.vault.getFiles.bind(f.app.vault)
    clean = false
    Object.assign(f.app.workspace, { layoutReady: true })
    Object.assign(f.app.metadataCache, { initialized: true, isCacheClean: () => clean })
    index = vi.spyOn(f.app.vault, 'getFiles').mockImplementation(() => (clean ? files() : []))
    recover = vi
      .spyOn(ObsidianFileSystem.prototype, 'needsRecoveryHandshake')
      .mockRejectedValue(new Error('preflight complete'))
    restarted = f.makeHost()
    restarted.start()
    await vi.waitFor(() =>
      expect(index!.mock.calls.length > 0 || f.ui.activity.value[id]?.indexWaiting).toBeTruthy()
    )
    expect(
      index,
      'a loading index cannot prove that remembered files vanished'
    ).not.toHaveBeenCalled()
    expect(f.registry.records()[0].paused).toBe(false)
    clean = true
    await vi.waitFor(() => expect(recover).toHaveBeenCalled())
    expect(f.registry.records()[0].state[STARTUP_STOP]).toBeFalsy()
    expect(f.registry.records()[0].paused).toBe(false)
  } finally {
    clean = true
    f.release()
    await restarted?.close()
    await f.host.close()
    recover?.mockRestore()
    index?.mockRestore()
    f.probe.mockRestore()
  }
})

it.each(['vault', 'folder', 'group'] as const)(
  'waits for the complete index and ignores unrelated disk folders (%s)',
  async (kind) => {
    const f = inspectionFixture(
      false,
      kind === 'group' ? 'Notes/group.md' : kind === 'vault' ? '/' : 'Notes',
      kind === 'group' ? 'group' : 'folder'
    )
    let restarted: TokenEngines | undefined
    let list: ReturnType<typeof vi.spyOn> | undefined
    let layout: ReturnType<typeof vi.spyOn> | undefined
    let recover: ReturnType<typeof vi.spyOn> | undefined
    let index: ReturnType<typeof vi.spyOn> | undefined
    try {
      f.release()
      await f.ui.connect(f.encoded)
      const id = f.registry.records()[0].id
      await vi.waitFor(() => expect(f.ui.runtimes.has(id)).toBe(true))
      await f.host.close()
      const state = await openTokenLedger(f.factory, f.registry, f.registry.records()[0], () => {})
      for (let i = 0; i < 100; i++) {
        const path = `Notes/member-${i}.md`
        await state.put({
          path,
          wirePath: path,
          fileId: `member-${i}`,
          versionId: 'v1',
          sha: 'b'.repeat(64),
          size: 1,
          mtime: 1,
        })
        await f.app.vault.adapter.write(path, 'x')
      }
      state.close()
      let layoutReady = false
      const waitingLayout: Array<() => void> = []
      Object.assign(f.app.workspace, { layoutReady: false })
      const ready = () => {
        layoutReady = true
        Object.assign(f.app.workspace, { layoutReady: true })
        for (const callback of waitingLayout.splice(0)) callback()
      }
      layout = vi.spyOn(f.app.workspace, 'onLayoutReady').mockImplementation((callback) => {
        if (layoutReady) callback()
        else waitingLayout.push(callback)
      })
      const files = f.app.vault.getFiles.bind(f.app.vault)
      index = vi.spyOn(f.app.vault, 'getFiles').mockReturnValue([])
      list = vi
        .spyOn(f.app.vault.adapter, 'list')
        .mockRejectedValue(new Error('Unrelated archive is unreadable'))
      // Stop at the first recovery boundary; later exchange is outside this preflight test.
      recover = vi
        .spyOn(ObsidianFileSystem.prototype, 'needsRecoveryHandshake')
        .mockRejectedValue(new Error('preflight complete'))
      f.transport.mockClear()
      f.probe.mockClear()
      restarted = f.makeHost()
      restarted.start()
      await vi.waitFor(() => expect(layout).toHaveBeenCalled())
      expect(f.registry.records()[0].paused).toBe(false)
      expect(index).not.toHaveBeenCalled()
      expect(list).not.toHaveBeenCalled()
      expect(f.transport).not.toHaveBeenCalled()
      const unrelated = Array.from({ length: 10000 }, (_, i) =>
        Object.assign(new TFile(), { path: `Archive/sample-${i}.md` })
      )
      index.mockImplementation(() => [...files(), ...unrelated])
      ready()
      await hostSettled(restarted)
      expect(recover).toHaveBeenCalled()
      expect(f.registry.records()[0].paused).toBe(false)
      expect(f.registry.records()[0].state[STARTUP_STOP]).toBeFalsy()
      expect(list).not.toHaveBeenCalled()
      expect(f.probe).not.toHaveBeenCalled()
    } finally {
      f.release()
      await restarted?.close()
      await f.host.close()
      recover?.mockRestore()
      layout?.mockRestore()
      list?.mockRestore()
      index?.mockRestore()
      f.probe.mockRestore()
    }
  }
)

it('routes folder recovery through its proxy vault to the connection badge and log', async () => {
  const f = inspectionFixture(false, 'Notes')
  try {
    const id = f.registry.add()
    const root = connectionPrivateRoot(id)
    const path = root + '/recovery/sample.bin'
    await makeParents(f.app.vault.adapter, path)
    await f.app.vault.adapter.write(path, 'unique retained bytes')
    const app = f.app as unknown as App
    const scoped = connectionInspectionApp(
      connectionJournalApp(app, id),
      connectionAdapter(app.vault.adapter, 'Notes', root),
      'Notes',
      root
    )
    const notices = Notice.shown.length
    await showPrivateRecoveryNotice(scoped)
    const activity = f.ui.activity.value[id]
    expect(activity?.backgroundAttention).toContain('recoverable copies')
    expect([...activity.events].map((event) => event.text)).toContain(activity.backgroundAttention)
    expect(connectionTone({ status: 'idle', paused: false }, activity)).toBe('orange')
    expect(Notice.shown).toHaveLength(notices)
  } finally {
    f.release()
    await f.host.close()
    f.probe.mockRestore()
  }
})

it.each(['folder', 'group'] as const)(
  'persists a missing-vault stop before recovery or network work and resumes only explicitly (%s)',
  async (kind) => {
    const f = inspectionFixture(false, kind === 'group' ? 'Notes/group.md' : 'Notes', kind)
    let restarted: TokenEngines | undefined
    let recover: ReturnType<typeof vi.spyOn> | undefined
    try {
      f.release()
      await f.ui.connect(f.encoded)
      const id = f.registry.records()[0].id
      await vi.waitFor(() => expect(f.ui.runtimes.has(id)).toBe(true))
      await f.host.close()
      const state = await openTokenLedger(f.factory, f.registry, f.registry.records()[0], () => {})
      for (let i = 0; i < 100; i++)
        await state.put({
          path: `Notes/missing-${i}.md`,
          wirePath: `Notes/missing-${i}.md`,
          fileId: `missing-${i}`,
          versionId: 'v1',
          sha: 'b'.repeat(64),
          size: 1,
          mtime: 1,
        })
      state.close()
      if (kind === 'group')
        for (let i = 0; i < 10; i++)
          await f.app.vault.adapter.write(`unrelated-${i}.md`, 'outside the connection')
      f.transport.mockClear()
      recover = vi.spyOn(ObsidianFileSystem.prototype, 'recover')
      restarted = f.makeHost()
      restarted.start()
      await vi.waitFor(() => expect(f.registry.records()[0].paused).toBe(true))
      await vi.waitFor(() => expect(f.registry.records()[0].status).toBe('paused'))
      expect(f.transport).not.toHaveBeenCalled()
      expect(recover).not.toHaveBeenCalled()
      expect(f.ui.runtimes.has(id)).toBe(false)
      const reason = f.registry.records()[0].state[STARTUP_STOP]
      expect(reason).toContain('Resume')
      await expect(f.ui.sync(id)).rejects.toThrow('paused')
      await restarted.close()
      const ui = new TokenUi(f.registry, f.secrets, f.transport, f.ui.reviews)
      expect(ui.activity.value[id].safetyStop).toBe(reason)
      restarted = new TokenEngines(f.app as unknown as App, ui, f.secrets.get, {
        fetch: f.transport,
        indexedDB: f.factory,
      })
      restarted.start()
      expect(f.transport).not.toHaveBeenCalled()
      await ui.pause(id, false)
      expect(ui.runtimes.has(id)).toBe(true)
      expect(f.registry.records()[0].state[STARTUP_STOP]).toBeNull()
    } finally {
      f.release()
      await restarted?.close()
      await f.host.close()
      recover?.mockRestore()
      f.probe.mockRestore()
    }
  }
)
import { deferred } from '../helpers/deferred'
import { directEntryDurability } from '@/sync/directEntryDurability'

afterEach(() => vi.restoreAllMocks())

it.each(['AbortError', 'Error'])(
  'drains sibling work before reporting an unexpected %s mutation failure',
  async (name) => {
    const ordinary = new ObsidianFileSystem(buildFakeVault([]))
    const failed = deferred<void>(),
      sibling = deferred<void>()
    const track = (promise: Promise<void>): Promise<void> =>
      Reflect.get(ordinary, 'withScanMutation').call(ordinary, ['Notes/sample.md'], () => promise)
    const one = track(failed.promise),
      two = track(sibling.promise)
    const outcome = Promise.allSettled([one, two])
    let stopped = false
    const stopping = ordinary.settleMutations(name === 'Error').finally(() => {
      stopped = true
    })
    const error = Object.assign(new Error('sample operation failed'), { name })
    const refused = expect(stopping).rejects.toBe(error)
    failed.reject(error)
    await one.catch(() => {})
    await Promise.resolve()
    expect(stopped).toBe(false)
    sibling.resolve()
    await refused
    await outcome
  }
)

it('counts an issued native file flush before it can queue its ancestor barriers', async () => {
  const root = await nativeFs.realpath(
    await nativeFs.mkdtemp(join(tmpdir(), 'sample-pause-flush-'))
  )
  const app = buildFakeVault([])
  const entered = deferred<void>(),
    release = deferred<void>()
  const synced: string[] = []
  const port = {
    ...nativeFs,
    open: async (...args: Parameters<typeof nativeFs.open>) => {
      const handle = await nativeFs.open(...args)
      return new Proxy(handle, {
        get(target, key) {
          if (key === 'sync')
            return async () => {
              entered.resolve()
              await release.promise
              synced.push(String(args[0]))
              await target.sync()
            }
          const value = Reflect.get(target, key, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
  desktopFsPort(port)
  Object.assign(app.vault.adapter, {
    fsPromises: port,
    getFullPath: (path: string) => join(root, path),
  })
  await nativeFs.mkdir(join(root, 'notes'))
  await nativeFs.writeFile(join(root, 'notes/sample.md'), 'sample')
  const ordinary = new ObsidianFileSystem(app)
  directEntryDurability(app.vault.adapter).resume(['notes/sample.md'])
  const native = Reflect.get(ordinary, 'native') as { syncPath(path: string): Promise<void> }
  const flushing = native.syncPath('notes/sample.md')
  try {
    await entered.promise
    let acknowledged = false
    const stop = ordinary.settleMutations().then(() => {
      acknowledged = true
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(acknowledged).toBe(false)
    release.resolve()
    await stop
    await flushing
    expect(synced).toEqual([join(root, 'notes/sample.md'), join(root, 'notes'), root])
  } finally {
    release.resolve()
    await flushing
    await nativeFs.rm(root, { recursive: true, force: true })
  }
})

it('joins the vault adapter directory barriers before publishing paused through the real host', async () => {
  const f = inspectionFixture()
  f.release()
  const release = deferred<void>(),
    entered = deferred<void>()
  let acknowledged = false
  let barriers: Promise<void>[] = []
  const flushed: string[] = []
  try {
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    const durability = directEntryDurability(f.app.vault.adapter)
    const paths = Array.from({ length: 32 }, (_, i) => `notes/folder-${i}/nested/file.md`)
    durability.resume(paths)
    barriers = paths.map((path) =>
      durability.flushAncestors(path, async (directory) => {
        expect(acknowledged).toBe(false)
        entered.resolve()
        await release.promise
        flushed.push(directory)
      })
    )
    await entered.promise
    const pause = f.ui.pause(id, true).then(() => {
      acknowledged = true
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(acknowledged).toBe(false)
    expect(f.registry.records()[0].status).not.toBe('paused')
    release.resolve()
    await pause
    await Promise.all(barriers)
    expect(f.registry.records()[0].status).toBe('paused')
    for (let i = 0; i < 32; i++) {
      expect(flushed).toContain(`notes/folder-${i}/nested`)
      expect(flushed).toContain(`notes/folder-${i}`)
    }
    expect(flushed).toContain('notes')
    expect(flushed).toContain('')
  } finally {
    release.resolve()
    await Promise.allSettled(barriers)
    await f.host.close()
  }
})

it('pauses sync before disconnect hydration needs its exclusive queue, keeping local bytes intact', async () => {
  const f = inspectionFixture(false, 'Notes')
  const entered = deferred<void>(),
    response = deferred<Response>()
  let syncing: Promise<unknown> | undefined
  let aborted = false
  try {
    f.release()
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    const runtime = Reflect.get(f.host, 'live').get(id) as TokenEngineRuntime
    const transport = f.transport.getMockImplementation()!
    f.transport.mockImplementation(async (input, init) => {
      if (new URL(String(input)).pathname !== '/v2/changes') return transport(input, init)
      const cancel = () => {
        aborted = true
        response.reject(new DOMException('Cancelled sample transfer', 'AbortError'))
      }
      if (init?.signal?.aborted) cancel()
      else init?.signal?.addEventListener('abort', cancel, { once: true })
      entered.resolve()
      return response.promise
    })
    syncing = f.ui.sync(id).catch(() => {})
    await entered.promise
    expect(runtime.engine.status.state).toBe('syncing')
    const port = Reflect.get(f.host, 'offloadPorts').get(id)
    const prepare = port.prepareDisconnect.bind(port)
    let prepared = false
    const hydration = vi.spyOn(port, 'prepareDisconnect').mockImplementation(async () => {
      // Preparation enters engine.runExclusive; a running producer must be cancelled
      // before this wait, while authenticated hydration must still be available.
      expect(aborted).toBe(true)
      expect(runtime.available).toBe(true)
      if (!prepared) expect((await runtime.client.connection()).scope).toEqual(f.scope)
      await prepare()
      prepared = true
    })
    await f.ui.stopRuntime(id, true)
    await syncing
    expect(aborted).toBe(true)
    expect(hydration).toHaveBeenCalledOnce()
    expect(await f.app.vault.adapter.read('Notes/slow.txt')).toBe('ordinary note')
    await expect(f.ui.connectionChangeGuard(id)).resolves.toBeUndefined()
  } finally {
    response.resolve(Response.json({ items: [], cursor: 1, next: null }))
    await syncing
    f.release()
    await f.host.close()
  }
})

it('does not prepare a closed offload port again during disconnect safety', async () => {
  const f = inspectionFixture(false, 'Notes')
  try {
    f.release()
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await vi.waitFor(() => expect(f.ui.runtimes.has(id)).toBe(true))
    const port = Reflect.get(f.host, 'offloadPorts').get(id)
    const original = port.prepareDisconnect.bind(port)
    const prepare = vi.spyOn(port, 'prepareDisconnect').mockImplementation(async () => {
      if (prepare.mock.calls.length > 1)
        throw new Error('Runtime ownership lost; recovery required')
      await original()
    })
    await expect(f.ui.disconnect(id)).resolves.toBeUndefined()
    expect(prepare).toHaveBeenCalledOnce()
    expect(f.registry.records()).toEqual([])
  } finally {
    f.release()
    await f.host.close()
  }
})

it('inspects kept copies through the host only after the live download is drained', async () => {
  const f = inspectionFixture(false, 'Notes')
  try {
    f.release()
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await vi.waitFor(() => expect(f.ui.runtimes.has(id)).toBe(true))
    await expect(f.ui.existingLocalCopies(id, ['Notes/slow.txt'])).rejects.toThrow('drained')
    await f.ui.stopRuntime(id)
    expect(
      await f.ui.existingLocalCopies(id, ['Notes/slow.txt', 'Notes/not-downloaded.md'])
    ).toEqual(['Notes/slow.txt'])
    expect(await f.app.vault.adapter.read('Notes/slow.txt')).toBe('ordinary note')
  } finally {
    f.release()
    await f.host.close()
  }
})

// Cross the SDK's 100-operation commit boundary so siblings are durable before the
// multipart file fails. More files only add inventory/hash/IndexedDB work to this case.
it('resumes a folder upload after a multipart interruption with already acknowledged siblings', async () => {
  // One byte beyond the bounded source chunk forces two real multipart parts.
  const partSize = 1024 * 1024
  const text = 'x'.repeat(partSize + 1)
  const f = inspectionFixture(false, 'Notes', [
    { path: 'Notes/Attachments/Batch 1/Sample.bin', content: text },
    ...Array.from({ length: 101 }, (_, i) => ({
      path: `Notes/Attachments/Batch 0/Sample ${i}.bin`,
      content: `sample attachment ${i}`,
    })),
    { path: 'Notes/Section/层/Nested/Sample.md', content: 'sample nested note' },
  ])
  let restarted: TokenEngines | undefined
  const send = f.transport.getMockImplementation()!
  const interrupted = deferred()
  const parts: Array<{ resumed: boolean; part: number }> = []
  let offline = false,
    resumed = false,
    completed = false
  const items = new Map<string, Record<string, unknown>>()
  f.transport.mockImplementation(async (input, init) => {
    const route = new URL(String(input)).pathname
    if (offline) throw new TypeError('sample interrupted connection')
    if (route === '/v2/connection') {
      const body = await (await send(input, init)).json()
      return Response.json({
        ...body,
        limits: { max_file_bytes: 200 * 1024 * 1024, quota_bytes: null },
      })
    }
    if (route.endsWith('/begin'))
      return Response.json({
        upload_id: 'sample-upload',
        part_size: partSize,
        parts: 2,
        received: [],
      })
    if (route.startsWith('/v2/uploads/') && init?.method === 'HEAD')
      return new Response(null, { status: 404 })
    if (route.includes('/sample-upload/') && init?.method === 'PUT') {
      const part = Number(route.split('/').at(-1))
      parts.push({ resumed, part })
      if (part === 1 && !resumed) {
        offline = true
        interrupted.resolve()
        throw new TypeError('sample interrupted multipart')
      }
    }
    if (route.endsWith('/complete')) {
      completed = true
      return new Response(null, { status: 204 })
    }
    if (route === '/v2/commit') {
      const response = await send(input, init)
      const body = await response.json()
      for (const result of body.results)
        if (result.status === 'applied')
          items.set(result.file_id, {
            cursor: result.seq,
            file_id: result.file_id,
            path: result.path,
            type: 'content',
            at: new Date().toISOString(),
            prev_path: null,
            item: {
              file_id: result.file_id,
              version_id: result.version_id,
              path: result.path,
              mtime: result.mtime,
              ...(result.sha
                ? { sha: result.sha, size: result.size, kind: 'attachment' }
                : { kind: 'directory' }),
            },
          })
      return Response.json(body)
    }
    if (resumed && (route === '/v2/changes' || route === '/v2/manifest')) {
      const since = Number(new URL(String(input)).searchParams.get('since') ?? 0)
      return Response.json({
        items:
          route === '/v2/manifest'
            ? [...items.values()].map((one) => one.item)
            : [...items.values()].filter((one) => Number(one.cursor) > since),
        cursor: items.size + 1,
        next: null,
      })
    }
    return send(input, init)
  })
  try {
    f.release()
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await interrupted.promise
    // This regression needs a committed batch before interruption, not a scale inventory.
    // Up to four reads per fixture file, plus the bounded multipart source passes.
    expect(f.probe.mock.calls.length).toBeLessThanOrEqual(420)
    expect(parts).toEqual([
      { resumed: false, part: 0 },
      { resumed: false, part: 1 },
    ])
    expect(completed).toBe(false)
    expect([...items.values()].some((one) => (one.item as { sha?: string }).sha)).toBe(true)
    await f.host.close()
    offline = false
    resumed = true
    restarted = f.makeHost()
    restarted.start()
    await f.ui.sync(id)
    expect(completed).toBe(true)
    expect(parts.filter((one) => one.resumed)).toEqual([
      { resumed: true, part: 0 },
      { resumed: true, part: 1 },
    ])
    expect(f.ui.activity.value[id]?.error).toBeUndefined()
    expect(await f.app.vault.adapter.read('Notes/Attachments/Batch 1/Sample.bin')).toBe(text)
  } finally {
    f.release()
    await restarted?.close()
    await f.host.close()
    f.probe.mockRestore()
  }
})

it('coalesces SDK status ticks before the host reads registry or rebuilds activity', async () => {
  const f = inspectionFixture()
  const id = f.registry.add()
  const changed = vi
    .spyOn(
      f.host as unknown as {
        changed(id: string, status: EngineStatus, report?: SyncReport): Promise<void>
      },
      'changed'
    )
    .mockResolvedValue()
  const records = vi.spyOn(f.registry, 'records')
  const progress = Reflect.get(f.host, 'progressChanged').bind(f.host)
  vi.useFakeTimers()
  try {
    // A state transition is visible even when a whole exchange finishes before
    // the next frame. Only subsequent snapshots of that state are replaceable.
    progress(id, { state: 'syncing', pending: 0 } as EngineStatus)
    expect(changed).toHaveBeenCalledExactlyOnceWith(id, { state: 'syncing', pending: 0 }, undefined)
    changed.mockClear()
    for (let pending = 0; pending < 1000; pending++)
      progress(id, { state: 'syncing', pending } as EngineStatus)
    expect(changed).not.toHaveBeenCalled()
    expect(records).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(16)
    expect(changed).toHaveBeenCalledExactlyOnceWith(
      id,
      { state: 'syncing', pending: 999 },
      undefined
    )
    progress(id, { state: 'syncing', pending: 1000 } as EngineStatus)
    progress(id, { state: 'paused', pending: 1000 } as EngineStatus)
    expect(changed).toHaveBeenLastCalledWith(id, { state: 'paused', pending: 1000 }, undefined)
    await vi.advanceTimersByTimeAsync(32)
    expect(changed).toHaveBeenCalledTimes(2)
    const report = { collisions: [] } as unknown as SyncReport
    progress(id, { state: 'syncing', pending: 0 } as EngineStatus, report)
    progress(id, { state: 'syncing', pending: 1 } as EngineStatus, report)
    expect(changed).toHaveBeenCalledTimes(4)
    expect(changed).toHaveBeenLastCalledWith(id, { state: 'syncing', pending: 1 }, report)
    progress(id, { state: 'syncing', pending: 1001 } as EngineStatus)
    f.ui.cancelProgress()
  } finally {
    f.ui.cancelProgress()
    vi.useRealTimers()
    f.release()
    await f.host.close(false)
  }
  progress(id, { state: 'syncing', pending: 1002 } as EngineStatus)
  expect(Reflect.get(f.ui, 'progress').size).toBe(0)
})

it('publishes progress while the not-synced metadata read is blocked', async () => {
  const f = inspectionFixture()
  f.release()
  const gate = deferred<import('@/sync/notSynced').NotSyncedItem[]>()
  let publishing: Promise<void> | undefined
  try {
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    const runtime = Reflect.get(f.host, 'live').get(id)
    vi.spyOn(runtime, 'notSynced').mockReturnValue(gate.promise)
    publishing = Reflect.get(f.host, 'changed').call(f.host, id, {
      ...runtime.engine.status,
      pending: 17,
    })
    await vi.waitFor(() => expect(f.ui.activity.value[id]?.pending).toBe(17))
  } finally {
    gate.resolve([])
    await publishing
    await f.host.close()
  }
})

it.each(['background', 'unload'])(
  'flushes active uploads before revoking runtime ownership on %s',
  async (exit) => {
    const f = inspectionFixture()
    f.release()
    try {
      await f.ui.connect(f.encoded)
      const id = f.registry.records()[0].id
      await f.ui.sync(id)
      const runtime = Reflect.get(f.host, 'live').get(id)
      const sync = vi.spyOn(runtime, 'sync').mockImplementation(async () => {
        expect(Reflect.get(runtime, 'active')).toBe(true)
        Reflect.get(runtime, 'options').assertHeld()
      })
      if (exit === 'background') await f.host.foreground(false)
      else await f.host.close()
      expect(sync).toHaveBeenCalledOnce()
    } finally {
      await f.host.close()
    }
  }
)

it('records host visibility transitions beside sync diagnostics', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const f = inspectionFixture()
  f.release()
  try {
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    const runtime = Reflect.get(f.host, 'live').get(id)
    const log = vi.spyOn(runtime.trace, 'log')
    visibility.mockReturnValue('hidden')
    await f.host.foreground(false)
    expect(log).toHaveBeenCalledWith(
      'sync: request lifecycle visible=false watch-gap=false page=hidden'
    )
    visibility.mockReturnValue('visible')
    await f.host.foreground(true)
    expect(log).toHaveBeenCalledWith(
      'sync: request lifecycle visible=true watch-gap=true page=visible'
    )
  } finally {
    await f.host.close()
  }
})

it('checks recovery independently after an item runtime has already drained', async () => {
  const f = inspectionFixture()
  f.release()
  try {
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    await f.ui.stopRuntime(id)
    await expect(f.ui.connectionChangeGuard(id)).resolves.toBeUndefined()
    expect(f.registry.records()).toHaveLength(1)
  } finally {
    await f.host.close()
  }
})

it('revokes running connections before pool reset drains them without starting another sync', async () => {
  const f = inspectionFixture()
  f.release()
  try {
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    const runtime = Reflect.get(f.host, 'live').get(id)
    const order: string[] = []
    const invalidate = runtime.invalidate.bind(runtime)
    vi.spyOn(runtime, 'invalidate').mockImplementation(() => {
      order.push('invalidate')
      invalidate()
    })
    const sync = vi.spyOn(runtime, 'sync').mockImplementation(async () => {
      order.push('new sync')
    })
    await f.host.close(false)
    expect(sync).not.toHaveBeenCalled()
    expect(order[0]).toBe('invalidate')
    expect(f.registry.records()).toHaveLength(1)
  } finally {
    await f.host.close()
  }
})

it('does not flush a paused connection when leaving the foreground or unloading', async () => {
  const f = inspectionFixture()
  f.release()
  try {
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    await f.ui.pause(id, true)
    const runtime = Reflect.get(f.host, 'live').get(id)
    const sync = vi.spyOn(runtime, 'sync')
    await f.host.foreground(false)
    await f.host.close()
    expect(sync).not.toHaveBeenCalled()
  } finally {
    await f.host.close()
  }
})

it('delivers a completed report when a newer status overtakes its path lookup', async () => {
  const f = inspectionFixture()
  f.release()
  try {
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    const runtime = Reflect.get(f.host, 'live').get(id)
    const entered = deferred<void>(),
      resume = deferred<string>()
    const path = vi.spyOn(runtime, 'pathFor').mockImplementation(async () => {
      entered.resolve()
      return resume.promise
    })
    const status: EngineStatus = { ...runtime.engine.status, state: 'idle', pending: 0 }
    const report: SyncReport = {
      pull: { applied: 1, held: [], skipped: 0, cursor: 1, deferred: 0, bootstrapped: false },
      push: {
        committed: null,
        applied: 1,
        merged: 0,
        conflicts: 0,
        replayed: false,
        kept: [],
        rejected: [
          {
            op: { op: 'delete', file_id: 'sample-absent', base_version_id: 'sample-version' },
            code: 'quota_exceeded',
            message: 'sample quota',
          },
        ],
      },
      secondPull: null,
      collisions: [
        { path: 'Notes/a.md', wirePath: 'Notes/a.md', with: 'Notes/A.md' },
        { path: 'Notes/b.md', wirePath: 'Notes/b.md', with: 'Notes/B.md' },
      ],
      deferred: 0,
      joined: false,
    }
    const changed = Reflect.get(f.host, 'changed').bind(f.host)
    const completed = changed(id, status, report)
    await entered.promise
    await changed(id, { ...status, waiting: 1 })
    resume.resolve('Notes/sample.md')
    await completed
    path.mockRestore()
    expect(TokenSettingsPort.forConnection(f.ui, id, f.app as never).log.value).toContain(
      'sync: done (pushed 1)'
    )
    expect(f.ui.activity.value[id]).toMatchObject({ completed: 1, waiting: 1, pending: 2 })
  } finally {
    await f.host.close()
  }
})

it('keeps asking through the same port after a connection is stopped and started again', async () => {
  const f = inspectionFixture()
  f.release()
  try {
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    const port = TokenSettingsPort.forConnection(f.ui, id, f.app as never)
    // The row stays, so the prompt mounted for it keeps watching this port.
    await f.ui.disconnectRuntime(id)
    expect(TokenSettingsPort.forConnection(f.ui, id, f.app as never)).toBe(port)
    await f.ui.connectionForgotten(id)
    expect(TokenSettingsPort.forConnection(f.ui, id, f.app as never)).not.toBe(port)
  } finally {
    await f.host.close()
  }
})

it('keeps listing a conflict copy until its file is gone', async () => {
  const copies = ['Notes/one (Conflicted copy).md', 'Notes/two (Conflicted copy).md']
  const f = inspectionFixture(
    false,
    '/',
    copies.map((path) => ({ path, content: 'sample' }))
  )
  f.release()
  try {
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    const runtime = Reflect.get(f.host, 'live').get(id)
    const status: EngineStatus = { ...runtime.engine.status, state: 'idle', pending: 0 }
    const report = (conflicts: string[]) =>
      ({
        pull: { applied: 0, held: [], skipped: 0, cursor: 1, deferred: 0, bootstrapped: false },
        push: {
          committed: {
            results: conflicts.map((path) => ({ status: 'conflict', conflict_path: path })),
          },
          applied: 0,
          merged: 0,
          conflicts: conflicts.length,
          replayed: false,
          kept: [],
          rejected: [],
        },
        secondPull: null,
        collisions: [],
        deferred: 0,
        joined: false,
      }) as unknown as SyncReport
    const changed = Reflect.get(f.host, 'changed').bind(f.host)
    await changed(id, status, report([copies[0]]))
    await changed(id, status, report([copies[1]]))
    await changed(id, status, report([]))
    expect(f.ui.activity.value[id].conflicts).toEqual(copies)
    await f.app.vault.adapter.remove(copies[0])
    await changed(id, status, report([]))
    expect(f.ui.activity.value[id].conflicts).toEqual([copies[1]])
  } finally {
    await f.host.close()
  }
})

it('publishes waiting paths and exact retry metadata through existing connection activity', async () => {
  const fixture = inspectionFixture()
  fixture.release()
  try {
    await fixture.ui.connect(fixture.encoded)
    const id = fixture.registry.records()[0].id
    await fixture.ui.sync(id)
    const waitingFiles = [
      {
        path: 'Notes/sample.md',
        phase: 'pull' as const,
        attempts: 3,
        nextAt: 1000,
        reason: 'sample disk failure',
        quarantined: true,
      },
    ]
    await (
      fixture.host as unknown as {
        changed(id: string, status: EngineStatus): Promise<void>
      }
    ).changed(id, {
      state: 'idle',
      pending: 0,
      waiting: 1,
      waitingFiles,
      lastSyncAt: null,
      lastError: null,
      cursor: 1,
      headSeq: 1,
    })
    expect(fixture.ui.activity.value[id]).toMatchObject({
      pending: 1,
      waiting: 1,
      waitingFiles,
      refused: [{ path: 'Notes/sample.md', reason: 'sample disk failure' }],
    })
  } finally {
    await fixture.host.close()
  }
})

it.each([
  'sample recovery record is unreadable',
  'External files: sample recovery record is unreadable',
])('shows the actual local recovery failure in startup status: %s', async (reason) => {
  const fixture = inspectionFixture(false, 'Notes')
  const recover = vi
    .spyOn(ObsidianFileSystem.prototype, 'recover')
    .mockRejectedValueOnce(new Error(reason))
  try {
    fixture.release()
    await fixture.ui.connect(fixture.encoded)
    const id = fixture.registry.records()[0].id
    await vi.waitFor(() => expect(fixture.registry.records()[0].status).toBe('error'))
    expect(fixture.ui.activity.value[id].error).toContain(reason)
    expect(fixture.ui.activity.value[id].startup?.stage).toBe('Recovering local files')
  } finally {
    recover.mockRestore()
    fixture.probe.mockRestore()
    await fixture.host.close()
  }
})

it('retains the original startup failure before an engine exists', async () => {
  const failure = vi
    .spyOn(safety, 'recoverExternalState')
    .mockImplementationOnce(async (...args) => {
      args[8]?.('connection:Recovery plugin-metadata:begin')
      throw Object.assign(new Error('Native prefix reader failed'), { code: 'io' })
    })
  const { ui, host, registry, encoded, release, probe } = inspectionFixture()
  try {
    const publish = vi.spyOn(ui, 'publish')
    await ui.connect(encoded)
    const id = registry.records()[0].id
    await vi.waitFor(() =>
      expect(ui.activity.value[id]?.failure?.reason).toContain('Native prefix reader failed')
    )
    expect(ui.activity.value[id].failure?.stage).toBe('Checking saved sync state')
    expect(ui.activity.value[id].failure).toMatchObject({
      kind: 'Error',
      substep: 'plugin-metadata',
      code: 'io',
    })
    expect(host.live.has(id)).toBe(false)
    await Promise.resolve()
    expect(
      publish.mock.calls.filter(
        ([, value]) => value.failure?.reason === 'Native prefix reader failed'
      )
    ).toHaveLength(1)
  } finally {
    release()
    await host.close()
    probe.mockRestore()
    failure.mockRestore()
  }
})

it('names an unmarked saved-state failure and exposes its cause without starting effects', async () => {
  const failure = vi.spyOn(safety, 'recoverExternalState').mockImplementationOnce(async () => {
    throw new Error('saved-state wrapper', { cause: new Error('saved row failed') })
  })
  const { ui, host, registry, encoded, release, probe } = inspectionFixture()
  try {
    await ui.connect(encoded)
    const id = registry.records()[0].id
    await vi.waitFor(() => expect(ui.activity.value[id]?.failure?.reason).toBe('saved row failed'))
    expect(ui.activity.value[id].failure).toMatchObject({
      stage: 'Checking saved sync state',
      substep: 'recover-external-state',
      causes: [{ message: 'saved-state wrapper' }, { message: 'saved row failed' }],
    })
    expect(ui.activity.value[id].failure?.stack?.length).toBeGreaterThan(0)
    expect(host.live.has(id)).toBe(false)
  } finally {
    release()
    await host.close()
    probe.mockRestore()
    failure.mockRestore()
  }
})

it('surfaces a server size refusal by path and reason, keeps bytes pending and avoids repeated rejected uploads', async () => {
  const app = buildFakeVault([{ path: 'oversized.bin', content: 'too many bytes' }])
  const registry = TokenConnectionRegistry.open(app),
    keys = new Map<string, string>(),
    metadata = new MemoryStateStore()
  const secrets = {
    get: (id: string) => keys.get(id) ?? null,
    set: (id: string, key: string) => {
      keys.set(id, key)
    },
    remove: (id: string) => {
      keys.delete(id)
    },
  }
  const scope = { kind: 'folder' as const, id: 'root', path: '/' }
  const transport = vi.fn<typeof fetch>(async (input) => {
    const path = new URL(String(input)).pathname
    if (path === '/v2/connection')
      return Response.json({
        protocol: 2,
        token_id: 'token',
        space_id: 'space',
        scope,
        status: 'active',
        limits: { max_file_bytes: 4, quota_bytes: null },
      })
    if (path === '/v2/manifest' || path === '/v2/changes')
      return Response.json({ items: [], cursor: 0, next: null })
    if (path.startsWith('/v2/uploads/'))
      return Response.json(
        { error: { code: 'too_large', message: 'File exceeds the server size limit' } },
        { status: 413 }
      )
    throw new Error('Unexpected upload or commit: ' + path)
  })
  const ui = new TokenUi(registry, secrets, transport, {
    executables: new ExecutableReview(metadata),
    attachments: new AttachmentConsent(metadata),
    close: () => {},
  })
  const host = new TokenEngines(app as unknown as App, ui, secrets.get, {
    fetch: transport,
    indexedDB: new IDBFactory(),
    WebSocket: class {
      constructor() {
        throw new Error('No test socket')
      }
    } as unknown as typeof WebSocket,
  })
  try {
    await ui.connect(
      encodeAccessToken({ v: 1, address: 'https://size.example', key: 'a'.repeat(43), scope })
    )
    const id = registry.records()[0].id
    await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
    await ui.sync(id)
    expect(ui.activity.value[id].refused).toContainEqual({
      path: 'oversized.bin',
      reason: 'This file is too large for the server. It stays on this device.',
    })
    await vi.waitFor(() =>
      expect(ui.activity.value[id].notSynced).toContainEqual(
        expect.objectContaining({ path: 'oversized.bin', kind: 'too-large', direction: 'out' })
      )
    )
    expect(
      ui.activity.value[id].notSynced?.find((row) => row.path === 'oversized.bin')?.fact
    ).toContain('4 B')
    expect(ui.activity.value[id].pending).toBeGreaterThan(0)
    expect(await app.vault.adapter.read('oversized.bin')).toBe('too many bytes')
    const uploads = () =>
      transport.mock.calls.filter(([input]) =>
        new URL(String(input)).pathname.startsWith('/v2/uploads/')
      ).length
    expect(uploads()).toBe(1)
    const approval = { at: Date.now(), text: 'Installed code from Whole vault: Scripts/sample.js' }
    ui.publish(id, { events: [approval] })
    await ui.sync(id)
    expect(ui.activity.value[id].events).toContainEqual(approval)
    expect(uploads()).toBe(1)
    expect(ui.activity.value[id].refused).toContainEqual({
      path: 'oversized.bin',
      reason: 'This file is too large for the server. It stays on this device.',
    })
    expect(
      transport.mock.calls.some(([input]) => new URL(String(input)).pathname === '/v2/commit')
    ).toBe(false)
    // A changed file that now fits is ordinary new work; its durable refusal clears itself.
    const previousTransport = transport.getMockImplementation()!
    let cursor = 0
    transport.mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname
      if (path.startsWith('/v2/uploads/')) return new Response(null, { status: 201 })
      if (path === '/v2/manifest' || path === '/v2/changes')
        return Response.json({ items: [], cursor, next: null })
      if (path === '/v2/commit') {
        const { ops } = JSON.parse(String(init?.body)) as {
          ops: Array<{ sha: string; size: number; mtime: number }>
        }
        return Response.json({
          cursor: ++cursor,
          results: ops.map((op) => ({
            status: 'applied',
            file_id: 'sample-small-file',
            version_id: 'sample-small-version',
            seq: cursor,
            path: 'oversized.bin',
            sha: op.sha,
            size: op.size,
            mtime: op.mtime,
          })),
        })
      }
      return previousTransport(input, init)
    })
    await app.vault.adapter.write('oversized.bin', 'tiny')
    await ui.sync(id)
    await vi.waitFor(() =>
      expect(ui.activity.value[id].notSynced?.some((row) => row.path === 'oversized.bin')).toBe(
        false
      )
    )
  } finally {
    await host.close()
  }
})

it('recovers interrupted installations before inspecting their bytes', async () => {
  const fixture = pendingInspectionFixture()
  const { app, ui, host, registry, encoded, release, probe } = fixture
  const socket = vi.spyOn(window, 'WebSocket')
  const recover = vi.spyOn(ObsidianFileSystem.prototype, 'recover')
  try {
    await ui.connect(encoded)
    const id = registry.records()[0].id
    await vi.waitFor(() => expect(ui.activity.value[id]?.inspection?.total).toBe(1))
    release()
    // Finish the initial automatic exchange before staging an interrupted installation.
    await ui.sync(id)
    await host.close()
    await app.vault.adapter.write(
      'Notes/.abele-sync-abcd1234.tmp',
      '{"format":"abele.external", broken'
    )
    app.saveLocalStorage(JOURNAL_KEY, [
      { owner: id, target: 'Notes/slow.txt', temp: 'Notes/.abele-sync-abcd1234.tmp' },
    ])
    const next = fixture.makeHost()
    recover.mockClear()
    try {
      next.start()
      await ui.sync(id)
      // Recovery must retire the old entry before inspection can accept this vault.
      expect(
        new WriteJournal(app)
          .entries()
          .filter((entry) => entry.temp === 'Notes/.abele-sync-abcd1234.tmp')
      ).toEqual([])
      expect(recover).toHaveBeenCalled()
      expect(probe.mock.calls.some(([path]) => path === 'Notes/.abele-sync-abcd1234.tmp')).toBe(
        false
      )
      expect(ui.runtimes.has(id)).toBe(true)
    } finally {
      await next.close()
      expect(socket).not.toHaveBeenCalled()
    }
  } finally {
    release()
    await host.close()
    probe.mockRestore()
    recover.mockRestore()
    socket.mockRestore()
  }
})

it('retries a failed inspection with fresh ownership', async () => {
  const { app, ui, host, registry, encoded, release, probe } = pendingInspectionFixture(true)
  try {
    await ui.connect(encoded)
    const id = registry.records()[0].id
    release()
    await vi.waitFor(() => expect(registry.records()[0].status).toBe('error'))
    await app.vault.adapter.write('Notes/slow.txt', 'ordinary replacement note')
    await ui.sync(id)
    expect(ui.runtimes.has(id)).toBe(true)
    expect(ui.activity.value[id].error).toBeUndefined()
  } finally {
    release()
    await host.close()
    probe.mockRestore()
  }
})

it('leaves inspection running when disconnect is refused', async () => {
  const { app, ui, host, registry, encoded, release, probe } = pendingInspectionFixture()
  try {
    await ui.connect(encoded)
    const id = registry.records()[0].id
    await vi.waitFor(() => expect(ui.activity.value[id]?.inspection?.total).toBe(1))
    const activity = ui.activity.value[id]
    app.saveLocalStorage('abele-sync-external-connection-switch-v1', {})
    await expect(ui.disconnect(id)).rejects.toThrow()
    expect(ui.activity.value[id]).toEqual(activity)
    app.saveLocalStorage('abele-sync-external-connection-switch-v1', null)
    release()
    await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
  } finally {
    release()
    await host.close()
    probe.mockRestore()
  }
})

it('cancels a joining inspection before manager reset drains the host', async () => {
  const { host, ui, registry, encoded, release, probe } = pendingInspectionFixture()
  try {
    await ui.connect(encoded)
    const id = registry.records()[0].id
    await vi.waitFor(() => expect(ui.activity.value[id]?.inspection?.total).toBe(1))
    host.cancelStartup()
    expect(ui.activity.value[id]?.startupTimings?.at(-1)?.outcome).toBe('cancelled')
    expect(registry.records()).toHaveLength(1)
    await host.close()
  } finally {
    release()
    probe.mockRestore()
    await host.close()
  }
})

// Startup no longer inspects ordinary files. These controller tests inject one
// exact pending-evidence check at the recovery boundary, retaining the real
// inspection, cancellation and ownership checks without scanning the vault.
function pendingInspectionFixture(marker = false) {
  const fixture = inspectionFixture(marker)
  const recover = safety.recoverExternalState
  vi.spyOn(safety, 'recoverExternalState').mockImplementation(async (...args) => {
    await recover(...args)
    const [app, , , , , fence, , inspection] = args
    if (
      await safety.projectionEvidence(app, () => fence.assertOwned(), true, new Set(), {
        ...inspection,
        pathsOnly: true,
        paths: ['Notes/slow.txt'],
        inventory: undefined,
      })
    )
      throw new Error('projection evidence requires recovery before ordinary sync')
  })
  return fixture
}

function inspectionFixture(
  marker = false,
  folder = '/',
  extraOrKind: Array<{ path: string; content: string }> | 'folder' | 'group' = []
) {
  const kind = typeof extraOrKind === 'string' ? extraOrKind : 'folder'
  const extra = typeof extraOrKind === 'string' ? [] : extraOrKind
  const app = buildFakeVault([
    {
      path: kind === 'group' ? 'Notes/group.md' : 'Notes/slow.txt',
      content: marker ? '{"format":"abele.external", broken' : 'ordinary note',
    },
    ...extra,
  ])
  const registry = TokenConnectionRegistry.open(app)
  const keys = new Map<string, string>()
  const secrets = {
    get: (id: string) => keys.get(id) ?? null,
    set: (id: string, key: string) => {
      keys.set(id, key)
    },
    remove: (id: string) => {
      keys.delete(id)
    },
  }
  const metadata = new MemoryStateStore()
  const scope = { kind, id: 'root', path: folder }
  let cursor = 1
  const serverPaths = new Map<string, string>()
  // A completed upload must appear in the next manifest. The refreshed core
  // correctly treats an absent manifest row as a server-side removal on rescan.
  const serverItems = new Map<
    string,
    {
      file_id: string
      version_id: string
      path: string
      kind: 'note'
      sha: string
      size: number
      mtime: number
    }
  >()
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === '/v2/connection')
      return Response.json({
        protocol: 2,
        token_id: 'token',
        space_id: 'space',
        scope,
        status: 'active',
        limits: { max_file_bytes: 1000, quota_bytes: null },
      })
    if (path === '/v2/commit') {
      const { ops } = JSON.parse(String(init?.body)) as {
        ops: Array<{
          path?: string
          to_path?: string
          file_id?: string
          sha?: string
          size?: number
          mtime?: number
        }>
      }
      cursor++
      return Response.json({
        cursor,
        results: ops.map((op) => {
          const fileId = op.file_id ?? crypto.randomUUID()
          // Modify carries an id, not a path; the server retains that file's path.
          const path = op.path ?? op.to_path ?? serverPaths.get(fileId) ?? scope.path
          serverPaths.set(fileId, path)
          const versionId = crypto.randomUUID()
          if (op.sha)
            serverItems.set(fileId, {
              file_id: fileId,
              version_id: versionId,
              path,
              kind: 'note',
              sha: op.sha,
              size: op.size ?? 0,
              mtime: op.mtime ?? 0,
            })
          else serverItems.delete(fileId)
          return {
            status: 'applied',
            file_id: fileId,
            version_id: versionId,
            seq: cursor,
            path,
            sha: op.sha ?? null,
            size: op.size ?? 0,
            mtime: op.mtime ?? 0,
          }
        }),
      })
    }
    if (path.startsWith('/v2/uploads/')) return new Response(null, { status: 201 })
    if (path === '/v2/manifest')
      return Response.json({
        items: [...serverItems.values()].map((item) => ({
          ...item,
          path:
            folder !== '/' && scope.path !== folder && item.path.startsWith(folder + '/')
              ? scope.path + item.path.slice(folder.length)
              : item.path,
        })),
        cursor,
        next: null,
      })
    return Response.json({ items: [], cursor, next: null })
  })
  const ui = new TokenUi(registry, secrets, transport, {
    executables: new ExecutableReview(metadata),
    attachments: new AttachmentConsent(metadata),
    close: () => {},
  })
  const factory = new IDBFactory()
  const makeHost = () =>
    new TokenEngines(app as unknown as App, ui, secrets.get, {
      fetch: transport,
      indexedDB: factory,
      WebSocket: class {
        constructor() {
          throw new Error('No test socket')
        }
      } as unknown as typeof WebSocket,
    })
  const host = makeHost()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const read = app.vault.adapter.readBinary.bind(app.vault.adapter)
  const probe = vi.spyOn(app.vault.adapter, 'readBinary').mockImplementation(async (path) => {
    await gate
    return read(path)
  })
  const encoded = encodeAccessToken({
    v: 1,
    address: 'https://sync.example',
    key: 'a'.repeat(43),
    scope,
  })
  return {
    app,
    registry,
    ui,
    host,
    transport,
    probe,
    release,
    encoded,
    factory,
    scope,
    makeHost,
    secrets,
  }
}

it('retries server deletion after an overdue stop and unfinished local installation', async () => {
  const f = inspectionFixture()
  const target = 'Notes/slow.txt'
  let deleted = false
  const remove = vi.fn(() => {
    deleted = true
    return Response.json({ cursor: 1, files: 1, revoked_tokens: ['token'] })
  })
  const transport = f.transport.getMockImplementation()!
  f.transport.mockImplementation(async (input, init) => {
    if (new URL(String(input)).pathname === '/v2/connection/delete') return remove()
    if (deleted) return Response.json({ error: { code: 'scope_deleted' } }, { status: 401 })
    return transport(input, init)
  })
  const stop = f.ui.stopRuntime
  const enteredStop = deferred()
  const releaseStop = deferred()
  f.release()
  try {
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    f.ui.stopRuntime = async (...args) => {
      await stop(...args)
      enteredStop.resolve()
      await releaseStop.promise
    }
    const limit = f.ui.runtimeStopLimitMs
    f.ui.runtimeStopLimitMs = 100
    const overdue = await f.ui.deleteFromServer(id).catch((error: unknown) => error)
    expect(serverDeleteFailure('sync.example', overdue)).toContain('Sync is still stopping')
    expect(remove).not.toHaveBeenCalled()
    await enteredStop.promise
    f.ui.runtimeStopLimitMs = limit
    f.ui.stopRuntime = stop
    releaseStop.resolve()
    const journal = new WriteJournal(f.app, undefined, id)
    const entry = { target, temp: 'Notes/.sample-refusal.tmp' }
    await journal.persist(() => journal.add(entry))
    const refusal = await f.ui.deleteFromServer(id).catch((error: unknown) => error)
    expect(serverDeleteFailure('sync.example', refusal)).toContain(
      'installation or retained-byte recovery is unfinished'
    )
    expect(remove).not.toHaveBeenCalled()
    expect(await f.app.vault.adapter.read(target)).toBe('ordinary note')
    expect(await journal.currentEntries()).toContainEqual({ ...entry, owner: id })

    await journal.persist(() => journal.drop(entry))
    await f.ui.deleteFromServer(id)
    expect(remove).toHaveBeenCalledOnce()
    expect(f.registry.records().some((record) => record.id === id)).toBe(false)
    expect(await f.app.vault.adapter.read(target)).toBe('ordinary note')
  } finally {
    releaseStop.resolve()
    f.ui.stopRuntime = stop
    await f.host.close()
  }
})

it('restarts a relocated group with server-named members in its durable ledger', async () => {
  const f = inspectionFixture(false, 'Notes/group.md', 'group')
  let restarted: TokenEngines | undefined
  const recovery = vi.spyOn(safety, 'recoverExternalState')
  let handshake: ReturnType<typeof vi.spyOn> | undefined
  let journalFence: ReturnType<typeof vi.spyOn> | undefined
  f.release()
  try {
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    await f.host.close()
    const record = f.registry.records().find((one) => one.id === id)!
    const state = await openTokenLedger(f.factory, f.registry, record, () => {})
    try {
      const member = 'ordinary member'
      await f.app.vault.adapter.write('Notes/member.md', member)
      const stat = await f.app.vault.adapter.stat('Notes/member.md')
      await state.put({
        path: 'Notes/member.md',
        wirePath: 'Notes/member.md',
        fileId: 'member',
        versionId: 'v1',
        sha: await sha256(new TextEncoder().encode(member)),
        size: member.length,
        mtime: stat!.mtime,
      })
      expect(await state.get('Notes/member.md')).not.toBeNull()
      const rows = []
      for await (const entry of state.all())
        rows.push({
          file_id: entry.fileId,
          path: entry.path,
          version_id: entry.versionId,
          kind: 'note',
          sha: entry.sha,
          size: entry.size,
          mtime: entry.mtime,
        })
      const cursor = await state.getCursor()
      const original = f.transport.getMockImplementation()!
      f.transport.mockImplementation(async (input, init) => {
        if (new URL(String(input)).pathname === '/v2/manifest')
          return Response.json({ items: rows, cursor, next: null })
        return original(input, init)
      })
    } finally {
      state.close()
    }
    await f.app.vault.rename(f.app.vault.getAbstractFileByPath('Notes')!, 'Imported')
    const parent = f.registry.add(true)
    const scope = { kind: 'folder' as const, id: 'parent-folder', path: 'Notes' }
    f.registry.attach(
      parent,
      { v: 1, address: record.address, key: 'b'.repeat(43), scope },
      { protocol: 2, token_id: 'parent-token', space_id: record.spaceId, scope, status: 'active' },
      f.secrets
    )
    f.registry.storage(parent).saveLocalStorage('abele-sync-token-state:scope-source', parent)
    f.registry.storage(id).saveLocalStorage('abele-sync-token-state:scope-bootstrap', parent)
    f.registry.setLocalRoot(parent, 'Imported')
    f.registry.inheritScopePlacement(id, parent)
    await f.registry.flush()
    f.probe.mockClear()
    recovery.mockClear()
    handshake = vi
      .spyOn(ObsidianFileSystem.prototype, 'needsRecoveryHandshake')
      .mockResolvedValue(true)
    const fenceJournal = syncCore.fenceRestoredJournal
    journalFence = vi
      .spyOn(syncCore, 'fenceRestoredJournal')
      .mockImplementation(async (...args) => {
        // Restored journals resolve their server-named ledger entries through this port.
        expect(await args[2]!.stat('Notes/member.md')).not.toBeNull()
        return fenceJournal(...args)
      })
    restarted = f.makeHost()
    restarted.start()
    await vi.waitFor(() => {
      expect(f.ui.activity.value[id]?.error).toBeUndefined()
      expect(f.ui.runtimes.has(id)).toBe(true)
    })
    await f.ui.sync(id)
    const inspection = recovery.mock.calls[0][7]!
    await expect(
      safety.projectionEvidence(recovery.mock.calls[0][0], () => {}, false, new Set(), inspection)
    ).resolves.toBeNull()
    expect(inspection.paths).toContain('Imported/member.md')
    expect(inspection.paths).not.toContain('Notes/member.md')
    expect(f.probe.mock.calls.some(([path]) => path.startsWith('Notes/'))).toBe(false)
    expect(await f.app.vault.adapter.read('Imported/member.md')).toContain('member')
  } finally {
    await restarted?.close()
    await f.host.close()
    recovery.mockRestore()
    handshake?.mockRestore()
    journalFence?.mockRestore()
  }
})

it('restarts relocated scope validation with a never-submitted create and delete journal', async () => {
  const f = inspectionFixture(false, 'Notes')
  let restarted: TokenEngines | undefined
  let handshake: ReturnType<typeof vi.spyOn> | undefined
  let journalFence: ReturnType<typeof vi.spyOn> | undefined
  f.release()
  try {
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    await f.host.close()
    await f.app.vault.rename(f.app.vault.getAbstractFileByPath('Notes')!, 'Imported')
    f.registry.setLocalRoot(id, 'Imported')
    const state = await openTokenLedger(f.factory, f.registry, f.registry.records()[0], () => {})
    try {
      const deleted = (await state.get('Notes/slow.txt'))!
      expect(deleted).not.toBeNull()
      const text = 'temporary unsent bytes'
      await f.app.vault.adapter.write('Imported/temporary.md', text)
      const stat = (await f.app.vault.adapter.stat('Imported/temporary.md'))!
      const create = {
        op: 'create' as const,
        path: 'Notes/temporary.md',
        sha: await sha256(new TextEncoder().encode(text)),
        size: text.length,
        mtime: stat.mtime,
      }
      await state.setJournal({
        batchId: 'sample-pending',
        idempotencyKey: 'sample-never-sent',
        startedAt: new Date().toISOString(),
        commitAttempted: false,
        origin: {
          cursor: await state.getCursor(),
          generation: await state.getMeta('server-restore-generation'),
        },
        ops: [
          create,
          { op: 'delete', file_id: deleted.fileId, base_version_id: deleted.versionId },
        ],
        conflictSources: [
          {
            op: JSON.stringify(create),
            source: {
              path: create.path,
              sha: create.sha,
              size: create.size,
              mtime: create.mtime,
              identity: 'sample-file-identity',
            },
          },
        ],
      })
      await f.app.vault.adapter.remove('Imported/temporary.md')
      await f.app.vault.adapter.remove('Imported/slow.txt')
    } finally {
      state.close()
    }
    const stat = vi.spyOn(f.app.vault.adapter, 'stat')
    handshake = vi
      .spyOn(ObsidianFileSystem.prototype, 'needsRecoveryHandshake')
      .mockResolvedValue(true)
    const validate = syncCore.fenceRestoredJournal
    journalFence = vi
      .spyOn(syncCore, 'fenceRestoredJournal')
      .mockImplementation(async (...args) => {
        // Validate the canonical private path at the same port as ordinary server paths.
        expect(await args[2]!.stat('.abele-sync/retained-removals/summary.json')).toBeNull()
        return validate(...args)
      })
    restarted = f.makeHost()
    restarted.start()
    await vi.waitFor(() => {
      expect(f.ui.activity.value[id]?.error).toBeUndefined()
      expect(f.ui.runtimes.has(id)).toBe(true)
    })
    await f.ui.sync(id)
    expect(
      stat.mock.calls.some(
        ([path]) => path === connectionPrivateRoot(id) + '/retained-removals/summary.json'
      )
    ).toBe(true)
    expect(await f.app.vault.adapter.exists('Imported/temporary.md')).toBe(false)
    expect(await f.app.vault.adapter.exists('Imported/slow.txt')).toBe(false)
    await restarted.close()
    const reopened = await openTokenLedger(f.factory, f.registry, f.registry.records()[0], () => {})
    try {
      expect(await reopened.getJournal()).toBeNull()
    } finally {
      reopened.close()
    }
  } finally {
    journalFence?.mockRestore()
    handshake?.mockRestore()
    await restarted?.close()
    await f.host.close()
  }
})

it('enables ordinary verification from the first successful exchange report', async () => {
  const f = inspectionFixture()
  const completed = vi.spyOn(ObsidianFileSystem.prototype, 'completeInitialExchange')
  try {
    f.release()
    await f.ui.connect(f.encoded)
    await f.ui.sync(f.registry.records()[0].id)
    expect(completed).toHaveBeenCalled()
  } finally {
    completed.mockRestore()
    await f.host.close()
  }
})

it('discovers an index-omitted file while later exchanges span verification polls', async () => {
  const f = inspectionFixture()
  const original = f.transport.getMockImplementation()!
  const resume = deferred<void>()
  let hold = false
  let entered = false
  f.transport.mockImplementation(async (input, init) => {
    const route = new URL(String(input)).pathname
    if (hold && (route === '/v2/changes' || route === '/v2/manifest')) {
      hold = false
      entered = true
      await resume.promise
    }
    return original(input, init)
  })
  try {
    f.release()
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    await f.app.vault.adapter.writeBinary(
      'Notes/new.md',
      new TextEncoder().encode('saved outside the host index').buffer
    )
    hold = true
    const exchange = f.ui.sync(id)
    await vi.waitFor(() => expect(entered).toBe(true))
    const runtime = (Reflect.get(f.host, 'live') as Map<string, TokenEngineRuntime>).get(id)!
    const fs = Reflect.get(runtime, 'options').fs
    expect(runtime.engine.status.state).toBe('syncing')
    // These explicit inspections stand in for ticks after the first normal
    // verification interval, while the later exchange is still in flight.
    const now = Date.now()
    Reflect.set(fs, 'now', () => now + 31000)
    for (let tick = 0; tick < 3; tick++)
      expect(await Reflect.get(fs, Symbol.for('abele.sync.inspect-polled-v1')).call(fs)).toBe(true)
    expect((await Array.fromAsync(fs.list())).map((file) => file.path)).toContain('Notes/new.md')
    resume.resolve()
    await exchange
    await f.ui.sync(id)
    const committed = f.transport.mock.calls
      .filter(([input]) => new URL(String(input)).pathname === '/v2/commit')
      .flatMap(
        ([, init]) => (JSON.parse(String(init?.body)) as { ops: Array<{ path?: string }> }).ops
      )
    expect(committed).toContainEqual(expect.objectContaining({ path: 'Notes/new.md' }))
  } finally {
    resume.resolve()
    await f.host.close()
  }
})

it('stops a locally renamed folder connection before any further exchange', async () => {
  const { app, registry, ui, host, transport, release, encoded, makeHost } = inspectionFixture(
    false,
    'Notes'
  )
  try {
    release()
    await ui.connect(encoded)
    const id = registry.records()[0].id
    await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
    await ui.sync(id)
    transport.mockClear()
    await app.vault.rename(app.vault.getAbstractFileByPath('Notes')!, 'Moved')
    expect(registry.records()[0]).toMatchObject({
      status: 'scope_unavailable',
      rootIssue: { kind: 'moved', path: 'Moved' },
    })
    await expect(ui.sync(id)).rejects.toMatchObject({ code: 'scope_unavailable' })
    expect(transport).not.toHaveBeenCalled()
    await ui.runtimes.get(id)!.followRoot!()
    await ui.sync(id)
    expect(registry.records()[0]).toMatchObject({ localRoot: 'Moved', scope: { path: 'Notes' } })
    expect(registry.records()[0].rootIssue).toBeUndefined()
    transport.mockClear()
    await app.vault.adapter.write('Moved/added.md', 'placed locally')
    // The vault watcher batches create events before invalidating the scan cache.
    let ops: { path?: string; to_path?: string }[] = []
    await vi.waitFor(async () => {
      await ui.sync(id)
      ops = transport.mock.calls
        .filter(([input]) => new URL(String(input)).pathname === '/v2/commit')
        .flatMap(([, init]) => JSON.parse(String(init?.body)).ops)
      expect(ops).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: 'Notes/added.md' })])
      )
    })
    expect(
      ops.some(
        (op: { path?: string; to_path?: string }) =>
          op.path?.startsWith('Moved/') || op.to_path?.startsWith('Moved/')
      )
    ).toBe(false)
    await host.close()
    const reopened = makeHost()
    try {
      reopened.start()
      await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
      await ui.sync(id)
      expect(registry.records()[0]).toMatchObject({ localRoot: 'Moved', scope: { path: 'Notes' } })
      // The fake adapter retains old empty directory entries after a vault rename.
      expect(app.vault.getFiles().some((file) => file.path.startsWith('Notes/'))).toBe(false)
      expect(await app.vault.adapter.read('Moved/added.md')).toBe('placed locally')
    } finally {
      await reopened.close()
    }
  } finally {
    release()
    await host.close()
  }
})

it('follows a moved folder after native pulls preserve local edit sources', async () => {
  const { app, registry, ui, host, transport, release, encoded, makeHost } = inspectionFixture(
    false,
    'Fixtures/Shared',
    [
      { path: 'Fixtures/Shared/nested/second.md', content: 'nested sample' },
      { path: 'Fixtures/Shared/slow.txt', content: 'ordinary note' },
    ]
  )
  const root = await nativeFs.mkdtemp(join(tmpdir(), 'sample-follow-'))
  try {
    await nativeFs.mkdir(join(root, 'Fixtures/Shared'), { recursive: true })
    await nativeFs.mkdir(join(root, 'Fixtures/Shared/nested'))
    await nativeFs.writeFile(join(root, 'Fixtures/Shared/nested/second.md'), 'nested sample')
    await nativeFs.writeFile(join(root, 'Fixtures/Shared/slow.txt'), 'ordinary note')
    Object.assign(app.vault.adapter, {
      getFullPath: (path: string) => join(root, path),
      fsPromises: nativeFs,
    })
    desktopFsPort(nativeFs)
    const original = transport.getMockImplementation()!
    const items = await Promise.all(
      [
        ['Fixtures/Shared/slow.txt', 'ordinary note'],
        ['Fixtures/Shared/nested/second.md', 'nested sample'],
      ].map(async ([path, text], n) => ({
        file_id: 'file-' + n,
        version_id: 'version-' + n,
        path,
        sha: await sha256(new TextEncoder().encode(text)),
        size: text.length,
        mtime: 1000,
        kind: 'note',
      }))
    )
    transport.mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname
      let response: Response
      if (path === '/v2/manifest')
        response = Response.json({
          items: [
            {
              file_id: 'root',
              version_id: 'root-version',
              path: 'Fixtures/Shared',
              kind: 'directory',
              mtime: 1000,
            },
            {
              file_id: 'nested',
              version_id: 'nested-version',
              path: 'Fixtures/Shared/nested',
              kind: 'directory',
              mtime: 1000,
            },
            ...items,
          ],
          cursor: 1,
          next: null,
        })
      else if (path.includes('/content')) {
        const text = path.includes('file-0') ? 'ordinary note' : 'nested sample'
        response = new Response(text, {
          status: 206,
          headers: {
            'content-range': `bytes 0-${text.length - 1}/${text.length}`,
            'content-length': String(text.length),
          },
        })
      } else response = await original(input, init)
      response.headers.set('abele-restore-generation', 'sample-generation')
      return response
    })
    release()
    await ui.connect(encoded)
    const id = registry.records()[0].id
    await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
    await ui.sync(id)
    // Matching local bytes are now adopted without a redundant download. Seed genuine
    // retained source stages explicitly so Follow still proves their preservation.
    const journal = new WriteJournal(app, undefined, id)
    expect(await journal.currentEntries()).toEqual([])
    for (const [index, text] of ['retained source one', 'retained source two'].entries()) {
      const temp = connectionPrivateRoot(id) + `/writes/.abele-sync-source0${index}.tmp`
      const bytes = new TextEncoder().encode(text)
      const sha = await sha256(bytes)
      await journal.persist(() =>
        journal.add({
          target: connectionPrivateRoot(id) + '/placement-outbox/retained-' + index,
          temp,
          streaming: { mtime: 1000, base: null, sealed: { size: bytes.length, sha } },
        })
      )
      await nativeFs.mkdir(join(root, temp.slice(0, temp.lastIndexOf('/'))), { recursive: true })
      await nativeFs.writeFile(join(root, temp), bytes)
    }
    const retained = await new WriteJournal(app, undefined, id).currentEntries()
    expect(retained).toHaveLength(2)
    expect(
      retained.every((entry) =>
        entry.target.startsWith(connectionPrivateRoot(id) + '/placement-outbox/')
      )
    ).toBe(true)
    const kept = await Promise.all(
      retained.map((entry) => nativeFs.readFile(join(root, entry.temp), 'utf8'))
    )
    transport.mockClear()
    await app.vault.rename(app.vault.getAbstractFileByPath('Fixtures/Shared')!, 'Fixtures/Moved')
    await nativeFs.rename(join(root, 'Fixtures/Shared'), join(root, 'Fixtures/Moved'))
    expect(registry.records()[0]).toMatchObject({
      status: 'scope_unavailable',
      rootIssue: { kind: 'moved', path: 'Fixtures/Moved' },
    })
    await expect(ui.sync(id)).rejects.toMatchObject({ code: 'scope_unavailable' })
    expect(transport).not.toHaveBeenCalled()
    await ui.runtimes.get(id)!.followRoot!()
    await ui.sync(id)
    expect(registry.records()[0]).toMatchObject({
      localRoot: 'Fixtures/Moved',
      scope: { path: 'Fixtures/Shared' },
    })
    expect(registry.records()[0].rootIssue).toBeUndefined()
    expect(registry.records()[0].status).toBe('idle')
    expect(
      await Promise.all(retained.map((entry) => nativeFs.readFile(join(root, entry.temp), 'utf8')))
    ).toEqual(kept)
    transport.mockClear()
    await app.vault.adapter.write('Fixtures/Moved/added.md', 'placed locally')
    await nativeFs.writeFile(join(root, 'Fixtures/Moved/added.md'), 'placed locally')
    // The vault watcher batches create events before invalidating the scan cache.
    let ops: { op: string; path?: string; to_path?: string }[] = []
    await vi.waitFor(async () => {
      await ui.sync(id)
      ops = transport.mock.calls
        .filter(([input]) => new URL(String(input)).pathname === '/v2/commit')
        .flatMap(([, init]) => JSON.parse(String(init?.body)).ops)
      expect(ops).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: 'Fixtures/Shared/added.md' })])
      )
    })
    expect(
      ops.some(
        (op: { path?: string; to_path?: string }) =>
          op.path?.startsWith('Fixtures/Moved/') || op.to_path?.startsWith('Fixtures/Moved/')
      )
    ).toBe(false)
    expect(ops.some((op) => op.op === 'delete' || op.op === 'delete_directory')).toBe(false)
    await host.close()
    const reopened = makeHost()
    try {
      reopened.start()
      await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
      await ui.sync(id)
      expect(registry.records()[0]).toMatchObject({
        localRoot: 'Fixtures/Moved',
        scope: { path: 'Fixtures/Shared' },
      })
      // The fake adapter retains old empty directory entries after a vault rename.
      expect(app.vault.getFiles().some((file) => file.path.startsWith('Fixtures/Shared/'))).toBe(
        false
      )
      expect(await app.vault.adapter.read('Fixtures/Moved/added.md')).toBe('placed locally')
    } finally {
      await reopened.close()
    }
  } finally {
    release()
    await host.close()
    await nativeFs.rm(root, { recursive: true, force: true })
  }
})

it.each(['later-move', 'replaced-file', 'edited-file'])(
  'verifies the stopped root after %s before following',
  async (kind) => {
    const { app, registry, ui, host, transport, release, encoded } = inspectionFixture(
      false,
      'Notes'
    )
    try {
      release()
      await ui.connect(encoded)
      const id = registry.records()[0].id
      await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
      await ui.sync(id)
      await app.vault.rename(app.vault.getAbstractFileByPath('Notes')!, 'Moved')
      if (kind === 'later-move') {
        await app.vault.rename(app.vault.getAbstractFileByPath('Moved')!, 'Final')
        await app.vault.createFolder('Moved')
        await app.vault.adapter.write('Moved/private.md', 'private')
        expect(registry.records()[0].rootIssue).toEqual({ kind: 'moved', path: 'Final' })
        transport.mockClear()
        await ui.runtimes.get(id)!.followRoot!()
        expect(registry.records()[0].localRoot).toBe('Final')
        await ui.sync(id)
        const bodies = transport.mock.calls
          .filter(([url]) => new URL(String(url)).pathname === '/v2/commit')
          .map(([, init]) => String(init?.body))
          .join('')
        expect(bodies).not.toContain('private.md')
      } else if (kind === 'edited-file') {
        const file = app.vault.getFileByPath('Moved/slow.txt')!
        await app.vault.modify(file, 'edited before follow')
        await ui.runtimes.get(id)!.followRoot!()
        expect(registry.records()[0].localRoot).toBe('Moved')
        expect(await app.vault.adapter.read('Moved/slow.txt')).toBe('edited before follow')
      } else {
        await app.vault.delete(app.vault.getFileByPath('Moved/slow.txt')!)
        await app.vault.adapter.write('Moved/slow.txt', 'ordinary note')
        transport.mockClear()
        // The exact-set rule permits edits and replacement at an already known path.
        await ui.runtimes.get(id)!.followRoot!()
        expect(registry.records()[0].rootIssue).toBeUndefined()
        expect(registry.records()[0].localRoot).toBe('Moved')
      }
    } finally {
      release()
      await host.close()
    }
  }
)

it('pins local discovery independently of an authoritative scope rename', async () => {
  const { app, registry, ui, host, transport, probe, release, encoded, scope } = inspectionFixture(
    false,
    'Notes'
  )
  const list = vi.spyOn(app.vault.adapter, 'list')
  try {
    release()
    await ui.connect(encoded)
    const id = registry.records()[0].id
    await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
    await ui.sync(id)
    scope.path = 'Renamed'
    await app.vault.create('Renamed/private.md', 'unrelated private bytes')
    await app.vault.adapter.write('Notes/slow.txt', 'changed after scope rename')
    list.mockClear()
    probe.mockClear()
    transport.mockClear()
    await expect(ui.sync(id)).rejects.toThrow(/renamed on the server: Notes.*Renamed/)
    expect(registry.records()[0].localRoot).toBe('Notes')
    expect(
      list.mock.calls.some(
        ([path]) => path === '' || path === 'Renamed' || path.startsWith('Renamed/')
      )
    ).toBe(false)
    expect(probe.mock.calls.some(([path]) => path.startsWith('Renamed/'))).toBe(false)
    const ops = transport.mock.calls
      .filter(([input]) => new URL(String(input)).pathname === '/v2/commit')
      .flatMap(([, init]) => JSON.parse(String(init?.body)).ops)
    expect(ops).toEqual([])
    expect(await app.vault.adapter.read('Renamed/private.md')).toBe('unrelated private bytes')
    expect(await app.vault.adapter.read('Notes/slow.txt')).toBe('changed after scope rename')
  } finally {
    release()
    list.mockRestore()
    probe.mockRestore()
    await host.close()
  }
})

it.each(['root', 'member'] as const)(
  'keeps a locally renamed group %s visible for core move matching',
  async (identity) => {
    const { app, registry, ui, host, transport, probe, release, encoded } = inspectionFixture(
      false,
      'Notes/group.md',
      'group'
    )
    const original = transport.getMockImplementation()!
    const bytes = new TextEncoder().encode('ordinary note')
    const sha = await sha256(bytes)
    const member = new TextEncoder().encode('---\ngroups:\n  - "[[Notes/group]]"\n---\nmember')
    await app.vault.adapter.mkdir('Private')
    await app.vault.adapter.write('Private/source.md', 'unrelated')
    const records = [
      {
        file_id: 'root',
        version_id: 'root-version',
        path: 'Notes/group.md',
        sha,
        size: bytes.length,
        mtime: 1000,
        kind: 'note',
      },
      {
        file_id: 'member',
        version_id: 'member-version',
        path: 'Notes/member.md',
        sha: await sha256(member),
        size: member.length,
        mtime: 1000,
        kind: 'note',
      },
    ]
    transport.mockImplementation(async (input, init) => {
      const route = new URL(String(input)).pathname
      if (route === '/v2/manifest') return Response.json({ items: records, cursor: 1, next: null })
      if (route.includes('/content')) {
        const content = route.includes('/member/') ? member : bytes
        const range = new Headers(init?.headers).get('range')?.match(/^bytes=(\d+)-(\d+)$/)
        if (!range) return new Response(content)
        const start = Number(range[1]),
          end = Number(range[2])
        return new Response(content.slice(start, end + 1), {
          status: 206,
          headers: {
            'content-range': `bytes ${start}-${end}/${content.length}`,
            'content-length': String(end - start + 1),
          },
        })
      }
      if (route === '/v2/commit') {
        const response = await original(input, init)
        const body = await response.json()
        for (const result of body.results) {
          const record = records.find((record) => record.file_id === result.file_id)
          if (!record) continue
          result.sha = record.sha
          result.size = record.size
          result.mtime = 1000
        }
        return Response.json(body)
      }
      return original(input, init)
    })
    try {
      release()
      await ui.connect(encoded)
      const id = registry.records()[0].id
      await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
      await ui.sync(id)
      transport.mockClear()
      probe.mockClear()
      await app.vault.adapter.rename('Private/source.md', 'Private/renamed.md')
      app.emit(
        'vault',
        'rename',
        app.vault.getFileByPath('Private/renamed.md')!,
        'Private/source.md'
      )
      const from = identity === 'root' ? 'Notes/group.md' : 'Notes/member.md'
      await app.vault.adapter.rename(from, 'Notes/renamed.md')
      app.emit('vault', 'rename', app.vault.getFileByPath('Notes/renamed.md')!, from)
      await ui.sync(id)
      const ops = transport.mock.calls
        .filter(([input]) => new URL(String(input)).pathname === '/v2/commit')
        .flatMap(([, init]) => JSON.parse(String(init?.body)).ops)
      expect(ops).toContainEqual(
        expect.objectContaining({ op: 'move', file_id: identity, to_path: 'Notes/renamed.md' })
      )
      expect(ops).not.toContainEqual(expect.objectContaining({ op: 'delete', file_id: identity }))
      expect(probe.mock.calls.some(([path]) => path.startsWith('Private/'))).toBe(false)
    } finally {
      release()
      probe.mockRestore()
      await host.close()
    }
  }
)

async function checkFolderInspection(allStartup: boolean) {
  const fixture = inspectionFixture(false, 'Notes')
  const { app, ui, host, registry, probe, release, encoded } = fixture
  // Runtime registration precedes its asynchronous file scan. Hold that scan so
  // this test always exercises the ordering that a loaded worker can expose.
  const scan = deferred<void>()
  const inspected = deferred<void>()
  const read = probe.getMockImplementation()!
  probe.mockImplementation(async (path) => {
    if (path === 'Notes/slow.txt') inspected.resolve()
    return read(path)
  })
  const originalList = ObsidianFileSystem.prototype.list
  const files = vi.spyOn(ObsidianFileSystem.prototype, 'list').mockImplementation(async function* (
    this: ObsidianFileSystem
  ) {
    await scan.promise
    yield* originalList.call(this)
  })
  for (let i = 0; i < 200; i++) await app.vault.create(`Private/item-${i}.txt`, 'private')
  const list = vi.spyOn(app.vault.adapter, 'list')
  let inspectionLists: string[] = []
  const recover = safety.recoverExternalState
  const recovery = vi.spyOn(safety, 'recoverExternalState').mockImplementation(async (...args) => {
    const start = list.mock.calls.length
    await recover(...args)
    inspectionLists = list.mock.calls.slice(start).map(([path]) => path)
  })
  try {
    release()
    await ui.connect(encoded)
    const id = registry.records()[0].id
    await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
    expect(probe.mock.calls.some(([path]) => path === 'Notes/slow.txt')).toBe(false)
    scan.resolve()
    // Wait for the actual owned-file read, not registration of its runtime.
    // The existing case timeout bounds this one-file inspection; no polling/sleep.
    await inspected.promise
    await ui.sync(id)
    const directories = allStartup ? list.mock.calls.map(([path]) => path) : inspectionLists
    expect(directories.some((path) => path === '' || path.startsWith('Private'))).toBe(false)
    expect(probe.mock.calls.some(([path]) => path.startsWith('Private/'))).toBe(false)
    expect(probe.mock.calls.some(([path]) => path === 'Notes/slow.txt')).toBe(true)
  } finally {
    scan.resolve()
    release()
    probe.mockRestore()
    list.mockRestore()
    recovery.mockRestore()
    await host.close()
    files.mockRestore()
  }
}

it('keeps folder recovery inspection away from unrelated vault files', () =>
  checkFolderInspection(false))
it('ordinary folder runtime directory discovery stays inside the selected folder', () =>
  checkFolderInspection(true))

it.each(['folder', 'group'] as const)(
  'performs no unrelated adapter listing, stat or content read at startup or a normal %s cycle',
  async (kind) => {
    const { app, ui, host, registry, probe, release, encoded, transport } = inspectionFixture(
      false,
      kind === 'folder' ? 'Notes' : 'Notes/group.md',
      kind
    )
    for (let i = 0; i < 100; i++) await app.vault.create(`Private-${i}/note.md`, 'private')
    await app.vault.create('Notes/ignored.md', 'must stay local')
    await app.vault.adapter.mkdir('.obsidian')
    await app.vault.adapter.write('.obsidian/app.json', '{}')
    await app.vault.adapter.write('.abele-sync-ignore', 'Private-*/\nNotes/ignored.md')
    const list = vi.spyOn(app.vault.adapter, 'list')
    const stat = vi.spyOn(app.vault.adapter, 'stat')
    const write = vi.spyOn(app.vault.adapter, 'writeBinary')
    try {
      release()
      await ui.connect(encoded)
      const id = registry.records()[0].id
      await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
      await ui.sync(id)
      await ui.sync(id)
      // Private staging is required for this connection's publication. Permit only
      // exact paths created by this runtime, never unrelated staged recovery files.
      const ownedStages = new Set(
        write.mock.calls
          .map(([path]) => path)
          .filter((path) => path.startsWith('.obsidian/plugins/abele/sync-staging/'))
      )
      // Recovery metadata belongs to this connection. Content access to private
      // recovery artifacts remains forbidden by this ordinary-discovery check.
      const conditional = connectionPrivateRoot(id) + '/conditional'
      const ownedMetadata = new Set([
        conditional,
        conditional + '/active',
        conditional + '/completed',
        conditional + '/retiring',
        conditional + '/retained',
        connectionPrivateRoot(id) + '/retained-removals/summary.json',
      ])
      // Each SDK cycle now checks its private stage directory before push work.
      // A single folder stat is allowed; unrelated vault paths remain forbidden.
      const stageFolder =
        kind === 'folder'
          ? connectionPrivateRoot(id) + '/writes'
          : '.obsidian/plugins/abele/sync-staging'
      expect(stat.mock.calls.filter(([path]) => path === stageFolder)).toHaveLength(3)
      for (const [calls, metadata] of [
        [list.mock.calls, true],
        [stat.mock.calls, true],
        [probe.mock.calls, false],
      ] as const) {
        expect(
          calls.filter(
            ([path]) =>
              !(kind === 'folder'
                ? path === 'Notes' || path.startsWith('Notes/')
                : path === 'Notes/group.md') &&
              !ownedStages.has(path) &&
              !(metadata && path === stageFolder) &&
              !(metadata && ownedMetadata.has(path)) &&
              path !== '.abele-sync-ignore'
          )
        ).toEqual([])
      }
      // A settled folder index supplies the scoped directory inventory without adapter walks.
      expect(list).not.toHaveBeenCalled()
      expect(probe).toHaveBeenCalled()
      for (const [input, init] of transport.mock.calls)
        if (new URL(String(input)).pathname === '/v2/commit')
          expect(
            JSON.parse(String(init?.body)).ops.some(
              (op: { path?: string }) => op.path === 'Notes/ignored.md'
            )
          ).toBe(false)
    } finally {
      release()
      probe.mockRestore()
      list.mockRestore()
      stat.mockRestore()
      write.mockRestore()
      await host.close()
    }
  }
)

for (const action of ['pass', 'refuse', 'disconnect', 'unload']) {
  it(`keeps a slow full inspection outside Connect and handles ${action} safely`, async () => {
    const fixture = pendingInspectionFixture(action === 'refuse')
    const { ui, host, registry, transport, release, encoded } = fixture
    const connecting = ui.connect(encoded)
    try {
      // The inspection read remains gated: Connect must complete without releasing it.
      await connecting
      const id = registry.records()[0].id
      await vi.waitFor(() =>
        expect(ui.activity.value[id]?.inspection).toEqual({ completed: 0, total: 1 })
      )
      vi.useFakeTimers()
      // Keep the read pending before its own 15-second deadline. The separate
      // stalled-inspection test covers the failure and manual retry after that limit.
      await vi.advanceTimersByTimeAsync(10_000)
      expect(ui.runtimes.has(id)).toBe(false)
      expect(
        transport.mock.calls.every(
          ([input]) => new URL(String(input)).pathname === '/v2/connection'
        )
      ).toBe(true)
      expect(registry.records()[0].status).toBe('joining')
      expect(ui.activity.value[id].error).toBeUndefined()
      vi.useRealTimers()
      if (action === 'disconnect') {
        await ui.disconnect(id)
        expect(registry.records()).toEqual([])
      } else if (action === 'unload') {
        await host.close()
      }
      release()
      await hostSettled(host)
      if (action === 'pass') {
        expect(ui.runtimes.has(id)).toBe(true)
        expect(
          ui.activity.value[id].startupTimings?.filter((one) => one.stage === 'Listing the vault')
        ).toHaveLength(1)
        expect(
          ui.activity.value[id].startupTimings?.filter((one) => one.stage === 'Checking the vault')
        ).toHaveLength(1)
      } else if (action === 'refuse') {
        expect(registry.records()[0].status).toBe('error')
        expect(ui.activity.value[id].error).toContain('recovery')
      }
      if (action !== 'pass') {
        expect(ui.runtimes.has(id)).toBe(false)
        expect(
          transport.mock.calls.every(
            ([input]) => new URL(String(input)).pathname === '/v2/connection'
          )
        ).toBe(true)
      }
    } finally {
      vi.useRealTimers()
      release()
      await connecting.catch(() => {})
      await host.close()
      fixture.probe.mockRestore()
    }
  })
}

it('names and bounds a stalled inspection and retains its startup timings', async () => {
  const original = ObsidianFileSystem.prototype.recover
  const recover = vi
    .spyOn(ObsidianFileSystem.prototype, 'recover')
    .mockImplementationOnce(async function () {
      await original.call(this)
      vi.useFakeTimers()
    })
  const { ui, host, registry, encoded, release, probe } = pendingInspectionFixture()
  try {
    await ui.connect(encoded)
    const id = registry.records()[0].id
    await vi.waitFor(() => expect(ui.activity.value[id]?.inspection?.total).toBe(1))
    expect(ui.activity.value[id].startup).toMatchObject({
      stage: 'Checking the vault',
      completed: 0,
      total: 1,
    })
    await vi.advanceTimersByTimeAsync(120001)
    // The host read deadline fires before the overall local inspection deadline.
    const row = registry.records()[0]
    expect(row.status).toBe('error')
    expect(ui.hasStartupRetry(id)).toBe(false)
    expect(connectionLine(row, ui.activity.value[id])).toContain('Checking the vault')
    expect(ui.activity.value[id].error).toContain('Checking the vault')
    expect(ui.activity.value[id].startupTimings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stage: 'Checking the vault', outcome: 'failed' }),
      ])
    )
    vi.useRealTimers()
    release()
    await ui.sync(id)
    expect(ui.runtimes.has(id)).toBe(true)
  } finally {
    vi.useRealTimers()
    release()
    await host.close()
    probe.mockRestore()
    recover.mockRestore()
  }
})

it('revokes a timed-out engine start and permits a later explicit retry', async () => {
  vi.useFakeTimers()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const inspection = vi
    .spyOn(safety, 'activeExternalDocuments')
    .mockImplementationOnce(async () => {
      await gate
      return []
    })
  const app = buildFakeVault([])
  const registry = TokenConnectionRegistry.open(app)
  const metadata = new MemoryStateStore()
  const keys = new Map<string, string>()
  const secrets = {
    get: (ref: string) => keys.get(ref) ?? null,
    set: (ref: string, key: string) => {
      keys.set(ref, key)
    },
    remove: (ref: string) => {
      keys.delete(ref)
    },
  }
  const scope = { kind: 'folder' as const, id: 'root', path: '/' }
  const transport: typeof fetch = async (input) =>
    new URL(String(input)).pathname === '/v2/connection'
      ? Response.json({
          protocol: 2,
          token_id: 'token',
          space_id: 'space',
          scope,
          status: 'active',
          limits: { max_file_bytes: 1000, quota_bytes: null },
        })
      : Response.json({ items: [], cursor: 1, next: null })
  const ui = new TokenUi(registry, secrets, transport, {
    executables: new ExecutableReview(metadata),
    attachments: new AttachmentConsent(metadata),
    close: () => {},
  })
  const host = new TokenEngines(app as unknown as App, ui, secrets.get, {
    fetch: transport,
    indexedDB: new IDBFactory(),
    WebSocket: class {
      constructor() {
        throw new Error('No test socket')
      }
    } as unknown as typeof WebSocket,
  })
  try {
    await ui.connect(
      encodeAccessToken({ v: 1, address: 'https://sync.example', key: 'a'.repeat(43), scope })
    )
    const id = registry.records()[0].id
    await vi.advanceTimersByTimeAsync(10001)
    expect(registry.records()[0].status).toBe('error')
    expect(ui.activity.value[id].error).toContain('starting sync')
    const retry = ui.sync(id).catch((error) => error)
    await vi.advanceTimersByTimeAsync(10001)
    expect(connectionError(await retry)).toContain('starting sync')
    release()
    await vi.advanceTimersByTimeAsync(1)
    expect(ui.runtimes.has(id)).toBe(false)
    vi.useRealTimers()
    await ui.sync(id)
    expect(ui.runtimes.has(id)).toBe(true)
  } finally {
    release()
    vi.useRealTimers()
    inspection.mockRestore()
    await host.close()
  }
})

it.each(['revoked', 'forbidden', '503', 'network'] as const)(
  'keeps %s classification across reload without deleting local files',
  async (failure) => {
    const revoked = failure === 'revoked' || failure === 'forbidden'
    const app = buildFakeVault([{ path: 'Private/keep.md', content: 'local retained file' }])
    const registry = TokenConnectionRegistry.open(app),
      keys = new Map<string, string>(),
      metadata = new MemoryStateStore()
    const secrets = {
      get: (id: string) => keys.get(id) ?? null,
      set: (id: string, value: string) => {
        keys.set(id, value)
      },
      remove: (id: string) => {
        keys.delete(id)
      },
    }
    const scope = { kind: 'folder' as const, id: 'root', path: '/' }
    let failing = false
    let nextRequest: ReturnType<typeof deferred> | undefined
    const transport = vi.fn<typeof fetch>(async (input) => {
      nextRequest?.resolve()
      if (failing) {
        if (failure === 'network') throw new TypeError('Network unavailable')
        if (failure === 'forbidden')
          return Response.json(
            { error: { code: 'forbidden', message: 'Access closed' } },
            { status: 403 }
          )
        return Response.json(
          {
            error: {
              code: failure === 'revoked' ? 'unauthorized' : 'internal',
              message: 'sample failure',
            },
          },
          { status: failure === 'revoked' ? 401 : 503 }
        )
      }
      if (new URL(String(input)).pathname === '/v2/connection')
        return Response.json({
          protocol: 2,
          token_id: 'token',
          space_id: 'space',
          scope,
          status: 'active',
          limits: { max_file_bytes: 1000000, quota_bytes: null },
        })
      return Response.json({ items: [], cursor: 0, next: null })
    })
    const reviews = {
      executables: new ExecutableReview(metadata),
      attachments: new AttachmentConsent(metadata),
      close: () => {},
    }
    let ui = new TokenUi(registry, secrets, transport, reviews)
    await ui.connect(
      encodeAccessToken({ v: 1, address: 'https://sample.example', key: 'a'.repeat(43), scope })
    )
    failing = true
    const deps = {
      fetch: transport,
      indexedDB: new IDBFactory(),
      WebSocket: class {
        constructor() {
          throw new Error('No socket')
        }
      } as unknown as typeof WebSocket,
    }
    let host = new TokenEngines(app as unknown as App, ui, secrets.get, deps)
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    try {
      host.start()
      await vi.waitFor(() =>
        expect(registry.records()[0].status).toBe(revoked ? 'needs-token' : 'offline')
      )
      // The friendly text hides the cause; diagnostics keep the code and the original message.
      if (revoked)
        expect(ui.activity.value[registry.records()[0].id]?.failure).toMatchObject({
          code: failure === 'forbidden' ? 'forbidden' : 'unauthorized',
          message: expect.any(String),
        })
      let stopped = transport.mock.calls.length
      if (!revoked) {
        await vi.waitFor(() =>
          expect(ui.activity.value[registry.records()[0].id]?.refused).toContainEqual({
            path: 'Private/keep.md',
            reason: connectionError({ code: 'offline' }),
            waiting: true,
          })
        )
        // A retry blocked on the connection check has not sent these bytes.
        const id = registry.records()[0].id
        await (
          host as unknown as {
            changed: (id: string, status: EngineStatus) => Promise<void>
          }
        ).changed(id, {
          state: 'syncing',
          pending: 0,
          lastSyncAt: null,
          lastError: 'Network unavailable',
          cursor: 0,
          headSeq: null,
        })
        expect(ui.activity.value[id]?.refused).toContainEqual({
          path: 'Private/keep.md',
          reason: connectionError({ code: 'offline' }),
          waiting: true,
        })
        expect(ui.activity.value[id]?.pending).toBeGreaterThan(0)
        const runtime = host as unknown as {
          live: Map<
            string,
            { pendingLocalDetails: () => Promise<{ count: number; paths: string[] }> }
          >
          changed: (id: string, status: EngineStatus, report?: SyncReport) => Promise<void>
        }
        let finish!: (value: { count: number; paths: string[] }) => void
        vi.spyOn(runtime.live.get(id)!, 'pendingLocalDetails').mockReturnValueOnce(
          new Promise((resolve) => {
            finish = resolve
          })
        )
        // On a large vault the failed attempt's pending scan can outlive the backoff.
        ui.publish(id, { refused: [], pending: 0 })
        const failed = runtime.changed(id, {
          state: 'offline',
          pending: 0,
          lastSyncAt: null,
          lastError: 'Network unavailable',
          cursor: 0,
          headSeq: null,
        })
        await runtime.changed(id, {
          state: 'syncing',
          pending: 0,
          lastSyncAt: null,
          lastError: 'Network unavailable',
          cursor: 0,
          headSeq: null,
        })
        finish({ count: 1, paths: ['Private/keep.md'] })
        await failed
        expect(ui.activity.value[id]?.refused).toContainEqual({
          path: 'Private/keep.md',
          reason: connectionError({ code: 'offline' }),
          waiting: true,
        })
        expect(registry.records()[0].status).toBe('syncing')
        vi.spyOn(runtime.live.get(id)!, 'pendingLocalDetails').mockReturnValueOnce(
          new Promise((resolve) => {
            finish = resolve
          })
        )
        const olderFailure = runtime.changed(id, {
          state: 'offline',
          pending: 0,
          lastSyncAt: null,
          lastError: 'Network unavailable',
          cursor: 0,
          headSeq: null,
        })
        const report: SyncReport = {
          pull: { applied: 0, held: [], skipped: 0, cursor: 1, deferred: 0, bootstrapped: false },
          push: {
            committed: null,
            applied: 1,
            merged: 0,
            conflicts: 0,
            rejected: [],
            replayed: false,
            kept: [],
          },
          secondPull: null,
          collisions: [],
          deferred: 0,
          joined: false,
        }
        await runtime.changed(
          id,
          {
            state: 'idle',
            pending: 0,
            lastSyncAt: new Date().toISOString(),
            lastError: null,
            cursor: 1,
            headSeq: 1,
          },
          report
        )
        finish({ count: 1, paths: ['Private/keep.md'] })
        await olderFailure
        expect(ui.activity.value[id]?.refused).toEqual([])
        expect(ui.activity.value[id]?.pending).toBe(0)
        nextRequest = deferred()
        await vi.advanceTimersByTimeAsync(4000)
        await nextRequest.promise
        expect(transport.mock.calls.length).toBeGreaterThan(stopped)
        stopped = transport.mock.calls.length
      }
      await host.close()
      ui = new TokenUi(TokenConnectionRegistry.open(app), secrets, transport, reviews)
      host = new TokenEngines(app as unknown as App, ui, secrets.get, deps)
      host.announce()
      nextRequest = deferred()
      host.start()
      if (revoked) {
        await hostSettled(host)
        expect(transport).toHaveBeenCalledTimes(stopped)
        expect(registry.records()[0].status).toBe('needs-token')
      } else {
        await nextRequest.promise
        await hostSettled(host)
        expect(transport.mock.calls.length).toBeGreaterThan(stopped)
        expect(registry.records()[0].status).not.toBe('needs-token')
      }
      expect(await app.vault.adapter.read('Private/keep.md')).toBe('local retained file')
    } finally {
      await host.close()
      vi.useRealTimers()
    }
  }
)

/** Await startup ownership and failure publication instead of guessing a task duration. */
async function hostSettled(host: TokenEngines): Promise<void> {
  await (Reflect.get(host, 'engines') as { settled(): Promise<void> }).settled()
}

it('joins concurrent retries across the startup barrier', async () => {
  const f = inspectionFixture()
  const start = vi.spyOn(TokenEngineRuntime.prototype, 'start')
  start.mockRejectedValueOnce(Error('Sample startup failure'))
  const gate = deferred<void>()
  start.mockImplementation(() => gate.promise)
  try {
    f.release()
    await f.ui.connect(f.encoded)
    await hostSettled(f.host)
    const [{ id }] = f.registry.records()
    const first = f.ui.retryConnection(id, () => {})
    const second = f.ui.retryConnection(id, () => {})
    const joined = Promise.all([first, second])
    void joined.catch(() => {})
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2))
    gate.resolve()
    await joined
    expect(start).toHaveBeenCalledTimes(2)
    expect(f.ui.runtimes.has(id)).toBe(true)
  } finally {
    gate.resolve()
    await f.host.close()
    start.mockRestore()
  }
})

it('rechecks durable pause intent before binding a starting runtime', async () => {
  const f = inspectionFixture()
  const entered = deferred<void>()
  const release = deferred<void>()
  const start = vi.spyOn(TokenEngineRuntime.prototype, 'start').mockImplementation(async () => {
    entered.resolve()
    await release.promise
  })
  const pause = vi.spyOn(TokenEngineRuntime.prototype, 'pause')
  try {
    f.release()
    await f.ui.connect(f.encoded)
    await entered.promise
    const [{ id }] = f.registry.records()
    f.registry.setPaused(id, true)
    release.resolve()
    await hostSettled(f.host)
    expect(pause).toHaveBeenCalledWith(true)
    expect(f.ui.runtimes.has(id)).toBe(true)
  } finally {
    release.resolve()
    await f.host.close()
    pause.mockRestore()
    start.mockRestore()
  }
})

it('disconnects while native runtime startup is pending without losing ownership', async () => {
  const f = inspectionFixture()
  let entered!: () => void
  const starting = new Promise<void>((resolve) => {
    entered = resolve
  })
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const start = TokenEngineRuntime.prototype.start
  const spy = vi.spyOn(TokenEngineRuntime.prototype, 'start').mockImplementation(async function () {
    entered()
    await gate
    return start.call(this)
  })
  try {
    f.release()
    await f.ui.connect(f.encoded)
    await starting
    const id = f.registry.records()[0].id
    const disconnecting = f.ui.disconnect(id)
    await Promise.resolve()
    release()
    await expect(disconnecting).resolves.toBeUndefined()
    expect(f.registry.records()).toEqual([])
    expect(f.ui.runtimes.size).toBe(0)
    const retained = f.host as unknown as {
      engines: { runtimes: Map<string, unknown> }
      retries: Map<string, unknown>
      live: Map<string, unknown>
      startupCancels: Map<string, unknown>
    }
    expect(retained.engines.runtimes.size).toBe(0)
    expect(retained.retries.size).toBe(0)
    expect(retained.live.size).toBe(0)
    expect(retained.startupCancels.size).toBe(0)
  } finally {
    release()
    await f.host.close()
    spy.mockRestore()
  }
})

it('materializes remote-only files before disconnecting a restarted runtime still starting', async () => {
  const path = 'Media/sample.bin'
  const content = 'sample retained bytes'
  const bytes = new TextEncoder().encode(content)
  const f = inspectionFixture(false, '/', [{ path, content }])
  Object.assign(f.app.workspace, { iterateAllLeaves: () => {} })
  let host = f.host
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let entered!: () => void
  const starting = new Promise<void>((resolve) => {
    entered = resolve
  })
  let startSpy: ReturnType<typeof vi.spyOn> | undefined
  try {
    f.release()
    await f.ui.connect(f.encoded)
    const record = f.registry.records()[0]
    await vi.waitFor(() => expect(f.ui.runtimes.has(record.id)).toBe(true))
    await f.ui.sync(record.id)
    const store = await openTokenLedger(f.factory, f.registry, record, () => {})
    const head = (await store.get(path))!
    expect(head).toBeDefined()
    store.close()
    const verify = {
      file_id: head.fileId,
      version_id: head.versionId,
      path,
      sha: head.sha,
      size: head.size,
      verified: true as const,
    }
    const live = (host as unknown as { live: Map<string, TokenEngineRuntime> }).live
    vi.spyOn(live.get(record.id)!.client, 'verifyExternalFile').mockResolvedValue(verify)
    expect(await host.evict(record.id, path)).toMatchObject({ status: 'complete' })
    expect(await f.app.vault.adapter.exists(path)).toBe(false)
    await host.close()
    startSpy = vi
      .spyOn(TokenEngineRuntime.prototype, 'start')
      .mockImplementation(async function () {
        vi.spyOn(this.client, 'verifyExternalFile').mockResolvedValue(verify)
        vi.spyOn(this.client, 'openVersion').mockResolvedValue({
          size: bytes.length,
          read: async (offset, length) => bytes.slice(offset, offset + length),
          assertUnchanged: async () => {},
          close: async () => {},
        })
        entered()
        await gate
      })
    host = f.makeHost()
    host.start()
    await starting
    expect(f.ui.runtimes.has(record.id)).toBe(false)
    await expect(f.ui.disconnect(record.id)).resolves.toBeUndefined()
    expect(await f.app.vault.adapter.read(path)).toBe(content)
    expect(f.registry.records()).toEqual([])
    expect(f.ui.runtimes.size).toBe(0)
    const retained = host as unknown as {
      engines: { runtimes: Map<string, unknown> }
      offloadPorts: Map<string, unknown>
    }
    expect(retained.engines.runtimes.size).toBe(0)
    expect(retained.offloadPorts.size).toBe(0)
  } finally {
    release()
    await host.close()
    startSpy?.mockRestore()
  }
})

it('binds saved token rows to independent native production runtimes and drains disconnect', async () => {
  const app = buildFakeVault([]),
    registry = TokenConnectionRegistry.open(app),
    keys = new Map<string, string>(),
    metadata = new MemoryStateStore()
  const secrets = {
    get: (ref: string) => keys.get(ref) ?? null,
    set: (ref: string, key: string) => {
      keys.set(ref, key)
    },
    remove: (ref: string) => {
      keys.delete(ref)
    },
  }
  const scope = { kind: 'folder' as const, id: 'sample-root', path: '/' }
  const transport: typeof fetch = async (input) => {
    const url = new URL(String(input))
    if (url.pathname === '/v2/connection')
      return Response.json({
        protocol: 2,
        token_id: 'sample-token',
        space_id: 'sample-space',
        scope,
        status: 'active',
        limits: { max_file_bytes: 1000000, quota_bytes: null },
      })
    if (url.pathname === '/v2/manifest' || url.pathname === '/v2/changes')
      return Response.json({ items: [], cursor: 1, next: null })
    throw new Error('Unexpected route: ' + url.pathname)
  }
  const reviews = {
    executables: new ExecutableReview(metadata),
    attachments: new AttachmentConsent(metadata),
    close: () => {},
  }
  const ui = new TokenUi(registry, secrets, transport, reviews)
  const host = new TokenEngines(app as unknown as App, ui, secrets.get, {
    fetch: transport,
    indexedDB: new IDBFactory(),
    WebSocket: class {
      constructor() {
        throw new Error('No test socket')
      }
    } as unknown as typeof WebSocket,
  })
  try {
    await ui.connect(
      encodeAccessToken({ v: 1, address: 'https://first.example', key: 'a'.repeat(43), scope })
    )
    await ui.connect(
      encodeAccessToken({ v: 1, address: 'https://second.example', key: 'b'.repeat(43), scope })
    )
    await vi.waitFor(() => expect(ui.runtimes.size).toBe(2))
    const [first, second] = registry.records()
    await Promise.all([ui.sync(first.id), ui.sync(second.id)])
    expect(ui.activity.value[first.id].lastSync).toBeGreaterThan(0)
    await ui.pause(first.id, true)
    expect(registry.records().find((one) => one.id === second.id)?.paused).toBe(false)
    await ui.disconnect(first.id)
    expect(ui.runtimes.has(first.id)).toBe(false)
    expect(keys.size).toBe(1)
    // Count the host's retained owners, not just the visible connection rows.
    const retained = host as unknown as {
      engines: { runtimes: Map<string, unknown> }
      retries: Map<string, unknown>
      activityEpoch: Map<string, unknown>
      activityReports: Map<string, unknown>
    }
    for (let cycle = 0; cycle < 6; cycle++) {
      await ui.connect(
        encodeAccessToken({
          v: 1,
          address: `https://cycle${cycle}.example`,
          key: 'c'.repeat(43),
          scope,
        })
      )
      const added = registry.records().find((one) => one.id !== second.id)!
      await vi.waitFor(() => expect(ui.runtimes.has(added.id)).toBe(true))
      await ui.disconnect(added.id)
    }
    expect(retained.engines.runtimes.size).toBe(1)
    expect(retained.retries.size).toBe(1)
    const ports = TokenSettingsPort as unknown as {
      instances: WeakMap<TokenUi, Map<string, unknown>>
    }
    expect(ports.instances.get(ui)?.size).toBe(1)
    expect(retained.activityEpoch.size).toBeLessThanOrEqual(1)
    expect(retained.activityReports.size).toBeLessThanOrEqual(1)
    expect(Object.keys(ui.activity.value)).toEqual([second.id])
    await ui.sync(second.id)
    expect(registry.records().map((one) => one.id)).toEqual([second.id])
  } finally {
    await host.close()
  }
})

it('stops a server rename without discovering its private local namesake and permits disconnect', async () => {
  const { app, registry, ui, host, transport, probe, release, encoded, scope } = inspectionFixture(
    false,
    'Notes'
  )
  const list = vi.spyOn(app.vault.adapter, 'list')
  try {
    release()
    await ui.connect(encoded)
    const id = registry.records()[0].id
    await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
    await ui.sync(id)
    await app.vault.create('Private/secret.md', 'private bytes')
    scope.path = 'Private'
    list.mockClear()
    probe.mockClear()
    transport.mockClear()
    await expect(ui.sync(id)).rejects.toThrow(/renamed on the server/)
    expect(registry.records()[0].localRoot).toBe('Notes')
    expect(
      list.mock.calls.some(([path]) => path === 'Private' || path.startsWith('Private/'))
    ).toBe(false)
    expect(probe.mock.calls.some(([path]) => path.startsWith('Private/'))).toBe(false)
    expect(
      transport.mock.calls.some(([url]) => new URL(String(url)).pathname === '/v2/commit')
    ).toBe(false)
    expect(ui.activity.value[id].error).toContain('Notes → Private')
    await ui.disconnect(id)
    expect(registry.records()).toEqual([])
    expect(await app.vault.adapter.read('Private/secret.md')).toBe('private bytes')
  } finally {
    release()
    list.mockRestore()
    probe.mockRestore()
    await host.close()
  }
})

it('confines full folder startup, recovery and first exchange before any adapter access', async () => {
  const { app, ui, host, registry, encoded, release, probe, transport } = inspectionFixture(
    false,
    'Notes',
    [{ path: 'Notes/excluded.txt', content: 'excluded bytes' }]
  )
  const bytes = new TextEncoder().encode('downloaded bytes')
  const item = {
    file_id: 'remote-file',
    version_id: 'remote-version',
    path: 'Notes/remote.md',
    kind: 'note',
    mtime: 1000,
    size: bytes.length,
    sha: await sha256(bytes),
  }
  const send = transport.getMockImplementation()!
  transport.mockImplementation(async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname === '/v2/manifest')
      return Response.json({ items: [item], cursor: 1, next: null })
    if (url.pathname.endsWith('/content')) {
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
    return send(input, init)
  })
  await app.vault.create('Private/secret.md', 'private uncached bytes')
  await app.vault.adapter.write('.abele-sync-ignore', 'Notes/excluded.txt\n')
  const calls: string[] = []
  for (const method of [
    'list',
    'stat',
    'read',
    'readBinary',
    'exists',
    'write',
    'writeBinary',
    'appendBinary',
    'mkdir',
    'remove',
    'rmdir',
    'rename',
  ] as const) {
    if (typeof app.vault.adapter[method] !== 'function') continue
    const port = app.vault.adapter[method]
    const original = (vi.isMockFunction(port) ? port.getMockImplementation()! : port).bind(
      app.vault.adapter
    )
    vi.spyOn(app.vault.adapter, method).mockImplementation(
      async (path: string, ...args: never[]) => {
        calls.push(path)
        if (method === 'rename') calls.push(String(args[0]))
        return original(path, ...args)
      }
    )
  }
  try {
    release()
    await ui.connect(encoded)
    const id = registry.records()[0].id
    await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
    await ui.sync(id)
    const published = transport.mock.calls
      .filter(([url]) => new URL(String(url)).pathname === '/v2/commit')
      .flatMap(([, init]) => JSON.parse(String(init?.body)).ops as Array<{ path: string }>)
    expect(published.map((op) => op.path)).toContain('Notes/slow.txt')
    expect(published.map((op) => op.path)).not.toContain('Notes/excluded.txt')
    expect(published.map((op) => op.path)).not.toContain('.abele-sync-ignore')
    expect(probe.mock.calls.some(([path]) => path === '.abele-sync-ignore')).toBe(true)
    expect(
      calls.filter(
        (path) =>
          path !== 'Notes' &&
          path !== '.abele-sync-ignore' &&
          !path.startsWith('Notes/') &&
          !path.startsWith('.abele-sync/connections/' + id + '/') &&
          path !== '.abele-sync/connections/' + id &&
          !['.abele-sync', '.abele-sync/connections'].includes(path)
      )
    ).toEqual([])
    expect(calls.some((path) => path.startsWith('Private'))).toBe(false)
    expect(await app.vault.adapter.read('Notes/remote.md')).toBe('downloaded bytes')
  } finally {
    release()
    await host.close()
    probe.mockRestore()
    vi.restoreAllMocks()
  }
})

it.each(['owned', 'legacy'])(
  'restarts after an interrupted %s private placement download without treating it as a foreign folder',
  async (kind) => {
    const { app, ui, host, registry, encoded, release, probe, makeHost } = inspectionFixture(
      false,
      'Notes'
    )
    let restarted: TokenEngines | undefined
    try {
      release()
      await ui.connect(encoded)
      const id = registry.records()[0].id
      await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
      await ui.sync(id)
      const fs = Reflect.get(Reflect.get(host, 'live').get(id), 'options').fs
      const stages = Reflect.get(fs, Symbol.for('abele.sync.private-placement-stages-v1'))
      const pending =
        kind === 'owned'
          ? await stages.beginAtomicWrite('.abele-sync/placement-inbox/aaaaaaaa-bbbb', 0, null)
          : await new ObsidianFileSystem(app as never).beginAtomicWrite(
              '.abele-sync/placement-inbox/aaaaaaaa-bbbb',
              0,
              null
            )
      await pending.append(0, new Uint8Array([1, 2]))
      expect(new WriteJournal(app).entries().some((entry) => entry.temp === pending.id)).toBe(true)
      await host.close()
      restarted = makeHost()
      restarted.start()
      await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
      await ui.sync(id)
      expect(registry.records()[0].status).not.toBe('error')
      expect(new WriteJournal(app).entries().some((entry) => entry.temp === pending.id)).toBe(
        kind === 'legacy'
      )
    } finally {
      release()
      await restarted?.close()
      await host.close()
      probe.mockRestore()
    }
  }
)

it.each(['before-create', 'after-remove', 'other-connection'])(
  'starts a folder connection after interrupted private work: %s',
  async (gap) => {
    const { app, ui, host, registry, encoded, release, probe, makeHost } = inspectionFixture(
      false,
      'Notes'
    )
    let restarted: TokenEngines | undefined
    let restore: (() => void) | undefined
    try {
      release()
      await ui.connect(encoded)
      const id = registry.records()[0].id
      await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
      await ui.sync(id)
      const { connectionAdapter } = await import('@/sync/connectionScope')
      const { connectionPrivateRoot } = await import('@/sync/connectionPaths')
      const { privatePlacementStages } = await import('@/sync/privatePlacementStages')
      const owner = gap === 'other-connection' ? 'another-connection' : id
      const root = connectionPrivateRoot(owner)
      const fs = new ObsidianFileSystem(app as unknown as App, {
        adapter: connectionAdapter(
          app.vault.adapter,
          gap === 'other-connection' ? 'Private' : 'Notes',
          root
        ),
        connectionId: owner,
        fileScope: gap === 'other-connection' ? 'Private' : 'Notes',
      })
      const stages = privatePlacementStages(fs, root)
      const path = '.abele-sync/placement-inbox/aaaaaaaa-bbbb'
      let temp: string
      if (gap === 'before-create') {
        const create = vi
          .spyOn(Reflect.get(fs, 'io'), 'create')
          .mockRejectedValueOnce(new Error('simulated termination'))
        restore = () => create.mockRestore()
        await expect(stages.beginAtomicWrite(path, 0, null)).rejects.toThrow(
          'simulated termination'
        )
        temp = new WriteJournal(app)
          .entries()
          .find((entry) => entry.target === root + '/placement-inbox/aaaaaaaa-bbbb')!.temp!
      } else {
        const stage = await stages.beginAtomicWrite(path, 0, null)
        temp = stage.id
        await stage.append(0, new Uint8Array([1, 2]))
        if (gap === 'after-remove') {
          const original = app.saveLocalStorage.bind(app)
          app.saveLocalStorage = (key, value) => {
            if (key === JOURNAL_KEY) throw new Error('simulated termination')
            original(key, value)
          }
          restore = () => {
            app.saveLocalStorage = original
          }
          await expect(stage.discard()).rejects.toThrow('cannot save the write journal')
        }
      }
      restore?.()
      restore = undefined
      expect(new WriteJournal(app).entries().some((entry) => entry.temp === temp)).toBe(true)
      await host.close()
      const stat = vi.spyOn(app.vault.adapter, 'stat')
      restarted = makeHost()
      restarted.start()
      await vi.waitFor(() =>
        expect(ui.runtimes.has(id) || registry.records()[0].status === 'error').toBe(true)
      )
      expect(ui.activity.value[id]?.error).toBeUndefined()
      expect(ui.runtimes.has(id)).toBe(true)
      await ui.sync(id)
      expect(new WriteJournal(app).entries().some((entry) => entry.temp === temp)).toBe(
        gap === 'other-connection'
      )
      if (gap === 'other-connection')
        expect(stat.mock.calls.some(([path]) => path.startsWith(root))).toBe(false)
      stat.mockRestore()
    } finally {
      restore?.()
      release()
      await restarted?.close()
      await host.close()
      probe.mockRestore()
    }
  }
)
it('starts an unchanged legacy folder connection with saved state and pins its current local root', async () => {
  const f = inspectionFixture(false, 'Notes')
  let restarted: TokenEngines | undefined
  try {
    f.release()
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await vi.waitFor(() => expect(f.ui.runtimes.has(id)).toBe(true))
    await f.ui.sync(id)
    const before = f.registry.records()[0]
    await f.host.close()
    const doc = f.app.loadLocalStorage(TOKEN_REGISTRY_KEY) as {
      records: { localRoot?: string }[]
    }
    delete doc.records[0].localRoot
    f.app.saveLocalStorage(TOKEN_REGISTRY_KEY, doc)
    const registry = TokenConnectionRegistry.open(f.app),
      ui = new TokenUi(registry, f.secrets, f.transport, f.ui.reviews)
    restarted = new TokenEngines(f.app as unknown as App, ui, f.secrets.get, {
      fetch: f.transport,
      indexedDB: f.factory,
      WebSocket: class {
        constructor() {
          throw new Error('No test socket')
        }
      } as unknown as typeof WebSocket,
    })
    restarted.start()
    await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
    await ui.sync(id)
    expect(registry.records()[0]).toMatchObject({
      localRoot: 'Notes',
      ledgerId: before.ledgerId,
      scope: before.scope,
    })
    expect(registry.records()[0].rootIssue).toBeUndefined()
    expect(await f.app.vault.adapter.read('Notes/slow.txt')).toBe('ordinary note')
    f.transport.mockClear()
    await f.app.vault.adapter.write('Notes/slow.txt', 'edited after upgrade')
    await ui.sync(id)
    const ops = f.transport.mock.calls
      .filter(([url]) => new URL(String(url)).pathname === '/v2/commit')
      .flatMap(([, init]) => JSON.parse(String(init?.body)).ops)
    expect(ops).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ op: 'modify', file_id: expect.any(String) }),
      ])
    )
    expect(ops.some((op) => op.op === 'delete' || op.op === 'delete_directory')).toBe(false)
  } finally {
    f.release()
    await restarted?.close()
    await f.host.close()
    f.probe.mockRestore()
  }
})

it.each([false, true])(
  'explicitly follows a moved root with preserved copies without granting the old root access (native archive=%s)',
  async (nativeArchive) => {
    const { app, registry, ui, host, transport, release, encoded, makeHost } = inspectionFixture(
      false,
      'Notes'
    )
    try {
      release()
      await ui.connect(encoded)
      const id = registry.records()[0].id
      await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
      await ui.sync(id)
      const localBackup = connectionPrivateRoot(id) + '/recovery/sample.old'
      const backup = nativeArchive ? '/sample-vault/' + localBackup : localBackup
      if (nativeArchive)
        Object.assign(app.vault.adapter, { getFullPath: (path: string) => '/sample-vault/' + path })
      await app.vault.adapter.mkdir(connectionPrivateRoot(id) + '/recovery')
      await app.vault.adapter.write(localBackup, 'preserved sample')
      const foreign = {
        owner: 'other-connection',
        target: 'Private/other.md',
        backup: 'Private/other.old',
      }
      app.saveLocalStorage(RECOVERED_WRITES_KEY, [
        foreign,
        { owner: id, target: 'Notes/slow.txt', backup },
      ])
      await app.vault.rename(app.vault.getAbstractFileByPath('Notes')!, 'Moved')
      transport.mockClear()
      await expect(ui.sync(id)).rejects.toMatchObject({ code: 'scope_unavailable' })
      expect(transport).not.toHaveBeenCalled()
      await ui.runtimes.get(id)!.followRoot!()
      await ui.sync(id)
      expect(registry.records()[0].status).toBe('idle')
      expect(registry.records()[0].rootIssue).toBeUndefined()
      expect(await app.vault.adapter.read(localBackup)).toBe('preserved sample')
      expect(app.loadLocalStorage(RECOVERED_WRITES_KEY)).toContainEqual(foreign)
      expect(await app.vault.adapter.read('Moved/slow.txt')).toBe('ordinary note')
      expect(app.loadLocalStorage(RECOVERED_WRITES_KEY)).toContainEqual({
        owner: id,
        target: 'Moved/slow.txt',
        backup,
      })
      await host.close()
      const reopened = makeHost()
      try {
        reopened.start()
        // Enrollment intentionally remains blocked while retained recovery is unresolved.
        await vi.waitFor(() => expect(registry.records()[0].status).toBe('error'))
        expect(ui.runtimes.has(id)).toBe(false)
        expect(ui.activity.value[id].error).toContain('retained-byte recovery')
        expect(app.loadLocalStorage(RECOVERED_WRITES_KEY)).toContainEqual({
          owner: id,
          target: 'Moved/slow.txt',
          backup,
        })
        expect(await app.vault.adapter.read(localBackup)).toBe('preserved sample')
      } finally {
        await reopened.close()
      }
    } finally {
      release()
      await host.close()
    }
  }
)

it.each(['unfinished', 'foreign-backup'])(
  'keeps Follow stopped with %s recovery evidence',
  async (kind) => {
    const { app, registry, ui, host, transport, release, encoded } = inspectionFixture(
      false,
      'Notes'
    )
    try {
      release()
      await ui.connect(encoded)
      const id = registry.records()[0].id
      await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
      await ui.sync(id)
      const key = kind === 'unfinished' ? JOURNAL_KEY : RECOVERED_WRITES_KEY
      const evidence = [
        {
          owner: id,
          target: 'Notes/slow.txt',
          backup:
            kind === 'unfinished'
              ? connectionPrivateRoot(id) + '/recovery/sample.old'
              : 'Private/sample.old',
        },
      ]
      app.saveLocalStorage(key, evidence)
      await app.vault.rename(app.vault.getAbstractFileByPath('Notes')!, 'Moved')
      transport.mockClear()
      await expect(ui.runtimes.get(id)!.followRoot!()).rejects.toThrow(/recovery/)
      expect(registry.records()[0].rootIssue).toEqual({ kind: 'moved', path: 'Moved' })
      expect(registry.records()[0].localRoot).toBe('Notes')
      expect(app.loadLocalStorage(key)).toEqual(evidence)
      expect(transport).not.toHaveBeenCalled()
      expect(await app.vault.adapter.read('Moved/slow.txt')).toBe('ordinary note')
    } finally {
      release()
      await host.close()
    }
  }
)

it('explicitly follows a server rename with preserved copies while keeping local placement', async () => {
  const { app, registry, ui, host, release, encoded, scope } = inspectionFixture(false, 'Notes')
  try {
    release()
    await ui.connect(encoded)
    const id = registry.records()[0].id
    await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
    await ui.sync(id)
    const backup = connectionPrivateRoot(id) + '/recovery/sample.old'
    await app.vault.adapter.mkdir(connectionPrivateRoot(id) + '/recovery')
    await app.vault.adapter.write(backup, 'preserved sample')
    const evidence = [{ owner: id, target: 'Notes/slow.txt', backup }]
    app.saveLocalStorage(RECOVERED_WRITES_KEY, evidence)
    scope.path = 'Renamed'
    await expect(ui.sync(id)).rejects.toThrow(/renamed on the server/)
    expect(registry.records()[0].rootIssue?.kind).toBe('server-renamed')
    await ui.runtimes.get(id)!.followServerRoot!()
    await ui.sync(id)
    expect(registry.records()[0]).toMatchObject({
      status: 'idle',
      localRoot: 'Notes',
      serverRoot: 'Renamed',
    })
    expect(registry.records()[0].rootIssue).toBeUndefined()
    expect(app.loadLocalStorage(RECOVERED_WRITES_KEY)).toEqual(evidence)
    expect(await app.vault.adapter.read('Notes/slow.txt')).toBe('ordinary note')
    expect(await app.vault.adapter.read(backup)).toBe('preserved sample')
    expect(await app.vault.adapter.exists('Renamed')).toBe(false)
  } finally {
    release()
    await host.close()
  }
})

it.each(['foreign-owner', 'prefix-sibling', 'traversal'])(
  'keeps local Follow stopped for an unproven native archive: %s',
  async (kind) => {
    const { app, registry, ui, host, transport, release, encoded } = inspectionFixture(
      false,
      'Notes'
    )
    try {
      release()
      await ui.connect(encoded)
      const id = registry.records()[0].id
      await vi.waitFor(() => expect(ui.runtimes.has(id)).toBe(true))
      await ui.sync(id)
      Object.assign(app.vault.adapter, { getFullPath: (path: string) => '/sample-vault/' + path })
      const archive = '/sample-vault/' + connectionPrivateRoot(id) + '/recovery'
      const backup =
        kind === 'foreign-owner'
          ? '/sample-vault/' + connectionPrivateRoot('other') + '/recovery/sample.old'
          : kind === 'prefix-sibling'
            ? archive + '-other/sample.old'
            : archive + '/../../Private/sample.old'
      const evidence = [{ owner: id, target: 'Notes/slow.txt', backup }]
      app.saveLocalStorage(RECOVERED_WRITES_KEY, evidence)
      await app.vault.rename(app.vault.getAbstractFileByPath('Notes')!, 'Moved')
      transport.mockClear()
      await expect(ui.runtimes.get(id)!.followRoot!()).rejects.toThrow()
      expect(registry.records()[0].rootIssue).toEqual({ kind: 'moved', path: 'Moved' })
      expect(registry.records()[0].localRoot).toBe('Notes')
      expect(app.loadLocalStorage(RECOVERED_WRITES_KEY)).toEqual(evidence)
      expect(transport).not.toHaveBeenCalled()
      expect(await app.vault.adapter.read('Moved/slow.txt')).toBe('ordinary note')
    } finally {
      release()
      await host.close()
    }
  }
)

it('shows a structured refusal while the cycle is still uploading', async () => {
  const f = inspectionFixture()
  f.release()
  try {
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    const runtime = Reflect.get(f.host, 'live').get(id)
    const state = Reflect.get(runtime.engine, 'opts').state
    const status = { ...runtime.engine.status, state: 'syncing', pending: 2 }
    vi.spyOn(runtime.engine, 'status', 'get').mockReturnValue(status)
    const row = {
      op: { op: 'create', path: 'Notes/large.bin', size: 12 },
      path: 'Notes/large.bin',
      size: 12,
      limit: 8,
      code: 'too_large',
      message: 'sample limit',
    }
    state[Symbol.for('abele.sync.push-refusal-v1')](row)
    await vi.waitFor(() =>
      expect(f.ui.activity.value[id]?.refused).toEqual([
        { path: row.path, reason: connectionError({ code: 'too_large' }) + ' (12 B / 8 B)' },
      ])
    )
    await Reflect.get(f.host, 'changed').call(f.host, id, status)
    expect(f.ui.activity.value[id]?.refused).toHaveLength(1)
    expect(runtime.pushRefusals.get(row.path)).toEqual(row)
    await state.transaction(async (tx) => {
      expect(typeof tx[Symbol.for('abele.sync.push-refusal-v1')]).toBe('function')
    })
  } finally {
    await f.host.close()
  }
})

it('merges 33k retained offline refusals in linear work on a status update', async () => {
  const f = inspectionFixture()
  f.release()
  try {
    await f.ui.connect(f.encoded)
    const id = f.registry.records()[0].id
    await f.ui.sync(id)
    const runtime = Reflect.get(f.host, 'live').get(id)
    let reads = 0
    const rows = Array.from({ length: 33_000 }, (_, i) => ({
      get path() {
        reads++
        return `Notes/sample-${i}.md`
      },
      reason: 'Sample connection unavailable',
      waiting: true,
    }))
    vi.spyOn(runtime, 'pushRefusalRows').mockImplementation(function* () {
      for (const row of rows)
        yield {
          get path() {
            return row.path
          },
          code: 'offline',
        }
    })
    f.ui.publish(id, { refused: rows })
    reads = 0
    const some = Array.prototype.some
    const comparisons = vi
      .spyOn(Array.prototype, 'some')
      .mockImplementation(function (predicate, context) {
        return some.call(this, (value, index, array) => {
          if (array.length >= 33_000 && ++reads > 33_000 * 8)
            throw new Error('Status merge exceeded the linear comparison budget')
          return predicate.call(context, value, index, array)
        })
      })
    await Reflect.get(f.host, 'changed').call(f.host, id, {
      ...runtime.engine.status,
      state: 'syncing',
      pending: 33_000,
    })
    comparisons.mockRestore()
    expect(f.ui.activity.value[id]?.refused).toHaveLength(33_000)
    expect(reads).toBeLessThanOrEqual(33_000 * 8)
  } finally {
    await f.host.close()
  }
})

it.each(['/', 'Notes'])(
  'reuses the settled foreground proof for %s, but inspects a changed path and an expired proof',
  async (folder) => {
    const f = inspectionFixture(false, folder)
    f.release()
    try {
      await f.ui.connect(f.encoded)
      const id = f.registry.records()[0].id
      await f.ui.sync(id)
      const runtime = Reflect.get(f.host, 'live').get(id)
      const sync = vi.spyOn(runtime.engine, 'sync')
      await f.host.foreground(true)
      expect(sync).not.toHaveBeenCalled()
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
      // A real local revision change must prevent reuse even without a background gap.
      await f.app.vault.modify(
        f.app.vault.getFileByPath('Notes/slow.txt')!,
        'changed ordinary note'
      )
      const entered = deferred()
      const release = deferred()
      const cycle = Reflect.get(runtime.engine, 'cycle')
      const before = cycle.inspectedLocalRevision
      const scan = cycle.scanWork.bind(cycle)
      vi.spyOn(cycle, 'scanWork').mockImplementation(async (...args) => {
        if (cycle.inspectedLocalRevision !== before) {
          entered.resolve()
          await release.promise
        }
        return scan(...args)
      })
      f.app.emit('vault', 'modify', f.app.vault.getFileByPath('Notes/slow.txt')!)
      const foreground = f.host.foreground(true)
      try {
        await Promise.race([
          entered.promise,
          foreground.then(() => {
            throw new Error('Foreground sync never captured the changed inventory')
          }),
        ])
        await vi.advanceTimersByTimeAsync(1000)
      } finally {
        release.resolve()
        await foreground
      }
      expect(sync.mock.calls.map(([reason]: [string?]) => reason ?? 'foreground')).toEqual([
        'foreground',
      ])
      expect(Reflect.get(f.host, 'live').get(id)).toBe(runtime)
      expect(f.ui.activity.value[id]?.error).toBeUndefined()
      expect(sync).toHaveBeenCalledOnce()
      sync.mockClear()
      vi.setSystemTime(Date.now() + 300001)
      await f.host.foreground(true)
      expect(sync).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
      await f.host.close()
    }
  }
)

it.each(['/', 'Notes'])(
  'keeps startup watcher coverage on the initial visible event for %s, but retires it after a background gap',
  async (folder) => {
    const f = inspectionFixture(false, folder)
    f.release()
    try {
      await f.ui.connect(f.encoded)
      const id = f.registry.records()[0].id
      await f.ui.sync(id)
      const runtime = Reflect.get(f.host, 'live').get(id)
      const fs = Reflect.get(runtime, 'options').fs
      const epoch = () => Reflect.get(fs, Symbol.for('abele.sync.watch-epoch-v1')).call(fs)
      const before = epoch()
      expect(before).toBeDefined()
      await f.host.foreground(true)
      expect(epoch()).toBe(before)
      await f.host.foreground(false)
      await f.host.foreground(true)
      expect(epoch()).not.toBe(before)
    } finally {
      await f.host.close()
    }
  }
)

it.each(['/', 'Notes'])(
  'requests a real ordinary inspection after a coverage gap for %s without resuming paused connections',
  async (folder) => {
    const f = inspectionFixture(false, folder)
    f.release()
    try {
      await f.ui.connect(f.encoded)
      const id = f.registry.records()[0].id
      await f.ui.sync(id)
      const runtime = Reflect.get(f.host, 'live').get(id)
      const inspect = vi.spyOn(runtime, 'inspect')
      const fs = Reflect.get(runtime, 'options').fs
      const revision = () =>
        Reflect.get(fs, Symbol.for('abele.sync.local-scan-revision-v1')).call(fs)
      const before = revision()
      const list = vi.spyOn(ObsidianFileSystem.prototype, 'list')
      await f.host.foreground(false)
      await f.host.foreground(true)
      expect(inspect).toHaveBeenCalledOnce()
      expect(revision()).not.toBe(before)
      expect(list).toHaveBeenCalled()
      expect(f.ui.activity.value[id]?.error).toBeUndefined()
      const inspections = list.mock.calls.length
      await f.ui.pause(id, true)
      await f.host.foreground(true)
      expect(inspect).toHaveBeenCalledOnce()
      expect(list).toHaveBeenCalledTimes(inspections)
    } finally {
      await f.host.close()
    }
  }
)

it('starts runtime shutdown before waiting for an initial exchange to drain', async () => {
  const f = inspectionFixture()
  f.release()
  const started = deferred<void>(),
    stopped = deferred<void>()
  const realClose = TokenEngineRuntime.prototype.close
  vi.spyOn(TokenEngineRuntime.prototype, 'start').mockImplementation(async () => {
    started.resolve()
    await stopped.promise
  })
  const close = vi
    .spyOn(TokenEngineRuntime.prototype, 'close')
    .mockImplementation(async function () {
      stopped.resolve()
      await realClose.call(this)
    })
  let shutdown: Promise<void> | undefined
  const connecting = f.ui.connect(f.encoded).catch(() => {})
  try {
    await started.promise
    shutdown = f.host.close(false)
    for (let i = 0; i < 20; i++) await Promise.resolve()
    expect(close).toHaveBeenCalled()
  } finally {
    stopped.resolve()
    await connecting
    await shutdown
    await f.host.close(false)
  }
})
