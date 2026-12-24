import { describe, expect, it } from 'vitest'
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
