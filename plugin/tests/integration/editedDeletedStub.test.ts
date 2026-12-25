import { expect, it } from 'vitest'
import { offloadConnections } from '../helpers/offloadConnections'

it.each([false, true])(
  'disconnects after a deleted file leaves an edited stub (desktop=%s)',
  async (desktop) => {
    const path = 'Media/sample.bin'
    const s = await offloadConnections([{ path, content: 'original bytes' }], { desktop })
    try {
      const { id, server } = await s.add('sample', '/')
      await s.host.evict(id, path)
      const stub = path + '.abele-ref'
      const { adapter } = s.app.vault
      await adapter.write(stub, 'local words')
      server.delete(path)
      await s.ui.sync(id)
      await s.ui.disconnect(id)
      expect(s.registry.records().map((entry) => entry.id)).not.toContain(id)
      expect(await adapter.read(stub)).toBe('local words')
      expect(server.contents()[path]).toBeUndefined()
    } finally {
      await s.close()
    }
  }
)
