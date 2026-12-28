import { afterEach, expect, it, vi } from 'vitest'
import { requestReconciliation } from '../../node_modules/@abele/sync-sdk/dist/internal/core/reconciliation.js'
import { offloadConnections } from '../helpers/offloadConnections'
import { openTokenLedger } from '@/sync/tokenLedger'
import { pathCoordinatorOf } from '@/sync/pathCoordinator'
import { tokenOffloadsOf } from '@/sync/tokenOffloadCoordinator'
import * as offloadConnection from '@/sync/tokenOffloadConnection'
import { deferred } from '../helpers/deferred'

const path = 'Media/one.bin'
const files = ['one', 'two', 'three'].map((name) => ({
  path: `Media/${name}.bin`,
  content: 'first bytes of ' + name,
}))
let opened: Awaited<ReturnType<typeof offloadConnections>> | undefined
afterEach(async () => {
  await opened?.close()
  opened = undefined
})

/** A folder's own connection offloaded a file of it; the other one holds everything. */
async function offloaded(desktop: boolean, startupTimeout = 20000) {
  const s = (opened = await offloadConnections(files, {
    desktop,
    everyStep: true,
    startupTimeout,
  }))
  const all = await s.add('first', '/')
  const folder = await s.add('media', 'Media', all.server)
  await s.host.evict(folder.id, path)
  /** The other connection looks at the content of every file it has at its next start. */
  const checkAll = async () => {
    const record = s.registry.records().find((one) => one.id === all.id)!
    const store = await openTokenLedger(s.factory, s.registry, record, () => {})
    await requestReconciliation(store)
    store.close()
  }
  const { server } = all
  return { s, all, folder, server, checkAll, fetched: server.downloads.length }
}

it('handles ownership loss in the offload work started by a sync report', async () => {
  const create = offloadConnection.tokenOffloadConnection
  const ports = new Map<
    string,
    {
      port: Awaited<ReturnType<typeof create>>
      fence: Parameters<typeof create>[0]['fence']
    }
  >()
  const factory = vi
    .spyOn(offloadConnection, 'tokenOffloadConnection')
    .mockImplementation(async (input) => {
      const port = await create(input)
      ports.set(input.ledgerId, { port, fence: input.fence })
      return port
    })
  const debug = vi.spyOn(console, 'debug')
  const entered = deferred()
  const resume = deferred()
  const write = vi.fn()
  try {
    const { s, folder } = await offloaded(true)
    const record = s.registry.records().find(({ id }) => id === folder.id)!
    const { port, fence } = ports.get(record.ledgerId)!
    port.bringTaken = async () => {
      entered.resolve()
      await resume.promise
      fence.assertReady()
      write()
    }
    await s.ui.sync(folder.id)
    await entered.promise
    await s.host.close()
    resume.resolve()
    await vi.waitFor(() => {
      expect(debug).toHaveBeenCalledWith(
        '[abele-sync] background offload work stopped',
        expect.objectContaining({ code: 'lost' })
      )
    })
    expect(write).not.toHaveBeenCalled()
  } finally {
    resume.resolve()
    debug.mockRestore()
    factory.mockRestore()
  }
}, 60000)

for (const desktop of [false, true]) {
  const on = desktop ? 'a computer' : 'a phone'

  it.each(['original first', 'update first', 'projection-intent', 'complete'])(
    `adopts after a server update with %s on ${on}`,
    async (order) => {
      const { s, folder, server, fetched } = await offloaded(desktop, 90000)
      const { vault } = s.app
      const original = 'new server bytes'
      const publish = async () => {
        await vault.adapter.write(path, original)
        await tokenOffloadsOf(vault, pathCoordinatorOf(vault)).published(path)
      }
      await server.edit(path, original)
      if (order !== 'update first') await publish()
      const restarting = order === 'projection-intent' || order === 'complete'
      if (restarting) s.killAt((step) => step === 'recording projection-update ' + order)
      await s.ui.sync(folder.id).catch((error: unknown) => {
        if (!s.killed) throw error
      })
      if (order === 'update first') await publish()
      if (restarting) {
        await vi.waitFor(() => expect(s.killed).not.toBeNull(), 20000)
        await s.restart()
        await s.running(folder.id)
      }
      await vi.waitFor(
        async () => expect(await vault.adapter.exists(path + '.abele-ref')).toBe(false),
        20000
      )
      expect(await vault.adapter.read(path)).toBe(original)
      expect(server.downloads.length).toBe(fetched)
    },
    240000
  )

  it.each(['exact original', 'edited stub', 'different original'])(
    `settles a publication with %s on ${on}`,
    async (story) => {
      const { s, server, fetched } = await offloaded(desktop)
      const { vault } = s.app
      const original = story === 'different original' ? 'local edit' : 'first bytes of one'
      const stub = path + '.abele-ref'
      if (story === 'edited stub') await vault.adapter.write(stub, 'local stub edit')
      const previous = await vault.adapter.read(stub)
      await vault.adapter.write(path, original)
      await tokenOffloadsOf(vault, pathCoordinatorOf(vault)).published(path)
      expect(await vault.adapter.read(path)).toBe(original)
      if (story === 'exact original') expect(await vault.adapter.exists(stub)).toBe(false)
      else expect(await vault.adapter.read(stub)).toBe(previous)
      expect(server.downloads.length).toBe(fetched)
    },
    45000
  )

  it(`adopts an original delivered before restart on ${on}`, async () => {
    const { s, folder, server, fetched } = await offloaded(desktop)
    const { adapter } = s.app.vault
    await s.restart(async () => void (await adapter.write(path, 'first bytes of one')))
    await s.running(folder.id)
    expect(await adapter.exists(path + '.abele-ref')).toBe(false)
    expect(await adapter.read(path)).toBe('first bytes of one')
    expect(server.downloads.length).toBe(fetched)
  }, 30000)

  it.each(['download-intent', 'cleanup-pending', 'retirement', 'hydrated'])(
    `recovers adoption after %s on ${on}`,
    async (cut) => {
      const { s, folder, server, fetched } = await offloaded(desktop)
      const { adapter } = s.app.vault
      await s.restart(async () => {
        await adapter.write(path, 'first bytes of one')
        s.killAt((step) =>
          cut === 'retirement'
            ? step.startsWith(`rename ${path}.abele-ref to `)
            : step === 'recording hydration ' + cut
        )
      })
      await vi.waitFor(() => expect(s.killed).not.toBeNull(), 20000)
      await s.restart()
      await s.running(folder.id)
      expect(await adapter.exists(path + '.abele-ref')).toBe(false)
      expect(await adapter.read(path)).toBe('first bytes of one')
      expect(server.downloads.length).toBe(fetched)
      const saved = await s.document(folder.id)
      expect(
        saved.operations.filter((op) => op.kind === 'hydration').map((op) => op.phase)
      ).toEqual(['hydrated'])
    },
    60000
  )

  it(`prepares the shared original while its owner's content request hangs on ${on}`, async () => {
    const { s, all, folder, server } = await offloaded(desktop)
    const ownerKey = [...server.access.keys()][1]
    let release!: () => void
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    let ownerReads = 0
    server.intercept = (route, init) => {
      if (
        !route.endsWith('/content') ||
        new Headers(init?.headers).get('authorization') !== 'Bearer ' + ownerKey
      )
        return null
      ownerReads++
      const original = 'first bytes of one'
      return blocked.then(
        () =>
          new Response(original, {
            status: 206,
            headers: {
              'content-range': `bytes 0-${original.length - 1}/${original.length}`,
              'content-length': String(original.length),
            },
          })
      )
    }
    const { vault } = s.app
    const manager = tokenOffloadsOf(vault, pathCoordinatorOf(vault))
    const ledger = s.registry.records().find((record) => record.id === all.id)!.ledgerId
    const controller = new AbortController()
    const prepare = manager.prepare(
      [path],
      controller.signal,
      undefined,
      undefined,
      undefined,
      ledger
    )
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        prepare,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Shared original still waiting for its owner')),
            45000
          )
        }),
      ])
      expect(await vault.adapter.read(path)).toBe('first bytes of one')
      expect(await vault.adapter.exists(path + '.abele-ref')).toBe(false)
      expect(ownerReads).toBe(1)
    } finally {
      clearTimeout(timer)
      controller.abort()
      release()
      await prepare.catch(() => {})
    }
    expect(await vault.adapter.read(path)).toBe('first bytes of one')
    const saved = await s.document(folder.id)
    expect(saved.operations.filter((op) => op.kind === 'hydration').map((op) => op.phase)).toEqual([
      'hydrated',
    ])
  }, 90000)

  it(`leaves an offloaded file away when another connection checks everything on ${on}`, async () => {
    const { s, all, folder, server, checkAll, fetched } = await offloaded(desktop)
    await s.restart(checkAll)
    for (const at of [all, folder, all]) await s.running(at.id).then(() => s.ui.sync(at.id))
    expect(server.downloads.length).toBe(fetched)
    expect(await s.app.vault.adapter.exists(path)).toBe(false)
    expect(await s.app.vault.adapter.exists(path + '.abele-ref')).toBe(true)
    expect(Object.keys(server.contents())).toContain(path)
    // The file comes back as ever.
    await s.host.hydrate(path)
    expect(await s.app.vault.adapter.read(path)).toBe('first bytes of one')
  })

  it(`goes on while the connection of an offloaded file has no network on ${on}`, async () => {
    const { s, all, server, checkAll } = await offloaded(desktop)
    const second = [...server.access.keys()][1]
    await s.restart(async () => {
      await checkAll()
      await server.edit('Media/two.bin', 'news')
      server.intercept = (_, init) => {
        if (new Headers(init?.headers).get('authorization') === 'Bearer ' + second)
          throw new TypeError('fetch failed')
        return null
      }
    })
    await s.running(all.id)
    await s.ui.sync(all.id)
    expect(await s.app.vault.adapter.read('Media/two.bin')).toBe('news')
    expect(await s.app.vault.adapter.exists(path + '.abele-ref')).toBe(true)
    expect(Object.keys(server.contents())).toContain(path)
  })
}
