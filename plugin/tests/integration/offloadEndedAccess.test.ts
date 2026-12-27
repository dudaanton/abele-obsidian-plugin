import { describe, expect, it, vi } from 'vitest'
import { IDBDatabase } from 'fake-indexeddb'
import { stateDatabaseName } from '@/sync/IndexedDbStateStore'
import { Notice } from '../mocks/obsidian'
import { offloadConnections } from '../helpers/offloadConnections'

const path = 'Media/sample.bin',
  content = 'sample attachment bytes'
const files = [
  { path, content },
  { path: 'Notes/plain.txt', content: 'ordinary note' },
]
const ended = (s: Awaited<ReturnType<typeof offloadConnections>>, id: string) =>
  vi.waitFor(() => {
    const record = s.registry.records().find((one) => one.id === id)
    if (!['needs-token', 'scope_unavailable'].includes(record?.status ?? ''))
      throw new Error('Still ' + record?.status)
  })

it.each(['scope_deleted', 'unauthorized'] as const)(
  'lets a connection go whose access ended while the app was closed (%s)',
  async (code) => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media'),
        notes = await s.add('notes', 'Notes')
      await s.host.evict(media.id, path)
      await s.host.hydrate(path)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      await s.restart(() => {
        for (const key of media.server.access.keys()) media.server.revoked.set(key, code)
      })
      await ended(s, media.id)
      await s.restart()
      await s.ui.disconnect(media.id)
      expect(s.registry.records().map((one) => one.id)).toEqual([notes.id])
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      // What it left behind holds up neither the others nor a new one.
      await s.restart()
      await s.running(notes.id)
      const again = await s.add('again', 'Media')
      await s.running(again.id)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  }
)

it('drops a forgotten overlapping connection from the surviving host after restart', async () => {
  const s = await offloadConnections(files)
  try {
    const media = await s.add('media', 'Media')
    const vault = await s.add('vault', '/', media.server)
    for (const [key, scope] of media.server.access)
      if (scope.path === 'Media') media.server.revoked.set(key, 'unauthorized')
    await s.restart()
    await ended(s, media.id)
    await s.restart()
    await s.running(vault.id)
    const peers = () => Reflect.get(s.host, 'peerRecords') as { id: string }[]
    expect(peers().map((record) => record.id)).toContain(media.id)
    const forgottenLedger = s.registry.records().find((record) => record.id === media.id)!.ledgerId
    await s.ui.disconnect(media.id)
    expect(peers().map((record) => record.id)).toEqual([vault.id])
    const transactions = vi.spyOn(IDBDatabase.prototype, 'transaction')
    try {
      await s.ui.sync(vault.id)
      expect(
        transactions.mock.contexts.filter((db) => db.name === stateDatabaseName(forgottenLedger))
      ).toEqual([])
    } finally {
      transactions.mockRestore()
    }
  } finally {
    await s.close()
  }
})

it('keeps a connection that needs a new token while a file is only on its server', async () => {
  const s = await offloadConnections(files)
  try {
    const media = await s.add('media', 'Media')
    await s.host.evict(media.id, path)
    await s.restart(() => {
      for (const key of media.server.access.keys()) media.server.revoked.set(key, 'unauthorized')
    })
    await ended(s, media.id)
    await expect(s.ui.disconnect(media.id)).rejects.toThrow()
    expect(s.registry.records().map((one) => one.id)).toEqual([media.id])
  } finally {
    await s.close()
  }
})

describe('a connection whose folder was deleted on the server while the app is running', () => {
  /** Its file is only on the server, and its own access cannot download it any more. */
  const cut = async (beside: 'another server' | 'the same files') => {
    Notice.shown.length = 0
    const s = await offloadConnections(files)
    const media = await s.add('media', 'Media'),
      other =
        beside === 'another server'
          ? await s.add('notes', 'Notes')
          : await s.add('vault', '/', media.server)
    await s.host.evict(media.id, path)
    media.server.confirmsOnlyCurrent = true
    if (beside === 'the same files') media.server.rename(path, 'Shared/sample.bin')
    for (const [key, scope] of media.server.access)
      if (scope.id === 'media') media.server.revoked.set(key, 'scope_deleted')
    return { s, media, other }
  }
  const away = () => Notice.shown.filter((one) => one.startsWith('Only on the server'))

  it.each(['its sync', 'its shared items', 'nothing yet', 'a restart'] as const)(
    'can be disconnected at once and says what stays away (noticed by %s)',
    async (noticed) => {
      const { s, media, other } = await cut('another server')
      try {
        if (noticed === 'its sync') await s.ui.sync(media.id).catch(() => {})
        if (noticed === 'its shared items') await s.ui.scopeDeleted(media.id)
        if (noticed === 'a restart') await s.restart()
        await s.ui.disconnect(media.id)
        expect(s.registry.records().map((one) => one.id)).toEqual([other.id])
        await vi.waitFor(() =>
          expect(away()).toEqual([
            `Only on the server, and could not be brought back to this device before disconnecting: ${path}`,
          ])
        )
        // What it left behind holds nobody up, now or after a restart.
        await s.running(other.id)
        await s.ui.sync(other.id)
        await s.restart()
        await s.running(other.id)
        await s.ui.sync(other.id)
      } finally {
        await s.close()
      }
    }
  )

  it('restarts during hand-over and brings the file back through the surviving connection', async () => {
    const { s, media } = await cut('the same files')
    const reading = vi.fn()
    let closing: Promise<void> | undefined
    let release!: (response: Response) => void
    const answer = new Promise<Response>((resolve) => {
      release = resolve
    })
    try {
      media.server.intercept = (route, init) => {
        if (!route.endsWith('/content')) return null
        const signal = init?.signal
        reading()
        return new Promise<Response>((resolve, reject) => {
          if (signal?.aborted) reject(signal.reason)
          else signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
          void answer.then(resolve)
        })
      }
      await s.ui.disconnect(media.id)
      await vi.waitFor(() => expect(reading).toHaveBeenCalled())
      const closed = vi.fn()
      closing = s
        .restart(() => {
          media.server.intercept = null
        })
        .then(closed)
      void closing.catch(() => {})
      await vi.waitFor(() => expect(closed).toHaveBeenCalled())
      await vi.waitFor(async () => {
        expect(await s.app.vault.adapter.read('Shared/sample.bin')).toBe(content)
      })
    } finally {
      release(new Response(null, { status: 404 }))
      media.server.intercept = null
      try {
        await closing
      } finally {
        await s.close()
      }
    }
  })

  it('says nothing about a file that another connection reaches', async () => {
    const { s, media, other } = await cut('the same files')
    let manifests = 0
    try {
      media.server.intercept = (route) => {
        if (route === '/v2/manifest') manifests++
        return null
      }
      await s.ui.disconnect(media.id)
      expect(s.registry.records().map((one) => one.id)).toEqual([other.id])
      await vi.waitFor(() => expect(manifests).toBeGreaterThan(0))
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(away()).toEqual([])
    } finally {
      await s.close()
    }
  })
})
