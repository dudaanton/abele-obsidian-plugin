// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Platform } from 'obsidian'
import { AbeleConfig } from '@/services/AbeleConfig'
import { nativeTokenFixture } from '../helpers/nativeTokenFixture'
import { createUser } from '@abele/sync-server/src/access/tokens.js'
import { V2EngineClient } from '@abele/sync-sdk/core'
import { setSecrets } from '@/secrets/SecretStore'
import { createPluginSecrets } from '@/secrets/host'
import type AbelePlugin from '@/main'
import { buildFakeVault, type FakeApp } from '../helpers/fakeVault'
import { v2Server, type V2Server } from '@abele/sync-server/tests/helpers/v2Server.js'
import { blob, seed } from '@abele/sync-test-seed'
import { decidedNotice } from '@/sync/heldDeletes'

/**
 * Many files deleted at once on this device (phase 3b, decision 8).
 *
 * The engine holds such deletes back from the server until somebody decides; the plugin shows
 * the hold, lists it, asks once per new set of held files, and carries the decision — for
 * exactly the files it showed — to the engine. A real server and engine run in this process, as
 * in `syncJoin.test.ts`.
 */

const PATIENCE_MS = 10_000
const NOTES = 100
const CONTENTS = Array.from({ length: 10 }, (_, n) => `sample note ${n}`)
// A batch decision can include 60 durable publications and a second exchange.
vi.setConfig({ testTimeout: 30000 })

let server: V2Server
let app: FakeApp
let service: Awaited<ReturnType<typeof nativeTokenFixture>>
let closeDevice: (() => Promise<void>) | undefined
let closeServer: (() => Promise<void>) | undefined
let other: V2EngineClient
/** Flipped by a test to make every request fail the way a lost network does. */
let offline = false

const plugin = {
  manifest: { id: 'abele' },
  registerDomEvent: () => undefined,
  loadData: () => Promise.resolve({}),
  saveData: () => Promise.resolve(),
  syncAiFeatures: () => undefined,
  onExternalSettingsChange: () => Promise.resolve(),
} as unknown as AbelePlugin

beforeAll(() => {
  const globals = globalThis as unknown as Record<string, unknown>
  globals.window ??= globalThis
  globals.document ??= { visibilityState: 'visible' }
})

const note = (n: number): string => `Notes/Note ${String(n).padStart(3, '0')}.md`

async function waitFor(what: string, check: () => boolean | Promise<boolean>): Promise<void> {
  const until = Date.now() + PATIENCE_MS
  while (Date.now() < until) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`gave up waiting for ${what}; the status was ${service.status.value.state}`)
}

/** Deletes notes `from` to `to` (exclusive) on this device, the way a person or a tool would. */
async function remove(from: number, to: number): Promise<void> {
  for (let n = from; n < to; n++) await app.vault.adapter.remove(note(n))
}

beforeEach(async () => {
  offline = false
  closeDevice = closeServer = undefined
  server = await v2Server()
  closeServer = () => server.close()
  Platform.isMobile = false
  AbeleConfig.getInstance().init(plugin)
  AbeleConfig.getInstance().applySettings(undefined)
  // Delete decisions start from an already-present replica, rather than timing
  // a hundred unrelated first-download publications inside the setup deadline.
  app = buildFakeVault(
    Array.from({ length: NOTES }, (_, n) => ({
      path: note(n),
      content: CONTENTS[n % CONTENTS.length],
    }))
  )
  setSecrets(createPluginSecrets({ ...plugin, app } as unknown as AbelePlugin))
  const user = await createUser(
    { db: server.db, pepper: server.config.tokenPepper },
    'Sample user',
    server.address
  )
  other = new V2EngineClient(user.token, { fetch: globalThis.fetch })
  // Delete decisions are per file identity, not per content hash. Keep a hundred
  // independent files, but upload each shared fixture payload only once instead
  // of spending the setup deadline on a hundred durable blob publications.
  const contents = []
  for (const content of CONTENTS) contents.push(await blob(other, content))
  const ops = Array.from({ length: NOTES }, (_, n) => ({
    op: 'create' as const,
    path: note(n),
    ...contents[n % contents.length],
    mtime: 1,
  }))
  await seed(other, ops)

  service = await nativeTokenFixture(app, user.token, (input, init) =>
    offline ? Promise.reject(new Error('the network is gone')) : globalThis.fetch(input, init)
  )
  closeDevice = () => service.destroy()
  await waitFor('the vault to arrive', async () => app.vault.adapter.exists(note(NOTES - 1)))
  await waitFor('the first sync', () => service.status.value.state === 'idle')
}, 30000)

afterEach(async () => {
  try {
    await closeDevice?.()
  } finally {
    try {
      await closeServer?.()
    } finally {
      setSecrets(null)
    }
  }
})

describe('many files deleted at once on this device', () => {
  it('are held: the status counts them, and nothing reaches the server’s trash', async () => {
    await remove(0, 60)
    await service.syncNow()

    expect(service.status.value.heldDeletes).toBe(60)
    expect(await service.heldDeletes()).toHaveLength(60)
    expect(await other.trash()).toHaveLength(0)
  })

  it('go to the server’s trash when confirmed, the ones shown and no others', async () => {
    await remove(0, 60)
    await service.syncNow()
    const shown = (await service.heldDeletes()).map((one) => one.fileId)

    const decided = await service.decideDeletes('confirm', shown)

    expect(decided).toEqual({ decided: 60, applied: true })
    expect(await other.trash()).toHaveLength(60)
    expect(service.status.value.heldDeletes).toBe(0)
  })

  it('reports only fifty-nine deletes when a remote edit keeps one file alive', async () => {
    await remove(0, 60)
    await service.syncNow()
    const held = (await service.heldDeletes()).map((one) => one.fileId)
    const file = (await other.manifest(null)).items.find((one) => one.path === note(0))!
    await seed(other, [
      {
        op: 'modify',
        file_id: file.file_id,
        base_version_id: file.version_id,
        ...(await blob(other, 'remote edit')),
        mtime: Date.now() + 1000,
      },
    ])
    const outcome = await service.decideDeletes('confirm', held)
    expect(outcome).toMatchObject({ decided: 60, completed: 59, applied: false })
    expect(await other.trash()).toHaveLength(59)
    expect(decidedNotice('confirm', outcome, 'idle')).toContain('59 files were deleted')
    expect((await other.manifest(null)).items.some((one) => one.path === note(0))).toBe(true)
  })

  it('come back when put back', async () => {
    await remove(0, 60)
    await service.syncNow()
    const shown = (await service.heldDeletes()).map((one) => one.fileId)

    await service.decideDeletes('restore', shown)
    await waitFor('the files to come back', async () => app.vault.adapter.exists(note(59)))

    expect(await app.vault.adapter.exists(note(0))).toBe(true)
    expect(await other.trash()).toHaveLength(0)
    expect(service.status.value.heldDeletes).toBe(0)
  })

  it('wait for syncing to resume when decided while paused', async () => {
    await remove(0, 60)
    await service.syncNow()
    const shown = (await service.heldDeletes()).map((one) => one.fileId)
    service.pause()

    expect(await service.decideDeletes('confirm', shown)).toEqual({ decided: 60, applied: false })
    expect(await other.trash()).toHaveLength(0)

    service.resume()
    await waitFor('the trash to fill', async () => (await other.trash()).length === 60)
  })
})

describe('a decision a sync did not carry out', () => {
  it('is counted as taken when the sync after it fails, and is carried out once it gets through', async () => {
    await remove(0, 60)
    await service.syncNow()
    const shown = (await service.heldDeletes()).map((one) => one.fileId)

    offline = true
    expect(await service.decideDeletes('restore', shown)).toEqual({ decided: 60, applied: false })

    offline = false
    await service.syncNow()
    await waitFor('the files to come back', async () => app.vault.adapter.exists(note(59)))
    expect(await other.trash()).toHaveLength(0)
  })

  it('is shown as waiting while paused, and a second answer replaces it, saying so', async () => {
    await remove(0, 60)
    await service.syncNow()
    const shown = (await service.heldDeletes()).map((one) => one.fileId)
    service.pause()

    await service.decideDeletes('confirm', shown)
    expect(service.heldPrompt.decided.value).toEqual({ kind: 'confirm', count: 60 })

    await service.decideDeletes('restore', shown)
    expect(service.heldPrompt.decided.value).toEqual({ kind: 'restore', count: 60 })
    expect(service.log.value.join('\n')).toContain('replaces the answer given before')

    service.resume()
    await waitFor('the files to come back', async () => app.vault.adapter.exists(note(59)))
    await waitFor('the hold to go', () => service.heldPrompt.held.value.length === 0)
    expect(service.heldPrompt.decided.value).toBeNull()
    expect(await other.trash()).toHaveLength(0)
  })
})

describe('after they were deleted everywhere', () => {
  it('come back with one bulk restore of the trash, and are here after a sync', async () => {
    await remove(0, 60)
    await service.syncNow()
    await service.decideDeletes(
      'confirm',
      (await service.heldDeletes()).map((one) => one.fileId)
    )
    const client = service.client()!
    const trash = await client.trash()
    expect(trash).toHaveLength(60)

    const results = await client.restoreDeletedMany(
      trash.map((one) => one.file_id),
      'restore-since-test'
    )
    await service.syncNow()

    expect(results.every((result) => result.status === 'applied')).toBe(true)
    expect(await client.trash()).toHaveLength(0)
    expect(await app.vault.adapter.exists(note(0))).toBe(true)
    expect(await app.vault.adapter.exists(note(59))).toBe(true)
    expect(service.status.value.heldDeletes).toBe(0)
  })
})

describe('asking about held deletes', () => {
  it('asks once per new set of held files, with exactly those files', async () => {
    await remove(0, 60)
    await service.syncNow()
    await waitFor('the question', () => service.heldPrompt.asking.value !== null)

    const first = service.heldPrompt.asking.value!
    expect(first.held).toHaveLength(60)
    service.heldPrompt.close()

    // The same hold again: nothing new to ask.
    await service.syncNow()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(service.heldPrompt.asking.value).toBeNull()

    // More go while it is held: the hold grows, and that is a new question, about all of them.
    await remove(60, 80)
    await service.syncNow()
    await waitFor('the second question', () => service.heldPrompt.asking.value !== null)
    expect(service.heldPrompt.asking.value!.held).toHaveLength(80)
    expect(service.heldPrompt.asking.value!.key).not.toBe(first.key)
  })

  it('lets go of the question once nothing is held', async () => {
    await remove(0, 60)
    await service.syncNow()
    await waitFor('the question', () => service.heldPrompt.asking.value !== null)
    const shown = service.heldPrompt.asking.value!.held.map((one) => one.fileId)

    await service.decideDeletes('confirm', shown)
    await waitFor('the question to go', () => service.heldPrompt.asking.value === null)
    expect(service.heldPrompt.held.value).toEqual([])
  })
})
