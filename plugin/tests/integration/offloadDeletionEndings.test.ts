import { describe, expect, it, vi } from 'vitest'
import { OnlyOnServer } from '@/sync/external/onlyOnServer'
import { offloadConnections } from '../helpers/offloadConnections'

const files = [
  { path: 'Media/sample.bin', content: 'sample attachment bytes' },
  { path: 'Shared/other.bin', content: 'other sample bytes' },
]
type Connections = Awaited<ReturnType<typeof offloadConnections>>
const on = (server: { items: Map<string, { path: string }> }) =>
  [...server.items.values()].map((one) => one.path).sort()
async function deleteItem(
  s: Connections,
  issuer: string,
  share: { id: string; item: { id: string } }
) {
  await s.ui.itemSets.shares(issuer)
  await vi.waitFor(() =>
    expect(s.ui.itemSets.deleteFacts(share.id, share.item.id)?.canWrite).toBe(true)
  )
  await s.ui.itemSets.deleteFromServer(share.id, share.item.id)
}

describe('a file offloaded through one connection and moved out of its folder since', () => {
  it.each(['item', 'connection'] as const)(
    'is refused when it cannot come back (%s)',
    async (kind) => {
      const s = await offloadConnections(files)
      try {
        const vault = await s.add('vault', '/'),
          media = await s.add('media', 'Media', vault.server),
          shared = await s.add('shared', 'Shared', vault.server)
        await s.host.evict(media.id, 'Media/sample.bin')
        await s.ui.pause(media.id, true)
        await s.ui.pause(vault.id, true)
        vault.server.rename('Media/sample.bin', 'Shared/sample.bin')
        const share = vault.server.issue({ kind: 'folder', id: 'shared', path: 'Shared' }, 'Share')
        vault.server.intercept = (route) =>
          route.endsWith('/content') ? new Response(null, { status: 404 }) : null
        await expect(
          kind === 'item' ? deleteItem(s, vault.id, share) : s.ui.deleteFromServer(shared.id)
        ).rejects.toBeInstanceOf(OnlyOnServer)
        expect(vault.server.deletions).toEqual([])
        expect(on(vault.server)).toContain('Shared/sample.bin')
      } finally {
        await s.close()
      }
    }
  )
})
