/**
 * The plugin unloading over its settings file with the production setup: section policy required,
 * and kept in the device's database, which the unload closes. Whatever was asked to be written
 * before the unload is written, wherever the unload lands; and an app that stops dead at the same
 * places leaves a settings file the next start can take, never defaults.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { AbeleConfig } from '@/services/AbeleConfig'
import { HostSyncStorage } from '@/sync/hostSyncStorage'
import { retireHostStorage } from '@/sync/hostStorageShutdown'
import { pendingTeardown } from '@/sync/teardownBarrier'
import { installSectionSettings } from '@/sync/abeleSectionsRuntime'
import { useVault } from '../helpers/testEnv'

const DIR = '.obsidian/plugins/sample'
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
type Settings = Record<string, unknown>

interface Disk {
  file: Settings | null
  mtime: number
}

/** What outlives a plugin: its settings file and the device's database. */
interface Device {
  disk: Disk
  factory: IDBFactory
}

/** Called before every step of settings IO; what it returns is waited for. */
let step: (name: string) => Promise<void> | void = () => {}
const forever = new Promise<void>(() => {})

async function start({ disk, factory }: Device) {
  const local = new Map<string, unknown>()
  const app = {
    loadLocalStorage: (key: string) => local.get(key) ?? null,
    saveLocalStorage: (key: string, value: unknown) => void local.set(key, value),
    vault: {
      configDir: '.obsidian',
      adapter: {
        stat: async (path: string) => {
          if (path !== `${DIR}/data.json`) return null
          await step('stat')
          return disk.file && { type: 'file', size: 1, mtime: disk.mtime, ctime: 0 }
        },
      },
    },
  }
  const storage = await HostSyncStorage.open(factory, 'sample-vault', app)
  const flush = storage.flush.bind(storage)
  let shutting = false
  storage.flush = async (receipts) => {
    if (!shutting) await step('flush')
    return flush(receipts)
  }
  // One settings service for each start, as each load of the plugin has its own.
  const config = Reflect.construct(AbeleConfig, []) as AbeleConfig
  config.init(
    {
      app,
      manifest: { id: 'sample', dir: DIR },
      loadData: async () => {
        await step('load')
        return disk.file && clone(disk.file)
      },
      saveData: async (data: unknown) => {
        await step('save')
        disk.file = clone(data) as Settings
        disk.mtime++
      },
      syncAiFeatures: () => {},
    } as never,
    true
  )
  installSectionSettings(config, app as never)
  await config.loadSettings()
  return {
    config,
    app,
    /** The host runs what was registered first, `onunload` after it, all in one turn. */
    unload() {
      void retireHostStorage(app, storage, Promise.all([config.settled()])).catch(() => {})
      config.destroy()
    },
    async stopped() {
      shutting = true
      await pendingTeardown(app)
    },
  }
}

const device = (): Device => ({
  disk: { file: { tasksFolder: 'Work', reader: { fontSize: 100 } }, mtime: 1000 },
  factory: new IDBFactory(),
})

const unhandled: unknown[] = []
const note = (reason: unknown) => void unhandled.push(reason)
beforeEach(() => {
  useVault([])
  unhandled.length = 0
  process.on('unhandledRejection', note)
})
afterEach(async () => {
  step = () => {}
  await new Promise((resolve) => setTimeout(resolve, 0))
  process.off('unhandledRejection', note)
  vi.restoreAllMocks()
  expect(unhandled).toEqual([])
})

type Running = Awaited<ReturnType<typeof start>>
/** Each leaves writing under way; `wanted` is what the file has to say once it is over. */
const scenarios: { name: string; wanted: Settings; begin(run: Running, disk: Disk): void }[] = [
  {
    name: 'a save',
    wanted: { tasksFolder: 'Projects', reader: { fontSize: 100 } },
    begin: ({ config }) => {
      config.tasksFolder = 'Projects'
      void config.saveSettings()
    },
  },
  {
    name: 'a second save behind the first',
    wanted: { tasksFolder: 'Projects', reader: { fontSize: 120 } },
    begin: ({ config }) => {
      config.tasksFolder = 'Projects'
      void config.saveSettings()
      config.reader.fontSize = 120
      void config.saveSettings()
    },
  },
  {
    name: 'a save behind the reload of an arrived file',
    wanted: { tasksFolder: 'Projects', reader: { fontSize: 140 } },
    begin: ({ config }, disk) => {
      disk.file = { ...disk.file, reader: { fontSize: 140 } }
      disk.mtime += 1000
      void config.reloadSettings()
      config.tasksFolder = 'Projects'
      void config.saveSettings()
    },
  },
  {
    name: 'the reload that finds the file gone',
    wanted: { tasksFolder: 'Work', reader: { fontSize: 100 } },
    begin: ({ config }, disk) => {
      disk.file = null
      disk.mtime += 1000
      void config.reloadSettings()
    },
  },
]

describe('unloading while settings are written', () => {
  it('writes a file that had gone before the unload, and says nothing went wrong', async () => {
    const at = device()
    const run = await start(at)
    at.disk.file = null
    await run.config.reloadSettings()
    run.unload()
    await run.stopped()
    expect(at.disk.file).toMatchObject({ tasksFolder: 'Work', reader: { fontSize: 100 } })
    const next = await start(at)
    expect(next.config.freshInstall).toBe(false)
    expect(next.config.tasksFolder).toBe('Work')
  })

  it('writes nothing when there is nothing to write', async () => {
    const at = device()
    const run = await start(at)
    await run.config.saveSettings()
    const mtime = at.disk.mtime
    run.unload()
    await run.stopped()
    expect(at.disk.mtime).toBe(mtime)
  })

  it.each(scenarios)('finishes $name wherever the unload lands', async ({ wanted, begin }) => {
    let landed = 0
    for (let at = 0; ; at++) {
      const here = device()
      const run = await start(here)
      let count = 0
      step = () => {
        if (count++ === at) {
          landed++
          run.unload()
        }
      }
      begin(run, here.disk)
      await run.config.settled()
      // Fewer steps than that: every place has been tried.
      if (count <= at) break
      await run.stopped()
      step = () => {}
      expect(here.disk.file, `unloaded at step ${at}`).toMatchObject(wanted)
      const next = await start(here)
      expect(next.config.tasksFolder, `unloaded at step ${at}`).toBe(wanted.tasksFolder)
      expect(next.config.reader).toMatchObject(wanted.reader as object)
    }
    // The shortest of them, a reload that finds nothing, has two places: the stat and the read.
    expect(landed).toBeGreaterThan(1)
  })

  it.each(scenarios.slice(0, 3))(
    'leaves settings the next start can take when the app stops dead during $name',
    async ({ wanted, begin }) => {
      let landed = 0
      for (let at = 0; ; at++) {
        const here = device()
        const run = await start(here)
        let count = 0
        let dead = false
        step = () => {
          if (count++ === at) dead = true
          return dead ? forever : undefined
        }
        begin(run, here.disk)
        const arrived = here.disk.file!.reader as { fontSize: number }
        await new Promise((resolve) => setTimeout(resolve, 30))
        if (!dead) break
        landed++
        step = () => {}
        const next = await start(here)
        expect(['Work', wanted.tasksFolder], `stopped at step ${at}`).toContain(
          next.config.tasksFolder
        )
        expect([100, arrived.fontSize, (wanted.reader as typeof arrived).fontSize]).toContain(
          next.config.reader.fontSize
        )
        expect(next.config.freshInstall).toBe(false)
      }
      expect(landed).toBeGreaterThan(2)
    }
  )
})
