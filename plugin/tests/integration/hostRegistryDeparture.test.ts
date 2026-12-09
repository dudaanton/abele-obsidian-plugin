import { expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { HostSyncStorage } from '@/sync/hostSyncStorage'
import { TokenConnectionRegistry } from '@/sync/tokenConnectionRegistry'
import { TokenUi } from '@/sync/tokenUi'

it('disconnects every member of an item connection after independent state writes', async () => {
  const data = new Map<string, unknown>()
  const local = {
    loadLocalStorage: (key: string) => structuredClone(data.get(key) ?? null),
    saveLocalStorage: (key: string, value: unknown) => {
      data.set(key, structuredClone(value))
    },
  }
  const host = await HostSyncStorage.open(new IDBFactory(), 'sample-departure', local)
  try {
    const registry = TokenConnectionRegistry.open(host)
    const ids = [registry.add(), registry.add(true), registry.add(true)]
    await registry.flush()
    for (const id of ids) {
      registry.storage(id).saveLocalStorage('abele-sync-token-state:sample', { cursor: 1 })
      await Promise.resolve()
    }
    for (const id of [ids[1], ids[2], ids[0]]) {
      registry.beginForget(id)
      await registry.flush()
      await registry.finishForgottenDurably({ get: () => null, remove: () => {} }, id)
    }
    expect(registry.records()).toEqual([])
  } finally {
    host.close()
  }
})

it.each(['progress', 'policy'] as const)(
  'rechecks committed %s after departure preparation before retiring credentials',
  async (change) => {
    const data = new Map<string, unknown>()
    const local = {
      loadLocalStorage: (key: string) => structuredClone(data.get(key) ?? null),
      saveLocalStorage: (key: string, value: unknown) => {
        data.set(key, structuredClone(value))
      },
    }
    const factory = new IDBFactory()
    const host = await HostSyncStorage.open(factory, 'sample-departure-refresh', local)
    let other: HostSyncStorage | undefined
    const keys = new Map<string, string>()
    const secrets = {
      get: (id: string) => keys.get(id) ?? null,
      set: (id: string, value: string) => {
        keys.set(id, value)
      },
      remove: vi.fn((id: string) => {
        keys.delete(id)
      }),
    }
    try {
      const registry = TokenConnectionRegistry.open(host)
      const id = registry.add(true)
      const scope = { kind: 'folder' as const, id: 'sample-folder', path: 'Sample' }
      await registry.attachDurably(
        id,
        { v: 1, address: 'https://sync.example.invalid', key: 'a'.repeat(43), scope },
        {
          protocol: 2,
          space_id: 'sample-space',
          token_id: 'sample-token',
          scope,
          status: 'active',
        },
        secrets
      )
      other = await HostSyncStorage.open(factory, 'sample-departure-refresh', {
        loadLocalStorage: () => null,
        saveLocalStorage: () => {},
      })
      const writer = TokenConnectionRegistry.open(other)
      const ui = new TokenUi(registry, secrets, vi.fn())
      ui.connectionChangeGuard = async () => {
        if (change === 'progress')
          writer.storage(id).saveLocalStorage('abele-sync-token-state:sample', { cursor: 2 })
        else writer.setPaused(id, true)
        await writer.flush()
      }
      if (change === 'progress') {
        await expect(ui.disconnect(id)).resolves.toBeUndefined()
        expect(
          await other.readRecord('abele-sync-item-connections-v1', 'records:' + id)
        ).toBeUndefined()
        expect(keys.size).toBe(0)
      } else {
        await expect(ui.disconnect(id)).rejects.toThrow('Connection changed while disconnecting')
        expect(secrets.remove).not.toHaveBeenCalled()
        expect(keys.size).toBe(1)
        expect(
          await other.readRecord('abele-sync-item-connections-v1', 'records:' + id)
        ).toMatchObject({ paused: true })
      }
    } finally {
      other?.close()
      host.close()
    }
  }
)
