import { describe, expect, it, vi } from 'vitest'
import { ServerDeleteWait } from '@/components/sync/serverDelete'
import { SERVER_DELETE, type ServerDeletion } from '@/sync/serverDeletion'
import { OnlyOnServer } from '@/sync/external/onlyOnServer'
import { STARTUP_STOP } from '@/sync/startupSafety'
import { offloadConnections } from '../helpers/offloadConnections'

const path = 'Media/sample.bin',
  second = 'Media/second.bin',
  stub = path + '.abele-ref',
  content = 'sample attachment bytes'
const files = [
  { path, content },
  { path: second, content: 'second sample bytes' },
  { path: 'Notes/plain.txt', content: 'ordinary note' },
]
const unavailable = (route: string) =>
  route.endsWith('/content') ? Response.json({ error: 'gone' }, { status: 404 }) : null

describe('deleting a shared item that holds offloaded files', () => {
  it('brings back only the files the deletion takes away', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/')
      await s.host.evict(vault.id, path)
      await s.host.evict(vault.id, 'Notes/plain.txt')
      const resume = await s.ui.protectLocalFilesForItemDeletion(vault.id, [], ['Media'])
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      expect(vault.server.downloads).toEqual([path])
      for (const one of [path, second]) vault.server.delete(one)
      await resume(true)
      await s.running(vault.id)
      await s.ui.sync(vault.id)
      await s.restart()
      await s.running(vault.id)
      await s.ui.sync(vault.id)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      expect(await s.app.vault.adapter.exists('Notes/plain.txt')).toBe(false)
      expect([...vault.server.items.values()].map((one) => one.path)).toEqual(['Notes/plain.txt'])
    } finally {
      await s.close()
    }
  })

  it('brings back a file of a paused connection too', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/')
      await s.host.evict(vault.id, path)
      await s.ui.pause(vault.id, true)
      await s.ui.protectLocalFilesForItemDeletion(vault.id, [], ['Media'])
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })

  it('is refused while such a file cannot be brought back, and sync goes on', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/')
      await s.host.evict(vault.id, path)
      vault.server.intercept = unavailable
      await expect(s.ui.protectLocalFilesForItemDeletion(vault.id, [], ['Media'])).rejects.toThrow(
        path
      )
      expect(await s.app.vault.adapter.exists(stub)).toBe(true)
      vault.server.intercept = null
      await s.running(vault.id)
      await s.ui.sync(vault.id)
      await s.host.hydrate(path)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })

  it('is refused while the connection that offloaded the file is not running', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/')
      await s.host.evict(vault.id, path)
      await s.ui.stopRuntime(vault.id)
      await expect(s.ui.protectLocalFilesForItemDeletion(vault.id, [], ['Media'])).rejects.toThrow(
        path
      )
    } finally {
      await s.close()
    }
  })

  it('keeps a file that another server holds alone', async () => {
    const s = await offloadConnections(files)
    try {
      const one = await s.add('one', 'Media'),
        two = await s.add('two', 'Media')
      await s.host.evict(one.id, path)
      const resume = await s.ui.protectLocalFilesForItemDeletion(two.id, [], ['Media'])
      for (const lost of [path, second]) two.server.delete(lost)
      await resume(true)
      for (let start = 0; start < 2; start++) {
        await Promise.all([s.running(one.id), s.running(two.id)])
        await s.ui.sync(two.id)
        await s.ui.sync(one.id)
        await s.restart()
      }
      await Promise.all([s.running(one.id), s.running(two.id)])
      // Offloading a copy kept from that deletion does not send it back to the second server.
      expect(await s.host.evict(one.id, second)).toMatchObject({ status: 'complete' })
      await s.ui.sync(two.id)
      expect([...two.server.items.values()]).toEqual([])
      expect([...one.server.items.values()].map((item) => item.path)).toContain(path)
      await s.host.hydrate(path)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })
})

describe('deleting a whole connection from the server', () => {
  it('brings back files another connection of the same server offloaded', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/'),
        media = await s.add('media', 'Media', vault.server)
      await s.host.evict(vault.id, path)
      await s.host.evict(vault.id, 'Notes/plain.txt')
      await s.ui.deleteFromServer(media.id)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      expect(vault.server.downloads).toEqual([path])
      expect([...vault.server.items.values()].map((one) => one.path)).toEqual(['Notes/plain.txt'])
      await s.running(vault.id)
      await s.ui.sync(vault.id)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })

  it('sends nothing when such a file cannot be brought back', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/'),
        media = await s.add('media', 'Media', vault.server)
      await s.host.evict(vault.id, path)
      vault.server.intercept = unavailable
      await expect(s.ui.deleteFromServer(media.id)).rejects.toThrow(path)
      expect(vault.server.items.size).toBe(3)
      vault.server.intercept = null
      await s.running(vault.id)
      await s.ui.deleteFromServer(media.id)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })
})

describe('what a deletion takes changes while it is being prepared', () => {
  /** Another device moves the offloaded note into the deleted folder at the given moment. */
  const moveWhen = async (kind: 'connection' | 'item', stage: 'stopped' | 'fenced') => {
    const s = await offloadConnections(files)
    const vault = await s.add('vault', '/'),
      media = await s.add('media', 'Media', vault.server)
    await s.host.evict(vault.id, 'Notes/plain.txt')
    const move = () => {
      if ([...vault.server.items.values()].some((one) => one.path === 'Notes/plain.txt'))
        vault.server.rename('Notes/plain.txt', 'Media/plain.txt')
    }
    if (stage === 'stopped') {
      const stop = s.ui.stopRuntime
      s.ui.stopRuntime = async (id, leaving) => {
        await stop(id, leaving)
        if (id === vault.id) move()
      }
    } else {
      const fence = s.ui.fencePublicationJournal
      s.ui.fencePublicationJournal = async (id, paths) => {
        await fence(id, paths)
        move()
      }
    }
    const share = vault.server.issue({ kind: 'folder', id: 'media', path: 'Media' }, 'Sample share')
    const act = async () => {
      if (kind === 'connection') return s.ui.deleteFromServer(media.id)
      await s.ui.itemSets.shares(vault.id)
      await vi.waitFor(() =>
        expect(s.ui.itemSets.deleteFacts(share.id, share.item.id)?.canWrite).toBe(true)
      )
      return s.ui.itemSets.deleteFromServer(share.id, share.item.id)
    }
    return { s, vault, act }
  }
  it.each([
    ['connection', 'stopped'],
    ['connection', 'fenced'],
    ['item', 'stopped'],
    ['item', 'fenced'],
  ] as const)('refuses to delete the only copy of it (%s, %s)', async (kind, stage) => {
    const { s, vault, act } = await moveWhen(kind, stage)
    try {
      await expect(act()).rejects.toBeInstanceOf(OnlyOnServer)
      expect(vault.server.deletions).toEqual([])
      await s.running(vault.id)
      await s.ui.sync(vault.id)
      await act()
      expect(vault.server.deletions).toEqual(['Media'])
      expect(await s.app.vault.adapter.read('Media/plain.txt')).toBe('ordinary note')
    } finally {
      await s.close()
    }
  })

  it('is not held up by another connection whose access has ended', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/'),
        media = await s.add('media', 'Media', vault.server),
        notes = await s.add('notes', 'Notes', vault.server)
      await s.host.evict(vault.id, path)
      for (const [key, scope] of vault.server.access)
        if (scope.id === 'notes') vault.server.revoked.set(key, 'unauthorized')
      await s.ui.deleteFromServer(media.id)
      expect(vault.server.deletions).toEqual(['Media'])
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      expect(s.registry.records().map((one) => one.id)).toEqual([vault.id, notes.id])
      await s.running(vault.id)
    } finally {
      await s.close()
    }
  })
})

describe('a connection deletion the app did not live to finish', () => {
  const attempt = (s: Awaited<ReturnType<typeof offloadConnections>>, id: string) =>
    s.registry.storage(id).loadLocalStorage(SERVER_DELETE) as ServerDeletion | null

  it('leaves the connection running when the app was killed while its own files came back', async () => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media')
      await s.host.evict(media.id, path)
      s.dieWhen((document) => (document.operations.at(-1)?.kind === 'hydration' ? 'after' : null))
      await expect(s.ui.deleteFromServer(media.id)).rejects.toMatchObject({
        deletionOutcome: 'not-deleted',
      })
      // What a killed app would have left behind.
      s.registry.storage(media.id).saveLocalStorage(SERVER_DELETE, {
        key: 'sample-attempt',
        phase: 'preparing',
      })
      await s.restart()
      await s.running(media.id)
      expect(attempt(s, media.id)).toBeNull()
      expect(media.server.deletions).toEqual([])
      await s.ui.deleteFromServer(media.id)
      expect(s.registry.records()).toEqual([])
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })

  it('recognizes an attempt an earlier version saved and never sent', async () => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media')
      await s.host.evict(media.id, path)
      await s.restart(() => {
        s.registry.storage(media.id).saveLocalStorage(SERVER_DELETE, { key: 'sample-attempt' })
        s.registry.setStatus(media.id, 'error')
      })
      await s.running(media.id)
      expect(attempt(s, media.id)).toBeNull()
      expect(media.server.deletions).toEqual([])
      expect(await s.host.evict(media.id, second)).toMatchObject({ status: 'complete' })
    } finally {
      await s.close()
    }
  })

  it('keeps an attempt of an earlier version that may have been sent', async () => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media')
      await s.host.evict(media.id, path)
      await s.ui.stopRuntime(media.id, true)
      await s.restart(() =>
        s.registry.storage(media.id).saveLocalStorage(SERVER_DELETE, { key: 'sample-attempt' })
      )
      for (let start = 0; start < 2; start++) await s.ui.connectionsChanged()
      expect(attempt(s, media.id)).toEqual({ key: 'sample-attempt' })
      expect(s.ui.runtimes.has(media.id)).toBe(false)
      await s.ui.deleteFromServer(media.id)
      expect(s.registry.records()).toEqual([])
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })

  it.each([
    ['scope_deleted', false],
    ['unauthorized', false],
    ['unauthorized', true],
  ] as const)(
    'finishes from the receipt although the answer was lost and the key is %s (restart %s)',
    async (ended, restart) => {
      const s = await offloadConnections(files)
      try {
        const vault = await s.add('vault', '/'),
          media = await s.add('media', 'Media', vault.server)
        vault.server.deletedKeysAre = ended
        await s.host.evict(vault.id, 'Notes/plain.txt')
        s.loseAnswer('/v2/connection/delete')
        await expect(s.ui.deleteFromServer(media.id)).rejects.toMatchObject({
          deletionOutcome: 'unknown',
        })
        expect(vault.server.deletions).toEqual(['Media'])
        if (restart) await s.restart()
        await s.running(vault.id)
        expect(attempt(s, media.id)).toMatchObject({ phase: 'sent' })
        await s.ui.deleteFromServer(media.id)
        expect(vault.server.deletions).toEqual(['Media'])
        expect(s.registry.records().map((one) => one.id)).toEqual([vault.id])
        expect(await s.app.vault.adapter.exists('Notes/plain.txt')).toBe(false)
      } finally {
        await s.close()
      }
    }
  )

  it('checks again what a request that never arrived would take', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/'),
        media = await s.add('media', 'Media', vault.server)
      vault.server.intercept = (route) =>
        route === '/v2/connection/delete' ? new Response(null, { status: 502 }) : null
      await expect(s.ui.deleteFromServer(media.id)).rejects.toMatchObject({
        deletionOutcome: 'unknown',
      })
      await s.running(vault.id)
      await s.host.evict(vault.id, path)
      await expect(s.ui.deleteFromServer(media.id)).rejects.toThrow()
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      vault.server.intercept = null
      await s.ui.deleteFromServer(media.id)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      expect(s.registry.records().map((one) => one.id)).toEqual([vault.id])
    } finally {
      await s.close()
    }
  })

  it('goes on syncing when the server declines the request', async () => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media')
      await s.host.evict(media.id, path)
      media.server.intercept = (route) =>
        route === '/v2/connection/delete'
          ? Response.json({ error: { code: 'forbidden' } }, { status: 403 })
          : null
      await expect(s.ui.deleteFromServer(media.id)).rejects.toMatchObject({
        deletionOutcome: 'not-deleted',
      })
      expect(attempt(s, media.id)).toBeNull()
      await s.running(media.id)
      await s.ui.sync(media.id)
    } finally {
      await s.close()
    }
  })

  it.each(['resume', 'disconnect'] as const)(
    'can be left behind while it is still being prepared (%s)',
    async (choice) => {
      const s = await offloadConnections(files)
      try {
        const media = await s.add('media', 'Media')
        await s.host.evict(media.id, path)
        s.ui.runtimeStopLimitMs = 20
        let release!: () => void
        const held = new Promise<void>((done) => (release = done))
        const guard = s.ui.connectionChangeGuard
        s.ui.connectionChangeGuard = async (...args) => {
          await held
          return guard(...args)
        }
        await expect(s.ui.deleteFromServer(media.id)).rejects.toBeInstanceOf(ServerDeleteWait)
        expect(attempt(s, media.id)).toMatchObject({ phase: 'preparing' })
        s.ui.runtimeStopLimitMs = 5000
        release()
        s.ui.connectionChangeGuard = guard
        if (choice === 'resume') {
          await s.ui.pause(media.id, false)
          await s.running(media.id)
          expect(attempt(s, media.id)).toBeNull()
        } else {
          await s.ui.disconnect(media.id)
          expect(s.registry.records()).toEqual([])
        }
        expect(await s.app.vault.adapter.read(path)).toBe(content)
        expect(media.server.deletions).toEqual([])
      } finally {
        await s.close()
      }
    }
  )
})

it.each(['resume', 'disconnect'] as const)(
  'waits for a stop that outlived its deletion before the connection goes on (%s)',
  async (choice) => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media')
      await s.host.evict(media.id, path)
      s.ui.runtimeStopLimitMs = 20
      let release!: () => void
      const held = new Promise<void>((done) => (release = done))
      const stop = s.ui.stopRuntime
      s.ui.stopRuntime = async (...args) => {
        await held
        return stop(...args)
      }
      await expect(s.ui.deleteFromServer(media.id)).rejects.toBeInstanceOf(ServerDeleteWait)
      s.ui.runtimeStopLimitMs = 5000
      s.ui.stopRuntime = stop
      const chosen = choice === 'resume' ? s.ui.pause(media.id, false) : s.ui.disconnect(media.id)
      setTimeout(release, 50)
      await chosen
      if (choice === 'disconnect') expect(s.registry.records()).toEqual([])
      else {
        await s.running(media.id)
        // It really runs, and nothing of the abandoned attempt stops it afterwards.
        await new Promise((done) => setTimeout(done, 100))
        expect(s.ui.runtimes.has(media.id)).toBe(true)
        await s.ui.disconnect(media.id)
        expect(s.registry.records()).toEqual([])
      }
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      expect(media.server.deletions).toEqual([])
    } finally {
      await s.close()
    }
  }
)

it('does not give up a connection that is not running while it holds an offloaded file', async () => {
  const s = await offloadConnections(files)
  try {
    const media = await s.add('media', 'Media')
    const stop = (reason: string | null) =>
      s.registry.storage(media.id).saveLocalStorage(STARTUP_STOP, reason)
    await s.host.evict(media.id, path)
    await s.restart(() => stop('Sample reason'))
    // Narrowing what the device syncs revokes and forgets the connection right after this.
    await expect(s.ui.prepareDisconnect(media.id)).rejects.toThrow('only on the server')
    await s.restart(() => stop(null))
    await s.running(media.id)
    await s.ui.prepareDisconnect(media.id)
    expect(await s.app.vault.adapter.read(path)).toBe(content)
  } finally {
    await s.close()
  }
})
