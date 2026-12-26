import { expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import type { Plugin } from 'obsidian'
import {
  resetSyncTokenState,
  captureSyncTokenOwnership,
} from '../../src/testing/resetSyncTokenState'
import { TokenConnectionRegistry, TOKEN_REGISTRY_KEY } from '../../src/sync/tokenConnectionRegistry'
import { IndexedDbStateStore } from '../../src/sync/IndexedDbStateStore'
import { openDeviceReviews } from '../../src/sync/openDeviceReviews'
import { TokenUi } from '../../src/sync/tokenUi'
import { sha256, captureRemoval } from '@abele/sync-sdk/core'
import { EXTERNAL_ACTIVATION_KEY } from '@/sync/external/recovery'
import { tokenExternalBinding } from '@/sync/tokenExternalBinding'
import { buildFakeVault } from '../helpers/fakeVault'
import { projectionEvidence } from '@/sync/external/pluginSafety'
import { EXTERNAL_STATE_KEY } from '@/sync/external/state'
import { tokenOffloadsOf } from '@/sync/tokenOffloadCoordinator'
import { pathCoordinatorOf } from '@/sync/pathCoordinator'
import { HostSyncStorage, inheritHostStorage, hostStorageOf } from '@/sync/hostSyncStorage'
import { SETS_KEY } from '@/sync/connectionSets'
import { WriteJournal } from '@/sync/writeJournal'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { connectionJournalApp } from '@/sync/connectionScope'
vi.mock('../../src/sync/tokenEngines', () => ({
  TokenEngines: class {
    constructor(
      app: unknown,
      ui: unknown,
      key: unknown,
      deps: unknown,
      scriptsFolder: unknown,
      ownSettings: unknown
    ) {
      Object.assign(this, { app, ui, key, deps, scriptsFolder, ownSettings })
    }
    start() {}
    cancelStartup() {}
    async close() {}
  },
}))

const cases = [false, true, 'unresolved'] as const
it('refuses to clear offload state while a provider still owns it', () => {
  const vault = {}
  const manager = tokenOffloadsOf(vault, pathCoordinatorOf(vault))
  manager.remember('sample', [{ path: 'Media/sample.pdf', size: 1, mtime: 1 }], [])
  const close = manager.register('sample', {} as never)
  expect(() => manager.clearDrainedState()).toThrow('must be drained')
  expect(manager.files()).toHaveLength(1)
  close()
  manager.clearDrainedState()
  expect(manager.files()).toEqual([])
})

const resetCases = [
  ...cases.flatMap((retry) => [false, true].map((durable) => ({ retry, durable, orphan: false }))),
  { retry: false, durable: true, orphan: true },
  { retry: false, durable: true, orphan: false, retained: true },
  { retry: false, durable: true, orphan: false, retained: 'missing' },
  { retry: false, durable: true, orphan: false, cleanup: true },
  { retry: false, durable: true, orphan: false, cleanup: 'interrupted-install' },
  { retry: false, durable: true, orphan: false, cleanup: 'blocked' },
  { retry: false, durable: true, orphan: false, cleanup: 'decision' },
  { retry: false, durable: true, orphan: false, cleanup: 'captured-decision' },
  { retry: false, durable: true, orphan: false, cleanup: 'retired-capture-owner' },
]
it.each(resetCases)(
  'owned reset ($retry/$durable/$orphan/$retained/$cleanup)',
  async ({ retry, durable, orphan, retained, cleanup }) => {
    const factory = new IDBFactory()
    const descriptor = Object.getOwnPropertyDescriptor(window, 'indexedDB')
    Object.defineProperty(window, 'indexedDB', { configurable: true, value: factory })
    const local = new Map<string, unknown>([['other-plugin', { keep: true }]])
    const keys = new Map<string, string>([['unrelated-key', 'keep']])
    const storage = {
      loadLocalStorage: (key: string) => local.get(key) ?? null,
      saveLocalStorage: (key: string, value: unknown) => {
        local.set(key, structuredClone(value))
      },
    }
    let host = durable ? await HostSyncStorage.open(factory, 'sample-reset', storage) : undefined
    const registry = TokenConnectionRegistry.open(storage)
    const secrets = {
      get: (id: string) => keys.get(id) ?? null,
      set: (id: string, value: string) => {
        keys.set(id, value)
      },
      remove: (id: string) => {
        keys.delete(id)
      },
    }
    const id = registry.add()
    const scope = { kind: 'folder' as const, id: 'root', path: '/' }
    registry.attach(
      id,
      { v: 1, address: 'https://sync.example', key: 'a'.repeat(43), scope },
      { protocol: 2, token_id: 'token', space_id: 'space', status: 'active', scope },
      secrets
    )
    const record = registry.records()[0]
    await registry.flush()
    // Model a migrated installation whose compatibility copy still contains a connection.
    if (durable)
      storage.saveLocalStorage(TOKEN_REGISTRY_KEY, host!.loadLocalStorage(TOKEN_REGISTRY_KEY))
    hostStorageOf(storage).saveLocalStorage(EXTERNAL_ACTIVATION_KEY, {
      schema: 1,
      ledgers: [
        {
          ledgerId: record.ledgerId,
          databaseName: record.ledgerId,
          databaseIdentity: record.ledgerId,
          binding: await tokenExternalBinding(record, keys.get(record.secretReference)!),
          phase: 'active',
        },
      ],
    })
    await host?.flush()
    const reviewId = crypto.randomUUID()
    local.set('abele-sync-device-review-id-v1', reviewId)
    const reviews = await openDeviceReviews(factory, reviewId)
    const ui = new TokenUi(registry, secrets, vi.fn(), reviews)
    registry.localStorage.saveLocalStorage(SETS_KEY, {
      version: 1,
      connections: [{ id, label: 'Sample share', items: [] }],
    })
    await registry.flush()
    const ledger = await IndexedDbStateStore.open(factory, record.ledgerId)
    const staging = '.obsidian/plugins/abele/sync-staging/.abele-external-sample-reset.incoming'
    const markerBytes = new TextEncoder().encode('{"format":"abele.external"}')
    await ledger.setMeta(
      EXTERNAL_STATE_KEY,
      JSON.stringify({
        schema: 1,
        revision: 1,
        ledgerId: record.ledgerId,
        binding: await tokenExternalBinding(record, keys.get(record.secretReference)!),
        files: [],
        operations: [
          {
            schema: 1,
            operationId: 'sample-reset',
            kind: 'disconnect-preparation',
            phase: retry === 'unresolved' ? 'disconnect-preparing' : 'complete',
            revision: 0,
            connectionGeneration: 1,
            expected: null,
            sourcePath: null,
            targetPath: null,
            previousRepresentation: null,
            localBase: null,
            desiredRepresentation: 'hydrated',
            projectionDigest: null,
            unresolvedOutcome: null,
            cleanupReason: null,
            ownedArtifacts: [
              {
                operationId: 'sample-reset',
                path: staging,
                role: 'projection',
                sha: await sha256(markerBytes),
                size: markerBytes.length,
              },
              {
                operationId: 'sample-reset',
                path: 'Notes/retained.bin',
                role: 'incoming',
                sha: await sha256(new TextEncoder().encode('keep retained')),
                size: 13,
              },
            ],
          },
        ],
      })
    )
    const copyName =
      'abele-local-edit-copies-' +
      id +
      '-' +
      (await sha256(
        new TextEncoder().encode(
          JSON.stringify([record.address, record.spaceId, record.tokenId, record.ledgerId])
        )
      ))
    const snapshots = await IndexedDbStateStore.open(factory, copyName)
    const reviewData = await IndexedDbStateStore.open(factory, 'abele-sync-reviews-' + reviewId)
    await reviewData.setMeta('token-attachment-consent-v1', 'stored accepted and denied decisions')
    await reviewData.setMeta('token-executable-review-v1', 'stored immutable pending bytes')
    if (
      retained === 'missing' ||
      cleanup === 'blocked' ||
      cleanup === 'decision' ||
      cleanup === 'captured-decision' ||
      cleanup === 'retired-capture-owner' ||
      retry === true
    ) {
      // A refused reset reopens these documents; model valid persisted review state.
      await reviewData.setMeta(
        'token-executable-review-v1',
        JSON.stringify({ version: 1, candidates: [] })
      )
      await reviewData.setMeta(
        'token-attachment-consent-v1',
        JSON.stringify({
          version: 1,
          sources: [],
          notes: [],
          received: [],
          decisions: [],
          questions: [],
        })
      )
    }
    reviewData.close()
    const unrelated = await IndexedDbStateStore.open(factory, 'another-vault-ledger')
    await unrelated.setMeta('keep', 'yes')
    const registered: (() => void)[] = []
    const fake = buildFakeVault([
      { path: 'note.md', content: 'keep' },
      { path: 'Notes/retained.bin', content: 'keep retained' },
      {
        path: staging,
        content:
          retry === 'unresolved'
            ? 'sample unique late edit'
            : new TextDecoder().decode(markerBytes),
      },
      {
        path: '.obsidian/plugins/abele/sync-staging/orphan.incoming',
        content: new TextDecoder().decode(markerBytes),
      },
      { path: '.obsidian/plugins/abele/sync-staging/unowned.bin', content: 'sample orphan bytes' },
    ])
    const vault = {
      ...fake.vault,
      getName: () => 'leased-pool',
      configDir: '.obsidian',
      notes: new Map([['note.md', 'keep']]),
    }
    let startupActive = true
    registry.setStatus(id, 'joining')
    ui.publish(id, { inspection: { completed: 0, total: 12000 } })
    const cancelStartup = vi.fn(() => {
      startupActive = false
    })
    const close = vi.fn(async () => {
      expect(startupActive).toBe(false)
      expect(registry.records()).toHaveLength(1)
      if (cleanup === 'retired-capture-owner') {
        registry.beginForget(id)
        await registry.finishForgottenDurably(secrets, id)
      }
      ledger.close()
      snapshots.close()
    })
    const plugin = {
      app: inheritHostStorage({ ...storage, vault }, storage),
      register: (callback: () => void) => registered.push(callback),
      tokenEngines: {
        ui,
        close,
        cancelStartup,
        scriptsFolder: 'Scripts',
        key: secrets.get,
        deps: {},
      },
    } as unknown as Plugin
    const oldHost = Reflect.get(plugin, 'tokenEngines')
    if (cleanup === 'interrupted-install') {
      const scoped = connectionJournalApp(plugin.app, id)
      const journal = new WriteJournal(scoped, undefined, id)
      const temp = '.obsidian/plugins/abele/sync-staging/.abele-receipt-sample-interrupted.tmp'
      await vault.adapter.writeBinary(
        temp,
        new TextEncoder().encode('unpublished incoming bytes').buffer
      )
      await journal.persist(() =>
        journal.add({
          target: 'Notes/incoming.md',
          temp,
          conditionalReceipt: 'sample-interrupted',
          replacementSha: 'a'.repeat(64),
        })
      )
      await ledger.setMeta(
        'pull-write:sample-file',
        JSON.stringify({ receiptId: 'sample-interrupted' })
      )
    } else if (cleanup === 'captured-decision') {
      const files = new ObsidianFileSystem(plugin.app, { journalOwner: record.id })
      const have = await files.fingerprint('Notes/retained.bin')
      const base = {
        path: 'Notes/retained.bin',
        wirePath: 'Notes/retained.bin',
        fileId: 'sample-removal-file',
        versionId: 'sample-removal-version',
        sha: have.sha,
        size: have.size,
        mtime: have.mtime,
      }
      await ledger.put(base)
      expect(await captureRemoval(files, ledger, base, async () => true)).toBe(true)
      expect(await vault.adapter.exists('Notes/retained.bin')).toBe(false)
    } else if (cleanup === 'decision') {
      const decision = '11111111-1111-4111-8111-111111111111'
      await ledger.setMeta(
        'removal-decision:' + decision,
        JSON.stringify({
          id: decision,
          base: { path: 'Notes/sample.md', fileId: 'sample-file' },
          committed: false,
        })
      )
      await ledger.setMeta('removal-source:sample-file', decision)
    } else if (cleanup === 'retired-capture-owner') {
      await ledger.setMeta('removal-capture-owner', crypto.randomUUID())
    } else if (cleanup) {
      // Publication committed before shutdown, but its private stage retirement
      // did not. Reset must finish this owner before attempting ledger deletion.
      const files = new ObsidianFileSystem(connectionJournalApp(plugin.app, id), {
        connectionId: id,
        journalOwner: id,
      })
      const stage = await files.beginAtomicWrite('note.md', 1, null)
      await stage.append(0, new TextEncoder().encode('keep'))
      const sha = await sha256(new TextEncoder().encode('keep'))
      await stage.seal({ size: 4, sha })
      const pending = {
        fileId: 'sample-file',
        versionId: 'sample-version',
        wirePath: 'note.md',
        target: 'note.md',
        from: null,
        base: null,
        sha,
        size: 4,
        mtime: 1,
        seq: 1,
        stageId: stage.id,
        retiring: true,
      }
      await ledger.transaction(async (tx) => {
        await tx.put({
          path: pending.target,
          wirePath: pending.wirePath,
          fileId: pending.fileId,
          versionId: pending.versionId,
          sha: pending.sha,
          size: pending.size,
          mtime: pending.mtime,
        })
        await tx.setMeta('pull-cleanup-head', 'pull-cleanup:11111111-1111-4111-8111-111111111111')
        await tx.setMeta(
          'pull-cleanup:11111111-1111-4111-8111-111111111111',
          JSON.stringify({ pending, next: null })
        )
        await tx.setMeta('pull-write:sample-file', JSON.stringify(pending))
      })
      if (cleanup === 'blocked') {
        vi.spyOn(vault.adapter, 'remove').mockImplementation(async () => {
          throw new Error('Sample cleanup cannot finish')
        })
      }
    }
    if (retained) {
      const backup = '.obsidian/plugins/abele/sync-staging/.abele-sync-abcdefgh.old'
      if (retained !== 'missing') await fake.vault.adapter.write(backup, 'sample retained bytes')
      const journal = new WriteJournal(plugin.app)
      await journal.persist(() => journal.preserve({ target: 'note.md', backup }))
    }
    const manager = tokenOffloadsOf(vault, pathCoordinatorOf(vault))
    manager.remember('sample-old', [{ path: 'Media/sample.pdf', size: 1, mtime: 1 }], [])
    try {
      await captureSyncTokenOwnership(plugin, 'leased-pool')
      if (cleanup === 'blocked') {
        await expect(
          resetSyncTokenState(plugin, { vault: 'leased-pool', confirm: 'reset-sync-token-state' })
        ).rejects.toThrow('Sample cleanup cannot finish')
        expect(Reflect.get(plugin, 'tokenEngines')).not.toBe(oldHost)
        expect(registry.records()).toHaveLength(1)
        const retainedLedger = await IndexedDbStateStore.open(factory, record.ledgerId)
        try {
          expect(await retainedLedger.getMeta('pull-cleanup-head')).toBeTruthy()
        } finally {
          retainedLedger.close()
        }
        await expect(ui.refreshReviews()).resolves.toBeUndefined()
        return
      }
      if (retained === 'missing') {
        await expect(
          resetSyncTokenState(plugin, { vault: 'leased-pool', confirm: 'reset-sync-token-state' })
        ).rejects.toThrow('retained recovery bytes are missing')
        expect(Reflect.get(plugin, 'tokenEngines')).not.toBe(oldHost)
        await expect(ui.refreshReviews()).resolves.toBeUndefined()
        expect(registry.records()).toHaveLength(1)
        expect((await factory.databases()).map((one) => one.name)).toContain(record.ledgerId)
        expect((await new WriteJournal(plugin.app).currentRecovered())[0].archived).toBeUndefined()
        return
      }
      if (orphan) {
        const target = hostStorageOf(plugin.app)
        const activation = structuredClone(target.loadLocalStorage(EXTERNAL_ACTIVATION_KEY)) as {
          ledgers: { ledgerId: string; databaseName: string; databaseIdentity: string }[]
        }
        activation.ledgers.push({
          ...activation.ledgers[0],
          ledgerId: 'sample-unowned-ledger',
          databaseName: 'sample-unowned-ledger',
          databaseIdentity: 'sample-missing-identity',
        })
        target.saveLocalStorage(EXTERNAL_ACTIVATION_KEY, activation)
        await host?.flush()
        const failure = await resetSyncTokenState(plugin, {
          vault: 'leased-pool',
          confirm: 'reset-sync-token-state',
        }).catch((error: unknown) => error)
        expect(failure).toMatchObject({
          message: expect.stringContaining('activated ledger is missing or changed'),
          cause: {
            recoveryRecord: {
              kind: 'activation',
              id: 'sample-unowned-ledger',
              path: 'sample-unowned-ledger',
            },
          },
        })
        expect((failure as Error).message).toContain('database: sample-unowned-ledger')
        expect(target.loadLocalStorage(EXTERNAL_ACTIVATION_KEY)).toMatchObject({
          ledgers: [{ databaseName: 'sample-unowned-ledger' }],
        })
        expect(local.get('abele-sync-test-pool-ledgers-v1')).toContain(record.ledgerId)
        // A refused reset still has a visible UI. Snapshot/readiness readers must
        // not be left pointing at the review database that reset already closed.
        await expect(ui.refreshReviews()).resolves.toBeUndefined()
        expect(Reflect.get(plugin, 'tokenEngines')).not.toBe(oldHost)
        return
      }
      if (retry === true) {
        vi.spyOn(vault.adapter, 'rename').mockRejectedValueOnce(
          new Error('sample preservation failed')
        )
        await expect(
          resetSyncTokenState(plugin, { vault: 'leased-pool', confirm: 'reset-sync-token-state' })
        ).rejects.toThrow('sample preservation failed')
        expect((await factory.databases()).map((one) => one.name)).toContain(record.ledgerId)
        expect(registry.records()).toHaveLength(1)
        expect(local.get(EXTERNAL_ACTIVATION_KEY)).not.toBeNull()
        expect(await vault.adapter.exists(staging)).toBe(true)
        // Refused maintenance reopens a fresh host, rather than reusing the
        // already closed generation on the next reset.
        const reopened = Reflect.get(plugin, 'tokenEngines')
        expect(reopened).not.toBe(oldHost)
        reopened.close = close
        reopened.cancelStartup = cancelStartup
      }
      await Promise.all([
        resetSyncTokenState(plugin, { vault: 'leased-pool', confirm: 'reset-sync-token-state' }),
        resetSyncTokenState(plugin, { vault: 'leased-pool', confirm: 'reset-sync-token-state' }),
      ])
      expect(cancelStartup).toHaveBeenCalledTimes(retry === true ? 2 : 1)
      expect(close).toHaveBeenCalledTimes(retry === true ? 2 : 1)
      expect(close).toHaveBeenCalledWith(false)
      expect(Reflect.get(plugin, 'tokenPoolResetStage')).toBe('complete')
      if (cleanup === 'interrupted-install') {
        expect(
          await vault.adapter.read(
            '.obsidian/plugins/abele/sync-recovery/.abele-receipt-sample-interrupted.tmp'
          )
        ).toBe('unpublished incoming bytes')
        expect(await new WriteJournal(plugin.app).currentEntries()).toEqual([])
      }
      if (retained) {
        const [copy] = await new WriteJournal(plugin.app).currentRecovered()
        expect(copy.archived).toBe(true)
        expect(await fake.vault.adapter.read(copy.backup)).toBe('sample retained bytes')
      }
      expect(ui.activity.value).toEqual({})
      expect(tokenOffloadsOf(vault, pathCoordinatorOf(vault))).toBe(manager)
      expect(manager.files()).toEqual([])
      expect(ui.rows.value).toEqual([])
      expect(registry.records()).toEqual([])
      expect(ui.itemSets.store.all()).toEqual([])
      expect(storage.loadLocalStorage(TOKEN_REGISTRY_KEY)).toMatchObject({
        version: 2,
        selectedId: '',
        records: [],
      })
      expect(
        (storage.loadLocalStorage(TOKEN_REGISTRY_KEY) as { cleanup?: unknown[] }).cleanup ?? []
      ).toEqual([])
      expect(local.get(EXTERNAL_ACTIVATION_KEY)).toBeNull()
      expect(keys).toEqual(new Map([['unrelated-key', 'keep']]))
      expect(local.get('other-plugin')).toEqual({ keep: true })
      expect(vault.notes).toEqual(new Map([['note.md', 'keep']]))
      // A completed native offload leaves its hard-linked staging projection behind.
      // Resetting ownership without its bytes makes the next startup refuse recovery.
      await expect(projectionEvidence(plugin.app)).resolves.toBeNull()
      expect(await vault.adapter.exists(staging)).toBe(false)
      expect(await vault.adapter.read('note.md')).toBe('keep')
      expect(await vault.adapter.read('Notes/retained.bin')).toBe('keep retained')
      expect(await vault.adapter.exists('.obsidian/plugins/abele/sync-staging/unowned.bin')).toBe(
        false
      )
      expect(
        await vault.adapter.exists('.obsidian/plugins/abele/sync-staging/orphan.incoming')
      ).toBe(false)
      if (retry === 'unresolved')
        expect(await vault.adapter.read(staging.replace('/sync-staging/', '/sync-recovery/'))).toBe(
          'sample unique late edit'
        )
      expect(await unrelated.getMeta('keep')).toBe('yes')
      expect((await factory.databases()).map((one) => one.name)).not.toContain(record.ledgerId)
      expect((await factory.databases()).map((one) => one.name)).not.toContain(copyName)
      expect(await ui.reviews!.executables.pending()).toEqual([])
      expect(await ui.reviews!.attachments.pending()).toEqual([])
      const fresh = await IndexedDbStateStore.open(factory, 'abele-sync-reviews-' + reviewId)
      expect(await fresh.getMeta('token-attachment-consent-v1')).toBeNull()
      expect(await fresh.getMeta('token-executable-review-v1')).toBeNull()
      fresh.close()
      if (host) {
        host.close()
        host = await HostSyncStorage.open(factory, 'sample-reset', storage)
        expect(TokenConnectionRegistry.open(storage).records()).toEqual([])
        expect(await host.readValue(SETS_KEY)).toEqual({ version: 1, connections: [] })
      }
    } finally {
      host?.close()
      unrelated.close()
      reviews.close()
      for (const closeReview of registered) closeReview()
      if (descriptor) Object.defineProperty(window, 'indexedDB', descriptor)
      else Reflect.deleteProperty(window, 'indexedDB')
    }
  }
)

it.each([false, true])(
  'does not resurrect a disconnected durable connection (item=%s)',
  async (item) => {
    const factory = new IDBFactory()
    const local = new Map<string, unknown>()
    const storage = {
      loadLocalStorage: (key: string) => local.get(key) ?? null,
      saveLocalStorage: (key: string, value: unknown) => local.set(key, structuredClone(value)),
    }
    let host = await HostSyncStorage.open(factory, 'sample-disconnect', storage)
    try {
      const registry = TokenConnectionRegistry.open(storage)
      const removed = registry.add(item)
      const retained = registry.add(!item)
      const keys = new Map<string, string>()
      const secrets = {
        get: (reference: string) => keys.get(reference) ?? null,
        set: (reference: string, value: string) => keys.set(reference, value),
        remove: vi.fn((reference: string) => keys.delete(reference)),
      }
      const scope = { kind: 'folder' as const, id: 'sample-root', path: '/' }
      await registry.attachDurably(
        removed,
        { v: 1, address: 'https://sync.example', key: 'a'.repeat(43), scope },
        {
          protocol: 2,
          token_id: 'sample-token',
          space_id: 'sample-space',
          status: 'active',
          scope,
        },
        secrets
      )
      const ui = new TokenUi(registry, secrets, vi.fn())
      await ui.disconnect(removed)
      expect(keys.size).toBe(0)
      expect(secrets.remove).toHaveBeenCalledTimes(1)
      host.close()
      host = await HostSyncStorage.open(factory, 'sample-disconnect', storage)
      expect(
        TokenConnectionRegistry.open(storage)
          .records()
          .map((record) => record.id)
      ).toEqual([retained])
    } finally {
      host.close()
    }
  }
)
