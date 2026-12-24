import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { Notice } from 'obsidian'
import { AbeleConfig } from '@/services/AbeleConfig'
import { SAVE_RETRY_MS } from '@/services/settingsFile'
import { HostSyncStorage } from '@/sync/hostSyncStorage'
import { installSectionSettings } from '@/sync/abeleSectionsRuntime'
import { FakeSettings } from '../helpers/fakeSettings'
import { useVault } from '../helpers/testEnv'

let config: AbeleConfig
beforeEach(() => {
  useVault([])
  Notice.shown.length = 0
  document.body.replaceChildren()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  config.destroy()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function start(stored: Record<string, unknown> = { refreshDelay: 500 }) {
  const disk = new FakeSettings(stored)
  config = Reflect.construct(AbeleConfig, []) as AbeleConfig
  config.init(disk as never)
  vi.useFakeTimers()
  await config.loadSettings()
  return disk
}
const shown = () => [...document.querySelectorAll('.notice')].map((el) => el.textContent)
const saveQuietly = () => config.saveSettings().catch(() => {})

it('writes later settings after the browser took the section storage away', async () => {
  const local = new Map<string, unknown>()
  const app = {
    loadLocalStorage: (key: string) => local.get(key) ?? null,
    saveLocalStorage: (key: string, value: unknown) => void local.set(key, value),
    vault: { configDir: '.obsidian' },
  }
  const storage = await HostSyncStorage.open(new IDBFactory(), 'sample-vault', app)
  const disk = Object.assign(new FakeSettings({ refreshDelay: 500 }), { app })
  config = Reflect.construct(AbeleConfig, []) as AbeleConfig
  config.init(disk as never, true)
  installSectionSettings(config, app as never)
  await config.loadSettings()
  ;(Reflect.get(storage, 'db') as IDBDatabase).close()
  config.refreshDelay = 600
  await saveQuietly()
  config.refreshDelay = 700
  await saveQuietly()
  expect(disk.stored).toMatchObject({ refreshDelay: 700 })
  expect(shown()).toEqual([])
  await config.settled()
  storage.close()
})

it('says once that settings are not saved, tries again, and takes the message back', async () => {
  const disk = await start()
  const save = vi.spyOn(disk, 'saveData').mockRejectedValue(new Error('Sample disk refusal'))
  config.refreshDelay = 600
  await saveQuietly()
  config.refreshDelay = 700
  await saveQuietly()
  await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS[0])
  expect(save).toHaveBeenCalledTimes(3)
  expect(shown()).toEqual([expect.stringContaining('settings could not be saved')])
  expect(Notice.shown).toHaveLength(1)

  save.mockRestore()
  await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS[1])
  expect(disk.stored).toMatchObject({ refreshDelay: 700 })
  expect(shown()).toEqual([])
  expect(vi.getTimerCount()).toBe(0)
})

it('writes what is still unsaved when the plugin unloads', async () => {
  const disk = await start()
  vi.spyOn(disk, 'saveData').mockRejectedValueOnce(new Error('Sample disk refusal'))
  config.refreshDelay = 600
  await saveQuietly()
  config.destroy()
  await config.settled()
  expect(disk.stored).toMatchObject({ refreshDelay: 600 })
  expect(vi.getTimerCount()).toBe(0)
})

it('says that settings are not saved when sync never took its old connection over', async () => {
  const disk = await start({
    refreshDelay: 500,
    sync: { serverUrl: 'https://sync.example.invalid' },
  })
  config.refreshDelay = 600
  await config.saveSettings()
  expect(shown()).toEqual([])
  await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS[1] + SAVE_RETRY_MS[2] * 2)
  expect(shown()).toEqual([expect.stringContaining('Sync did not start')])
  expect(Notice.shown).toHaveLength(1)
  expect(disk.saved).toEqual([])
  config.acknowledgeSyncMigration()
  await config.rewrite()
  expect(disk.stored).toMatchObject({ refreshDelay: 600 })
  expect(shown()).toEqual([])
})

it('saves by itself once a half-written settings file is whole again', async () => {
  let mtime = 1
  const disk = Object.assign(new FakeSettings({ refreshDelay: 500, tasksFolder: 'Work' }), {
    manifest: { dir: 'sample-plugin' },
    app: { vault: { adapter: { stat: async () => ({ size: 1, mtime }) } } },
  })
  config = Reflect.construct(AbeleConfig, []) as AbeleConfig
  config.init(disk as never)
  await config.loadSettings()
  vi.useFakeTimers()
  const before = disk.saved.length
  const whole = disk.stored as Record<string, unknown>
  disk.stored = undefined
  mtime++
  config.refreshDelay = 600
  const saving = config.saveSettings()
  await vi.advanceTimersByTimeAsync(1000)
  await saving
  expect(disk.saved).toHaveLength(before)
  disk.stored = { ...whole, tasksFolder: 'Projects' }
  mtime++
  await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS[0])
  expect(disk.stored).toMatchObject({ refreshDelay: 600, tasksFolder: 'Projects' })
  expect(Notice.shown).toEqual([])
})
