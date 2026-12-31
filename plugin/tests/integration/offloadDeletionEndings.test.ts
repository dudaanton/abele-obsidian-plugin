import { V2EngineClient } from '@abele/sync-sdk/core'
import { FENCES_RELEASED, LOCAL_ONLY_PENDING } from '@/sync/deletionFences'
import { describe, expect, it, vi } from 'vitest'
import { SERVER_DELETE, type ServerDeletion } from '@/sync/serverDeletion'
import { OnlyOnServer } from '@/sync/external/onlyOnServer'
import { offloadConnections } from '../helpers/offloadConnections'

const files = [
  { path: 'Media/sample.bin', content: 'sample attachment bytes' },
  { path: 'Shared/other.bin', content: 'other sample bytes' },
  { path: 'Notes/plain.txt', content: 'ordinary note' },
]
type Connections = Awaited<ReturnType<typeof offloadConnections>>
const on = (server: { items: Map<string, { path: string }> }) =>
  [...server.items.values()].map((one) => one.path).sort()
const refused = (route: string) =>
  route.endsWith('/delete')
    ? Response.json({ error: { code: 'forbidden' } }, { status: 403 })
    : null
const lost = (route: string) =>
  route.endsWith('/delete') ? new Response(null, { status: 502 }) : null
const attempt = (s: Connections, id: string) =>
  s.registry.storage(id).loadLocalStorage(SERVER_DELETE) as ServerDeletion | null
/** An ordinary edit on this device reaches the server. */
async function edits(s: Connections, id: string, path: string, content: string) {
  const [server] = s.servers.values()
  await s.running(id)
  await s.app.vault.adapter.write(path, content)
  await vi.waitFor(async () => {
    await s.ui.sync(id)
    const item = [...server.items.values()].find((one) => one.path === path)
    expect(item && new TextDecoder().decode(server.bytes.get(item.sha))).toBe(content)
  })
}
async function deleteItem(
  s: Connections,
  issuer: string,
  share: { id: string; item: { id: string } }
) {
  await s.ui.itemSets.shares(issuer)
  await vi.waitFor(() =>
    expect(s.ui.itemSets.deleteFacts(share.id, share.item.id)?.canWrite).toBe(true)
  )
  await s.ui.itemSets.deleteFromServer(share.id, share.item.id)
}

describe('a file offloaded through one connection and moved out of its folder since', () => {
  it.each(['item', 'connection'] as const)(
    'is refused when it cannot come back (%s)',
    async (kind) => {
      const s = await offloadConnections(files)
      try {
        const vault = await s.add('vault', '/'),
          media = await s.add('media', 'Media', vault.server),
          shared = await s.add('shared', 'Shared', vault.server)
        await s.host.evict(media.id, 'Media/sample.bin')
        await s.ui.pause(media.id, true)
        await s.ui.pause(vault.id, true)
        vault.server.rename('Media/sample.bin', 'Shared/sample.bin')
        const share = vault.server.issue({ kind: 'folder', id: 'shared', path: 'Shared' }, 'Share')
        vault.server.intercept = (route) =>
          route.endsWith('/content') ? new Response(null, { status: 404 }) : null
        await expect(
          kind === 'item' ? deleteItem(s, vault.id, share) : s.ui.deleteFromServer(shared.id)
        ).rejects.toBeInstanceOf(OnlyOnServer)
        expect(vault.server.deletions).toEqual([])
        expect(on(vault.server)).toContain('Shared/sample.bin')
      } finally {
        await s.close()
      }
    }
  )
  it.each(['item', 'connection'] as const)(
    'is not deleted with the folder it is in now (%s)',
    async (kind) => {
      const s = await offloadConnections(files)
      try {
        const vault = await s.add('vault', '/'),
          media = await s.add('media', 'Media', vault.server),
          shared = await s.add('shared', 'Shared', vault.server)
        await s.host.evict(media.id, 'Media/sample.bin')
        await s.ui.pause(media.id, true)
        await s.ui.pause(vault.id, true)
        vault.server.rename('Media/sample.bin', 'Shared/sample.bin')
        const share = vault.server.issue({ kind: 'folder', id: 'shared', path: 'Shared' }, 'Share')
        const act = () =>
          kind === 'item' ? deleteItem(s, vault.id, share) : s.ui.deleteFromServer(shared.id)
        /** Its bytes are on this device, under whichever name the connection knew. */
        const here = async () => {
          for (const path of ['Media/sample.bin', 'Shared/sample.bin'])
            if (await s.app.vault.adapter.exists(path)) return s.app.vault.adapter.read(path)
          return null
        }
        await act()
        expect(vault.server.deletions).toEqual(['Shared'])
        expect(await here()).toBe('sample attachment bytes')
        await s.ui.pause(vault.id, false)
        await s.ui.pause(media.id, false)
        for (let start = 0; start < 2; start++) {
          await Promise.all([s.running(vault.id), s.running(media.id)])
          await s.ui.sync(vault.id)
          await s.ui.sync(media.id)
          expect(await here()).toBe('sample attachment bytes')
          await s.restart()
        }
      } finally {
        await s.close()
      }
    }
  )
})

describe('a file on the server whose own connection has left', () => {
  /** Another device moved the file elsewhere and deleted the folder it was in, and with it the
   * access of the connection that offloaded it here. */
  const leftBehind = async () => {
    const s = await offloadConnections(files)
    const vault = await s.add('vault', '/'),
      media = await s.add('media', 'Media', vault.server)
    await s.host.evict(media.id, 'Media/sample.bin')
    await s.ui.pause(vault.id, true)
    await s.restart(() => {
      vault.server.rename('Media/sample.bin', 'Shared/sample.bin')
      for (const [key, scope] of vault.server.access)
        if (scope.id === 'media') vault.server.revoked.set(key, 'scope_deleted')
      // The connection learned that before the restart.
      s.registry.storage(media.id).saveLocalStorage('abele-sync-token-state:scope-deleted', true)
    })
    await s.ui.disconnect(media.id)
    expect(s.registry.records().map((one) => one.id)).toEqual([vault.id])
    return { s, vault }
  }

  it('is not deleted with the last connection', async () => {
    const { s, vault } = await leftBehind()
    try {
      await expect(s.ui.deleteFromServer(vault.id)).rejects.toBeInstanceOf(OnlyOnServer)
      expect(vault.server.deletions).toEqual([])
      expect(on(vault.server)).toContain('Shared/sample.bin')
      // The refused deletion leaves the connection as it was.
      expect(attempt(s, vault.id)).toBeNull()
    } finally {
      await s.close()
    }
  })

  it('comes back through another connection that reaches it', async () => {
    const { s, vault } = await leftBehind()
    try {
      await s.ui.pause(vault.id, false)
      await s.running(vault.id)
      await s.ui.sync(vault.id)
      expect(await s.app.vault.adapter.read('Shared/sample.bin')).toBe('sample attachment bytes')
    } finally {
      await s.close()
    }
  })
})

describe('deleting a connection that syncs only part of the vault on this device', () => {
  it.each(['scope_deleted', 'unauthorized'] as const)(
    'finishes without ending keys through the one that is gone (%s)',
    async (ended) => {
      const s = await offloadConnections(files)
      try {
        const vault = await s.add('vault', '/')
        vault.server.deletedKeysAre = ended
        const { file_id: id } = [...vault.server.items.values()].find(
          (one) => one.path === 'Notes/plain.txt'
        )!
        await s.ui.deviceScopes.change(vault.id, [{ kind: 'file', id, path: 'Notes/plain.txt' }])
        await s.ui.deleteFromServer(vault.id)
        expect(vault.server.deletions).toEqual(['/'])
        expect(vault.server.futileRevocations).toEqual([])
        expect(s.registry.records()).toEqual([])
        for (const { path, content } of files)
          expect(await s.app.vault.adapter.read(path)).toBe(content)
      } finally {
        await s.close()
      }
    }
  )
})

describe('files a deletion does not take', () => {
  it('go on syncing after the server declined it', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/'),
        media = await s.add('media', 'Media', vault.server)
      vault.server.intercept = refused
      await expect(s.ui.deleteFromServer(media.id)).rejects.toMatchObject({
        deletionOutcome: 'not-deleted',
      })
      await edits(s, vault.id, 'Notes/plain.txt', 'edited note')
      // Nothing was deleted, so what the deletion would have taken syncs again as well.
      await edits(s, vault.id, 'Media/sample.bin', 'edited attachment')
    } finally {
      await s.close()
    }
  })

  it('go on syncing while nobody knows whether it was applied', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/'),
        media = await s.add('media', 'Media', vault.server)
      vault.server.intercept = lost
      await expect(s.ui.deleteFromServer(media.id)).rejects.toMatchObject({
        deletionOutcome: 'unknown',
      })
      await edits(s, vault.id, 'Notes/plain.txt', 'edited note')
    } finally {
      await s.close()
    }
  })

  it('get the changes they missed once it is clear that nothing was deleted', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/')
      const unrelated = await s.add('unrelated', 'Shared')
      const share = vault.server.issue({ kind: 'folder', id: 'media', path: 'Media' }, 'Share')
      vault.server.intercept = lost
      await expect(deleteItem(s, vault.id, share)).rejects.toBeTruthy()
      // Nobody knows yet, so the server cannot reach this copy.
      await vault.server.edit('Media/sample.bin', 'edited elsewhere')
      await s.running(vault.id)
      await s.ui.sync(vault.id)
      expect(await s.app.vault.adapter.read('Media/sample.bin')).toBe('sample attachment bytes')
      const unrelatedSync = vi.spyOn(s.ui.runtimes.get(unrelated.id)!, 'sync')
      s.ui.deletionArrivalLimitMs = 0
      await s.ui.settleLateDeletions()
      expect(unrelatedSync).not.toHaveBeenCalled()
      expect(s.registry.storage(unrelated.id).loadLocalStorage(FENCES_RELEASED)).toBeNull()
      await vi.waitFor(async () => {
        await s.ui.sync(vault.id)
        expect(await s.app.vault.adapter.read('Media/sample.bin')).toBe('edited elsewhere')
      })
    } finally {
      await s.close()
    }
  })
})

describe('a paused connection beside one that syncs the same files', () => {
  it.each([false, true])(
    'gives them back once it is clear that nothing was deleted (restart %s)',
    async (restart) => {
      const s = await offloadConnections(files)
      try {
        const vault = await s.add('vault', '/'),
          media = await s.add('media', 'Media', vault.server)
        await s.ui.pause(media.id, true)
        const share = vault.server.issue({ kind: 'folder', id: 'media', path: 'Media' }, 'Share')
        vault.server.intercept = lost
        await expect(deleteItem(s, vault.id, share)).rejects.toBeTruthy()
        await vault.server.edit('Media/sample.bin', 'edited elsewhere')
        if (restart) await s.restart()
        await s.running(vault.id)
        s.ui.deletionArrivalLimitMs = 0
        // What the running connection was not told about meanwhile arrives,
        await vi.waitFor(async () => {
          await s.ui.sync(vault.id)
          expect(await s.app.vault.adapter.read('Media/sample.bin')).toBe('edited elsewhere')
        })
        // and it sends what changes here, while the other one stays paused.
        await edits(s, vault.id, 'Media/sample.bin', 'edited here')
        expect(s.registry.records().find((one) => one.id === media.id)?.paused).toBe(true)
        await expect(s.ui.sync(media.id)).rejects.toThrow('paused')
      } finally {
        await s.close()
      }
    }
  )
})

describe('a deletion that never happened, beside a connection that does not run', () => {
  it.each(['scope_deleted', 'unauthorized'] as const)(
    'gives back what one whose access has ended kept out of sync (%s)',
    async (ended) => {
      const s = await offloadConnections(files)
      try {
        const vault = await s.add('vault', '/')
        await s.add('media', 'Media', vault.server)
        const share = vault.server.issue({ kind: 'folder', id: 'media', path: 'Media' }, 'Share')
        vault.server.intercept = lost
        await expect(deleteItem(s, vault.id, share)).rejects.toBeTruthy()
        for (const [key, scope] of vault.server.access)
          if (scope.id === 'media' && key !== share.key) vault.server.revoked.set(key, ended)
        await vault.server.edit('Media/sample.bin', 'edited elsewhere')
        await s.restart()
        await s.running(vault.id)
        s.ui.deletionArrivalLimitMs = 0
        await vi.waitFor(async () => {
          await s.ui.sync(vault.id)
          expect(await s.app.vault.adapter.read('Media/sample.bin')).toBe('edited elsewhere')
        })
        await edits(s, vault.id, 'Media/sample.bin', 'edited here')
      } finally {
        await s.close()
      }
    }
  )

  it('sends nothing back when the deletion did happen', async () => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/')
      await s.add('media', 'Media', vault.server)
      const share = vault.server.issue({ kind: 'folder', id: 'media', path: 'Media' }, 'Share')
      s.loseAnswer(`/v2/connection/items/${share.item.id}/delete`)
      await deleteItem(s, vault.id, share).catch(() => {})
      expect(vault.server.deletions).toEqual(['Media'])
      s.ui.deletionArrivalLimitMs = 0
      for (let start = 0; start < 2; start++) {
        await s.restart()
        await s.running(vault.id)
        s.ui.deletionArrivalLimitMs = 0
        await s.ui.settleLateDeletions()
        await edits(s, vault.id, 'Notes/plain.txt', 'edited note ' + start)
        expect(on(vault.server)).toEqual(['Notes/plain.txt', 'Shared/other.bin'])
        expect(await s.app.vault.adapter.read('Media/sample.bin')).toBe('sample attachment bytes')
      }
    } finally {
      await s.close()
    }
  })

  it.each([false, true])(
    'gives back what the original of a narrowed one kept out of sync (paused %s)',
    async (paused) => {
      const s = await offloadConnections(files)
      let restore: (() => void) | undefined
      try {
        const vault = await s.add('vault', '/')
        const { file_id: id } = [...vault.server.items.values()].find(
          (one) => one.path === 'Media/sample.bin'
        )!
        if (!paused)
          await s.ui.deviceScopes.change(vault.id, [{ kind: 'file', id, path: 'Media/sample.bin' }])
        const share = vault.server.issue({ kind: 'folder', id: 'media', path: 'Media' }, 'Share')
        vault.server.intercept = lost
        await expect(deleteItem(s, vault.id, share)).rejects.toBeTruthy()
        if (paused) {
          await s.ui.deviceScopes.change(vault.id, [{ kind: 'file', id, path: 'Media/sample.bin' }])
          await s.ui.pause(vault.id, true)
        }
        await vault.server.edit('Media/sample.bin', 'edited elsewhere')
        await s.restart()
        const commitsBeforeResume = vault.server.commits.length
        let settled: Promise<void> | undefined
        if (paused) {
          const finishPull = V2EngineClient.prototype.finishPull
          const hook = vi
            .spyOn(V2EngineClient.prototype, 'finishPull')
            .mockImplementation(async function (this: V2EngineClient) {
              await finishPull.call(this)
              if (settled || !this.includes('Media/sample.bin')) return
              // Release after the pull skipped the fenced attachment, before the push scan.
              s.ui.deletionArrivalLimitMs = 0
              settled = s.ui.settleLateDeletions()
              await vi.waitFor(() =>
                expect(s.registry.storage(vault.id).loadLocalStorage(LOCAL_ONLY_PENDING)).toBeNull()
              )
            })
          restore = () => hook.mockRestore()
        } else s.ui.deletionArrivalLimitMs = 0
        const parts = s.registry.records().filter((one) => one.id !== vault.id)
        if (paused)
          for (const id of [vault.id, ...parts.map((one) => one.id)]) await s.ui.pause(id, false)
        if (paused) expect(settled).toBeDefined()
        await settled
        await vi.waitFor(async () => {
          for (const one of parts) await s.ui.sync(one.id)
          expect(await s.app.vault.adapter.read('Media/sample.bin')).toBe('edited elsewhere')
        })
        if (paused) expect(vault.server.commits.slice(commitsBeforeResume)).toEqual([])
      } finally {
        restore?.()
        await s.close()
      }
    }
  )
})

describe('a deletion whose answer was lost before a restart', () => {
  it.each([true, false])('can be given up by disconnecting (applied %s)', async (applied) => {
    const s = await offloadConnections(files)
    try {
      const vault = await s.add('vault', '/'),
        media = await s.add('media', 'Media', vault.server)
      if (applied) s.loseAnswer('/v2/connection/delete')
      else vault.server.intercept = lost
      await expect(s.ui.deleteFromServer(media.id)).rejects.toMatchObject({
        deletionOutcome: 'unknown',
      })
      vault.server.intercept = null
      await s.restart()
      expect(attempt(s, media.id)).toMatchObject({ phase: 'sent' })
      await s.ui.disconnect(media.id)
      expect(s.registry.records().map((one) => one.id)).toEqual([vault.id])
      expect(await s.app.vault.adapter.read('Media/sample.bin')).toBe('sample attachment bytes')
      await edits(s, vault.id, 'Notes/plain.txt', 'edited note')
    } finally {
      await s.close()
    }
  })
})

it('holds folder deletions on both overlapping connections alongside an offloaded attachment', async () => {
  const folder = 'Sample/bulk'
  const attachment = folder + '/sample.bin'
  const notes = Array.from({ length: 60 }, (_, index) => folder + '/note-' + index + '.md')
  const fixture = await offloadConnections(
    [...notes, attachment].map((path) => ({ path, content: 'sample content' }))
  )
  try {
    const primary = await fixture.add('primary', '/')
    const scoped = await fixture.add('scoped', 'Sample', primary.server)
    await fixture.host.evict(scoped.id, attachment)
    expect(await fixture.app.vault.adapter.exists(attachment)).toBe(false)
    const node = fixture.app.vault.getAbstractFileByPath(folder)!
    await fixture.app.vault.adapter.rmdir(folder, true)
    fixture.app.emit('vault', 'delete', node)

    for (const { id } of [primary, scoped]) {
      await fixture.ui.sync(id)
      const held = await fixture.ui.runtimes.get(id)!.heldDeletes!()
      expect(held.map((item) => item.path)).toEqual(expect.arrayContaining(notes))
    }
    expect(primary.server.commits.filter((op) => op.op?.startsWith('delete'))).toHaveLength(0)
    expect([...primary.server.items.values()].map((item) => item.path).sort()).toEqual(
      [...notes, attachment].sort()
    )
  } finally {
    await fixture.close()
  }
}, 30000)
