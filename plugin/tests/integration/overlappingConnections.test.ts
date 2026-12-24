import { afterEach, expect, it } from 'vitest'
import { offloadConnections } from '../helpers/offloadConnections'

const files = ['one', 'two', 'three'].map((name) => ({
  path: `Media/${name}.bin`,
  content: 'first bytes of ' + name,
}))
let opened: Awaited<ReturnType<typeof offloadConnections>> | undefined
afterEach(async () => {
  await opened?.close()
  opened = undefined
})

/** Everything of one server, and a folder of it connected on its own. */
async function overlapping(desktop: boolean) {
  const s = (opened = await offloadConnections(files, { desktop }))
  const all = await s.add('first', '/')
  const folder = await s.add('media', 'Media', all.server)
  const read = (path: string) => s.app.vault.adapter.read(path)
  return { s, all, folder, server: all.server, read }
}

for (const desktop of [false, true]) {
  const on = desktop ? 'a computer' : 'a phone'

  it(`goes on after the other connection kept a copy for it on ${on}`, async () => {
    const { s, all, folder, server, read } = await overlapping(desktop)
    // The second change replaces bytes the folder connection has never seen.
    await server.edit('Media/one.bin', 'second')
    await s.ui.sync(all.id)
    await server.edit('Media/one.bin', 'third')
    await s.ui.sync(all.id)
    await server.edit('Media/one.bin', 'fourth')
    await s.ui.sync(folder.id)
    await server.edit('Media/one.bin', 'fifth')
    await s.ui.sync(folder.id)
    await s.ui.sync(all.id)
    expect(await read('Media/one.bin')).toBe('fifth')
    expect(server.contents()['Media/one.bin']).toBe('fifth')
  })

  it(`goes on after the connection that holds a copy for it was disconnected on ${on}`, async () => {
    const { s, all, folder, server, read } = await overlapping(desktop)
    await server.edit('Media/one.bin', 'second')
    await s.ui.sync(folder.id)
    await server.edit('Media/one.bin', 'third')
    await s.ui.sync(folder.id)
    await s.ui.disconnect(folder.id)
    await server.edit('Media/one.bin', 'fourth')
    await s.ui.sync(all.id)
    await server.edit('Media/one.bin', 'fifth')
    await s.ui.sync(all.id)
    expect(await read('Media/one.bin')).toBe('fifth')
  })
}
