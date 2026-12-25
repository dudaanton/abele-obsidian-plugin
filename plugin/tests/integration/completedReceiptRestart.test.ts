import { expect, it } from 'vitest'
import { offloadConnections } from '../helpers/offloadConnections'

it('starts ordinary sync after a kill that leaves a completed download receipt', async () => {
  const path = 'Notes/sample.md'
  const s = await offloadConnections([{ path, content: 'first version' }], { everyStep: true })
  try {
    const { id, server } = await s.add('sample', '/')
    await server.edit(path, 'received version')
    const completed = /\/conditional\/completed\/[^/]+\.json$/
    s.killAt((step) => completed.test(step))
    await s.ui.sync(id).catch((error: unknown) => {
      if (!s.killed) throw error
    })
    expect(s.killed).toMatch(completed)
    await s.restart()
    await s.running(id)
    await s.ui.sync(id)
    expect(await s.app.vault.adapter.read(path)).toBe('received version')
    expect(server.contents()).toEqual({ [path]: 'received version' })
  } finally {
    await s.close()
  }
})
