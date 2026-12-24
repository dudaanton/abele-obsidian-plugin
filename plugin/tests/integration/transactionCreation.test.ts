/** A new transaction is a new note: never one written over a note that has its name. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { App, Editor } from 'obsidian'
import { Notice } from 'obsidian'
import { createTransaction, createTransactionAndInsert } from '@/commands/createTransaction'
import { AbeleConfig } from '@/services/AbeleConfig'
import { VaultWatcherWrapper } from '@/helpers/VaultWatcherWrapper'
import { useVault } from '../helpers/testEnv'
import { textEditor } from '../helpers/textEditor'

let app: ReturnType<typeof useVault> & App
let old: [string, string]
beforeEach(() => {
  const config = AbeleConfig.getInstance()
  config.applySettings(undefined)
  old = [config.transactionPathTemplate, config.transactionTemplatePath]
  config.transactionPathTemplate = 'Finance/{{title}}'
  config.transactionTemplatePath = ''
  app = useVault([{ path: 'sample.md', content: '' }]) as typeof app
  Object.assign(app.workspace, { openLinkText: vi.fn(), getActiveViewOfType: (): null => null })
  Notice.shown.length = 0
})
afterEach(() => {
  VaultWatcherWrapper.destroy()
  const config = AbeleConfig.getInstance()
  ;[config.transactionPathTemplate, config.transactionTemplatePath] = old
  vi.restoreAllMocks()
})

const NOTE = 'Intro\nSample purchase\nOutro'
const textAt = (path: string) => app.vault.read(app.vault.getFileByPath(path)!)

it('keeps both of two transactions made at once under one name', async () => {
  const made = await Promise.all(
    ['first', 'second'].map((content) =>
      createTransaction({ title: 'Sample purchase', content }, false)
    )
  )
  expect(new Set(made.map((each) => each!.transaction.transactionPath)).size).toBe(2)
  for (const [i, each] of made.entries()) {
    const { transaction, wikilink } = each!
    expect(await textAt(transaction.transactionPath)).toContain(['first', 'second'][i])
    expect(wikilink).toContain(transaction.transactionPath.slice(0, -3))
  }
})

it('leaves a note of the same name in another folder alone', async () => {
  await app.vault.create('Archive/Finance/Sample purchase.md', 'Kept')
  // Obsidian finds a note by the end of its path when there is none at the path itself.
  vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation(
    (link) => app.vault.getMarkdownFiles().find((file) => file.path.endsWith(`/${link}`)) ?? null
  )
  await createTransaction({ title: 'Sample purchase', content: 'New' }, false)
  expect(await textAt('Archive/Finance/Sample purchase.md')).toBe('Kept')
  expect(await textAt('Finance/Sample purchase.md')).toContain('New')
})

it('links the words to the note that was made when another took the name', async () => {
  const editor = textEditor(NOTE, 'Sample purchase')
  const create = app.vault.create.bind(app.vault)
  vi.spyOn(app.vault, 'create').mockImplementationOnce(async () => {
    await create('Finance/Sample purchase.md', 'Arrived first')
    throw new Error('File already exists.')
  })
  await createTransactionAndInsert(editor as unknown as Editor)
  expect(await textAt('Finance/Sample purchase.md')).toBe('Arrived first')
  expect(await textAt('Finance/Sample purchase (1).md')).toContain('Sample purchase')
  expect(editor.getValue()).toBe(
    'Intro\n[[Finance/Sample purchase (1)|Sample purchase (1)]]\n\nOutro'
  )
})

it('puts the words back when the note cannot be written', async () => {
  const editor = textEditor(NOTE, 'Sample purchase')
  vi.spyOn(app.vault, 'create').mockRejectedValue(new Error('sample disk is full'))
  await createTransactionAndInsert(editor as unknown as Editor)
  expect(editor.getValue()).toBe(NOTE)
  expect(Notice.shown.join('\n')).toContain('sample disk is full')
})
