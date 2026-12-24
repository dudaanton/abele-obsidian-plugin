import { expect, it } from 'vitest'
import { offloadConnections } from '../helpers/offloadConnections'

const path = 'Media/sample.bin',
  content = 'sample attachment bytes'

it.each([false, true])(
  'the first file taken out of sync can be interrupted anywhere and nobody is held up (committing %s)',
  async (committing) => {
    for (let steps = 1; ; steps++) {
      const s = await offloadConnections([{ path, content }], { committing })
      try {
        const own = await s.add('sample', '/'),
          other = await s.add('other', '/')
        s.killAfter(steps)
        await s.host.evict(own.id, path).catch(() => {})
        const { killed } = s
        s.killAfter(Infinity)
        try {
          await s.restart()
          for (const { id } of [own, other]) {
            await s.running(id)
            await s.ui.sync(id)
          }
          // It is here, or its connection answers for it.
          if (!(await s.app.vault.adapter.exists(path)))
            expect((await s.ui.offloadLedgers()).flatMap((one) => one.files)).toHaveLength(1)
          await s.ui.disconnect(own.id)
          expect(await s.app.vault.adapter.read(path)).toBe(content)
          await s.restart()
          await s.running(other.id)
        } catch (error) {
          throw new Error(`Killed at step ${steps}, after ${killed}`, { cause: error })
        }
        if (killed === null) return
      } finally {
        await s.close()
      }
    }
  },
  60000
)
