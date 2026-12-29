import { expect, it } from 'vitest'
import { WAITING_KEY } from '@/sync/external/waitingPlacements'
import { deferred } from '../helpers/deferred'
import { offloadConnections } from '../helpers/offloadConnections'

it('reconciles an incoming page while the peer has deferred its offloaded move', async () => {
  const source = 'Media/start.bin'
  const destination = 'Media/current.bin'
  const entered = deferred()
  const release = deferred()
  const missingHead = deferred()
  let armed = false
  let blockedLedger: string | undefined
  const s = await offloadConnections(
    [
      { path: source, content: 'Offloaded attachment' },
      { path: destination, content: 'Other attachment' },
    ],
    {
      desktop: true,
      afterExternalPhase: (batch) => {
        if (
          !armed ||
          !batch.ledger?.deletePaths?.length ||
          !batch.ledger.metadata?.some((entry) => entry.key === WAITING_KEY && entry.value)
        )
          return
        armed = false
        entered.resolve()
        return release.promise
      },
      afterLedgerRead: (ledger, path, entry) => {
        if (ledger === blockedLedger && path.startsWith('Media/') && !entry) missingHead.resolve()
      },
    }
  )
  let peerSync: Promise<void> | undefined
  try {
    const root = await s.add('root', '/')
    const media = await s.add('media', 'Media', root.server)
    const { server } = media
    const offloaded = [...server.items.values()].find((item) => item.path === source)!
    await s.host.evict(media.id, source)
    // The offloaded move is classified before the ordinary move frees its destination.
    const spare = 'Media/spare.bin'
    server.rename(source, spare)
    server.rename(destination, source)
    server.rename(spare, destination)
    armed = true
    peerSync = s.ui.sync(media.id)
    await Promise.race([
      entered.promise,
      peerSync.then(() => {
        throw new Error('The peer did not defer the move')
      }),
    ])
    await s.withLedger(media.id, async (store) => {
      expect(await store.byFileId(offloaded.file_id)).toBeNull()
      expect(await store.getMeta(WAITING_KEY)).toContain(offloaded.file_id)
    })
    blockedLedger = s.registry.records().find((record) => record.id === media.id)!.ledgerId
    const rootSync = s.ui.sync(root.id)
    await Promise.race([missingHead.promise, rootSync])
    release.resolve()
    await expect(rootSync).resolves.toBeUndefined()
    await peerSync
    expect(await s.app.vault.adapter.read(destination)).toBe('Offloaded attachment')
    expect(await s.app.vault.adapter.read(source)).toBe('Other attachment')
  } finally {
    release.resolve()
    await peerSync?.catch(() => {})
    await s.close()
  }
}, 30_000)
