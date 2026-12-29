import { expect } from 'vitest'
import { countTransactions } from './nativeRestartVault'
import { offloadConnections, type SampleServer } from './offloadConnections'

const STEPS = 10
const names = ['one', 'two', 'three', 'four'].map((name) => `Media/${name}.bin`)
const spare = ['Media/five.bin', 'Media/six.bin']
const files = [
  ...names.map((path) => ({ path, content: 'first bytes of ' + path })),
  { path: 'Notes/plain.txt', content: 'ordinary note' },
]
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const contents = (server: SampleServer) =>
  Object.fromEntries(
    [...server.items.values()]
      .map((one) => [one.path, new TextDecoder().decode(server.bytes.get(one.sha))] as const)
      .sort(([a], [b]) => a.localeCompare(b))
  )

/** One device, two connections, and somebody else who edits, moves, deletes, replaces and restores
 * the same files on the server, while the app may be killed at any durable step. */
export async function offloadStory(
  seed: number,
  { overlapEdits = false, desktop = false, restartEachStep = false } = {}
): Promise<void> {
  const next = random(seed)
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]
  const story: string[] = []
  const s = await offloadConnections(files, { desktop })
  // The fake database retains completed transactions and scans them on each new transaction.
  if (desktop || restartEachStep) countTransactions(s.factory)
  const read = (path: string) => s.app.vault.adapter.read(path)
  try {
    // Beside the folder either an unrelated one of another server, or all of the same server.
    const beside = !overlapEdits && seed % 2 ? 'Notes' : '/'
    const first = await s.add('first', beside)
    const media = await s.add('media', 'Media', beside === '/' ? first.server : undefined)
    const both = [first, media]
    const { server } = media
    const lost: ReturnType<SampleServer['delete']>[] = []
    const here = () => [...server.items.values()].map((o) => o.path).filter((p) => /^Media/.test(p))
    let fresh = 0
    const free = () =>
      beside === '/'
        ? [`Media/fresh-${++fresh}.bin`]
        : [...names, ...spare].filter((path) => !here().includes(path))
    let edits = 0
    // Nobody touches a file on this device, so it has nothing to tell the server.
    const sent = () =>
      [...new Set(both.map((one) => one.server))].flatMap((one) =>
        one.commits.filter((op) => op.file_id)
      )
    const told = sent()
    const elsewhere = {
      edit: async () => {
        const path = pick(here())
        if (path) await server.edit(path, `edit ${++edits} of ${path}`)
        return path
      },
      move: () => {
        const path = pick(here()),
          target = pick(free())
        if (path && target) server.rename(path, target)
        return path + ' to ' + target
      },
      remove: () => {
        const path = pick(here())
        if (path && here().length > 1) lost.push(server.delete(path))
        return path
      },
      replace: () => {
        const path = pick(here()),
          other = pick(here().filter((one) => one !== path))
        if (path && other) {
          lost.push(server.delete(path))
          server.rename(other, path)
        }
        return path + ' by ' + other
      },
      swap: () => {
        const path = pick(here()),
          other = pick(here().filter((one) => one !== path)),
          aside = pick(free())
        if (path && other && aside) {
          server.rename(path, aside)
          server.rename(other, path)
          server.rename(aside, other)
        }
        return path + ' with ' + other
      },
      restore: () => {
        const item = lost.pop()
        if (item) server.restore(item, here().includes(item.path) ? pick(free()) : item.path)
        return item?.path
      },
    }
    const change = async () => {
      const kinds = Object.keys(elsewhere) as (keyof typeof elsewhere)[]
      const kind = pick(
        kinds.filter(
          (one) => overlapEdits || beside !== '/' || !['swap', 'replace', 'restore'].includes(one)
        )
      )
      story.push(`${kind} ${await elsewhere[kind]()}`)
    }
    const attempt = async (what: string, work: () => Promise<unknown>) => {
      story.push(what)
      await work().catch((error: unknown) => story.push('  ' + String(error)))
    }
    const sync = async (at: (typeof both)[number]) => {
      story.push('sync ' + (at === first ? 'first' : 'media'))
      await s.ui
        .sync(at.id)
        .catch((error: unknown) => {
          if (s.killed !== null) return
          story.push('  stopped, again: ' + String(error))
          return s.ui.sync(at.id)
        })
        .catch((error: unknown) => {
          if (s.killed === null) throw error
        })
      if (beside !== '/') expect(sent()).toEqual(told)
    }
    const act = async () => {
      const kind = next()
      if (kind < 0.35) {
        const path = pick(here())
        await attempt('offload ' + path, () => s.host.evict(pick(both).id, path))
      } else if (kind < 0.45) {
        const path = pick(here())
        await attempt('download ' + path, () => s.host.hydrate(path))
      } else if (kind < 0.8) await change()
      else await sync(pick(both))
    }
    const restart = async (meanwhile?: () => Promise<void>) => {
      story.push(s.killed === null ? 'restart' : 'killed after ' + s.killed)
      await s.restart(meanwhile)
      await Promise.all(both.map((one) => s.running(one.id)))
    }
    if (overlapEdits) {
      await s.host.evict(media.id, pick(here()))
      for (const kind of ['swap', 'replace', 'restore'] as const) {
        story.push(`${kind} ${elsewhere[kind]()}`)
        if (restartEachStep) await restart()
        await sync(pick(both))
      }
      await restart()
    }
    for (let step = 0; step < STEPS; step++) {
      const dies = next() < 0.3
      if (dies) s.killAfter(1 + Math.floor(next() * 12))
      await act()
      if (dies) for (let more = 0; more < 3 && s.killed === null; more++) await act()
      s.killAfter(Infinity)
      if (restartEachStep) await restart()
      else if (s.killed !== null || next() < 0.1) await restart(next() < 0.5 ? change : undefined)
    }

    const wanted = contents(server)
    // Ordinary files go on arriving, whatever state the offloaded ones are in.
    await first.server.edit('Notes/plain.txt', 'news about an ordinary note')
    wanted['Notes/plain.txt'] &&= 'news about an ordinary note'
    for (let round = 0; round < 3; round++) for (const one of both) await sync(one)
    expect(await read('Notes/plain.txt')).toBe('news about an ordinary note')
    expect(contents(server)).toEqual(wanted)

    const local = s.app.vault.getFiles().map((one) => one.path)
    const stubs = local.filter((path) => path.endsWith('.abele-ref'))
    const away = here().filter((path) => !local.includes(path))
    expect(stubs.sort()).toEqual(away.map((path) => path + '.abele-ref').sort())
    for (const path of here()) if (!away.includes(path)) expect(await read(path)).toBe(wanted[path])
    expect(local.filter((path) => /^Media.*bin$/.test(path) && !here().includes(path))).toEqual([])

    for (const path of away) {
      await s.host.hydrate(path)
      expect(await read(path)).toBe(wanted[path])
    }
    for (const one of both) await s.ui.disconnect(one.id)
    for (const path of here()) expect(await read(path)).toBe(wanted[path])
    expect(contents(server)).toEqual(wanted)
  } catch (error) {
    throw new Error(`After\n${story.join('\n')}`, { cause: error })
  } finally {
    await s.close()
  }
}
