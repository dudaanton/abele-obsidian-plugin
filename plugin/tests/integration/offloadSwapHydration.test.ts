import { expect, it } from 'vitest'
import { offloadConnections } from '../helpers/offloadConnections'

it('updates a previously hydrated peer after another connection offloads and swaps its file', async () => {
  const a = 'Media/one.bin'
  const b = 'Media/two.bin'
  const aside = 'Media/aside.bin'
  const s = await offloadConnections([
    { path: a, content: 'first body' },
    { path: b, content: 'second body' },
  ])
  try {
    const root = await s.add('root', '/')
    const media = await s.add('media', 'Media', root.server)
    const original = [...root.server.items.values()].find((item) => item.path === a)!
    expect((await s.host.evict(media.id, a)).status).toBe('complete')
    await s.host.hydrate(a)
    expect((await s.host.evict(root.id, a)).status).toBe('complete')
    root.server.rename(a, aside)
    root.server.rename(b, a)
    root.server.rename(aside, b)
    await s.restart()
    for (let round = 0; round < 3; round++) {
      await s.ui.sync(media.id).catch(() => s.ui.sync(media.id))
      await s.ui.sync(root.id)
    }
    await s.host.hydrate(b)
    expect(await s.app.vault.adapter.read(b)).toBe('first body')
    expect(
      await s.withLedger(media.id, (ledger) => ledger.byFileId(original.file_id))
    ).toMatchObject({ path: b, versionId: root.server.items.get(original.file_id)?.version_id })
    await s.ui.disconnect(root.id)
    await s.ui.disconnect(media.id)
  } finally {
    await s.close()
  }
}, 30000)
