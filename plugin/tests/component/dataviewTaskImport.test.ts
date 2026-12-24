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
