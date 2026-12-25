import { expect, it } from 'vitest'
import { offloadConnections } from '../helpers/offloadConnections'

it.each([true, false])(
  'uploads an offline edit after an interrupted pull move, then a real deletion (desktop=%s)',
  async (desktop) => {
    const original = 'Notes/start.md'
    const target = 'Notes/moved.md'
    const edited = 'Edited while the app was closed'
    const fixture = await offloadConnections([{ path: original, content: 'Starting text' }], {
      everyStep: true,
      desktop,
    })
    try {
      const { id, server } = await fixture.add('sample', '/')
      server.rename(original, target)
      const before = server.commits.length
      fixture.killAt((step) => step.endsWith(' to ' + target) || step.endsWith('/' + target))
      await fixture.ui.sync(id).catch(() => {})
      expect(fixture.killed).toMatch(desktop ? /^link / : /^rename /)
      await fixture.restart(async () => {
        expect(await fixture.app.vault.adapter.exists(original)).toBe(false)
        expect(await fixture.app.vault.adapter.read(target)).toBe('Starting text')
        await fixture.app.vault.adapter.write(target, edited)
      })
      await fixture.running(id)
      await fixture.ui.sync(id)
      await fixture.ui.sync(id)
      expect(server.commits.slice(before).filter((op) => op.op === 'delete')).toEqual([])
      expect(server.contents()).toEqual({ [target]: edited })
      expect(fixture.app.vault.getFiles().map((file) => file.path)).toEqual([target])

      await fixture.app.vault.adapter.remove(target)
      await fixture.ui.sync(id)
      expect(server.commits.slice(before).filter((op) => op.op === 'delete')).toHaveLength(1)
      expect(server.contents()).toEqual({})
    } finally {
      await fixture.close()
    }
  },
  30000
)
