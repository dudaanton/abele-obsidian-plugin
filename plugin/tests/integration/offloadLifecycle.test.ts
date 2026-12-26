import { describe, expect, it, vi } from 'vitest'
import type { ExternalDocument } from '@/sync/external/records'
import { STARTUP_STOP } from '@/sync/startupSafety'
import { IndexedDbStateStore } from '@/sync/IndexedDbStateStore'
import { pathCoordinatorOf } from '@/sync/pathCoordinator'
import { tokenOffloadsOf } from '@/sync/tokenOffloadCoordinator'
import { offloadConnections } from '../helpers/offloadConnections'

const path = 'Media/sample.bin',
  content = 'sample attachment bytes'
const files = [
  { path, content },
  { path: 'Media/second.bin', content: 'second sample bytes' },
  { path: 'Notes/plain.txt', content: 'ordinary note' },
]
const reached =
  (kind: string, phase: string, moment: 'before' | 'after') => (document: ExternalDocument) =>
    document.operations.some((op) => op.kind === kind && op.phase === phase) ? moment : null

describe('starting beside unfinished offloaded files', () => {
  it('starts every connection after another device edited an offloaded file', async () => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media'),
        notes = await s.add('notes', 'Notes')
      expect(await s.host.evict(media.id, path)).toMatchObject({ status: 'complete' })
      await media.server.edit(path, 'newer sample bytes')
      await s.ui.sync(media.id)
      const commits = media.server.commits.length
      for (let start = 0; start < 2; start++) {
        await s.restart()
        await Promise.all([s.running(media.id), s.running(notes.id)])
        await Promise.all([s.ui.sync(media.id), s.ui.sync(notes.id)])
      }
      expect(await s.app.vault.adapter.exists(path)).toBe(false)
      expect(media.server.commits).toHaveLength(commits)
      expect(media.server.downloads).toEqual([])
      await s.host.hydrate(path)
      expect(await s.app.vault.adapter.read(path)).toBe('newer sample bytes')
    } finally {
      await s.close()
    }
  })

  it.each(['edited', 'renamed', 'deleted'] as const)(
    'starts from the state an earlier version saved for a file %s elsewhere',
    async (change) => {
      const s = await offloadConnections(files)
      try {
        const media = await s.add('media', 'Media'),
          notes = await s.add('notes', 'Notes')
        await s.host.evict(media.id, path)
        // Stubs were staged under a name the connection itself was not allowed to touch.
        s.saveAs((document) =>
          document.replace(
            /"[^"]*\/external\/(\.abele-external-[^"]*)"/g,
            '".obsidian/plugins/abele/sync-staging/$1"'
          )
        )
        if (change === 'edited') await media.server.edit(path, 'newer sample bytes')
        else if (change === 'renamed') media.server.rename(path, 'Media/moved.bin')
        else media.server.delete(path)
        await s.ui.sync(media.id).catch(() => {})
        const commits = media.server.commits.length
        for (let start = 0; start < 2; start++) {
          await s.restart()
          await Promise.all([s.running(media.id), s.running(notes.id)])
          await Promise.all([s.ui.sync(media.id), s.ui.sync(notes.id)])
        }
        expect(media.server.commits).toHaveLength(commits)
        expect(await s.app.vault.adapter.exists(path)).toBe(false)
        // The other offloading in the same connection keeps working.
        expect(await s.host.evict(media.id, 'Media/second.bin')).toMatchObject({
          status: 'complete',
        })
        if (change === 'deleted') return
        const now = change === 'renamed' ? 'Media/moved.bin' : path
        await s.host.hydrate(now)
        expect(await s.app.vault.adapter.read(now)).toBe(
          change === 'edited' ? 'newer sample bytes' : content
        )
      } finally {
        await s.close()
      }
    }
  )

  it.each([
    ['eviction', 'prepared', 'after', true],
    ['eviction', 'delete-ready', 'after', true],
    ['eviction', 'remote-only', 'before', false],
    ['hydration', 'download-intent', 'after', false],
    ['hydration', 'ready-to-install', 'before', true],
    ['hydration', 'cleanup-pending', 'after', true],
  ] as const)(
    'starts every connection when %s stopped at %s (%s)',
    async (kind, phase, moment, local) => {
      const s = await offloadConnections(files)
      try {
        const media = await s.add('media', 'Media'),
          notes = await s.add('notes', 'Notes')
        if (kind === 'hydration') await s.host.evict(media.id, path)
        s.dieWhen(reached(kind, phase, moment))
        await expect(
          kind === 'eviction' ? s.host.evict(media.id, path) : s.host.hydrate(path)
        ).rejects.toThrow()
        const commits = media.server.commits.length,
          downloads = media.server.downloads.length
        for (let start = 0; start < 2; start++) {
          await s.restart()
          await Promise.all([s.running(media.id), s.running(notes.id)])
          await Promise.all([s.ui.sync(media.id), s.ui.sync(notes.id)])
        }
        // Nothing was deleted or uploaded on the server, and nothing was fetched twice.
        expect(media.server.commits).toHaveLength(commits)
        expect([...media.server.items.values()].map((one) => one.path)).toContain(path)
        expect(media.server.downloads).toHaveLength(downloads)
        expect(await s.app.vault.adapter.exists(path)).toBe(local)
        if (!local) await s.host.hydrate(path)
        expect(await s.app.vault.adapter.read(path)).toBe(content)
      } finally {
        await s.close()
      }
    }
  )
})

describe('one damaged file beside healthy ones', () => {
  it('starts the connection although the stub of an interrupted offload cannot be read', async () => {
    const s = await offloadConnections(files)
    const read = s.app.vault.adapter.readBinary.bind(s.app.vault.adapter)
    try {
      const media = await s.add('media', 'Media')
      s.dieWhen(reached('eviction', 'remote-only', 'before'))
      await expect(s.host.evict(media.id, path)).rejects.toThrow()
      const commits = media.server.commits.length
      vi.spyOn(s.app.vault.adapter, 'readBinary').mockImplementation(async (one) => {
        if (one === path + '.abele-ref') throw new Error('EIO: sample disk failure')
        return read(one)
      })
      for (let start = 0; start < 2; start++) {
        await s.restart()
        await s.running(media.id)
        await s.ui.sync(media.id)
      }
      expect(await s.host.evict(media.id, 'Media/second.bin')).toMatchObject({ status: 'complete' })
      expect(media.server.commits).toHaveLength(commits)
      vi.mocked(s.app.vault.adapter.readBinary).mockRestore()
      await s.host.hydrate(path)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })

  it.each([
    ['Media', 1],
    ['Media', 2],
    ['/', 1],
  ])(
    'leaves %s after a partial download whose original came back another way (%i starts)',
    async (folder, starts) => {
      const s = await offloadConnections(files)
      try {
        const media = await s.add('media', folder)
        await s.host.evict(media.id, path)
        s.dieWhen(reached('hydration', 'ready-to-install', 'before'))
        await expect(s.host.hydrate(path)).rejects.toThrow()
        const incoming = (await s.document(media.id)).operations
          .at(-1)!
          .ownedArtifacts.find((one) => one.role === 'incoming')!.path
        for (let start = 0; start < starts; start++) {
          await s.restart(async () => {
            if (start) return
            await s.app.vault.adapter.write(incoming, content.slice(0, 5))
            await s.app.vault.adapter.write(path, content)
          })
          await s.running(media.id)
        }
        const kept = (await s.document(media.id)).files[0]
        expect(kept).toMatchObject({ representation: 'hydrated', pendingOperationId: null })
        const texts = await Promise.all(
          s.app.vault.getFiles().map((one) => s.app.vault.adapter.read(one.path))
        )
        expect(texts).toContain(content)
        await s.ui.disconnect(media.id)
        expect(await s.app.vault.adapter.read(path)).toBe(content)
        expect(s.registry.records()).toEqual([])
      } finally {
        await s.close()
      }
    }
  )
})

it('protects an offloaded file of a relocated folder while its own connection cannot start', async () => {
  const s = await offloadConnections([
    { path: 'Shared/sample.bin', content },
    { path: 'Shared/second.bin', content: 'second sample bytes' },
  ])
  try {
    const first = await s.add('first', 'Shared')
    await s.restart(async () => {
      s.registry.setLocalRoot(first.id, 'Moved')
      for (const name of ['sample.bin', 'second.bin'])
        await s.app.vault.rename(
          s.app.vault.getAbstractFileByPath('Shared/' + name)!,
          'Moved/' + name
        )
    })
    await s.running(first.id)
    const second = await s.add('second', 'Moved')
    expect(second.server.items.size).toBe(2)
    expect(await s.host.evict(first.id, 'Moved/sample.bin')).toMatchObject({ status: 'complete' })
    for (let start = 0; start < 2; start++) {
      await s.restart(() => {
        s.registry.storage(first.id).saveLocalStorage(STARTUP_STOP, 'Sample reason')
      })
      await s.running(second.id)
      expect(s.ui.runtimes.has(first.id)).toBe(false)
      await s.ui.sync(second.id)
      expect([...second.server.items.values()].map((one) => one.path)).toContain('Moved/sample.bin')
    }
  } finally {
    await s.close()
  }
})

it('downloads a file renamed on the server when asked by its old name', async () => {
  const s = await offloadConnections(files)
  try {
    const media = await s.add('media', 'Media')
    await s.host.evict(media.id, path)
    media.server.rename(path, 'Media/moved.bin')
    await s.ui.sync(media.id)
    await s.host.hydrate(path)
    expect(await s.app.vault.adapter.read('Media/moved.bin')).toBe(content)
    expect(await s.app.vault.adapter.exists(path)).toBe(false)
  } finally {
    await s.close()
  }
})

it('brings a file renamed on the server back once when its folder is prepared after a restart', async () => {
  const s = await offloadConnections(files)
  try {
    const media = await s.add('media', 'Media')
    await s.host.evict(media.id, path)
    media.server.rename(path, 'Media/moved.bin')
    await s.ui.sync(media.id)
    await s.restart()
    await s.running(media.id)
    await tokenOffloadsOf(s.app.vault, pathCoordinatorOf(s.app.vault)).prepare(['Media'])
    expect(await s.app.vault.adapter.read('Media/moved.bin')).toBe(content)
    expect(media.server.downloads).toEqual(['Media/moved.bin'])
  } finally {
    await s.close()
  }
})

it('follows the download of a file renamed only in case', async () => {
  const s = await offloadConnections(files)
  try {
    const media = await s.add('media', 'Media')
    await s.host.evict(media.id, path)
    media.server.rename(path, 'Media/Sample.bin')
    await s.ui.sync(media.id)
    const manager = tokenOffloadsOf(s.app.vault, pathCoordinatorOf(s.app.vault))
    const seen: number[] = []
    manager.subscribe(() => seen.push(manager.transfer(path)?.done ?? -1), path)
    await s.host.hydrate(path)
    expect(await s.app.vault.adapter.read('Media/Sample.bin')).toBe(content)
    expect(seen).toContain(content.length)
    expect(manager.transfer(path)).toBeUndefined()
  } finally {
    await s.close()
  }
})

describe('offloaded files while something else about the connections changes', () => {
  const stub = path + '.abele-ref'
  it('keeps them on the server while an unrelated shared item is deleted', async () => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media')
      await s.host.evict(media.id, path)
      const resume = await s.ui.protectLocalFilesForItemDeletion(media.id, [], ['Elsewhere'])
      await resume(true)
      await s.running(media.id)
      expect(media.server.downloads).toEqual([])
      expect(await s.app.vault.adapter.exists(path)).toBe(false)
      expect(await s.app.vault.adapter.exists(stub)).toBe(true)
      expect(await s.host.evict(media.id, 'Media/second.bin')).toMatchObject({ status: 'complete' })
      // A real disconnect still brings both back first.
      await s.ui.disconnect(media.id)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      expect(await s.app.vault.adapter.read('Media/second.bin')).toBe('second sample bytes')
      expect(await s.app.vault.adapter.exists(stub)).toBe(false)
      expect(s.registry.records()).toEqual([])
    } finally {
      await s.close()
    }
  })

  it.each(['disconnect-preparing', 'disconnect-ready'])(
    'offloads again after a restart that found a saved preparation at %s',
    async (phase) => {
      const s = await offloadConnections(files)
      try {
        const media = await s.add('media', 'Media')
        await s.host.evict(media.id, path)
        if (phase === 'disconnect-preparing')
          s.dieWhen(reached('disconnect-preparation', phase, 'after'))
        await s.ui.stopRuntime(media.id, true).catch(() => {})
        expect(await s.app.vault.adapter.read(path)).toBe(content)
        for (let start = 0; start < 2; start++) {
          await s.restart()
          await s.running(media.id)
        }
        expect((await s.document(media.id)).operations.at(-1)).toMatchObject({ phase: 'complete' })
        expect(await s.host.evict(media.id, path)).toMatchObject({ status: 'complete' })
        await s.ui.disconnect(media.id)
        expect(await s.app.vault.adapter.read(path)).toBe(content)
      } finally {
        await s.close()
      }
    }
  )

  it.each(['only on the server', 'back already'] as const)(
    'let their connection go while the app is still starting (%s)',
    async (where) => {
      const s = await offloadConnections(files)
      try {
        const { id } = await s.add('media', 'Media')
        await s.host.evict(id, path)
        if (where === 'back already') await s.host.hydrate(path)
        await s.restart()
        await s.ui.disconnect(id)
        expect(s.registry.records()).toEqual([])
        expect(await s.app.vault.adapter.read(path)).toBe(content)
      } finally {
        await s.close()
      }
    }
  )

  it('may come back in another way while their connection is leaving', async () => {
    const s = await offloadConnections(files)
    try {
      const { id } = await s.add('media', 'Media')
      await s.host.evict(id, path)
      const download = s.host.hydrate(path)
      await Promise.all([s.ui.disconnect(id), download.catch(() => {})])
      expect(s.registry.records()).toEqual([])
      expect(await s.app.vault.adapter.read(path)).toBe(content)
    } finally {
      await s.close()
    }
  })

  it('stays usable after a disconnect that could not bring a file back', async () => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media')
      await s.host.evict(media.id, path)
      media.server.intercept = (route) =>
        route.endsWith('/content') ? Response.json({ error: 'gone' }, { status: 404 }) : null
      await expect(s.ui.disconnect(media.id)).rejects.toThrow()
      expect(s.registry.records()).toHaveLength(1)
      expect(await s.app.vault.adapter.exists(stub)).toBe(true)
      media.server.intercept = null
      for (let start = 0; start < 2; start++) {
        await s.restart()
        await s.running(media.id)
      }
      expect(await s.host.evict(media.id, 'Media/second.bin')).toMatchObject({ status: 'complete' })
      await s.ui.disconnect(media.id)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      expect(await s.app.vault.adapter.read('Media/second.bin')).toBe('second sample bytes')
    } finally {
      await s.close()
    }
  })

  it('starts connections an earlier session left stopped for a deletion it never sent', async () => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media')
      s.registry.storage(media.id).saveLocalStorage('abele-sync-token-state:server-delete', {
        key: 'sample-attempt',
        itemDeletion: true,
      })
      await s.restart()
      await s.running(media.id)
      expect(
        s.registry.storage(media.id).loadLocalStorage('abele-sync-token-state:server-delete')
      ).toBeNull()
      expect(s.registry.records()[0].status).not.toBe('error')
    } finally {
      await s.close()
    }
  })
})

describe('disconnecting after a file that came back was used', () => {
  it('settles an unfinished removal before forgetting a moved folder connection', async () => {
    const s = await offloadConnections(files)
    try {
      await s.app.vault.createFolder('Media')
      const owner = await s.add('owner', 'Media')
      const decision = crypto.randomUUID()
      const key = 'removal-decision:' + decision
      await s.withLedger(owner.id, (ledger) =>
        ledger.setMeta(
          key,
          JSON.stringify({
            id: decision,
            base: { fileId: 'sample-unallocated', path },
          })
        )
      )
      await s.app.vault.rename(s.app.vault.getAbstractFileByPath('Media')!, 'Moved')
      const name = s.registry.records().find((record) => record.id === owner.id)!.ledgerId
      await s.ui.disconnect(owner.id)
      const ledger = await IndexedDbStateStore.open(s.factory, name)
      try {
        expect(await ledger.getMeta(key)).toBeNull()
      } finally {
        ledger.close()
      }
      expect(s.registry.records()).toEqual([])
      expect(await s.app.vault.adapter.read('Moved/sample.bin')).toBe(content)
    } finally {
      await s.close()
    }
  }, 30000)

  it('leaves a paused connection after its peer placed a moved original', async () => {
    const s = await offloadConnections(files)
    try {
      const owner = await s.add('owner', 'Media')
      const peer = await s.add('peer', '/', owner.server)
      const moved = 'Media/moved.bin'
      await s.host.evict(owner.id, path)
      await s.host.hydrate(path)
      await s.ui.pause(owner.id, true)
      owner.server.rename(path, moved)
      await owner.server.create(path, 'replacement bytes')
      await s.ui.sync(peer.id)
      expect(await s.app.vault.adapter.read(moved)).toBe(content)
      expect(await s.app.vault.adapter.read(path)).toBe('replacement bytes')
      await s.ui.disconnect(owner.id)
      expect(s.registry.records().map((record) => record.id)).toEqual([peer.id])
      expect(await s.app.vault.adapter.read(moved)).toBe(content)
      expect(await s.app.vault.adapter.read(path)).toBe('replacement bytes')
    } finally {
      await s.close()
    }
  }, 30000)

  it.each([
    ['edited', false],
    ['edited', true],
    ['deleted', false],
    ['deleted', true],
    ['renamed', false],
  ] as const)('leaves when the file was %s and synced (restart %s)', async (change, restart) => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media')
      await s.host.evict(media.id, path)
      await s.host.hydrate(path)
      if (change === 'edited') await s.app.vault.adapter.write(path, 'an edit made here')
      else if (change === 'deleted') await s.app.vault.adapter.remove(path)
      else await s.app.vault.rename(s.app.vault.getAbstractFileByPath(path)!, 'Media/moved.bin')
      await s.ui.sync(media.id)
      const now = change === 'renamed' ? 'Media/moved.bin' : path
      expect([...media.server.items.values()].some((one) => one.path === now)).toBe(
        change !== 'deleted'
      )
      if (restart) {
        await s.restart()
        await s.running(media.id)
      }
      await s.ui.disconnect(media.id)
      expect(s.registry.records()).toEqual([])
      expect(await s.app.vault.adapter.exists(now)).toBe(change !== 'deleted')
      if (change === 'edited')
        expect(await s.app.vault.adapter.read(path)).toBe('an edit made here')
    } finally {
      await s.close()
    }
  })

  it('still refuses to leave with bytes neither the download nor sync ever recorded', async () => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media')
      await s.host.evict(media.id, path)
      await s.host.hydrate(path)
      await s.app.vault.adapter.write(path, 'an unexchanged edit')
      await expect(s.ui.disconnect(media.id)).rejects.toThrow()
      expect(await s.app.vault.adapter.read(path)).toBe('an unexchanged edit')
      expect(s.registry.records()).toHaveLength(1)
    } finally {
      await s.close()
    }
  })
})

it.each(['ready', 'withdrawn'] as const)(
  'keeps the other connections running after one left and its old file changed (%s)',
  async (saved) => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media'),
        notes = await s.add('notes', 'Notes')
      await s.host.evict(media.id, path)
      if (saved === 'withdrawn') {
        await s.ui.stopRuntime(media.id, true)
        await s.restart()
        await s.running(media.id)
      }
      await s.ui.disconnect(media.id)
      expect(await s.app.vault.adapter.read(path)).toBe(content)
      // The file is nobody's any more: it may change or go away like any other.
      for (const change of ['edit', 'delete']) {
        if (change === 'edit') await s.app.vault.adapter.write(path, 'edited after leaving')
        else await s.app.vault.adapter.remove(path)
        await s.restart()
        await s.running(notes.id)
        await s.ui.sync(notes.id)
      }
      // A new connection may still be added, and the remaining one may leave.
      const again = await s.add('again', 'Media')
      expect(await s.host.evict(again.id, 'Media/second.bin')).toMatchObject({ status: 'complete' })
      await s.ui.disconnect(notes.id)
      expect(s.registry.records().map((one) => one.id)).toEqual([again.id])
    } finally {
      await s.close()
    }
  }
)

describe('what another device did to an offloaded file while this one was closed', () => {
  it('deleted it and moved another one into its place', async () => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media')
      await s.host.evict(media.id, path)
      await s.restart(() => {
        media.server.delete(path)
        media.server.rename('Media/second.bin', path)
      })
      await s.running(media.id)
      await s.ui.sync(media.id)
      expect(await s.app.vault.adapter.read(path)).toBe('second sample bytes')
    } finally {
      await s.close()
    }
  })
  it('edited it and then moved it', async () => {
    const s = await offloadConnections(files)
    try {
      const media = await s.add('media', 'Media')
      await s.host.evict(media.id, path)
      await s.restart(async () => {
        await media.server.edit(path, 'newer sample bytes')
        media.server.rename(path, 'Media/moved.bin')
      })
      await s.running(media.id)
      await s.ui.sync(media.id)
      expect(await s.app.vault.adapter.exists('Media/moved.bin.abele-ref')).toBe(true)
      expect(await s.app.vault.adapter.exists(path + '.abele-ref')).toBe(false)
    } finally {
      await s.close()
    }
  })
})
