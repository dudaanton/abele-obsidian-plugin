import { describe, expect, it, vi } from 'vitest'
import { offloadConnections, type SampleServer } from './offloadConnections'

const files = [
  { path: 'Media/sample.bin', content: 'sample attachment bytes' },
  { path: 'Media/second.bin', content: 'second sample bytes' },
  { path: 'Notes/plain.txt', content: 'ordinary note' },
  { path: 'Notes/other.txt', content: 'other sample note' },
]
type Connections = Awaited<ReturnType<typeof offloadConnections>>
type Sample = { s: Connections; vault: string; media: string; server: SampleServer }

/** One access to the whole vault and one to a folder in it, both with files only on the server. */
async function sample(committing: boolean): Promise<Sample> {
  const s = await offloadConnections(files, { committing })
  const vault = await s.add('vault', '/'),
    media = await s.add('media', 'Media', vault.server)
  s.ui.runtimeStopLimitMs = 3000
  // The sync of one connection brings back what another one offloaded of the files they share, so
  // the folder's own connection comes last.
  await s.host.evict(vault.id, 'Notes/plain.txt')
  await s.host.evict(media.id, 'Media/second.bin')
  vault.server.issue({ kind: 'folder', id: 'media', path: 'Media' }, 'Sample share')
  return { s, vault: vault.id, media: media.id, server: vault.server }
}
const exists = (s: Connections, id: string) => s.registry.records().some((one) => one.id === id)
const running = (s: Connections, id: string) => s.running(id)
/** Every file still has its bytes somewhere: on this device or on the server. */
async function nothingLost({ s, server }: Sample) {
  for (const { path, content } of files) {
    if (await s.app.vault.adapter.exists(path)) {
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      continue
    }
    expect([...server.items.values()].map((one) => one.path)).toContain(path)
  }
}
async function kept({ s }: Sample, ...paths: string[]) {
  for (const { path, content } of files)
    if (paths.includes(path)) expect(await s.app.vault.adapter.read(path)).toBe(content)
}

const flows: {
  name: string
  act: (sample: Sample) => Promise<void>
  /** How the server may answer a key it deleted; without a deletion it makes no difference. */
  ends: ('scope_deleted' | 'unauthorized')[]
  /** What holds after the restart alone, before anyone tries again. */
  restarted: (sample: Sample) => Promise<void>
  done: (sample: Sample) => Promise<void>
}[] = [
  {
    name: 'deleting a shared item',
    ends: ['scope_deleted', 'unauthorized'],
    act: async ({ s, vault, server }) => {
      const [share] = await s.ui.itemSets.shares(vault)
      const { item } = server.tokens.get('issued-1')!
      if (!share || item.removed) return
      await vi.waitFor(() => {
        if (!s.ui.itemSets.deleteFacts(share.id, item.id)?.canWrite) throw new Error('Not read yet')
      })
      await s.ui.itemSets.deleteFromServer(share.id, item.id)
    },
    restarted: async ({ s, vault, media, server }) => {
      await running(s, vault)
      if (!server.deletions.length) await running(s, media)
    },
    done: async (one) => {
      expect(one.server.deletions).toEqual(['Media'])
      await kept(one, 'Media/sample.bin', 'Media/second.bin')
      await running(one.s, one.vault)
      await one.s.ui.sync(one.vault)
      await kept(one, 'Media/sample.bin', 'Media/second.bin')
      // The server ended the folder's own access, and nothing holds that connection here.
      await one.s.ui.disconnect(one.media)
      expect(exists(one.s, one.media)).toBe(false)
    },
  },
  {
    name: 'deleting a connection',
    ends: ['scope_deleted', 'unauthorized'],
    act: async ({ s, media }) => {
      if (exists(s, media)) await s.ui.deleteFromServer(media)
    },
    restarted: async ({ s, vault, media, server }) => {
      await running(s, vault)
      // Nothing was sent, so the connection goes on until someone asks again.
      if (exists(s, media) && !server.deletions.length && !sent(s, media)) await running(s, media)
    },
    done: async (one) => {
      expect(one.server.deletions).toEqual(['Media'])
      expect(exists(one.s, one.media)).toBe(false)
      await kept(one, 'Media/sample.bin', 'Media/second.bin')
      await running(one.s, one.vault)
      await one.s.ui.sync(one.vault)
      await kept(one, 'Media/sample.bin', 'Media/second.bin')
      expect([...one.server.items.values()].map((item) => item.path).sort()).toEqual([
        'Notes/other.txt',
        'Notes/plain.txt',
      ])
    },
  },
  {
    name: 'narrowing what the device syncs',
    ends: ['scope_deleted'],
    act: async ({ s, vault, server }) => {
      const other = [...server.items.values()].find((one) => one.path === 'Notes/other.txt')!
      await s.ui.deviceScopes.change(vault, [{ kind: 'file', id: other.file_id, path: other.path }])
    },
    restarted: async ({ s, media }) => running(s, media),
    done: async (one) => {
      const state = one.s.ui.deviceScopes.state(one.vault)
      expect(state?.current?.records).toHaveLength(1)
      expect(state?.pending).toBeUndefined()
      await running(one.s, state!.current!.records[0])
      await kept(one, 'Media/sample.bin', 'Notes/plain.txt')
      expect(one.server.deletions).toEqual([])
      expect(one.server.items.size).toBe(files.length)
    },
  },
]
const sent = (s: Connections, id: string) =>
  (
    s.registry.storage(id).loadLocalStorage('abele-sync-token-state:server-delete') as {
      phase?: string
    } | null
  )?.phase === 'sent'

/** Kill the app after every durable step of everything that takes a connection's files away.
 * `committing`: what the connections save becomes durable only once it is committed, as in the
 * app, so a request the server accepted may be known to nobody here. */
export function killedDepartures({ committing = false } = {}) {
  describe.each(flows)('$name', ({ act, ends, restarted, done }) => {
    it.each(ends)(
      'can be killed after every durable step and tried again (ended access is %s)',
      async (ended) => {
        let steps = 0
        for (;;) {
          const one = await sample(committing)
          one.server.deletedKeysAre = ended
          try {
            one.s.killAfter(++steps)
            const failure = await act(one).then(
              () => null,
              (error: unknown) => error
            )
            const killed = one.s.killed
            if (killed === null) {
              one.s.killAfter(Infinity)
              if (failure) throw failure
              await done(one)
              break
            }
            try {
              await one.s.restart()
              one.s.ui.runtimeStopLimitMs = 3000
              await nothingLost(one)
              await restarted(one)
              await nothingLost(one)
              await act(one)
              await nothingLost(one)
              await done(one)
            } catch (error) {
              throw new Error(`Killed at step ${steps}, after ${killed}`, { cause: error })
            }
          } finally {
            await one.s.close()
          }
        }
        expect(steps).toBeGreaterThan(5)
      },
      180000
    )
  })
}
