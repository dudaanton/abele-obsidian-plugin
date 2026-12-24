/** Words selected in a note made into a task: they are in the note or in the task, never in neither. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { App, Editor } from 'obsidian'
import { Notice } from 'obsidian'
import { createTask, createTaskAndInsert } from '@/commands/createTask'
import { AbeleConfig } from '@/services/AbeleConfig'
import { VaultWatcherWrapper } from '@/helpers/VaultWatcherWrapper'
import { useVault } from '../helpers/testEnv'
import { textEditor } from '../helpers/textEditor'

let app: ReturnType<typeof useVault> & App
let oldFolder: string
beforeEach(() => {
  AbeleConfig.getInstance().applySettings(undefined)
  oldFolder = AbeleConfig.getInstance().tasksFolder
  AbeleConfig.getInstance().tasksFolder = 'Tasks'
  app = useVault([{ path: 'sample.md', content: '' }]) as typeof app
  Object.assign(app.workspace, { openLinkText: vi.fn(), getActiveViewOfType: (): null => null })
  Notice.shown.length = 0
})
afterEach(() => {
  VaultWatcherWrapper.destroy()
  AbeleConfig.getInstance().tasksFolder = oldFolder
  vi.restoreAllMocks()
})

const NOTE = 'Intro\nPlant basil\nKeep moist\nOutro'
const WORDS = 'Plant basil\nKeep moist'

it('moves the words into the task and leaves a link', async () => {
  const editor = textEditor(NOTE, WORDS)
  await createTaskAndInsert(editor as unknown as Editor)
  expect(editor.getValue()).toBe('Intro\n- [ ] [[Tasks/Plant basil|Plant basil]]\n\nOutro')
  const file = app.vault.getMarkdownFiles().find((f) => f.path.startsWith('Tasks/'))!
  expect(await app.vault.read(file)).toContain(WORDS)
})

it('puts the words back when the task cannot be written', async () => {
  const editor = textEditor(NOTE, WORDS)
  vi.spyOn(app.vault, 'create').mockRejectedValue(new Error('sample disk is full'))
  await createTaskAndInsert(editor as unknown as Editor)
  expect(editor.getValue()).toBe(NOTE)
  expect(Notice.shown.join('\n')).toContain('sample disk is full')
})

it('puts the words back beside what was typed while the task was being written', async () => {
  const editor = textEditor(NOTE, WORDS)
  vi.spyOn(app.vault, 'create').mockImplementation(async () => {
    editor.setValue(`Typed above\n${editor.getValue()}`)
    throw new Error('sample disk is full')
  })
  await createTaskAndInsert(editor as unknown as Editor)
  expect(editor.getValue()).toBe(`Typed above\n${NOTE}`)
})

/** Someone else's note takes the name at the moment of writing, as the vault then answers. */
function takenOnWrite(path: string) {
  const create = app.vault.create.bind(app.vault)
  vi.spyOn(app.vault, 'create').mockImplementationOnce(async () => {
    await create(path, 'Arrived first')
    throw new Error('File already exists.')
  })
}
const textAt = (path: string) => app.vault.read(app.vault.getFileByPath(path)!)

it('makes the task under the next name when a note takes its own, and links to that', async () => {
  const editor = textEditor(NOTE, WORDS)
  takenOnWrite('Tasks/Plant basil.md')
  Object.assign(app.workspace, {
    // The new note opens in place of the one the words were in.
    openLinkText: vi.fn(() => editor.setValue('another note')),
  })
  const written = vi.spyOn(editor, 'replaceRange')
  await createTaskAndInsert(editor as unknown as Editor)
  expect(await textAt('Tasks/Plant basil.md')).toBe('Arrived first')
  expect(await textAt('Tasks/Plant basil (1).md')).toContain(WORDS)
  expect(written.mock.lastCall?.[0]).toBe('- [ ] [[Tasks/Plant basil (1)|Plant basil (1)]]\n')
  expect(app.workspace.openLinkText).toHaveBeenCalledWith('Tasks/Plant basil (1).md', '', false)
  expect(Notice.shown).toEqual([])
})

it('keeps both of two tasks made at once under one name', async () => {
  const made = await Promise.all(
    ['first', 'second'].map((content) => createTask({ title: 'Plant basil', content }, false))
  )
  expect(new Set(made.map(({ task }) => task.taskPath)).size).toBe(2)
  for (const [i, { task, wikilink }] of made.entries()) {
    expect(await textAt(task.taskPath)).toContain(['first', 'second'][i])
    expect(wikilink).toBe(`[[${task.taskPath.slice(0, -3)}|${task.taskName}]]`)
  }
})

it('leaves a note of the same name in another folder alone', async () => {
  await app.vault.create('Archive/Tasks/Plant basil.md', 'Kept')
  // Obsidian finds a note by the end of its path when there is none at the path itself.
  const find = app.metadataCache.getFirstLinkpathDest.bind(app.metadataCache)
  vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation(
    (link, source) =>
      find(link, source) ??
      app.vault.getMarkdownFiles().find((file) => file.path.endsWith(`/${link}`)) ??
      null
  )
  const { task } = await createTask({ title: 'Plant basil', content: 'New' }, false)
  expect(await textAt('Archive/Tasks/Plant basil.md')).toBe('Kept')
  expect(task.taskPath).toBe('Tasks/Plant basil.md')
  expect(await textAt('Tasks/Plant basil.md')).toContain('New')
})

it('says so when no name stays free, and writes over nothing', async () => {
  vi.spyOn(app.vault, 'create').mockRejectedValue(new Error('File already exists.'))
  const modify = vi.spyOn(app.vault, 'modify')
  const editor = textEditor(NOTE, WORDS)
  await createTaskAndInsert(editor as unknown as Editor)
  expect(editor.getValue()).toBe(NOTE)
  expect(Notice.shown.join('\n')).toContain('File already exists')
  expect(modify).not.toHaveBeenCalled()
})
