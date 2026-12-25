import { expect, it, vi } from 'vitest'
import { SERVER_DELETE, savedDeletion } from '@/sync/serverDeletion'
import { offloadConnections, type SampleServer } from './offloadConnections'

const files = [
  { path: 'Media/sample.bin', content: 'sample attachment bytes' },
  { path: 'Media/second.bin', content: 'second sample bytes' },
  { path: 'Notes/plain.txt', content: 'ordinary note' },
  { path: 'Notes/other.txt', content: 'other sample note' },
  { path: 'Elsewhere/apart.txt', content: 'note on another server' },
]
type Connections = Awaited<ReturnType<typeof offloadConnections>>
type Setup = 'folder beside the vault' | 'narrowed vault'
/** Which connection keeps a file of the deleted folder only on the server. Not both: they reach
 * the same files, and the sync of one brings back what the other offloaded. */
type Offloader = 'target' | 'beside'
type Sample = {
  s: Connections
  server: SampleServer
  setup: Setup
  /** The connection whose files are deleted on the server. */
  target: string
  /** What syncs on through all of it, and a file of it that the deletion does not take. */
  unrelated: { id: string; path: string }
  /** Another connection that reaches the files the deletion takes. */
  beside: string
}

/** The four ways a deletion ends; an answer nobody got may hide either outcome. */
export const endings = {
  confirmed: () => {},
  refused: ({ server }: Sample) => {
    server.intercept = (route) =>
      route.endsWith('/delete')
        ? Response.json({ error: { code: 'forbidden' } }, { status: 403 })
        : null
  },
  'unknown and applied': ({ s }: Sample) => s.loseAnswer('/v2/connection/delete'),
  'unknown and not applied': ({ server }: Sample) => {
    server.intercept = (route) =>
      route.endsWith('/delete') ? new Response(null, { status: 502 }) : null
  },
  'abandoned before sending': ({ server }: Sample) => {
    const contents = [...server.items.values()].map((one) => one.sha)
    server.intercept = (route) =>
      route.endsWith('/content') || contents.some((sha) => route.includes(sha))
        ? new Response(null, { status: 404 })
        : null
  },
} satisfies Record<string, (one: Sample) => void>
const actions = ['retry', 'disconnect', 'resume', 'nothing'] as const

async function sample(setup: Setup, offloader: Offloader, committing: boolean): Promise<Sample> {
  const s = await offloadConnections(files, { committing })
  try {
    return await prepared(s, setup, offloader)
  } catch (error) {
    await s.close()
    throw error
  }
}
async function prepared(s: Connections, setup: Setup, offloader: Offloader): Promise<Sample> {
  const vault = await s.add('vault', '/'),
    media = await s.add('media', 'Media', vault.server)
  s.ui.runtimeStopLimitMs = 3000
  const { server } = vault
  if (setup === 'narrowed vault') {
    const apart = await s.add('apart', 'Elsewhere')
    const plain = [...server.items.values()].find((one) => one.path === 'Notes/plain.txt')!
    await s.ui.deviceScopes.change(vault.id, [
      { kind: 'file', id: plain.file_id, path: plain.path },
    ])
    const [child] = s.ui.deviceScopes.state(vault.id)!.current!.records
    await s.running(child)
    await s.ui.sync(child)
    if (offloader === 'target') await s.host.evict(child, 'Notes/plain.txt')
    else await s.host.evict(media.id, 'Media/second.bin')
    return {
      s,
      server,
      setup,
      target: vault.id,
      unrelated: { id: apart.id, path: 'Elsewhere/apart.txt' },
      beside: media.id,
    }
  }
  await s.host.evict(vault.id, 'Notes/plain.txt')
  if (offloader === 'target') await s.host.evict(media.id, 'Media/second.bin')
  else await s.host.evict(vault.id, 'Media/sample.bin')
  return {
    s,
    server,
    setup,
    target: media.id,
    unrelated: { id: vault.id, path: 'Notes/other.txt' },
    beside: vault.id,
  }
}

const exists = ({ s }: Sample, id: string) => s.registry.records().some((one) => one.id === id)
const waits = ({ s, target }: Sample) => savedDeletion(s.registry.storage(target))?.phase === 'sent'
const taken = ({ setup }: Sample, path: string) =>
  setup === 'narrowed vault' ? !path.startsWith('Elsewhere/') : path.startsWith('Media/')
const listed = ({ s }: Sample) =>
  [...s.servers.values()].flatMap((one) => [...one.items.values()].map((item) => item.path))

/** Every file has its bytes somewhere, and on this device once the server deleted it. */
async function nothingLost(one: Sample) {
  const { adapter } = one.s.app.vault
  for (const { path, content } of files) {
    const local = await adapter.exists(path)
    if (local) expect(await adapter.read(path)).toBe(content)
    else expect(listed(one)).toContain(path)
  }
}
/** An edit on this device reaches the server through this connection. */
async function syncs({ s }: Sample, id: string, path: string) {
  const { address } = s.registry.records().find((one) => one.id === id)!
  const server = s.servers.get(address!)!
  const content = files.find((one) => one.path === path)!.content + ', edited'
  await s.running(id)
  await s.app.vault.adapter.write(path, content)
  await vi.waitFor(
    async () => {
      await s.ui.sync(id)
      const sent = [...server.items.values()].flatMap((item) =>
        item.path === path ? [new TextDecoder().decode(server.bytes.get(item.sha))] : []
      )
      expect(sent).toEqual([content])
    },
    { timeout: 3000 }
  )
}

async function act(one: Sample, action: (typeof actions)[number]) {
  const { s, target } = one
  if (!exists(one, target)) return
  if (action === 'retry') await s.ui.deleteFromServer(target)
  if (action === 'disconnect') await s.ui.disconnect(target)
  if (action === 'resume') {
    // A deletion that may have been applied says so instead of syncing on.
    const resumed = s.ui.pause(target, false)
    if (waits(one)) await expect(resumed).rejects.toThrow('This connection is stopped')
    else await resumed
  }
}

async function check(one: Sample, action: (typeof actions)[number]) {
  const { s, server, target, unrelated, beside } = one
  const applied = () => server.deletions.length > 0
  await nothingLost(one)
  await act(one, action)
  await nothingLost(one)
  if (action === 'retry' || action === 'disconnect') expect(exists(one, target)).toBe(false)
  if (action === 'retry') expect(applied()).toBe(true)
  await syncs(one, unrelated.id, unrelated.path)
  if (exists(one, target) && !waits(one)) {
    // Nothing was sent, so it goes on by itself.
    expect(applied()).toBe(false)
    expect(s.registry.storage(target).loadLocalStorage(SERVER_DELETE)).toBeNull()
    await s.running(
      one.setup === 'narrowed vault' ? s.ui.deviceScopes.state(target)!.current!.records[0] : target
    )
  } else if (exists(one, target)) {
    // Only its answer or a disconnect ends this one, and either still can.
    expect(s.ui.runtimes.has(target)).toBe(false)
    await s.ui.deleteFromServer(target)
    expect(exists(one, target)).toBe(false)
    expect(applied()).toBe(true)
  }
  if (applied()) {
    for (const { path, content } of files)
      if (taken(one, path)) expect(await s.app.vault.adapter.read(path)).toBe(content)
    // What stays here only is not brought to the server again.
    if (beside === unrelated.id) await s.ui.sync(beside)
    expect(listed(one).filter((path) => taken(one, path))).toEqual([])
  } else if (await s.app.vault.adapter.exists('Media/second.bin'))
    await syncs(one, beside, 'Media/second.bin')
  expect(server.deletions.length).toBeLessThanOrEqual(1)
  expect(server.futileRevocations).toEqual([])
}

/** Kill the app after every durable step of a deletion that ends this way. Each step is followed
 * by one of the actions in turn; `ABELE_KILL_TURN=1` to `3` shifts them, so that the four turns
 * together try every action after every step. `committing`: what the connections save becomes
 * durable only once it is committed, as in the app, so the server may have accepted a request
 * before the mark that it was sent is. */
export function killedDeletions(
  setup: Setup,
  ending: keyof typeof endings,
  { committing = false } = {}
) {
  const turn = Number(process.env.ABELE_KILL_TURN ?? 0)
  // The odd and the even steps are cases of their own, so that a slow machine finishes each in time.
  it.each([1, 2])(
    `can be killed after every durable step (${setup}, ${ending}, turn ${turn}, every second from %i)`,
    async (first) => {
      let steps = first
      for (; ; steps += 2) {
        // Every action meets a file offloaded through either connection.
        const one = await sample(setup, steps % 8 < 4 ? 'target' : 'beside', committing)
        const { s, server, target } = one
        const action = actions[(steps + turn) % actions.length]
        try {
          endings[ending](one)
          s.killAfter(steps)
          const failure = await s.ui.deleteFromServer(target).then(
            () => null,
            (error: unknown) => error
          )
          const { killed } = s
          s.killAfter(Infinity)
          try {
            if (killed === null) expect(!failure).toBe(ending === 'confirmed')
            else {
              await s.restart()
              s.ui.runtimeStopLimitMs = 3000
            }
            server.intercept = null
            s.loseAnswer('')
            s.ui.deletionArrivalLimitMs = 0
            await check(one, action)
          } catch (error) {
            throw new Error(`Killed at step ${steps}, after ${killed}, then ${action}`, {
              cause: error,
            })
          }
          if (killed === null) break
        } finally {
          await s.close()
        }
      }
      expect(steps).toBeGreaterThan(5)
    },
    180000
  )
}
