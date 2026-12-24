import { expect, vi } from 'vitest'
import { offloadConnections, type SampleServer } from './offloadConnections'

const files = [
  { path: 'Notes/a.md', content: 'first note' },
  { path: 'Notes/b.md', content: 'second note' },
]
export const changes = {
  'an edit': (server: SampleServer) => server.edit('Notes/a.md', 'first note, changed elsewhere'),
  'a new file': (server: SampleServer) => server.create('Notes/new.md', 'made elsewhere'),
  'a move': (server: SampleServer) => server.rename('Notes/a.md', 'Notes/moved.md'),
  'a deletion': (server: SampleServer) => void server.delete('Notes/a.md'),
  'a move with an edit': async (server: SampleServer) => {
    server.rename('Notes/a.md', 'Notes/moved.md')
    await server.edit('Notes/moved.md', 'moved and changed elsewhere')
  },
} satisfies Record<string, (server: SampleServer) => void | Promise<void>>
/** What somebody does elsewhere while the app is not running. */
const later = {
  'another file taking its old place': (server: SampleServer) =>
    server.rename('Notes/b.md', 'Notes/a.md'),
  'another edit': (server: SampleServer) => server.edit('Notes/a.md', 'changed once more'),
  'trading places with another file': (server: SampleServer) => {
    server.rename('Notes/a.md', 'Notes/aside.md')
    server.rename('Notes/b.md', 'Notes/a.md')
    server.rename('Notes/aside.md', 'Notes/b.md')
  },
  'another edit and trading places': async (server: SampleServer) => {
    await later['another edit'](server)
    later['trading places with another file'](server)
  },
} satisfies Record<string, (server: SampleServer) => void | Promise<void>>

/** Kill the app after every single step of receiving one change from the server. Nobody touches a
 * file on this device, so each time it must end with exactly what the server has, by itself. `from` and `every` share the steps out. */
export async function killedWhileReceiving(
  change: keyof typeof changes,
  {
    desktop = false,
    folders = ['/'],
    from = 1,
    every = 1,
    then = undefined as keyof typeof later | undefined,
  } = {}
): Promise<string[]> {
  const problems: string[] = []
  for (let steps = from, finished = false; !finished; steps += every) {
    const s = await offloadConnections(files, { everyStep: true, desktop })
    let at = ''
    try {
      let server: SampleServer | undefined
      const ids: string[] = []
      for (const [index, folder] of folders.entries()) {
        const one = await s.add('sample-' + index, folder, server)
        server ??= one.server
        ids.push(one.id)
      }
      await changes[change](server!)
      let wanted = server!.contents()
      const told = server!.commits.length
      s.killAfter(steps)
      for (const id of ids) await s.ui.sync(id).catch(() => {})
      at = `${steps}, ${s.killed}`
      finished = s.killed === null
      const vault = () =>
        Object.fromEntries(
          s.app.vault
            .getFiles()
            .map((one) => one.path)
            .sort()
            .map((path) => [path, null])
        )
      const { downloads } = server!
      // What is already here as the server has it is not fetched again.
      const present = new Set<string>()
      let fetched = 0
      await s.restart(async () => {
        if (then) await later[then](server!)
        wanted = server!.contents()
        for (const path of Object.keys(vault()))
          if (path in wanted && (await s.app.vault.adapter.read(path)) === wanted[path])
            present.add(path)
        fetched = downloads.length
      })
      for (const id of ids)
        await vi.waitUntil(() => {
          const stopped = s.ui.activity.value[id]?.error
          if (stopped) problems.push(`${at}: did not start: ${stopped}`)
          return stopped || s.ui.runtimes.has(id)
        }, 5000)
      if (ids.some((id) => !s.ui.runtimes.has(id))) continue
      for (let round = 0; round < 2; round++) for (const id of ids) await s.ui.sync(id)
      const have: Record<string, string> = {}
      for (const path of Object.keys(vault())) have[path] = await s.app.vault.adapter.read(path)
      expect(have).toEqual(wanted)
      expect(server!.contents()).toEqual(wanted)
      expect(server!.commits.slice(told).filter((op) => op.op !== 'mkdir')).toEqual([])
      expect(downloads.slice(fetched).filter((path) => present.has(path))).toEqual([])
      for (const id of ids) await s.ui.disconnect(id)
      expect(server!.contents()).toEqual(wanted)
    } catch (error) {
      problems.push(
        `${at}: ${String(error instanceof Error ? error.message : error).slice(0, 900)}`
      )
    } finally {
      await s.close()
    }
  }
  return problems
}
