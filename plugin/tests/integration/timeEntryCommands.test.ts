import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import dayjs from 'dayjs'
import { TFile } from 'obsidian'
import { flushPromises } from '@vue/test-utils'
import { TimeEntryList } from '@/entities/TimeEntryList'
import { toggleTimerFor } from '@/composables/useTimerButton'
import { createTimeEntry, stopActiveTimeEntry } from '@/commands/createTimeEntry'
import { getNoteData } from '@/helpers/notesUtils'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import { VaultWatcherWrapper } from '@/helpers/VaultWatcherWrapper'
import { configureAbele, useVault } from '../helpers/testEnv'

let app: ReturnType<typeof useVault>
let list: TimeEntryList | undefined
let oldTZ: string | undefined
let oldTemplate: string
beforeEach(() => {
  oldTZ = process.env.TZ
  process.env.TZ = 'Europe/Berlin'
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2024-03-01T00:01:00+01:00'))
  app = useVault([])
  configureAbele()
  oldTemplate = AbeleConfig.getInstance().timeEntryPathTemplate
  AbeleConfig.getInstance().timeEntryPathTemplate = 'Timers/{{date}} {{groups}} {{start}}'
  GlobalStore.getInstance().timeEntryList.value = null
})
afterEach(() => {
  list?.cleanup()
  list = undefined
  GlobalStore.getInstance().timeEntryList.value = null
  VaultWatcherWrapper.destroy()
  AbeleConfig.getInstance().timeEntryPathTemplate = oldTemplate
  vi.useRealTimers()
  if (oldTZ === undefined) delete process.env.TZ
  else process.env.TZ = oldTZ
})
const installList = () => {
  list = new TimeEntryList()
  GlobalStore.getInstance().timeEntryList.value = list
}

describe('time entry creation and stopping', () => {
  it('reports no running timers for a missing or empty list', async () => {
    expect(await stopActiveTimeEntry()).toBe(false)
    installList()
    expect(await stopActiveTimeEntry()).toBe(false)
  })

  it('stops every active timer at one instant and preserves unrelated properties and body', async () => {
    app = useVault([
      {
        path: 'Timers/First.md',
        frontmatter: { type: 'time-entry', start: '2024-02-29T23:50:00', extra: 'keep' },
        content: 'Keep this body.\n',
      },
      {
        path: 'Timers/Second.md',
        frontmatter: { type: 'time-entry', start: '2024-02-29T23:59:00' },
      },
      {
        path: 'Timers/Stopped.md',
        frontmatter: {
          type: 'time-entry',
          start: '2024-02-28T12:00:00',
          end: '2024-02-28T13:00:00',
        },
      },
    ])
    installList()
    expect(await stopActiveTimeEntry()).toBe(true)
    expect(await getNoteData('Timers/First.md')).toMatchObject({
      end: '2024-03-01T00:01:00',
      extra: 'keep',
      content: 'Keep this body.\n',
    })
    expect(await getNoteData('Timers/Second.md')).toMatchObject({ end: '2024-03-01T00:01:00' })
    expect(await getNoteData('Timers/Stopped.md')).toMatchObject({ end: '2024-02-28T13:00:00' })
    expect(app.stats.modify).toBe(2)
  })

  it('creates local timestamps and a default Timer name without stealing focus', async () => {
    const openLinkText = vi.fn()
    Object.assign(app, { workspace: { openLinkText } })
    await createTimeEntry(undefined, false)
    expect(await getNoteData('Timers/2024-03-01 Timer 00-01.md')).toMatchObject({
      type: 'time-entry',
      start: '2024-03-01T00:01:00',
      end: null,
    })
    expect(openLinkText).not.toHaveBeenCalled()
  })

  it('uses aliases in filenames, preserves groups, and allocates a suffix even before cache resolution', async () => {
    const data = {
      start: dayjs('2024-02-29T23:59:00'),
      end: dayjs('2024-03-01'),
      groups: ['[[Notes/Orchard|Harvest]]', '[[Meadow]]'],
    }
    await createTimeEntry(data, false)
    await createTimeEntry(data, false)
    expect(app.vault.getMarkdownFiles().map((file) => file.path)).toEqual([
      'Timers/2024-02-29 Harvest, Meadow 23-59.md',
      'Timers/2024-02-29 Harvest, Meadow 23-59 (1).md',
    ])
    // The command always starts an active timer, even if the caller passed an end.
    expect(await getNoteData('Timers/2024-02-29 Harvest, Meadow 23-59 (1).md')).toMatchObject({
      start: '2024-02-29T23:59:00',
      end: null,
      groups: data.groups,
    })
  })

  it('stops the previous timer before creating and focusing its replacement', async () => {
    app = useVault([
      { path: 'Timers/Old.md', frontmatter: { type: 'time-entry', start: '2024-02-29T23:50:00' } },
    ])
    const openLinkText = vi.fn()
    Object.assign(app, { workspace: { openLinkText, getActiveViewOfType: () => null } })
    installList()
    AbeleConfig.getInstance().timeEntryPathTemplate = '{{date}}.md'
    await createTimeEntry()
    expect(await getNoteData('Timers/Old.md')).toMatchObject({ end: '2024-03-01T00:01:00' })
    expect(await getNoteData('2024-03-01.md')).toMatchObject({ end: null })
    expect(openLinkText).toHaveBeenCalledWith('2024-03-01.md', '', false)
  })
})

describe('a timer stopped elsewhere before its note is indexed here', () => {
  const PATH = 'Timers/Sample.md'
  const running = { type: 'time-entry', start: '2024-02-29T12:00:00' }
  const stopped = { ...running, end: '2024-02-29T13:00:00' }
  /** The note arrives with an end while the metadata cache still holds the old properties. */
  const arriveStopped = async () => {
    app = useVault([{ path: PATH, frontmatter: running }])
    installList()
    const file = app.vault.getAbstractFileByPath(PATH) as TFile
    await app.fileManager.processFrontMatter(file, (fm) => {
      fm.end = stopped.end
    })
    app.setFrontmatter(PATH, running)
    app.emit('vault', 'modify', file)
    await vi.advanceTimersByTimeAsync(1000)
    return file
  }

  it('keeps the end already in the note', async () => {
    const file = await arriveStopped()
    expect(list!.activeEntries.value).toHaveLength(1)
    await stopActiveTimeEntry()
    expect(await app.vault.read(file)).toContain('2024-02-29T13:00:00')
    expect(await app.vault.read(file)).not.toContain('2024-03-01')
  })

  it('stops showing it as running once the note is indexed', async () => {
    const file = await arriveStopped()
    app.setFrontmatter(PATH, stopped)
    app.emit('metadataCache', 'changed', file)
    await vi.advanceTimersByTimeAsync(1000)
    expect(list!.activeEntries.value).toHaveLength(0)
  })
})

describe('a timer started again before its note is indexed', () => {
  const NOTE = 'Notes/Sample.md'
  const files = () => app.vault.getMarkdownFiles().filter((f) => f.path.startsWith('Timers/'))
  const ends = async () =>
    Promise.all(files().map(async (f) => (await getNoteData(f.path))?.end ?? null))

  it('makes one timer of two taps, together or apart', async () => {
    installList()
    toggleTimerFor(NOTE, false)
    toggleTimerFor(NOTE, false)
    await flushPromises()
    vi.advanceTimersByTime(3000)
    toggleTimerFor(NOTE, false)
    await flushPromises()
    expect(files()).toHaveLength(1)
    expect(await ends()).toEqual([null])
  })

  it('stops the first when another note is started', async () => {
    installList()
    toggleTimerFor(NOTE, false)
    toggleTimerFor('Notes/Other.md', false)
    await flushPromises()
    expect(files()).toHaveLength(2)
    expect((await ends()).filter((end) => end === null)).toHaveLength(1)
  })

  it('stops it by the stop command, and starts a new one afterwards', async () => {
    installList()
    toggleTimerFor(NOTE, false)
    expect(await stopActiveTimeEntry()).toBe(true)
    expect(await ends()).toEqual(['2024-03-01T00:01:00'])
    toggleTimerFor(NOTE, false)
    await flushPromises()
    expect(files()).toHaveLength(2)
  })

  it('stops it on the next press when its note could not be written on the first', async () => {
    installList()
    toggleTimerFor(NOTE, false)
    await flushPromises()
    const failing = vi
      .spyOn(app.fileManager, 'processFrontMatter')
      .mockRejectedValue(new Error('locked'))
    await expect(stopActiveTimeEntry()).rejects.toThrow('locked')
    failing.mockRestore()
    expect(await stopActiveTimeEntry()).toBe(true)
    expect(await ends()).toEqual(['2024-03-01T00:01:00'])
  })

  it('starts again after the unindexed note was deleted', async () => {
    installList()
    toggleTimerFor(NOTE, false)
    await flushPromises()
    await app.vault.delete(files()[0])
    toggleTimerFor(NOTE, false)
    await flushPromises()
    expect(files()).toHaveLength(1)
  })

  it('starts a new one, stopping the first, when its note was never indexed', async () => {
    installList()
    toggleTimerFor(NOTE, false)
    await flushPromises()
    vi.advanceTimersByTime(5 * 60_000)
    toggleTimerFor(NOTE, false)
    await flushPromises()
    expect(files()).toHaveLength(2)
    expect((await ends()).filter((end) => end === null)).toHaveLength(1)
  })
})

describe('a new timer whose name another note takes at the moment of writing', () => {
  const TAKEN = 'Timers/2024-03-01 Sample 00-01.md'
  const OWN = 'Timers/2024-03-01 Sample 00-01 (1).md'
  const textAt = (path: string) => app.vault.read(app.vault.getFileByPath(path)!)

  it('starts under the next name and is the one that is stopped', async () => {
    installList()
    const create = app.vault.create.bind(app.vault)
    vi.spyOn(app.vault, 'create').mockImplementationOnce(async () => {
      await create(TAKEN, 'Arrived first')
      throw new Error('File already exists.')
    })
    await createTimeEntry({ groups: ['[[Sample]]'] }, false)
    expect(await getNoteData(OWN)).toMatchObject({ start: '2024-03-01T00:01:00', end: null })

    expect(await stopActiveTimeEntry()).toBe(true)
    expect(await getNoteData(OWN)).toMatchObject({ end: '2024-03-01T00:01:00' })
    expect(await textAt(TAKEN)).toBe('Arrived first')
  })

  it('leaves that note alone when the timer could not be made at all', async () => {
    installList()
    const create = app.vault.create.bind(app.vault)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(app.vault, 'create').mockImplementationOnce(async () => {
      await create(TAKEN, 'Arrived first')
      throw new Error('locked')
    })
    await createTimeEntry({ groups: ['[[Sample]]'] }, false)
    expect(await stopActiveTimeEntry()).toBe(false)
    expect(await textAt(TAKEN)).toBe('Arrived first')
  })
})
