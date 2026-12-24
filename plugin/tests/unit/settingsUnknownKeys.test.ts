/**
 * A settings file from a device whose version knows fewer settings, or more of them.
 *
 * An older version writes only the settings it knows. A key it never knew is not a key put back
 * to its default, so the value of the device that does know it stays, and goes back into the
 * file. The other way round, what a newer version wrote is carried through untouched.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AbeleConfig, DEFAULT_SETTINGS, type AbeleSettings } from '@/services/AbeleConfig'
import { SectionSettings } from '@/sync/abeleSectionEngine'
import { ABSENCE_MEANS, withUnsaid } from '@/services/settingsCarry'
import { createStore } from '@/secrets/storeFile'
import { useVault } from '../helpers/testEnv'

vi.mock('@/ai/tools', () => ({ codeToolDescriptions: () => ({}) }))

const DIR = '.obsidian/plugins/abele'
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
type File = Record<string, unknown>

let disk: { file: File | undefined; mtime: number }
let saves: number
let kept: unknown

function install(sections = false): AbeleConfig {
  saves = 0
  const config = AbeleConfig.getInstance()
  config.init({
    app: {
      vault: {
        configDir: '.obsidian',
        adapter: {
          stat: async (path: string) =>
            path === `${DIR}/data.json`
              ? { type: 'file', size: 1, mtime: disk.mtime, ctime: 0 }
              : null,
        },
      },
    },
    manifest: { id: 'abele', dir: DIR },
    loadData: async () => (disk.file === undefined ? undefined : clone(disk.file)),
    saveData: async (data: unknown) => {
      saves++
      disk = { file: clone(data) as File, mtime: disk.mtime + 1 }
    },
    syncAiFeatures: vi.fn(),
  } as never)
  if (sections)
    config.sectionSettings = new SectionSettings({
      read: () => kept,
      write: (value) => {
        kept = clone(value)
      },
    })
  return config
}

async function start(file: File, sections = false): Promise<AbeleConfig> {
  disk = { file: clone(file), mtime: 1000 }
  const config = install(sections)
  await config.loadSettings()
  await config.saveSettings()
  return config
}

function arrive(file: File): void {
  disk = { file: clone(file), mtime: disk.mtime + 1000 }
}

const without = (file: File, ...keys: string[]): File =>
  Object.fromEntries(Object.entries(clone(file)).filter(([key]) => !keys.includes(key)))

const onDisk = (): File => disk.file as File

/** A value other than the default for settings of every kind. */
const FILLED: File = {
  selectProperties: [{ key: 'Sample stage', multiple: false, options: [{ value: 'Draft' }] }],
  attachmentRules: [
    { notesFolder: 'Sample', location: 'folder', attachmentsFolder: 'Files', subfolder: '' },
  ],
  mapBackgrounds: [
    { id: 'sample', name: 'Sample', light: ['https://maps.example.test/a.json'], dark: [] },
  ],
  calendarCompletion: { '["sample","event",null]': { feedId: 'sample', seenAt: 1 } },
  linter: { exclude: ['Sample'], rules: {} },
  canvasViewer: false,
  birthDate: '2001-02-03',
  links: [{ id: 'sample-link', name: 'Sample link', scriptName: 'Sample' }],
  journals: [{ id: 'sample-journal', name: 'Sample journal', type: 'daily' }],
  reader: { fontSize: 140, notesTo: 'note', ttsRate: 2 },
  ai: { rewindLimitMb: 7, chatFolder: 'Sample chats' },
}

beforeEach(() => {
  useVault([])
  kept = undefined
})

describe.each([false, true])('a file without a key its sender did not know, sections=%s', (on) => {
  it.each(Object.keys(FILLED).filter((key) => key !== 'ai'))(
    'keeps %s in memory and on disk',
    async (key) => {
      const config = await start(FILLED, on)
      const before = clone(onDisk())
      arrive({ ...without(before, key), tasksFolder: 'Elsewhere' })

      expect(await config.reloadSettings()).toBe(true)

      expect(config.tasksFolder).toBe('Elsewhere')
      expect(clone(config.exportSettings() as unknown as File)[key]).toEqual(before[key])
      expect(onDisk()[key]).toEqual(before[key])
      await config.saveSettings()
      expect(onDisk()).toMatchObject({ tasksFolder: 'Elsewhere', [key]: before[key] })
    }
  )

  it('keeps it when a save meets the file before its reload', async () => {
    const config = await start(FILLED, on)
    const before = clone(onDisk())
    arrive({ ...without(before, 'selectProperties'), tasksFolder: 'Elsewhere' })
    config.defaultCurrency = 'JPY'
    await config.saveSettings()

    expect(onDisk()).toMatchObject({
      selectProperties: before.selectProperties,
      tasksFolder: 'Elsewhere',
      defaultCurrency: 'JPY',
    })
  })

  it.each([
    ['reader', 'ttsRate'],
    ['ai', 'rewindLimitMb'],
  ])('keeps a missing %s.%s, and takes the rest of the block', async (block, key) => {
    const config = await start(FILLED, on)
    const before = clone(onDisk())
    const other = block === 'reader' ? { fontSize: 90 } : { chatFolder: 'Elsewhere' }
    arrive({ ...before, [block]: { ...without(before[block] as File, key), ...other } })
    await config.reloadSettings()

    expect(onDisk()[block]).toMatchObject({ [key]: (before[block] as File)[key], ...other })
  })

  it('takes a list that arrived empty as emptied', async () => {
    const config = await start(FILLED, on)
    arrive({ ...onDisk(), selectProperties: [], calendarCompletion: {} })
    await config.reloadSettings()

    expect(config.selectProperties).toEqual([])
    expect(config.calendarCompletion).toEqual({})
  })
})

describe('a file from an older version that came while the app was closed', () => {
  it('keeps the setting it lacks, and writes it back', async () => {
    const config = await start(FILLED, true)
    const before = clone(onDisk())
    config.destroy()
    arrive({ ...without(before, 'selectProperties', 'linter'), tasksFolder: 'Elsewhere' })

    const next = install(true)
    await next.loadSettings()

    expect(next.tasksFolder).toBe('Elsewhere')
    expect(next.selectProperties).toEqual(before.selectProperties)
    expect(onDisk()).toMatchObject({
      selectProperties: before.selectProperties,
      linter: before.linter,
    })
  })

  it('never publishes the value of a section this device keeps to itself', async () => {
    const config = await start(FILLED, true)
    const shared = clone(onDisk())
    config.applySettings(
      config.sectionSettings.choose('linter', false, config.exportSettings()) as AbeleSettings
    )
    config.linter = { exclude: ['Private'], rules: {} }
    await config.saveSettings()
    expect(onDisk().linter).toEqual(shared.linter)

    arrive({ ...without(onDisk(), 'linter'), tasksFolder: 'Elsewhere' })
    await config.reloadSettings()
    await config.saveSettings()

    expect(config.linter.exclude).toEqual(['Private'])
    expect(onDisk().linter).toEqual(shared.linter)
  })
})

describe('a file read again after a start that could not read it', () => {
  it('is taken as it is, not as the defaults that stood in for it', async () => {
    const config = await start(FILLED, true)
    const before = clone(onDisk())
    config.destroy()

    disk = { file: undefined, mtime: 5000 }
    const next = install(true)
    await next.loadSettings()
    arrive(without(before, 'linter'))
    await next.reloadSettings()
    await next.saveSettings()

    expect(onDisk()).toEqual(before)
  })
})

describe('a key whose absence says something', () => {
  it('is one of these, and every other setting is always written', () => {
    const always = clone(
      (() => {
        const config = AbeleConfig.getInstance()
        config.applySettings(undefined)
        return config.exportSettings()
      })()
    ) as unknown as File
    const known = [...Object.keys(DEFAULT_SETTINGS), 'secretStore', 'fireflyUnconfirmedAddresses']
    expect(known.filter((key) => !(key in always)).sort()).toEqual([...ABSENCE_MEANS].sort())
  })

  it('fireflyToken: moved to the keychain, and not put back in the clear', async () => {
    await start({ tasksFolder: 'Work' })
    const arrived = without(onDisk(), 'selectProperties')
    const mine = { ...onDisk(), fireflyToken: 'sample-token' }
    expect(withUnsaid(arrived, mine)).toEqual(onDisk())
  })

  it('fireflyUnconfirmedAddresses: allowed on the other device', async () => {
    const config = await start({
      fireflyBaseUrl: 'https://firefly.example.test',
      fireflyUnconfirmedAddresses: [
        { keyId: 'sample-key', origin: 'https://firefly.example.test' },
      ],
    })
    expect(config.fireflyUnconfirmedAddresses).toHaveLength(1)
    arrive(without(onDisk(), 'fireflyUnconfirmedAddresses', 'selectProperties'))
    await config.reloadSettings()
    expect(config.fireflyUnconfirmedAddresses ?? []).toEqual([])
  })

  it('mapStyle: never chosen, so a style address is the choice', async () => {
    const config = await start({ mapStyle: 'theme' })
    arrive({
      ...without(onDisk(), 'mapStyle'),
      mapStyleUrl: 'https://maps.example.test/style.json',
    })
    await config.reloadSettings()
    expect(config.mapStyle).toBeUndefined()
  })

  it('secretStore: this device keeps its own, as before', async () => {
    const config = await start({ tasksFolder: 'Work' })
    const { file: store } = await createStore('passphrase', {}, { iterations: 1000 })
    config.secretStore = store
    await config.saveSettings()
    arrive(without(onDisk(), 'secretStore'))
    await config.reloadSettings()
    expect(config.secretStore).toEqual(store)
    expect(onDisk().secretStore).toEqual(store)
  })
})

describe('a key this version does not know', () => {
  const LATER: File = {
    laterFeature: { on: true },
    reader: { laterChoice: 'sample' },
    quickButton: { laterChoice: 3 },
  }
  const carried = {
    laterFeature: { on: true },
    reader: { laterChoice: 'sample' },
    quickButton: { laterChoice: 3 },
  }

  it.each([false, true])('is carried through load, save and reload, sections=%s', async (on) => {
    const config = await start(LATER, on)
    expect(onDisk()).toMatchObject(carried)
    config.reader = { ...config.reader, fontSize: 120 }
    config.busyDayThreshold = 9
    await config.saveSettings()
    expect(onDisk()).toMatchObject({ ...carried, busyDayThreshold: 9 })

    arrive({ ...onDisk(), laterFeature: { on: false } })
    await config.reloadSettings()
    await config.saveSettings()
    expect(onDisk().laterFeature).toEqual({ on: false })
  })

  it('stays when an older version’s file drops it', async () => {
    const config = await start(LATER)
    arrive(without(onDisk(), 'laterFeature', 'selectProperties'))
    await config.reloadSettings()
    expect(onDisk().laterFeature).toEqual({ on: true })
  })

  it('goes when a version that writes everything this one does no longer has it', async () => {
    const config = await start(LATER)
    arrive(without(onDisk(), 'laterFeature'))
    await config.reloadSettings()
    await config.saveSettings()
    expect(onDisk()).not.toHaveProperty('laterFeature')
  })

  it('is not carried when it is a retired credential or an old connection', async () => {
    await start({ apiToken: 'sample-token', sync: { deviceId: 'sample-device' } })
    expect(onDisk()).not.toHaveProperty('apiToken')
    expect(onDisk().sync).toEqual({ keySignature: null })
  })

  it('is written once and settles', async () => {
    const config = await start(LATER)
    const count = saves
    await config.saveSettings()
    expect(await config.reloadSettings()).toBe(false)
    expect(saves).toBe(count)
  })
})
