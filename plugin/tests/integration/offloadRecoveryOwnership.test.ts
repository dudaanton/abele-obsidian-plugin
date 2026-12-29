import { expect, it, vi } from 'vitest'
import { WriteJournal } from '@/sync/writeJournal'
import { deferred } from '../helpers/deferred'
import { offloadConnections } from '../helpers/offloadConnections'

it('retires a portable installation after recovery is interrupted again', async () => {
  const source = 'Media/one.bin'
  const interrupted = 'Media/four.bin'
  const spare = 'Media/five.bin'
  const second = 'Media/two.bin'
  const third = 'Media/three.bin'
  const last = 'Media/five.bin'
  const incoming = 'edit 1 of Media/one.bin'
  const other = 'first bytes of Media/four.bin'
  const s = await offloadConnections(
    [
      { path: source, content: 'first bytes of Media/one.bin' },
      { path: interrupted, content: other },
      { path: second, content: 'first bytes of Media/two.bin' },
      { path: third, content: 'first bytes of Media/three.bin' },
      { path: 'Notes/plain.txt', content: 'ordinary note' },
    ],
    { everyStep: true }
  )
  try {
    const notes = await s.add('notes', 'Notes')
    const { id, server } = await s.add('media', 'Media')
    const journal = () => new WriteJournal(s.app, undefined, id).entries()
    await server.edit(source, incoming)
    const secondHead = server.delete(second)
    s.killAt((step) => step === 'saving abele-sync-connections-v2')
    await s.ui.sync(notes.id).catch(() => {})
    expect(s.killed).toBe('saving abele-sync-connections-v2')
    const rename = s.app.vault.adapter.rename.bind(s.app.vault.adapter)
    let refusedPublication = false
    s.app.vault.adapter.rename = async (from, to) => {
      if (
        !refusedPublication &&
        s.killed === 'saving abele-sync-writes' &&
        from.includes('/.abele-receipt-') &&
        to === interrupted
      ) {
        refusedPublication = true
        throw Object.assign(new Error('File already exists'), { code: 'EEXIST' })
      }
      return rename(from, to)
    }
    let interruptedVersion: string
    await s.restart(() => {
      server.rename(source, spare)
      server.rename(interrupted, source)
      server.rename(spare, interrupted)
      interruptedVersion = [...server.items.values()].find(
        (item) => item.path === interrupted
      )!.version_id
      s.killAt(
        (step) =>
          step === 'saving abele-sync-writes' &&
          journal().some((entry) => entry.target === interrupted && entry.portablePublishing)
      )
    })
    await s.running(id)
    await Promise.resolve()
      .then(() => s.host.evict(id, third))
      .catch(() => {})
    await s.ui.sync(id).catch(() => {})
    expect(s.killed).toBe('saving abele-sync-writes')
    expect(refusedPublication).toBe(true)
    expect(journal()).toEqual([expect.objectContaining({ target: interrupted })])
    expect(await s.app.vault.adapter.exists(interrupted)).toBe(false)

    const snapshot = deferred()
    const released = deferred()
    const respond = server.respond.bind(server)
    await s.restart(async () => {
      server.rename(interrupted, spare)
      server.rename(source, interrupted)
      server.rename(spare, source)
      server.respond = async (url, init) => {
        if (url.pathname !== '/v2/changes') return respond(url, init)
        server.respond = respond
        const response = await respond(url, init)
        snapshot.resolve()
        await released.promise
        return response
      }
    })
    try {
      await snapshot.promise
      server.restore(secondHead)
      server.rename(second, spare)
      server.rename(source, second)
      server.rename(spare, source)
      s.killAt((step) => step === 'saving abele-sync-registry-write-v1')
      released.resolve()
      await Promise.resolve()
        .then(() => s.host.evict(id, second))
        .catch(() => {})
      await s.ui.sync(notes.id).catch(() => {})
      await vi.waitFor(() => expect(s.killed).toBe('saving abele-sync-registry-write-v1'), {
        timeout: 5000,
      })
    } finally {
      released.resolve()
    }
    let thirdHead: ReturnType<typeof server.delete>
    await s.restart(async () => {
      thirdHead = server.delete(third)
      s.killAt((step) => {
        if (!step.startsWith('saving pull intent ') || !journal()[0]?.retiredGeneration)
          return false
        const intent = JSON.parse(step.slice('saving pull intent '.length))
        return intent.target === interrupted && intent.versionId === interruptedVersion
      })
    })
    await s
      .running(id)
      .then(() => s.ui.sync(id))
      .catch(() => {})
    // Recovery can retire the receipt directly without rewriting the pull intent.
    if (s.killed === null) expect(journal()).toEqual([])
    else expect(s.killed).toMatch(/^saving pull intent /)
    await s.restart()
    await s.running(id)
    await s.ui.sync(id)
    server.restore(server.delete(source))
    server.restore(thirdHead!)
    const outside = async () => {
      await expect(Promise.resolve().then(() => s.host.evict(notes.id, source))).rejects.toThrow(
        'outside this connection'
      )
    }
    await outside()
    server.delete(source)
    server.rename(second, source)
    server.rename(third, last)
    await outside()
    await notes.server.edit('Notes/plain.txt', 'news about an ordinary note')
    for (let round = 0; round < 3; round++) {
      await s.ui.sync(notes.id)
      await s.ui.sync(id)
    }
    expect(await s.app.vault.adapter.read('Notes/plain.txt')).toBe('news about an ordinary note')
    for (const [path, content] of [
      [source, incoming],
      [interrupted, other],
      [last, 'first bytes of Media/three.bin'],
    ]) {
      if (!(await s.app.vault.adapter.exists(path))) await s.host.hydrate(path)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    }
    await s.ui.disconnect(notes.id)
    await expect(s.ui.disconnect(id)).resolves.toBeUndefined()
    expect(journal()).toEqual([])
  } finally {
    await s.close()
  }
}, 30_000)
