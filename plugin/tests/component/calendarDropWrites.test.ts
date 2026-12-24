/**
 * A note dragged in the calendar of a base, from the pointer to the text of the note: the real
 * view is given rows by the base, the real month is drawn from it, and the note is read back.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { load } from 'js-yaml'
import { Notice, type QueryController, type TFile } from 'obsidian'
import CalendarBase from '@/components/calendarBase/CalendarBase.vue'
import { CalendarView } from '@/bases/CalendarView'
import { getNoteRawFrontmatter } from '@/helpers/notesUtils'
import { GlobalStore } from '@/stores/GlobalStore'
import { configureAbele, useVault } from '../helpers/testEnv'
import type { FakeApp } from '../helpers/fakeVault'

vi.mock('obsidian', async (original) => ({
  ...(await original<typeof import('obsidian')>()),
  NullValue: class {},
  parsePropertyId: (id: string) => ({
    type: id.slice(0, id.indexOf('.')),
    name: id.slice(id.indexOf('.') + 1),
  }),
}))

const PATH = 'Tasks/Sample.md'
const text = (date: string, due: string) =>
  `---\ndate: '${date}'\ndue: '${due}'\nstatus: open\n---\nWords of the task\n`

let app: FakeApp
let view: VueWrapper
let calendar: CalendarView
let under: Element | null = null

const pointer = (type: string, x: number, y: number) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  Object.defineProperty(event, 'pointerType', { value: 'mouse' })
  return event
}
const cell = (day: string) => view.get(`.abele-calendar-month__day[data-day="${day}"]`)
const file = () => app.vault.getFileByPath(PATH)
const drag = (from: string, to: string) => {
  cell(from)
    .get('.abele-calendar-chip')
    .element.dispatchEvent(pointer('pointerdown', 10, 10))
  under = cell(to).element
  window.dispatchEvent(pointer('pointermove', 60, 90))
  window.dispatchEvent(pointer('pointerup', 60, 90))
}

/** The rows as the base hands them over: what the note said when it was last indexed. */
const showRows = async (drawn: Record<string, string> = {}) => {
  const yaml = getNoteRawFrontmatter(await app.vault.read(file()))
  const frontmatter = load(yaml) as Record<string, string>
  const entry = {
    file: file() as TFile,
    getValue: (id: string) => ({ ...frontmatter, ...drawn })[id.slice('note.'.length)] ?? null,
  }
  Object.assign(calendar, { data: { data: [entry], groupedData: [] } })
  calendar.onDataUpdated()
}

beforeEach(async () => {
  Notice.shown.length = 0
  vi.useFakeTimers({ now: new Date(2028, 2, 6, 10), toFake: ['Date', 'setTimeout'] })
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  document.elementFromPoint = () => under
  configureAbele()
  GlobalStore.getInstance().weekStartsOnMonday.value = true
  app = useVault([{ path: PATH, content: text('2028-03-06', '2028-03-07') }])
  calendar = new CalendarView({} as QueryController, document.createElement('div'))
  const config = { get: () => null, getAsPropertyId: () => null, getSort: () => [], set: () => {} }
  Object.assign(calendar, { app, config })
  await showRows()
  const [instance] = [...GlobalStore.getInstance().calendarBaseInstances.value.values()]
  view = mount(CalendarBase, { props: { instance }, attachTo: document.body })
})

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(0)
  view.unmount()
  calendar.onunload()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('writes the new days and keeps the length of the task and the rest of its note', async () => {
  drag('2028-03-06', '2028-03-09')
  await vi.waitFor(async () =>
    expect(await app.vault.read(file())).toBe(text('2028-03-09', '2028-03-10'))
  )
})

it('puts the task on the day it was let go on when another device had moved it', async () => {
  // On disk already, and not yet in the rows the calendar was drawn from.
  await app.vault.modify(file(), text('2028-03-08', '2028-03-09'))
  drag('2028-03-06', '2028-03-10')
  await vi.waitFor(async () =>
    expect(await app.vault.read(file())).toBe(text('2028-03-10', '2028-03-11'))
  )
})

it('says why a note stayed where it was when its dates could not be written', async () => {
  const before = await app.vault.read(file())
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(app.fileManager, 'processFrontMatter').mockRejectedValue(new Error('locked'))
  drag('2028-03-06', '2028-03-09')
  await vi.waitFor(() =>
    expect(Notice.shown).toEqual(['Could not move the note in the calendar: locked'])
  )
  await vi.waitFor(() => expect(logged).toHaveBeenCalled())
  expect(await app.vault.read(file())).toBe(before)
})

it('draws the task on its new day once the base has seen the change', async () => {
  drag('2028-03-06', '2028-03-15')
  await vi.advanceTimersByTimeAsync(0)
  await showRows()
  await nextTick()
  expect(cell('2028-03-15').find('.abele-calendar-chip').exists()).toBe(true)
  expect(cell('2028-03-06').find('.abele-calendar-chip').exists()).toBe(false)
})

it.each([
  ['UTC', '2028-03-06T23:30:00Z', '2028-03-08T23:30:00Z'],
  ['an offset', '2028-03-06T21:30:00-02:00', '2028-03-08T21:30:00-02:00'],
])('moves a date written in %s by the days it was carried', async (_, stored, moved) => {
  await app.vault.modify(file(), text(stored, '2028-03-10'))
  // The base shows such a value on this device's clock, here the day after the one written.
  await showRows({ date: '2028-03-07T01:30:00' })
  await nextTick()
  drag('2028-03-07', '2028-03-09')
  await vi.waitFor(async () => expect(await app.vault.read(file())).toBe(text(moved, '2028-03-12')))
})
