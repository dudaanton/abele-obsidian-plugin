import { afterEach, expect, it } from 'vitest'
import { requestReconciliation } from '../../node_modules/@abele/sync-sdk/dist/internal/core/reconciliation.js'
import { offloadConnections } from '../helpers/offloadConnections'
import { openTokenLedger } from '@/sync/tokenLedger'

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
async function offloaded(desktop: boolean) {
  const s = (opened = await offloadConnections(files, { desktop }))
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

for (const desktop of [false, true]) {
  const on = desktop ? 'a computer' : 'a phone'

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
