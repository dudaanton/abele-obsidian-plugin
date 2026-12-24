import { describe, expect, it, vi } from 'vitest'
import { SERVER_DELETE } from '@/sync/serverDeletion'
import { offloadConnections, type SampleServer } from '../helpers/offloadConnections'

const path = 'Media/sample.bin',
  moved = 'Shared/sample.bin',
  content = 'sample attachment bytes'
const files = [
  { path, content },
  { path: 'Shared/other.bin', content: 'other sample bytes' },
  { path: 'Notes/plain.txt', content: 'ordinary note' },
]
type Connections = Awaited<ReturnType<typeof offloadConnections>>
type News = 'moved' | 'nothing' | 'edited' | 'moved and edited' | 'deleted' | 'replaced'

/** What another device did to the file while nobody here was looking. */
async function happens(server: SampleServer, news: News) {
  if (news === 'edited' || news === 'moved and edited')
    await server.edit(path, 'newer sample bytes')
  if (news === 'moved' || news === 'moved and edited') server.rename(path, moved)
  if (news === 'deleted' || news === 'replaced') server.delete(path)
  if (news === 'replaced') {
    const other = [...server.items.values()].find((one) => one.path === 'Shared/other.bin')!
    server.rename(other.path, path)
  }
}
function endAccess(server: SampleServer) {
  for (const [key, scope] of server.access)
    if (scope.id === 'media') server.revoked.set(key, 'scope_deleted')
}
/** Its next start knows that the access has ended. */
const knowsItEnded = (s: Connections, id: string) =>
  s.registry.storage(id).saveLocalStorage('abele-sync-token-state:scope-deleted', true)
/** The connection of a folder offloaded a file of it, lost its access and left. */
async function leftBehind(news: News, options: { committing?: boolean; beside?: string[] } = {}) {
  const s = await offloadConnections(files, options)
  try {
    const vault = await s.add('vault', '/'),
      { server } = vault,
      media = await s.add('media', 'Media', server)
    const beside = []
    for (const folder of options.beside ?? []) beside.push(await s.add('beside', folder, server))
    server.confirmsOnlyCurrent = true
    const { file_id: id } = [...server.items.values()].find((one) => one.path === path)!
    await s.host.evict(media.id, path)
    for (const one of [vault, ...beside]) await s.ui.pause(one.id, true)
    knowsItEnded(s, media.id)
    await s.restart(async () => {
      await happens(server, news)
      endAccess(server)
    })
    await s.ui.disconnect(media.id)
    return { s, server, vault: vault.id, beside: beside.map((one) => one.id), id }
  } catch (error) {
    await s.close()
    throw error
  }
}
async function goesOn(s: Connections, id: string) {
  await s.ui.pause(id, false)
  await s.running(id)
  await s.ui.sync(id)
}
/** The ledgers that answer for a file only the server has. */
const owners = async (s: Connections, id: string) =>
  (await s.ui.offloadLedgers()).filter((one) => one.files.some((file) => file.fileId === id))
const read = async (s: Connections, at: string) =>
  (await s.app.vault.adapter.exists(at)) ? s.app.vault.adapter.read(at) : null

describe('a file whose own connection has left', () => {
  it.each([
    ['nothing', path, content],
    ['moved', moved, content],
    ['edited', path, 'newer sample bytes'],
    ['moved and edited', moved, 'newer sample bytes'],
  ] as const)('comes back through one that knows it (%s)', async (news, at, bytes) => {
    const { s, server, vault, id } = await leftBehind(news)
    try {
      expect(await owners(s, id)).toHaveLength(1)
      const commits = server.commits.length
      await goesOn(s, vault)
      expect(await read(s, at)).toBe(bytes)
      if (at !== path) expect(await read(s, path)).toBeNull()
      // A stub whose file was edited and then moved is left where it was, whoever owned it.
      for (const stub of news === 'moved and edited' ? [moved] : [path, moved])
        expect(await s.app.vault.adapter.exists(stub + '.abele-ref')).toBe(false)
      expect(await owners(s, id)).toEqual([])
      const downloads = server.downloads.length
      for (let start = 0; start < 2; start++) {
        await s.restart()
        await s.running(vault)
        await s.ui.sync(vault)
      }
      expect(await read(s, at)).toBe(bytes)
      expect(server.downloads).toHaveLength(downloads)
      expect(server.commits).toHaveLength(commits)
      // It is an ordinary file of its new connection, which can offload it again and leave.
      expect(await s.host.evict(vault, at)).toMatchObject({ status: 'complete' })
      expect((await owners(s, id)).map((one) => one.id)).toEqual([vault])
      await s.ui.sync(vault)
      expect(await read(s, at)).toBeNull()
      await s.ui.disconnect(vault)
      expect(await read(s, at)).toBe(bytes)
      expect(s.registry.records()).toEqual([])
    } finally {
      await s.close()
    }
  })

  it.each(['deleted', 'replaced'] as const)('holds nobody up once it is %s', async (news) => {
    const { s, server, vault } = await leftBehind(news)
    try {
      await goesOn(s, vault)
      expect(await read(s, path)).toBe(news === 'replaced' ? 'other sample bytes' : null)
      await s.app.vault.adapter.write('Notes/plain.txt', 'edited note')
      await vi.waitFor(async () => {
        await s.ui.sync(vault)
        const note = [...server.items.values()].find((one) => one.path === 'Notes/plain.txt')!
        expect(new TextDecoder().decode(server.bytes.get(note.sha))).toBe('edited note')
      })
    } finally {
      await s.close()
    }
  })

  it.each(['moved', 'nothing', 'edited'] as const)(
    'comes back through a connection added later (%s)',
    async (news) => {
      const { s, server, vault, id } = await leftBehind(news)
      try {
        await s.ui.disconnect(vault)
        const again = await s.add('again', '/', server)
        expect(await read(s, news === 'moved' ? moved : path)).toBe(
          news === 'edited' ? 'newer sample bytes' : content
        )
        expect(await owners(s, id)).toEqual([])
        await s.restart()
        await s.running(again.id)
        await s.ui.sync(again.id)
      } finally {
        await s.close()
      }
    }
  )

  it.each(['deleted', 'replaced'] as const)(
    'holds up no connection added after it is %s',
    async (news) => {
      const { s, server, vault } = await leftBehind(news)
      try {
        await s.ui.disconnect(vault)
        const { sha } = [...server.events]
          .map((one) => one.item as { sha: string; path: string } | undefined)
          .find((one) => one?.path === path)!
        const sent = server.commits.length
        const again = await s.add('again', '/', server)
        expect(await read(s, path)).toBe(news === 'replaced' ? 'other sample bytes' : null)
        await s.restart()
        await s.running(again.id)
        await s.ui.sync(again.id)
        // The deleted file does not return to the server.
        expect(server.commits.slice(sent).filter((one) => one.sha === sha)).toEqual([])
      } finally {
        await s.close()
      }
    }
  )

  it('comes back through a connection to the folder it is in now', async () => {
    const { s, id, beside } = await leftBehind('moved', { beside: ['Shared'] })
    try {
      await goesOn(s, beside[0])
      expect(await read(s, moved)).toBe(content)
      expect(await owners(s, id)).toEqual([])
      await s.restart()
      await s.running(beside[0])
      await s.ui.sync(beside[0])
      await s.ui.disconnect(beside[0])
      expect(await read(s, moved)).toBe(content)
    } finally {
      await s.close()
    }
  })

  it('goes to one of two connections that reach it at the same time', async () => {
    const { s, server, vault, id, beside } = await leftBehind('moved', { beside: ['Shared'] })
    try {
      let refused = true
      server.intercept = (route) =>
        refused && route.endsWith('/content') ? new Response(null, { status: 404 }) : null
      await Promise.all([vault, beside[0]].map((one) => goesOn(s, one).catch(() => {})))
      expect(await owners(s, id)).toHaveLength(1)
      refused = false
      await vi.waitFor(async () => {
        await Promise.all([vault, beside[0]].map((one) => s.ui.sync(one)))
        expect(await read(s, moved)).toBe(content)
      })
      expect(await owners(s, id)).toEqual([])
      expect(server.downloads.filter((one) => one === moved)).toHaveLength(1)
    } finally {
      await s.close()
    }
  })

  it('waits with its new connection while it cannot be downloaded', async () => {
    const { s, server, vault, id } = await leftBehind('moved')
    try {
      server.intercept = (route) =>
        route.endsWith('/content') ? new Response(null, { status: 404 }) : null
      await goesOn(s, vault)
      expect((await owners(s, id)).map((one) => one.id)).toEqual([vault])
      await s.restart()
      await s.running(vault)
      await s.ui.sync(vault)
      expect((await owners(s, id)).map((one) => one.id)).toEqual([vault])
      server.intercept = null
      await s.ui.sync(vault)
      expect(await read(s, moved)).toBe(content)
    } finally {
      await s.close()
    }
  })

  it('comes back without anyone asking when its connection leaves while the app runs', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/'),
        { server } = vault,
        media = await s.add('media', 'Media', server)
      await s.host.evict(media.id, path)
      server.confirmsOnlyCurrent = true
      // Neither of the two can download it before the first one has left.
      server.intercept = (route) =>
        route.endsWith('/content') ? new Response(null, { status: 404 }) : null
      endAccess(server)
      knowsItEnded(s, media.id)
      await s.ui.disconnect(media.id)
      server.intercept = null
      await vi.waitFor(async () => expect(await read(s, path)).toBe(content), { timeout: 3000 })
    } finally {
      await s.close()
    }
  })
})

describe('a file whose own connection is still here', () => {
  it.each(['paused', 'cut off', 'being deleted'] as const)(
    'is not taken from it (%s)',
    async (why) => {
      const s = await offloadConnections(files)
      try {
        const vault = await s.add('vault', '/'),
          media = await s.add('media', 'Media', vault.server)
        const { file_id: id } = [...vault.server.items.values()].find((one) => one.path === path)!
        await s.host.evict(media.id, path)
        if (why === 'paused') await s.ui.pause(media.id, true)
        if (why === 'cut off') knowsItEnded(s, media.id)
        if (why === 'being deleted')
          s.registry
            .storage(media.id)
            .saveLocalStorage(SERVER_DELETE, { key: 'sample-attempt', phase: 'sent' })
        await s.restart(() => {
          if (why === 'cut off') endAccess(vault.server)
        })
        for (let exchange = 0; exchange < 2; exchange++) {
          await s.running(vault.id)
          await s.ui.sync(vault.id)
          const [own, other] = [await s.document(media.id), await s.document(vault.id)]
          expect(own.files.filter((file) => file.fileId === id)).toHaveLength(1)
          // The other one has never kept anything out of sync, and still has not.
          expect(other).toBeNull()
          // One that is only paused brings it back itself when another one asks for it.
          if (why !== 'paused')
            expect((await owners(s, id)).map((one) => one.id)).toEqual([media.id])
        }
      } finally {
        await s.close()
      }
    }
  )
})

describe.each(['moved', 'nothing', 'edited'] as const)(
  'taking a file over can be killed after every durable step (%s)',
  (news) => {
    it.each([false, true])(
      'and has one owner all the time (committing %s)',
      async (committing) => {
        let steps = 0
        for (;;) {
          const { s, vault, id } = await leftBehind(news, { committing })
          const at = news === 'moved' ? moved : path,
            bytes = news === 'edited' ? 'newer sample bytes' : content
          try {
            await s.ui.pause(vault, false)
            await s.running(vault)
            s.killAfter(++steps)
            const failure = await s.ui.sync(vault).then(
              () => null,
              (error: unknown) => error
            )
            const { killed } = s
            s.killAfter(Infinity)
            if (killed === null && failure) throw failure
            try {
              if (killed !== null) {
                // Nothing runs yet, so this is what the kill left.
                await s.restart()
                const now = await owners(s, id)
                if ((await read(s, at)) === null) expect(now).toHaveLength(1)
                else expect(now.length).toBeLessThanOrEqual(1)
                await s.running(vault)
                await s.ui.sync(vault)
              }
              expect(await read(s, at)).toBe(bytes)
              expect(await owners(s, id)).toEqual([])
            } catch (error) {
              throw new Error(`Killed at step ${steps}, after ${killed}`, { cause: error })
            }
            if (killed === null) break
          } finally {
            await s.close()
          }
        }
        expect(steps).toBeGreaterThan(3)
      },
      60000
    )
  }
)
