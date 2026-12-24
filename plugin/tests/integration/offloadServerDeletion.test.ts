import { describe, expect, it } from 'vitest'
import { STARTUP_STOP } from '@/sync/startupSafety'
import { offloadConnections } from '../helpers/offloadConnections'

const path = 'Media/sample.bin',
  second = 'Media/second.bin',
  stub = path + '.abele-ref',
  content = 'sample attachment bytes'
const files = [
  { path, content },
  { path: second, content: 'second sample bytes' },
  { path: 'Notes/plain.txt', content: 'ordinary note' },
]
const unavailable = (route: string) =>
  route.endsWith('/content') ? Response.json({ error: 'gone' }, { status: 404 }) : null

describe('deleting a shared item that holds offloaded files', () => {
  it('brings back only the files the deletion takes away', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/')
      await s.host.evict(vault.id, path)
      await s.host.evict(vault.id, 'Notes/plain.txt')
      const resume = await s.ui.protectLocalFilesForItemDeletion(vault.id, [], ['Media'])
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      expect(vault.server.downloads).toEqual([path])
      for (const one of [path, second]) vault.server.delete(one)
      await resume(true)
      await s.running(vault.id)
      await s.ui.sync(vault.id)
      await s.restart()
      await s.running(vault.id)
      await s.ui.sync(vault.id)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      expect(await s.app.vault.adapter.exists('Notes/plain.txt')).toBe(false)
      expect([...vault.server.items.values()].map((one) => one.path)).toEqual(['Notes/plain.txt'])
    } finally {
      await s.close()
    }
  })

  it('brings back a file of a paused connection too', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/')
      await s.host.evict(vault.id, path)
      await s.ui.pause(vault.id, true)
      await s.ui.protectLocalFilesForItemDeletion(vault.id, [], ['Media'])
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })

  it('is refused while such a file cannot be brought back, and sync goes on', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/')
      await s.host.evict(vault.id, path)
      vault.server.intercept = unavailable
      await expect(s.ui.protectLocalFilesForItemDeletion(vault.id, [], ['Media'])).rejects.toThrow(
        path
      )
      expect(await s.app.vault.adapter.exists(stub)).toBe(true)
      vault.server.intercept = null
      await s.running(vault.id)
      await s.ui.sync(vault.id)
      await s.host.hydrate(path)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })

  it('is refused while the connection that offloaded the file is not running', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/')
      await s.host.evict(vault.id, path)
      await s.ui.stopRuntime(vault.id)
      await expect(s.ui.protectLocalFilesForItemDeletion(vault.id, [], ['Media'])).rejects.toThrow(
        path
      )
    } finally {
      await s.close()
    }
  })

  it('keeps a file that another server holds alone', async () => {
    const s = await offloadConnections(files)
    try {
      const one = await s.add('one', 'Media'),
        two = await s.add('two', 'Media')
      await s.host.evict(one.id, path)
      const resume = await s.ui.protectLocalFilesForItemDeletion(two.id, [], ['Media'])
      for (const lost of [path, second]) two.server.delete(lost)
      await resume(true)
      for (let start = 0; start < 2; start++) {
        await Promise.all([s.running(one.id), s.running(two.id)])
        await s.ui.sync(two.id)
        await s.ui.sync(one.id)
        await s.restart()
      }
      await Promise.all([s.running(one.id), s.running(two.id)])
      // Offloading a copy kept from that deletion does not send it back to the second server.
      expect(await s.host.evict(one.id, second)).toMatchObject({ status: 'complete' })
      await s.ui.sync(two.id)
      expect([...two.server.items.values()]).toEqual([])
      expect([...one.server.items.values()].map((item) => item.path)).toContain(path)
      await s.host.hydrate(path)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })
})

describe('deleting a whole connection from the server', () => {
  it('brings back files another connection of the same server offloaded', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/'),
        media = await s.add('media', 'Media', vault.server)
      await s.host.evict(vault.id, path)
      await s.host.evict(vault.id, 'Notes/plain.txt')
      await s.ui.deleteFromServer(media.id)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      expect(vault.server.downloads).toEqual([path])
      expect([...vault.server.items.values()].map((one) => one.path)).toEqual(['Notes/plain.txt'])
      await s.running(vault.id)
      await s.ui.sync(vault.id)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })

  it('sends nothing when such a file cannot be brought back', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/'),
        media = await s.add('media', 'Media', vault.server)
      await s.host.evict(vault.id, path)
      vault.server.intercept = unavailable
      await expect(s.ui.deleteFromServer(media.id)).rejects.toThrow(path)
      expect(vault.server.items.size).toBe(3)
      vault.server.intercept = null
      await s.running(vault.id)
      await s.ui.deleteFromServer(media.id)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })
})

it('does not give up a connection that is not running while it holds an offloaded file', async () => {
  const s = await offloadConnections(files)
  try {
    const media = await s.add('media', 'Media')
    const stop = (reason: string | null) =>
      s.registry.storage(media.id).saveLocalStorage(STARTUP_STOP, reason)
    await s.host.evict(media.id, path)
    await s.restart(() => stop('Sample reason'))
    // Narrowing what the device syncs revokes and forgets the connection right after this.
    await expect(s.ui.prepareDisconnect(media.id)).rejects.toThrow('only on the server')
    await s.restart(() => stop(null))
    await s.running(media.id)
    await s.ui.prepareDisconnect(media.id)
    expect(await s.app.vault.adapter.read(path)).toBe(content)
  } finally {
    await s.close()
  }
})
