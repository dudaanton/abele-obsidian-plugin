import { describe, expect, it, vi } from 'vitest'
import { IndexedDbStateStore } from '@/sync/IndexedDbStateStore'
import { offloadConnections } from '../helpers/offloadConnections'

const path = 'Media/sample.bin',
  second = 'Media/second.bin',
  third = 'Media/third.bin',
  moved = 'Media/moved.bin'
const files = [
  { path, content: 'sample attachment bytes' },
  { path: second, content: 'second sample bytes' },
  { path: third, content: 'third sample bytes' },
  { path: 'Notes/plain.txt', content: 'ordinary note' },
]
type Setup = Awaited<ReturnType<typeof offloadConnections>>
const stubs = (s: Setup) =>
  s.app.vault
    .getFiles()
    .map((one) => one.path)
    .filter((one) => one.endsWith('.abele-ref'))
    .sort()

it('keeps database interruption hooks local to each open vault fixture', async () => {
  const first = await offloadConnections(files, { committing: true, everyStep: true })
  try {
    await first.add('first', 'Media')
    const second = await offloadConnections([], { everyStep: true })
    try {
      const firstState = await IndexedDbStateStore.open(first.factory, 'sample-first')
      try {
        const secondState = await IndexedDbStateStore.open(second.factory, 'sample-second')
        try {
          first.killAfter(1)
          await secondState.setMeta('sample', 'second value')
          expect(first.killed).toBeNull()
          await firstState.setMeta('sample', 'first value')
          expect(first.killed).toBe('committing to sample-first')
          expect(second.killed).toBeNull()
          expect(await secondState.getMeta('sample')).toBe('second value')
        } finally {
          secondState.close()
        }
      } finally {
        firstState.close()
      }
    } finally {
      await second.close()
    }
  } finally {
    await first.close()
  }
})

describe('an offloaded file that another device changes', () => {
  it.each([
    ['renamed', [moved], [moved + '.abele-ref']],
    ['deleted', [], []],
    ['deleted and brought back', [path], [path + '.abele-ref']],
  ] as const)(
    '%s: its stub is where the file is, and the connection can leave',
    async (what, at, left) => {
      const s = await offloadConnections(files)
      try {
        const { id, server } = await s.add('media', 'Media')
        await s.host.evict(id, path)
        if (what === 'renamed') server.rename(path, moved)
        else {
          const item = server.delete(path)
          await s.ui.sync(id)
          expect(stubs(s)).toEqual([])
          if (what !== 'deleted') server.restore(item)
        }
        await s.ui.sync(id)
        expect(stubs(s)).toEqual(left)
        await s.ui.disconnect(id)
        expect(stubs(s)).toEqual([])
        for (const one of at)
          expect(await s.app.vault.adapter.read(one)).toBe('sample attachment bytes')
        expect(await s.app.vault.adapter.exists(path)).toBe(
          (at as readonly string[]).includes(path)
        )
      } finally {
        await s.close()
      }
    }
  )

  it('changes names with another offloaded file', async () => {
    const s = await offloadConnections(files)
    try {
      const { id, server } = await s.add('media', 'Media')
      await s.host.evict(id, path)
      await s.host.evict(id, second)
      server.rename(path, moved)
      server.rename(second, path)
      server.rename(moved, second)
      for (let round = 0; round < 2; round++) await s.ui.sync(id)
      expect(stubs(s)).toEqual([path, second].map((one) => one + '.abele-ref'))
      for (const one of [path, second]) await s.host.hydrate(one)
      expect(await s.app.vault.adapter.read(path)).toBe('second sample bytes')
      expect(await s.app.vault.adapter.read(second)).toBe('sample attachment bytes')
    } finally {
      await s.close()
    }
  })

  it('is not brought back by news told again after its deletion', async () => {
    const s = await offloadConnections(files)
    try {
      const { id, server } = await s.add('media', 'Media')
      await s.host.evict(id, path)
      s.dieWhen((document) =>
        document.files.some((one) => one.availability === 'deleted') ? 'after' : null
      )
      server.rename(path, moved)
      server.delete(moved)
      server.rename(second, moved)
      await s.ui.sync(id).catch(() => {})
      await s.restart()
      await s.running(id)
      for (let round = 0; round < 2; round++) await s.ui.sync(id)
      expect(await s.app.vault.adapter.read(moved)).toBe('second sample bytes')
      expect([...server.items.values()].map((one) => one.path).sort()).toEqual([moved, third])
      expect(stubs(s)).toEqual([])
    } finally {
      await s.close()
    }
  })
})

describe('two connections that reach the same files', () => {
  const shared = async () => {
    const s = await offloadConnections(files)
    const all = await s.add('all', '/')
    const media = await s.add('media', 'Media', all.server)
    // The first comparison of what both have here reads every file, so it comes before.
    for (const { id } of [all, media, all, media]) await s.ui.sync(id)
    return { s, all, media, server: all.server }
  }

  it('go on when each keeps a file on the server that changed elsewhere', async () => {
    const { s, all, media, server } = await shared()
    try {
      await s.host.evict(all.id, path)
      await s.host.evict(media.id, second)
      await server.edit(path, 'newer sample bytes')
      await server.edit(second, 'newer second bytes')
      // Both hear of it at the same moment, each inside its own queue.
      const respond = server.respond.bind(server)
      const asking = new Set<string>()
      let together = () => {}
      const met = new Promise<void>((resolve) => (together = resolve))
      server.respond = async (url, init) => {
        const response = await respond(url, init)
        if (url.pathname !== '/v2/changes') return response
        asking.add(String(new Headers(init?.headers).get('authorization')))
        if (asking.size === 2) together()
        await met
        return response
      }
      // Whichever had to give way does its part right after.
      await Promise.allSettled([s.ui.sync(all.id), s.ui.sync(media.id)])
      for (const { id } of [all, media, all]) await s.ui.sync(id)
      for (const one of [path, second]) await s.host.hydrate(one)
      expect(await s.app.vault.adapter.read(path)).toBe('newer sample bytes')
      expect(await s.app.vault.adapter.read(second)).toBe('newer second bytes')
    } finally {
      await s.close()
    }
  })

  it.each(['first', 'last'] as const)(
    'agree on a deleted file that is brought back, its own connection hearing of it %s',
    async (order) => {
      const { s, all, media, server } = await shared()
      try {
        await s.host.evict(media.id, path)
        const item = server.delete(path)
        for (const { id } of [media, all]) await s.ui.sync(id)
        server.restore(item)
        const ids = order === 'first' ? [media.id, all.id] : [all.id, media.id]
        for (let round = 0; round < 2; round++) for (const id of ids) await s.ui.sync(id)
        const here = await s.app.vault.adapter.exists(path)
        expect(stubs(s)).toEqual(here ? [] : [path + '.abele-ref'])
      } finally {
        await s.close()
      }
    }
  )
})

it('does not enumerate pending hydration publications on a quiet offloaded exchange', async () => {
  const s = await offloadConnections(files)
  try {
    const media = await s.add('media', 'Media')
    await s.add('vault', '/', media.server)
    await s.host.evict(media.id, path)
    await media.server.edit(path, 'updated attachment')
    await s.ui.sync(media.id)
    const { HYDRATION_PUBLICATION_PREFIX } = await import('@/sync/external/representation')
    await s.withLedger(media.id, async (ledger) => {
      expect(await ledger.metadataKeys(HYDRATION_PUBLICATION_PREFIX)).not.toHaveLength(0)
    })
    const keys = vi.spyOn(IndexedDbStateStore.prototype, 'metadataKeys')
    const reads = vi.spyOn(IndexedDbStateStore.prototype, 'getMetaMany')
    const writes = vi.spyOn(IndexedDbStateStore.prototype, 'setMeta')
    try {
      await s.ui.sync(media.id)
      expect(keys.mock.calls.filter(([prefix]) => prefix === HYDRATION_PUBLICATION_PREFIX)).toEqual(
        []
      )
      expect(
        reads.mock.calls
          .flatMap(([requested]) => requested)
          .filter((key) => key.startsWith(HYDRATION_PUBLICATION_PREFIX))
      ).toEqual([])
      expect(
        writes.mock.calls.filter(([key]) => key.startsWith(HYDRATION_PUBLICATION_PREFIX))
      ).toEqual([])
    } finally {
      reads.mockRestore()
      writes.mockRestore()
      keys.mockRestore()
    }
  } finally {
    await s.close()
  }
})
