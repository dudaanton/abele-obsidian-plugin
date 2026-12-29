import { expect, it } from 'vitest'
import { offloadConnections } from '../helpers/offloadConnections'

it.each(['sync', 'restart'] as const)(
  'finishes an interrupted move whose former path belongs to another file after %s',
  async (recovery) => {
    const old = 'Media/start.bin'
    const intermediate = 'Media/intermediate.bin'
    const destination = 'Media/current.bin'
    const incomingBytes = 'Sample moved attachment'
    const s = await offloadConnections([
      { path: old, content: 'Another live attachment' },
      { path: intermediate, content: incomingBytes },
    ])
    try {
      const { id, server } = await s.add('media', 'Media')
      const moved = [...server.items.values()].find((item) => item.path === intermediate)!
      const original = [...server.items.values()].find((item) => item.path === old)!
      const cut = 'sample-cut'
      const key = 'reconciliation:v1:file:' + moved.file_id
      await s.restart(async () => {
        await s.withLedger(id, async (store) => {
          const known = (await store.byFileId(moved.file_id))!
          await store.delete(intermediate)
          await store.setMeta(
            key,
            JSON.stringify({
              schema: 1,
              connection: 'local',
              generation: null,
              revision: cut,
              fileId: moved.file_id,
              paths: [intermediate, old],
              interruptedMove: true,
              baseline: {
                ...known,
                path: old,
                wirePath: old,
                versionId: 'earlier-version',
                sha: original.sha,
                size: original.size,
              },
              incoming: { versionId: moved.version_id, sha: moved.sha, size: moved.size },
              artifacts: [],
            })
          )
          await store.setMeta('reconciliation-current-head', JSON.stringify([[moved.file_id, cut]]))
          for (const path of [old, intermediate])
            await store.setMeta(
              'reconciliation:v1:path:' + encodeURIComponent(path.toLowerCase()),
              JSON.stringify([moved.file_id])
            )
        })
        server.rename(intermediate, destination)
      })
      await s.running(id)
      await s.ui.sync(id)
      if (recovery === 'restart') {
        await s.restart()
        await s.running(id)
        await s.ui.sync(id)
      }
      expect(await s.app.vault.adapter.exists(destination)).toBe(true)
      expect(await s.app.vault.adapter.read(destination)).toBe(incomingBytes)
      expect(await s.app.vault.adapter.read(intermediate)).toBe(incomingBytes)
      expect((await s.app.vault.adapter.list('Media')).files.sort()).toEqual(
        [old, intermediate, destination].sort()
      )
      await s.withLedger(id, async (store) => {
        expect(await store.getMeta(key)).toBeNull()
      })
      expect(await s.app.vault.adapter.read(old)).toBe('Another live attachment')
    } finally {
      await s.close()
    }
  },
  30_000
)
