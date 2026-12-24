import { expect, it, vi } from 'vitest'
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
