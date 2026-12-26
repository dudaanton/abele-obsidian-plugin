import { afterEach, expect, it } from 'vitest'
import { offloadConnections, type SampleServer } from '../helpers/offloadConnections'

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
async function overlapping(desktop: boolean, reverse = false) {
  const s = (opened = await offloadConnections(files, { desktop }))
  const read = (path: string) => s.app.vault.adapter.read(path)
  if (reverse) {
    const folder = await s.add('media', 'Media')
    const all = await s.add('first', '/', folder.server)
    return { s, all, folder, server: folder.server, read }
  }
  const all = await s.add('first', '/')
  const folder = await s.add('media', 'Media', all.server)
  return { s, all, folder, server: all.server, read }
}

for (const desktop of [false, true]) {
  const on = desktop ? 'a computer' : 'a phone'

  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])(
    `recovers a peer placement after restarting on ${on} (folder first: %s, swap: %s)`,
    async (reverse, swap) => {
      const { s, all, folder, server, read } = await overlapping(desktop, reverse)
      if (swap) {
        server.rename('Media/one.bin', 'Media/aside.bin')
        server.rename('Media/two.bin', 'Media/one.bin')
        server.rename('Media/aside.bin', 'Media/two.bin')
      } else server.rename('Media/three.bin', 'Media/new.bin')
      await s.ui.sync(all.id)
      expect(await read(swap ? 'Media/two.bin' : 'Media/new.bin')).toBe(
        swap ? 'first bytes of one' : 'first bytes of three'
      )
      await s.restart(() => {
        if (swap) {
          server.rename('Media/two.bin', 'Media/two-later.bin')
          server.delete('Media/one.bin')
        } else {
          server.delete('Media/new.bin')
          server.rename('Media/two.bin', 'Media/new.bin')
        }
      })
      const wanted = server.contents()
      const told = server.commits.length
      await s.running(folder.id)
      await s.running(all.id)
      for (const at of [folder, all, folder]) await s.ui.sync(at.id)
      expect(server.commits.slice(told).filter((op) => op.sha)).toEqual([])
      expect(server.contents()).toEqual(wanted)
      const paths = s.app.vault
        .getFiles()
        .map((file) => file.path)
        .sort()
      expect(paths).toEqual(Object.keys(wanted).sort())
      for (const path of paths) expect(await read(path)).toBe(wanted[path])
    }
  )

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

  it(`leaves files that changed places elsewhere where they belong on ${on}`, async () => {
    const { s, all, folder, server, read } = await overlapping(desktop)
    server.rename('Media/one.bin', 'Media/aside.bin')
    server.rename('Media/two.bin', 'Media/one.bin')
    server.rename('Media/aside.bin', 'Media/two.bin')
    const wanted = server.contents(),
      told = server.commits.length
    for (const at of [all, folder, all, folder]) await s.ui.sync(at.id)
    expect(server.contents()).toEqual(wanted)
    expect(await read('Media/one.bin')).toBe('first bytes of two')
    expect(await read('Media/two.bin')).toBe('first bytes of one')
    expect(server.commits.slice(told).filter((op) => op.file_id)).toEqual([])
  })

  it(`makes no copy of what both connections receive at the same time on ${on}`, async () => {
    const { s, all, folder, server } = await overlapping(desktop)
    for (let round = 0; round < 4; round++) {
      const meanwhile = async () => {
        for (let one = 0; one < 3; one++)
          await server.create(`Media/new-${round}-${one}.bin`, `new ${round} ${one}`)
        server.rename(
          'Media/' + (round % 2 ? 'moved' : 'one') + '.bin',
          `Media/${round % 2 ? 'one' : 'moved'}.bin`
        )
      }
      await s.restart(meanwhile)
      for (const at of [all, folder]) await s.running(at.id)
      const wanted = Object.keys(server.contents())
      for (const at of [all, folder, all, folder])
        await s.ui.sync(at.id).catch(() => s.ui.sync(at.id))
      const here = s.app.vault.getFiles().map((one) => one.path)
      expect(here.sort()).toEqual(wanted.sort())
      expect(Object.keys(server.contents()).sort()).toEqual(wanted)
    }
  })

  it.each([
    ['one of them moved on', ['two'], []],
    ['both moved on', ['one', 'two'], []],
    ['one of them moved on and the other was deleted', ['two'], ['one']],
  ])(
    `sends no file another one's contents after they traded places and %s on ${on}`,
    async (_, moved, deleted) => {
      const { s, all, folder, server, read } = await overlapping(desktop)
      server.rename('Media/one.bin', 'Media/aside.bin')
      server.rename('Media/two.bin', 'Media/one.bin')
      server.rename('Media/aside.bin', 'Media/two.bin')
      await s.ui.sync(all.id)
      expect(await read('Media/one.bin')).toBe('first bytes of two')
      expect(await read('Media/two.bin')).toBe('first bytes of one')
      for (const name of moved) server.rename(`Media/${name}.bin`, `Media/${name}-later.bin`)
      for (const name of deleted) server.delete(`Media/${name}.bin`)
      const wanted = server.contents()
      const told = server.commits.length
      for (const at of [folder, all, folder]) await s.ui.sync(at.id)
      expect(server.commits.slice(told).filter((op) => op.sha)).toEqual([])
      expect(server.contents()).toEqual(wanted)
      const here = s.app.vault.getFiles().map((one) => one.path)
      expect(here.sort()).toEqual(Object.keys(wanted).sort())
      for (const path of here) expect(await read(path)).toBe(wanted[path])
    }
  )

  const changes = (server: SampleServer) => ({
    replace: (path: string, by: string) => {
      server.delete(path)
      server.rename(by, path)
    },
  })
  it.each([
    [
      'a move whose new place another file took',
      (server: SampleServer) => server.rename('Media/three.bin', 'Media/new.bin'),
      (server: SampleServer) => changes(server).replace('Media/new.bin', 'Media/two.bin'),
    ],
  ] as const)(
    `sends nothing the other connection had only received: %s, on ${on}`,
    async (_, first, second) => {
      const { s, all, folder, server, read } = await overlapping(desktop)
      await first(server)
      await s.ui.sync(all.id)
      await second(server)
      const wanted = server.contents()
      const told = server.commits.length
      for (const at of [folder, all, folder, all]) await s.ui.sync(at.id)
      expect(server.commits.slice(told).filter((op) => op.sha)).toEqual([])
      expect(server.contents()).toEqual(wanted)
      const here = s.app.vault.getFiles().map((one) => one.path)
      expect(here.sort()).toEqual(Object.keys(wanted).sort())
      for (const path of here) expect(await read(path)).toBe(wanted[path])
    }
  )
}
