/** Tasks written in notes made into task notes: what is on disk afterwards, whatever went wrong. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { App } from 'obsidian'
import MigrateFromDataviewModal from '@/components/MigrateFromDataviewModal.vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { VaultWatcherWrapper } from '@/helpers/VaultWatcherWrapper'
import { useVault } from '../helpers/testEnv'

const SOURCE = 'Notes/sample.md'
const NOTE = 'Before\n- [ ] Water the plants\nBetween\n- [ ] Buy seeds\nAfter\n'
let app: ReturnType<typeof useVault> & App
let view: VueWrapper
let state: Record<string, any>
let oldFolder: string

const text = () => app.vault.read(app.vault.getFileByPath(SOURCE)!)
const taskNotes = () =>
  app.vault
    .getMarkdownFiles()
    .map((file) => file.path)
    .filter((path) => path !== SOURCE)
    .sort()
/** A task as Dataview reports it, at the place its line has in the note right now. */
const found = (words: string) => {
  const line = `- [ ] ${words}`
  const offset = NOTE.indexOf(line)
  return {
    task: true,
    path: SOURCE,
    text: words,
    position: { start: { offset }, end: { offset: offset + line.length } },
  }
}

beforeEach(async () => {
  AbeleConfig.getInstance().applySettings(undefined)
  oldFolder = AbeleConfig.getInstance().tasksFolder
  AbeleConfig.getInstance().tasksFolder = 'Tasks'
  app = useVault([{ path: SOURCE, content: NOTE }]) as typeof app
  const values = [found('Water the plants'), found('Buy seeds')]
  Object.assign(app, {
    plugins: { plugins: { dataview: { api: { query: async () => ({ value: { values } }) } } } },
  })
  view = mount(MigrateFromDataviewModal, { shallow: true })
  state = (view.vm as any).$.setupState
  await state.search()
})
afterEach(() => {
  view.unmount()
  VaultWatcherWrapper.destroy()
  AbeleConfig.getInstance().tasksFolder = oldFolder
  vi.restoreAllMocks()
})

it('leaves a link where each task stood and its words in a note of their own', async () => {
  await state.createTasksNotes()
  expect(await text()).toBe(
    'Before\n- [ ] [[Tasks/Water the plants|Water the plants]]\nBetween\n- [ ] [[Tasks/Buy seeds|Buy seeds]]\nAfter\n'
  )
  expect(taskNotes()).toEqual(['Tasks/Buy seeds.md', 'Tasks/Water the plants.md'])
  expect(await app.vault.read(app.vault.getFileByPath('Tasks/Buy seeds.md')!)).toContain(
    'Buy seeds'
  )
})

it('keeps a task in its note when the note for it cannot be written', async () => {
  const create = app.vault.create.bind(app.vault)
  vi.spyOn(app.vault, 'create').mockImplementation(async (path, content) => {
    if (path.includes('Buy seeds')) throw new Error('sample disk is full')
    return create(path, content)
  })
  await state.createTasksNotes()
  expect(await text()).toBe(
    'Before\n- [ ] [[Tasks/Water the plants|Water the plants]]\nBetween\n- [ ] Buy seeds\nAfter\n'
  )
  expect(taskNotes()).toEqual(['Tasks/Water the plants.md'])
  expect(state.processedTasksFailed).toBe(1)
  expect(state.completed).toBe(true)
})

it('replaces the tasks where they stand now when the note was written to since the search', async () => {
  await app.vault.modify(app.vault.getFileByPath(SOURCE)!, `A line added above\n${NOTE}`)
  await state.createTasksNotes()
  expect(await text()).toBe(
    'A line added above\nBefore\n- [ ] [[Tasks/Water the plants|Water the plants]]\nBetween\n- [ ] [[Tasks/Buy seeds|Buy seeds]]\nAfter\n'
  )
})

it('keeps what is written into the note while a task note is being made', async () => {
  const create = app.vault.create.bind(app.vault)
  vi.spyOn(app.vault, 'create').mockImplementationOnce(async (path, content) => {
    const made = await create(path, content)
    await app.vault.modify(app.vault.getFileByPath(SOURCE)!, `Typed meanwhile\n${await text()}`)
    return made
  })
  await state.createTasksNotes()
  await flushPromises()
  expect(await text()).toContain('Typed meanwhile\nBefore\n')
  expect(await text()).toContain('\nBetween\n- [ ] [[Tasks/Buy seeds|Buy seeds]]\nAfter\n')
})

it('makes nothing of a task that is no longer in the note', async () => {
  await app.vault.modify(app.vault.getFileByPath(SOURCE)!, 'Everything was rewritten.\n')
  await state.createTasksNotes()
  expect(await text()).toBe('Everything was rewritten.\n')
  expect(taskNotes()).toEqual([])
  expect(state.processedTasksFailed).toBe(2)
})

/** A task of several lines, searched for as `note` has it: its own lines, without the marker. */
const searchFor = async (note: string, lines: string) => {
  const offset = note.indexOf(lines)
  const task = {
    task: true,
    path: SOURCE,
    text: lines.replace('- [ ] ', ''),
    position: { start: { offset }, end: { offset: offset + lines.length } },
  }
  await app.vault.modify(app.vault.getFileByPath(SOURCE)!, note)
  app.plugins.plugins.dataview.api.query = async () => ({ value: { values: [task] } })
  await state.search()
}
const LONG = '- [ ] Water the plants\n  every day\n  before noon'

it('replaces every line of a task that has several', async () => {
  await searchFor(`Before\n${LONG}\nBetween these beds\n`, LONG)
  await state.createTasksNotes()
  expect(await text()).toMatch(/^Before\n- \[ \] \[\[Tasks\/[^\n]+\]\]\nBetween these beds\n$/)
  expect(state.processedTasksFailed).toBe(0)
})

it('replaces a task whose block id Dataview leaves out of its words', async () => {
  await searchFor('- [ ] Water the plants ^sample-id\nAfter\n', '- [ ] Water the plants ^sample-id')
  state.dvTasks[0].text = 'Water the plants'
  await state.createTasksNotes()
  expect(await text()).toBe('- [ ] [[Tasks/Water the plants|Water the plants]]\nAfter\n')
})

it.each([
  ['removed', '- [ ] Water the plants\n  before noon'],
  ['rewritten', '- [ ] Water the plants\n  each week\n  before noon'],
])('leaves the note alone when a later line of the task was %s', async (_, lines) => {
  await searchFor(`Before\n${LONG}\nBetween these beds\n`, LONG)
  const now = `Before\n${lines}\nBetween these beds\n`
  await app.vault.modify(app.vault.getFileByPath(SOURCE)!, now)
  await state.createTasksNotes()
  expect(await text()).toBe(now)
  expect(taskNotes()).toEqual([])
  expect(state.processedTasksFailed).toBe(1)
})

it('keeps the line break before a task that moved by one character', async () => {
  const line = '- [ ] Water the plants '
  await searchFor(`Before\n${line}\nAfter\n`, line)
  await app.vault.modify(app.vault.getFileByPath(SOURCE)!, `Before!\n${line}\nAfter\n`)
  await state.createTasksNotes()
  expect(await text()).toBe('Before!\n- [ ] [[Tasks/Water the plants|Water the plants]]\nAfter\n')
})

it.each([
  ['after a blank line', '\n'],
  ['in a note with Windows line ends', '\r\n'],
])('finds a moved task %s', async (_, end) => {
  const line = '- [ ] Water the plants'
  const note = ['Before', '', line, 'After', ''].join(end)
  await searchFor(note, line)
  await app.vault.modify(app.vault.getFileByPath(SOURCE)!, `A line added above${end}${note}`)
  await state.createTasksNotes()
  expect(await text()).toBe(
    [
      'A line added above',
      'Before',
      '',
      '- [ ] [[Tasks/Water the plants|Water the plants]]',
      'After',
      '',
    ].join(end)
  )
})

it('still leaves a moved task alone when two places have its words', async () => {
  const line = '- [ ] Water the plants'
  await searchFor(`Before\n\n${line}\n`, line)
  const now = `Added above\n\n${line}\n\n${line}\n`
  await app.vault.modify(app.vault.getFileByPath(SOURCE)!, now)
  await state.createTasksNotes()
  expect(await text()).toBe(now)
  expect(state.processedTasksFailed).toBe(1)
})

it('counts a task as failed when its note could not be written after the task was made', async () => {
  // The change is worked out, and only then does the write fail.
  vi.spyOn(app.vault, 'process').mockImplementationOnce(async (file, change) => {
    change(await app.vault.read(file))
    throw new Error('sample disk is full')
  })
  await state.createTasksNotes()
  expect(await text()).toContain('- [ ] Buy seeds\n')
  expect(state.processedTasksFailed).toBe(1)
  expect(state.processedTasksSuccessfully).toBe(1)
})

it.each([
  ['only a longer task begins with its words', '- [ ] Water the plants\n'],
  ['it was made longer where it stands', 'Before\n- [ ] Water daily\n'],
  ['it was made longer in a note with Windows line ends', 'Before\r\n- [ ] Water daily\r\n'],
])('leaves the note alone when %s', async (_, now) => {
  await searchFor('Before\n- [ ] Water\n- [ ] Water the plants\n', '- [ ] Water')
  await app.vault.modify(app.vault.getFileByPath(SOURCE)!, now)
  await state.createTasksNotes()
  expect(await text()).toBe(now)
  expect(taskNotes()).toEqual([])
  expect(state.processedTasksFailed).toBe(1)
})

it.each([
  ['spaces after it', '- [ ] Water  \nAfter\n', '  \nAfter\n'],
  ['nothing after it', '- [ ] Water', ''],
])('still replaces a task with %s', async (_, note, rest) => {
  await searchFor(note, '- [ ] Water')
  await state.createTasksNotes()
  expect(await text()).toBe(`- [ ] [[Tasks/Water|Water]]${rest}`)
})
