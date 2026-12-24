/** Starting and stopping a timer, from the press to the entry's note. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { config as mountConfig, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { Notice, type App } from 'obsidian'
import Icon from '@/components/obsidian/Icon.vue'
import TimeEntryItem from '@/components/TimeEntryItem.vue'
import TimeTrackingSidebar from '@/components/TimeTrackingSidebar.vue'
import { createTimeEntry } from '@/commands/createTimeEntry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { TimeEntryList } from '@/entities/TimeEntryList'
import type { TimeEntry } from '@/entities/TimeEntry'
import { VaultWatcherWrapper } from '@/helpers/VaultWatcherWrapper'
import { GlobalStore } from '@/stores/GlobalStore'
import { configureAbele, useVault } from '../helpers/testEnv'
import { installFakeIntersectionObserver } from '../helpers/fakeIntersectionObserver'

vi.mock('@/bases/echarts', () => ({
  echartsInit: () => ({
    on() {},
    setOption() {},
    clear() {},
    resize() {},
    dispose() {},
    isDisposed: () => false,
  }),
  getThemeColors: () => ({}),
}))

const PATH = 'Timers/Sample.md'
const OTHER = 'Timers/Another.md'
const running = (path: string, body = 'What was done.\n') => ({
  path,
  frontmatter: { type: 'time-entry', start: '2028-03-01T09:00:00', groups: ['[[Garden]]'] },
  content: body,
})
const originalStubs = mountConfig.global.stubs
let app: ReturnType<typeof useVault> & App
let list: TimeEntryList
let view: VueWrapper | undefined
let oldTemplate: string

const text = (path = PATH) => app.vault.read(app.vault.getFileByPath(path)!)
const open = (specs: Parameters<typeof useVault>[0]) => {
  app = useVault(specs) as typeof app
  list = new TimeEntryList()
  GlobalStore.getInstance().timeEntryList.value = list
}
const surfaces = {
  async sidebar() {
    view = mount(TimeTrackingSidebar, {
      shallow: true,
      global: { stubs: { TimeEntryItem: true, EntryRow: false, SidebarPanel: false } },
    })
    await flushPromises()
    return view
  },
  async row() {
    const entry = list.entries.get(PATH) as TimeEntry
    view = mount(TimeEntryItem, {
      props: { entry },
      shallow: true,
      global: { stubs: { EntryRow: false } },
    })
    await flushPromises()
    return view
  },
}
const stop = async (surface: keyof typeof surfaces) => {
  const shown = await surfaces[surface]()
  shown
    .findAllComponents(Icon)
    .find((icon) => icon.props('icon') === 'timer-off')!
    .vm.$el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await flushPromises()
}

beforeEach(() => {
  Notice.shown.length = 0
  mountConfig.global.stubs = { ...originalStubs, Section: false }
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2028-03-01T12:00:00'))
  configureAbele()
  oldTemplate = AbeleConfig.getInstance().timeEntryPathTemplate
  AbeleConfig.getInstance().timeEntryPathTemplate = 'Timers/{{date}} {{groups}} {{start}}'
  installFakeIntersectionObserver()
})
afterEach(() => {
  view?.unmount()
  view = undefined
  list.cleanup()
  GlobalStore.getInstance().timeEntryList.value = null
  VaultWatcherWrapper.destroy()
  AbeleConfig.getInstance().timeEntryPathTemplate = oldTemplate
  mountConfig.global.stubs = originalStubs
  mountConfig.global.config = {}
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe.each(['sidebar', 'row'] as const)('stopping a timer in the %s', (surface) => {
  it('writes the end and keeps the rest of the note', async () => {
    open([running(PATH)])
    await stop(surface)
    expect(await text()).toMatch(/end: '?2028-03-01T12:00:00'?\n/)
    expect(await text()).toContain("- '[[Garden]]'")
    expect(await text()).toContain('What was done.\n')
  })

  it('keeps the end another device wrote before this one heard of it', async () => {
    open([running(PATH)])
    const done =
      "---\ntype: time-entry\nstart: '2028-03-01T09:00:00'\nend: '2028-03-01T10:30:00'\n---\n"
    await app.vault.modify(app.vault.getFileByPath(PATH)!, done)
    await stop(surface)
    expect(await text()).toContain("end: '2028-03-01T10:30:00'")
    expect(await text()).not.toContain('T12:00:00')
  })

  it('says why the timer still runs when its note cannot be written', async () => {
    open([running(PATH)])
    const errors: unknown[] = []
    mountConfig.global.config = { errorHandler: (error) => void errors.push(error) }
    vi.spyOn(app.fileManager, 'processFrontMatter').mockRejectedValue(new Error('locked'))
    await stop(surface)
    expect(Notice.shown).toEqual(['Could not stop the timer: locked'])
    expect(errors).toEqual([new Error('locked')])
    expect(await text()).not.toContain('end:')
  })
})

describe('several running timers', () => {
  const failFor = (path: string) => {
    const write = app.fileManager.processFrontMatter.bind(app.fileManager)
    return vi.spyOn(app.fileManager, 'processFrontMatter').mockImplementation(async (file, fn) => {
      if (file.path === path) throw new Error('sample disk is full')
      return write(file, fn)
    })
  }

  it('stops the others when one of the notes cannot be written', async () => {
    open([running(PATH), running(OTHER)])
    failFor(PATH)
    await expect(createTimeEntry(undefined, false)).rejects.toThrow('sample disk is full')
    expect(await text(OTHER)).toMatch(/end: '?2028-03-01T12:00:00/)
    expect(await text()).not.toContain('end:')
    expect(Notice.shown).toEqual(['Could not stop the timer: sample disk is full'])
    // No new timer beside one that is still running.
    expect(app.vault.getMarkdownFiles()).toHaveLength(2)
  })

  it('stops the one that could not be written when it is pressed again', async () => {
    open([running(PATH), running(OTHER)])
    const failing = failFor(PATH)
    await createTimeEntry(undefined, false).catch(() => {})
    failing.mockRestore()
    await createTimeEntry(undefined, false)
    expect(await text()).toMatch(/end: '?2028-03-01T12:00:00/)
    expect(app.vault.getMarkdownFiles()).toHaveLength(3)
  })
})
