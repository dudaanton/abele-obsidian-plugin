/** Words selected in a note made into a task: they are in the note or in the task, never in neither. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { App, Editor } from 'obsidian'
import { Notice } from 'obsidian'
import { createTaskAndInsert } from '@/commands/createTask'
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
