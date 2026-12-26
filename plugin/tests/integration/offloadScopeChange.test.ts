import { describe, expect, it, vi } from 'vitest'
import { offloadConnections } from '../helpers/offloadConnections'

const path = 'Media/sample.bin',
  content = 'sample attachment bytes',
  chosen = 'Notes/other.txt'
const files = [
  { path, content },
  { path: 'Notes/plain.txt', content: 'ordinary note' },
  { path: chosen, content: 'other sample note' },
]
type Connections = Awaited<ReturnType<typeof offloadConnections>>

const lacks = (server: { items: Map<string, { path: string; sha: string }> }, name: string) => {
  const { sha } = [...server.items.values()].find((one) => one.path === name)!
  return (route: string) =>
    route.endsWith('/content') || route.includes(sha)
      ? Response.json({ error: 'gone' }, { status: 404 })
      : null
}
/** One access to the whole vault that keeps a file only on the server. */
async function sample(): Promise<Connections & { vault: string }> {
  const s = await offloadConnections(files)
  const { id } = await s.add('vault', '/')
  await s.host.evict(id, path)
  return Object.assign(s, { vault: id })
}
const server = (s: Connections) => [...s.servers.values()][0]
const narrow = (s: Connections) => {
  const { file_id } = [...server(s).items.values()].find((one) => one.path === chosen)!
  return [{ kind: 'file' as const, id: file_id, path: chosen }]
}
const settled = (s: Connections, id: string) =>
  vi.waitFor(() => {
    const state = s.ui.deviceScopes.state(id)
    if (!state?.current || state.pending || state.activating) throw new Error('Not narrowed yet')
    return state.current.records[0]
  })

describe('choosing less to sync on this device while files are only on the server', () => {
  it('restores the current bytes when a paused connection drops an offloaded path', async () => {
    const s = await sample()
    try {
      await s.ui.pause(s.vault, true)
      await server(s).edit(path, 'new sample attachment bytes')
      await s.restart()
      const choice = s.ui.deviceScopes.change(s.vault, narrow(s))
      await expect(choice).rejects.toThrow('Resume this connection before uploading the selected files')
      expect(await s.app.vault.adapter.read(path)).toBe('new sample attachment bytes')
    } finally {
      await s.close()
    }
  }, 30000)

  it('brings the files back before the connection is replaced', async () => {
    const s = await sample()
    try {
      await s.ui.deviceScopes.change(s.vault, narrow(s))
      await s.running(await settled(s, s.vault))
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })

  it('finishes a change saved while the replaced connection still had such files', async () => {
    const s = await sample()
    try {
      // Earlier versions saved the replacement first and only then asked for the files.
      s.ui.deviceScopes.initialize(s.vault, narrow(s))
      await s.restart()
      await s.running(await settled(s, s.vault))
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })

  it('changes nothing when a file cannot come back', async () => {
    const s = await sample()
    try {
      server(s).intercept = lacks(server(s), path)
      await expect(s.ui.deviceScopes.change(s.vault, narrow(s))).rejects.toThrow()
      expect(s.ui.deviceScopes.state(s.vault)).toBeNull()
      server(s).intercept = undefined
      await s.running(s.vault)
      await s.ui.sync(s.vault)
      await s.restart()
      await s.running(s.vault)
      expect(s.ui.deviceScopes.state(s.vault)).toBeNull()
    } finally {
      await s.close()
    }
  })

  it('can go back to the whole vault when a file of the replaced connection cannot', async () => {
    const s = await sample()
    try {
      server(s).intercept = lacks(server(s), path)
      s.ui.deviceScopes.initialize(s.vault, narrow(s))
      await s.restart()
      await s.ui.deviceScopes.change(s.vault, [{ kind: 'vault', id: 'vault', path: '/' }])
      server(s).intercept = undefined
      await s.running(s.vault)
      await s.ui.sync(s.vault)
      expect(await s.app.vault.adapter.exists(path)).toBe(false)
      expect([...server(s).items.values()].map((one) => one.path)).toContain(path)
    } finally {
      await s.close()
    }
  })

  it.each(['downloaded', 'disconnected'] as const)(
    'can be %s before the narrower connection has synced again',
    async (how) => {
      const s = await sample()
      try {
        await s.ui.deviceScopes.change(s.vault, narrow(s))
        const child = await settled(s, s.vault)
        await s.running(child)
        await s.ui.sync(child)
        await s.host.evict(child, chosen)
        expect(await s.app.vault.adapter.exists(chosen)).toBe(false)
        await s.restart()
        if (how === 'disconnected') await s.ui.disconnect(s.vault)
        else {
          await s.running(child)
          await s.host.hydrate(chosen)
        }
        expect(await s.app.vault.adapter.read(chosen)).toBe('other sample note')
        if (how === 'disconnected') expect(s.registry.records()).toEqual([])
      } finally {
        await s.close()
      }
    }
  )
})
